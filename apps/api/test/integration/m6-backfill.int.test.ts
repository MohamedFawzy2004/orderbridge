import { describe, expect, it } from 'vitest';
import {
  BACKFILL_MAX_PAGES,
  BACKFILL_TIME_BUDGET_MS,
  scheduleBackfills,
} from '../../src/modules/integrations/index.js';
import { makeApp, signedInUser, testDb } from './harness.js';
import { makeWorker } from './m3-harness.js';
import {
  backfillContext,
  base,
  connectStore,
  deliver,
  fakeStore,
  key,
  publicIdOf,
  randomCk,
  randomCs,
  wooGmt,
  wooOrder,
} from './m6-harness.js';

/**
 * M6 backfill on real PostgreSQL (FR-047, FR-049; T-028, T-029). The store is a fictional fake
 * behind the network seam; the worker runs the real job, inbox and processor path.
 */

let nextId = 90_000;
const freshId = () => (nextId += 1);
// One anchor for the file, so a value computed twice (fixture, then assertion) is the same value.
const ANCHOR = Date.now();
const minutesAgo = (n: number) => wooGmt(new Date(ANCHOR - n * 60_000));

async function setup(initialOrders: Record<string, unknown>[] = []) {
  const store = fakeStore();
  store.orders = initialOrders;
  const t = makeApp({}, { integrationNet: store.net });
  const owner = await signedInUser(t, 'owner');
  const workspaceId = await owner.createWorkspace();
  const connected = await connectStore(owner, workspaceId, store);
  expect(connected.res.status, connected.res.text).toBe(201);
  const w = makeWorker(0, { integrations: backfillContext(t, store) });
  const db = testDb();
  const integrationId = connected.integration.id;
  const ordersRequests = () => store.requests.filter((r) => r.path.includes('modified_after='));
  return {
    t,
    store,
    owner,
    workspaceId,
    integrationId,
    webhookSecret: connected.webhookSecret,
    publicId: publicIdOf(connected.integration.webhookUrl),
    w,
    db,
    ordersRequests,
    integration: () => db.integration.findUniqueOrThrow({ where: { id: integrationId } }),
    cursor: () =>
      db.syncCursor.findUniqueOrThrow({
        where: { integrationId_resource: { integrationId, resource: 'orders' } },
      }),
    backfillJob: () =>
      db.job.findFirstOrThrow({ where: { idempotencyKey: `backfill:${integrationId}` } }),
    sync: () => owner.post(`${base(workspaceId)}/integrations/${integrationId}/sync`, {}, key()),
    syncFailures: () =>
      db.exception.findMany({
        where: { workspaceId, type: 'SYNC_FAILURE' },
        orderBy: { createdAt: 'asc' },
      }),
  };
}

describe('backfill after an outage (T-028, FR-047)', () => {
  it('ingests missed orders once, resumes from the cursor and absorbs the overlap window', async () => {
    const ids = [freshId(), freshId(), freshId()];
    const s = await setup(
      ids.map((id, i) => wooOrder({ id, date_modified_gmt: minutesAgo(30 - i) })),
    );
    await s.w.settle(s.workspaceId);

    expect(await s.db.order.count({ where: { workspaceId: s.workspaceId } })).toBe(3);
    const inbox = await s.db.webhookInbox.findMany({ where: { workspaceId: s.workspaceId } });
    expect(inbox.map((row) => [row.channel, row.status])).toEqual([
      ['BACKFILL', 'PROCESSED'],
      ['BACKFILL', 'PROCESSED'],
      ['BACKFILL', 'PROCESSED'],
    ]);
    const first = await s.cursor();
    expect(first.cursorValue?.toISOString().slice(0, 19)).toBe(minutesAgo(28).slice(0, 19));
    expect(first.lastResult).toBe('OK:3');
    expect(await s.integration()).toMatchObject({ consecutiveFailures: 0, lastSyncError: null });
    // The first run reaches 30 days back (DR-054).
    const firstAfter = new URL(s.ordersRequests()[0]!.path, 'https://x').searchParams;
    const days = (Date.now() - Date.parse(`${firstAfter.get('modified_after')}Z`)) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);

    // Meanwhile: one order changed, one is new and was also delivered by webhook.
    const [changed] = ids;
    const fresh = freshId();
    const freshOrder = wooOrder({ id: fresh, date_modified_gmt: minutesAgo(5) });
    const delivered = await deliver(s.t, s.publicId, JSON.stringify(freshOrder), {
      secret: s.webhookSecret,
    });
    expect(delivered.body.data.status).toBe('ACCEPTED');
    s.store.orders = [
      ...s.store.orders.filter((o) => o.id !== changed),
      wooOrder({ id: changed, status: 'on-hold', date_modified_gmt: minutesAgo(10) }),
      freshOrder,
    ];
    expect((await s.sync()).status).toBe(202);
    await s.w.settle(s.workspaceId);

    // The second run starts at the cursor minus the 10-minute overlap.
    const after = new URL(s.ordersRequests().at(-1)!.path, 'https://x').searchParams;
    expect(Date.parse(`${after.get('modified_after')}Z`)).toBe(
      first.cursorValue!.getTime() - 600_000,
    );
    expect(await s.db.order.count({ where: { workspaceId: s.workspaceId } })).toBe(4);
    const held = await s.db.order.findFirst({
      where: { workspaceId: s.workspaceId, externalId: String(changed) },
    });
    expect(held?.status).toBe('ON_HOLD');
    const rows = await s.db.webhookInbox.findMany({
      where: { workspaceId: s.workspaceId },
      orderBy: { receivedAt: 'asc' },
    });
    // 3 first-run rows + 1 webhook + 2 new backfill rows; the unchanged orders were not stored again.
    expect(rows).toHaveLength(6);
    const freshRows = rows.filter((row) => row.resourceId === String(fresh));
    expect(freshRows.map((row) => [row.channel, row.status, row.reason])).toEqual([
      ['WEBHOOK', 'PROCESSED', null],
      ['BACKFILL', 'IGNORED', 'SAME_REVISION'],
    ]);
    expect((await s.cursor()).cursorValue?.toISOString().slice(0, 19)).toBe(
      minutesAgo(5).slice(0, 19),
    );
  });

  it('reads every page (50 orders each) and leaves the cursor at the newest order', async () => {
    const orders = Array.from({ length: 120 }, (_, i) =>
      wooOrder({ id: freshId(), date_modified_gmt: minutesAgo(200 - i) }),
    );
    const s = await setup(orders);
    await s.w.settle(s.workspaceId);
    expect(s.ordersRequests()).toHaveLength(3);
    expect(await s.db.order.count({ where: { workspaceId: s.workspaceId } })).toBe(120);
    expect((await s.cursor()).cursorValue?.toISOString().slice(0, 19)).toBe(
      minutesAgo(81).slice(0, 19),
    );
  });

  it('R-040: an order edited during the run does not make the run skip the next one', async () => {
    const orders = Array.from({ length: 120 }, (_, i) =>
      wooOrder({ id: freshId(), date_modified_gmt: minutesAgo(200 - i) }),
    );
    const s = await setup();
    await s.w.settle(s.workspaceId);
    s.store.orders = orders;
    // Right after the store answers the first page, a staff member edits the 11th order: it moves
    // to the end of the list, and every later order moves one place forward.
    const transport = s.store.net.transport;
    let answered = 0;
    s.store.net.transport = async (target, request) => {
      const response = await transport(target, request);
      if (request.path.includes('modified_after=') && (answered += 1) === 1) {
        const edited = orders[10]!;
        s.store.orders = [
          ...orders.filter((o) => o !== edited),
          { ...edited, status: 'on-hold', date_modified_gmt: minutesAgo(1) },
        ];
      }
      return response;
    };
    const before = s.ordersRequests().length;
    expect((await s.sync()).status).toBe(202);
    await s.w.worker.runJobs();
    expect((await s.cursor()).lastResult).toMatch(/^OK:/);
    expect(s.ordersRequests().length - before).toBe(3);
    await s.w.settle(s.workspaceId);
    // The 51st order (first of what was page 2) is there, from this one run, and the edit too.
    const ids = (
      await s.db.order.findMany({
        where: { workspaceId: s.workspaceId },
        select: { externalId: true },
      })
    ).map((o) => o.externalId);
    expect(ids).toContain(String(orders[50]!.id));
    expect(ids).toHaveLength(120);
    const edited = await s.db.order.findFirst({
      where: { workspaceId: s.workspaceId, externalId: String(orders[10]!.id) },
    });
    expect(edited?.status).toBe('ON_HOLD');
  });

  it('stops at the page limit, records PARTIAL, and the scheduler continues it', async () => {
    const s = await setup();
    await s.w.settle(s.workspaceId);
    // Keyset paging (R-040): every request is page 1 after the newest order read, so the store
    // reports one page fewer each time.
    for (let page = 0; page < BACKFILL_MAX_PAGES + 2; page += 1) {
      s.store.queued.push({
        headers: {
          'content-type': 'application/json',
          'x-wp-totalpages': String(BACKFILL_MAX_PAGES + 2 - page),
        },
        body: Buffer.from(
          JSON.stringify([wooOrder({ id: freshId(), date_modified_gmt: minutesAgo(60 - page) })]),
        ),
      });
    }
    expect((await s.sync()).status).toBe(202);
    // Only the queued jobs (the backfill); no sweep yet, so the PARTIAL run is observable.
    await s.w.worker.runJobs();
    expect((await s.cursor()).lastResult).toBe(`PARTIAL:${BACKFILL_MAX_PAGES}`);
    expect(s.ordersRequests().length).toBe(1 + BACKFILL_MAX_PAGES);
    expect(
      await s.db.webhookInbox.count({ where: { workspaceId: s.workspaceId, channel: 'BACKFILL' } }),
    ).toBe(BACKFILL_MAX_PAGES);

    // A PARTIAL run is due at once, whatever its age.
    expect(await scheduleBackfills(s.db, s.w.now())).toBe(1);
    expect((await s.backfillJob()).status).toBe('QUEUED');
    await s.w.settle(s.workspaceId);
    expect((await s.cursor()).lastResult).toBe('OK:2');
    expect(await s.db.order.count({ where: { workspaceId: s.workspaceId } })).toBe(
      BACKFILL_MAX_PAGES + 2,
    );
  });

  it('a slow store: the run stops at its time budget, inside the job lease, and is continued', async () => {
    const s = await setup();
    await s.w.settle(s.workspaceId);
    // Six pages behind; each request asks for page 1 after the newest order read (keyset, R-040),
    // so the store reports 6, 5, 4, then 3, 2, 1 pages left.
    for (let page = 0; page < 6; page += 1) {
      s.store.queued.push({
        headers: { 'content-type': 'application/json', 'x-wp-totalpages': String(6 - page) },
        body: Buffer.from(
          JSON.stringify([wooOrder({ id: freshId(), date_modified_gmt: minutesAgo(50 - page) })]),
        ),
      });
    }
    // Every page takes 50 s of (test) time.
    const transport = s.store.net.transport;
    s.store.net.transport = async (target, request) => {
      s.w.advance(50_000);
      return transport(target, request);
    };
    expect((await s.sync()).status).toBe(202);
    await s.w.worker.runJobs();
    // 50 s, 100 s, 150 s ≥ the 120 s budget: three pages, then PARTIAL.
    expect(BACKFILL_TIME_BUDGET_MS).toBe(120_000);
    expect((await s.cursor()).lastResult).toBe('PARTIAL:3');
    expect(s.ordersRequests().length).toBe(1 + 3);
    expect((await s.backfillJob()).status).toBe('SUCCEEDED');

    // The scheduler re-queues the PARTIAL run at once; the continuation reads the last three pages.
    expect(await scheduleBackfills(s.db, s.w.now())).toBe(1);
    await s.w.worker.runJobs();
    expect((await s.cursor()).lastResult).toBe('OK:3');
    expect(s.ordersRequests().length).toBe(1 + 3 + 3);
    expect(s.store.queued.length).toBe(0);
    // The inbox entries become orders; with the cursor OK, no further run is scheduled.
    await s.w.settle(s.workspaceId);
    expect(s.ordersRequests().length).toBe(1 + 3 + 3);
    expect(await s.db.order.count({ where: { workspaceId: s.workspaceId } })).toBe(6);
  });

  it('is not scheduled again before 30 minutes, then is', async () => {
    const s = await setup();
    await s.w.settle(s.workspaceId);
    expect((await s.backfillJob()).status).toBe('SUCCEEDED');
    await scheduleBackfills(s.db, new Date(s.w.now().getTime() + 10 * 60_000));
    expect((await s.backfillJob()).status).toBe('SUCCEEDED');
    await scheduleBackfills(s.db, new Date(s.w.now().getTime() + 31 * 60_000));
    expect((await s.backfillJob()).status).toBe('QUEUED');
  });
});

describe('provider errors (T-029, FR-049)', () => {
  it('honours Retry-After, backs off, opens SYNC_FAILURE after 3 failures; recovery resets the count', async () => {
    const s = await setup();
    await s.w.settle(s.workspaceId);
    const before = s.ordersRequests().length;

    s.store.queued.push({
      status: 429,
      headers: { 'content-type': 'application/json', 'retry-after': '120' },
      body: Buffer.from('{}'),
    });
    expect((await s.sync()).status).toBe(202);
    await s.w.settle(s.workspaceId);
    let job = await s.backfillJob();
    expect(job).toMatchObject({ status: 'QUEUED', attempts: 1, maxAttempts: 8 });
    // Measured from the failure itself (updatedAt), not from a later wall-clock read: under load
    // the real clock moves on between the failure and this line.
    expect(job.runAt.getTime() - job.updatedAt.getTime()).toBe(120_000);
    expect(await s.integration()).toMatchObject({ consecutiveFailures: 1 });
    expect((await s.cursor()).lastResult).toBe('FAILED:RATE_LIMITED');
    expect(await s.syncFailures()).toHaveLength(0);
    // No hot loop: nothing more was sent while waiting.
    await s.w.settle(s.workspaceId);
    expect(s.ordersRequests().length).toBe(before + 1);

    s.store.queued.push(
      { status: 503, headers: { 'content-type': 'text/plain' }, body: Buffer.from('down') },
      { status: 503, headers: { 'content-type': 'text/plain' }, body: Buffer.from('down') },
    );
    s.w.advance(121_000);
    await s.w.settle(s.workspaceId);
    job = await s.backfillJob();
    expect(job).toMatchObject({ status: 'QUEUED', attempts: 2 });
    // Exponential backoff without a header: exactly 10 s after the second failure.
    expect(job.runAt.getTime() - job.updatedAt.getTime()).toBe(10_000);
    s.w.advance(11_000);
    await s.w.settle(s.workspaceId);
    expect(await s.integration()).toMatchObject({ consecutiveFailures: 3 });
    const open = await s.syncFailures();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      status: 'OPEN',
      incidentKey: `integration:${s.integrationId}:sync`,
    });

    s.w.advance(25_000);
    await s.w.settle(s.workspaceId);
    expect(await s.integration()).toMatchObject({ consecutiveFailures: 0, lastSyncError: null });
    expect((await s.backfillJob()).status).toBe('SUCCEEDED');
    // SYNC_FAILURE is not auto-resolvable (docs/02 §6.3): it stays for a person to resolve.
    expect((await s.syncFailures()).map((e) => e.status)).toEqual(['OPEN']);
  });

  it('refused keys: CREDENTIAL_ERROR, audited, SYNC_FAILURE, no retry; new keys recover', async () => {
    const s = await setup();
    await s.w.settle(s.workspaceId);
    // The merchant revoked the key in WooCommerce.
    s.store.accept = { consumerKey: randomCk(), consumerSecret: randomCs() };
    expect((await s.sync()).status).toBe(202);
    await s.w.settle(s.workspaceId);

    const integration = await s.integration();
    expect(integration).toMatchObject({ status: 'CREDENTIAL_ERROR', consecutiveFailures: 1 });
    expect((await s.backfillJob()).status).toBe('SUCCEEDED');
    const audit = await s.db.auditEvent.findFirst({
      where: { workspaceId: s.workspaceId, action: 'integration.credential_error' },
    });
    expect(audit).toMatchObject({ actorType: 'SYSTEM', targetId: s.integrationId });
    const [failure] = await s.syncFailures();
    expect(failure).toMatchObject({ status: 'OPEN' });
    expect(failure!.title).toContain('refused');
    expect((await s.sync()).status).toBe(409);

    const rotated = await s.owner.agent
      .put(`${base(s.workspaceId)}/integrations/${s.integrationId}/secrets`)
      .set({ Origin: 'http://localhost:5173', 'X-OB-CSRF': s.owner.csrf })
      .send({
        expectedVersion: integration.version,
        consumerKey: s.store.accept.consumerKey,
        consumerSecret: s.store.accept.consumerSecret,
      });
    expect(rotated.status, rotated.text).toBe(200);
    expect(rotated.body.data.status).toBe('ACTIVE');
    await s.w.settle(s.workspaceId);
    expect(await s.integration()).toMatchObject({ status: 'ACTIVE', consecutiveFailures: 0 });
    expect((await s.cursor()).lastResult).toMatch(/^OK:/);
    // Still one SYNC_FAILURE, still open for a person (not auto-resolvable).
    expect((await s.syncFailures()).map((e) => e.status)).toEqual(['OPEN']);
  });

  it('R-042: a firewall 403 is retried and keeps the keys; WordPress refusing the key is CREDENTIAL_ERROR', async () => {
    const s = await setup();
    await s.w.settle(s.workspaceId);
    s.store.queued.push({
      status: 403,
      headers: { 'content-type': 'text/html' },
      body: Buffer.from('<html><h1>Access denied</h1></html>'),
    });
    expect((await s.sync()).status).toBe(202);
    await s.w.settle(s.workspaceId);
    expect(await s.integration()).toMatchObject({ status: 'ACTIVE', consecutiveFailures: 1 });
    expect((await s.cursor()).lastResult).toBe('FAILED:BLOCKED');
    expect(await s.backfillJob()).toMatchObject({ status: 'QUEUED', attempts: 1 });
    expect(
      await s.db.auditEvent.count({
        where: { workspaceId: s.workspaceId, action: 'integration.credential_error' },
      }),
    ).toBe(0);
    expect(await s.syncFailures()).toHaveLength(0);
    // The retry gets through: the connection recovers on its own.
    s.w.advance(60_000);
    await s.w.settle(s.workspaceId);
    expect(await s.integration()).toMatchObject({ status: 'ACTIVE', consecutiveFailures: 0 });
    expect((await s.backfillJob()).status).toBe('SUCCEEDED');

    // WordPress itself says the key may not read orders: refused keys, as before.
    s.store.queued.push({
      status: 403,
      headers: { 'content-type': 'application/json; charset=UTF-8' },
      body: Buffer.from('{"code":"woocommerce_rest_cannot_view","data":{"status":403}}'),
    });
    expect((await s.sync()).status).toBe(202);
    await s.w.settle(s.workspaceId);
    expect(await s.integration()).toMatchObject({ status: 'CREDENTIAL_ERROR' });
    expect((await s.cursor()).lastResult).toBe('FAILED:CREDENTIAL');
    expect((await s.backfillJob()).status).toBe('SUCCEEDED');
  });

  it('re-checks the address on every run: a store now resolving to a private address is refused', async () => {
    const s = await setup();
    await s.w.settle(s.workspaceId);
    const sent = s.store.requests.length;
    s.store.addresses = ['10.0.0.5'];
    expect((await s.sync()).status).toBe(202);
    await s.w.settle(s.workspaceId);
    expect(s.store.requests.length).toBe(sent);
    expect((await s.cursor()).lastResult).toBe('FAILED:UNSAFE_ADDRESS');
    expect((await s.backfillJob()).status).toBe('SUCCEEDED');
    expect(await s.syncFailures()).toHaveLength(1);
  });
});
