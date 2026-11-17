import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/infra/logger.js';
import { Worker } from '../../src/worker/runtime.js';
import { TEMPLATE_MAPPING, smallCsv } from '../fixtures/orders.js';
import { ORIGIN, makeApp, signedInUser, testDb, workerTestDb, type Client } from './harness.js';
import { base, createCarrier, key } from './m3-harness.js';

/**
 * M3 scale fixture (M3_PLAN slice 9): 5,000 orders, 3,000 shipments, 12,000 carrier events and
 * about 600 exceptions in the measured workspace, plus a neighbouring workspace of another owner
 * (1,000 orders, 300 shipments, 1,200 events, 60 exceptions) sharing the same tables. Built through
 * the real write paths (order CSV import, shipment API, carrier-status CSV import, outbox → rules
 * worker). Fictional data only. Timings are local and indicative: they are reported with the
 * machine in M3_REPORT, not claimed as a benchmark.
 *
 * Opt-in with M3_SCALE=1 (about 6 minutes on a 20-thread laptop): CI's integration job has a
 * 25-minute limit on a much smaller runner, so CI does not run it. The M2 scale test still runs
 * everywhere.
 */

const ORDERS = 5_000;
const SHIPMENTS = 3_000;
const EVENTS_PER_SHIPMENT = 4;
const FAILED_EVERY = 5; // every 5th shipment ends in a failed delivery → 600 DELIVERY_FAILED issues
const EVENT_FILE_ROWS = 4_000; // under the 5,000-row import cap
const NEIGHBOUR_ORDERS = 1_000;
const NEIGHBOUR_SHIPMENTS = 300;

const p95 = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1] ?? 0;

async function importOrders(client: Client, ws: string, prefix: string, count: number) {
  const up = await client.agent
    .post(`${base(ws)}/imports?fileName=${prefix}.csv`)
    .set({
      Origin: ORIGIN,
      'X-OB-CSRF': client.csrf,
      'Idempotency-Key': randomUUID(),
      'Content-Type': 'text/csv',
    })
    .send(Buffer.from(smallCsv(prefix, count)));
  expect(up.status, up.text).toBe(201);
  const preview = await client.post(`${base(ws)}/imports/${up.body.data.id}/preview`, {
    encoding: 'utf-8',
    delimiter: ',',
    dateFormat: 'ISO',
    mapping: TEMPLATE_MAPPING,
    expectedVersion: 1,
  });
  expect(preview.body.data.counts.valid).toBe(count);
  const commit = await client.post(
    `${base(ws)}/imports/${up.body.data.id}/commit`,
    { mode: 'ALL_OR_NOTHING', previewRevision: 1, expectedVersion: preview.body.data.version },
    key(),
  );
  expect(commit.status, commit.text).toBe(200);
}

async function importEvents(client: Client, ws: string, carrierId: string, rows: string[]) {
  const csv = ['tracking_number,status,occurred_at', ...rows].join('\n');
  const up = await client.agent
    .post(`${base(ws)}/shipment-event-imports?carrierAccountId=${carrierId}&fileName=scale.csv`)
    .set({
      Origin: ORIGIN,
      'X-OB-CSRF': client.csrf,
      'Idempotency-Key': randomUUID(),
      'Content-Type': 'text/csv',
    })
    .send(Buffer.from(csv, 'utf8'));
  expect(up.status, up.text).toBe(201);
  const batch = `${base(ws)}/shipment-event-imports/${up.body.data.id}`;
  const preview = await client.post(`${batch}/preview`, {
    encoding: up.body.data.detectedEncoding,
    delimiter: up.body.data.detectedDelimiter,
    dateFormat: 'ISO',
    mapping: { trackingNumber: 'tracking_number', status: 'status', occurredAt: 'occurred_at' },
    expectedVersion: up.body.data.version,
  });
  expect(preview.status, preview.text).toBe(200);
  expect(preview.body.data.counts.valid).toBe(rows.length);
  const commit = await client.post(
    `${batch}/commit`,
    {
      mode: 'ALL_OR_NOTHING',
      previewRevision: preview.body.data.previewRevision,
      expectedVersion: preview.body.data.version,
    },
    key(),
  );
  expect(commit.status, commit.text).toBe(200);
  return commit.body.data.counts as { imported: number; applied: number };
}

/** Runs a bounded number of tasks at a time (the API is one local process). */
async function inPool<T>(items: T[], size: number, task: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const item = items[next];
        next += 1;
        await task(item as T);
      }
    }),
  );
}

/**
 * Orders through the CSV import path (CONFIRMED on commit), one shipment per order for the first
 * `shipments` orders through the API, then PICKED → TRANSIT → OFD → DELIVERED (or FAILED for every
 * 5th) through the carrier-status import, in the last day so the stuck rule does not fire.
 */
async function buildWorkspace(
  owner: Client,
  ws: string,
  opts: { prefix: string; orders: number; shipments: number },
) {
  const db = testDb();
  const timings: Record<string, number> = {};
  let started = performance.now();
  for (let done = 0, part = 0; done < opts.orders; part += 1) {
    const count = Math.min(2_500, opts.orders - done);
    await importOrders(owner, ws, `${opts.prefix}${part}`, count);
    done += count;
  }
  expect(await db.order.count({ where: { workspaceId: ws } })).toBe(opts.orders);
  timings.ordersMs = performance.now() - started;

  const carrierId = await createCarrier(owner, ws, `${opts.prefix} Courier (fictional)`);
  const orders = await db.order.findMany({
    where: { workspaceId: ws },
    select: { id: true },
    orderBy: { orderNumber: 'asc' },
    take: opts.shipments,
  });
  started = performance.now();
  const tracking = orders.map((_, i) => `${opts.prefix}${String(i + 1).padStart(6, '0')}`);
  await inPool(
    orders.map((o, i) => ({ orderId: o.id, trackingNumber: tracking[i] as string })),
    8,
    async ({ orderId, trackingNumber }) => {
      const res = await owner.post(
        `${base(ws)}/orders/${orderId}/shipments`,
        { carrierAccountId: carrierId, trackingNumber },
        key(),
      );
      expect(res.status, res.text).toBe(201);
    },
  );
  timings.shipmentsMs = performance.now() - started;
  expect(await db.shipment.count({ where: { workspaceId: ws } })).toBe(opts.shipments);

  const t0 = Date.now() - 20 * 3_600_000;
  const at = (hour: number) => new Date(t0 + hour * 3_600_000).toISOString();
  const rows: string[] = [];
  tracking.forEach((tn, i) => {
    const last = (i + 1) % FAILED_EVERY === 0 ? 'FAILED' : 'DELIVERED';
    for (const [h, code] of [
      [0, 'PICKED'],
      [2, 'TRANSIT'],
      [6, 'OFD'],
      [8, last],
    ] as const) {
      rows.push(`${tn},${code},${at(h)}`);
    }
  });
  expect(rows).toHaveLength(opts.shipments * EVENTS_PER_SHIPMENT);
  started = performance.now();
  let applied = 0;
  for (let i = 0; i < rows.length; i += EVENT_FILE_ROWS) {
    const file = rows.slice(i, i + EVENT_FILE_ROWS);
    const counts = await importEvents(owner, ws, carrierId, file);
    expect(counts.imported).toBe(file.length);
    applied += counts.applied;
  }
  timings.eventsMs = performance.now() - started;
  expect(applied).toBe(rows.length);
  expect(await db.shipmentEvent.count({ where: { workspaceId: ws } })).toBe(rows.length);
  return timings;
}

describe.skipIf(process.env.M3_SCALE !== '1')('M3 scale fixture: Action Center at volume', () => {
  it('builds 5k orders / 3k shipments / 12k events / ~600 issues and keeps Action Center p95 ≤ 1 s', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'scale-m3');
    const ws = await owner.createWorkspace('Scale M3 (fictional)');
    const db = testDb();

    // 1–3. The measured workspace, and a neighbour owned by someone else in the same tables.
    const timings: Record<string, number> = await buildWorkspace(owner, ws, {
      prefix: 'SC',
      orders: ORDERS,
      shipments: SHIPMENTS,
    });
    const neighbourOwner = await signedInUser(t, 'scale-m3-neighbour');
    const neighbour = await neighbourOwner.createWorkspace('Scale M3 neighbour (fictional)');
    await buildWorkspace(neighbourOwner, neighbour, {
      prefix: 'NB',
      orders: NEIGHBOUR_ORDERS,
      shipments: NEIGHBOUR_SHIPMENTS,
    });

    // 4. Rules worker: outbox → delivery jobs → exceptions. Driven tick by tick, no timers.
    const sink = new Writable({
      write(_c, _e, done) {
        done();
      },
    });
    const worker = new Worker({
      db: workerTestDb(),
      logger: createLogger('info', sink),
      now: () => new Date(),
      workerId: `scale-${randomUUID().slice(0, 8)}`,
      jobsPerTick: 500,
      relayBatch: 2_000,
    });
    const started = performance.now();
    for (let i = 0; ; i += 1) {
      await worker.tick({ forceSweeps: false });
      const [row] = await db.$queryRaw<{ pending: bigint }[]>`
        SELECT (SELECT count(*) FROM "outbox_events"
                 WHERE "workspace_id" IN (${ws}::uuid, ${neighbour}::uuid)
                   AND "published_at" IS NULL)
             + (SELECT count(*) FROM "jobs"
                 WHERE "workspace_id" IN (${ws}::uuid, ${neighbour}::uuid)
                   AND "status" IN ('QUEUED', 'RUNNING') AND "run_at" <= now()) AS "pending"`;
      if (row?.pending === 0n) break;
      if (i > 2_000) throw new Error('worker did not settle');
    }
    timings.workerMs = performance.now() - started;
    expect(
      await db.job.count({ where: { workspaceId: { in: [ws, neighbour] }, status: 'DEAD' } }),
      'no delivery job may die',
    ).toBe(0);
    const failed = SHIPMENTS / FAILED_EVERY;
    const raised = await db.exception.count({ where: { workspaceId: ws } });
    expect(await db.exception.count({ where: { workspaceId: ws, type: 'DELIVERY_FAILED' } })).toBe(
      failed,
    );
    expect(raised).toBeGreaterThanOrEqual(failed);

    // 5. Action Center reads: every view's first page, repeated, plus a full walk of "all".
    const samples: Record<string, number[]> = {};
    const get = async (label: string, url: string) => {
      const s = performance.now();
      const res = await owner.get(url);
      (samples[label] ??= []).push(performance.now() - s);
      expect(res.status, res.text).toBe(200);
      return res.body as {
        data: { id: string }[];
        counts: Record<string, number>;
        page: { nextCursor: string | null };
      };
    };
    // Warm-up request (connection pool, JIT) is excluded from the samples.
    await owner.get(`${base(ws)}/exceptions?view=all`);
    for (let round = 0; round < 20; round += 1) {
      for (const view of ['all', 'mine', 'unassigned', 'breached', 'snoozed']) {
        await get(view, `${base(ws)}/exceptions?view=${view}&limit=50`);
      }
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await get(
        'walk',
        `${base(ws)}/exceptions?view=all&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      seen.push(...page.data.map((x) => x.id));
      cursor = page.page.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(raised);
    expect(new Set(seen).size).toBe(raised);

    // Tenancy at volume: neither Action Center contains the other's issues.
    const neighbourIds = new Set(
      (
        await db.exception.findMany({ where: { workspaceId: neighbour }, select: { id: true } })
      ).map((x) => x.id),
    );
    expect(neighbourIds.size).toBe(NEIGHBOUR_SHIPMENTS / FAILED_EVERY);
    expect(seen.filter((id) => neighbourIds.has(id))).toEqual([]);
    const neighbourPage = await neighbourOwner.get(
      `${base(neighbour)}/exceptions?view=all&limit=50`,
    );
    expect(neighbourPage.status).toBe(200);
    expect(neighbourPage.body.counts.all).toBe(neighbourIds.size);
    expect((neighbourPage.body.data as { id: string }[]).every((x) => neighbourIds.has(x.id))).toBe(
      true,
    );
    expect((await owner.get(`${base(neighbour)}/exceptions?view=all`)).status).toBe(404);

    const first = await get('all', `${base(ws)}/exceptions?view=all&limit=50`);
    expect(first.counts.all).toBe(raised);
    expect(first.counts.unassigned).toBe(raised);

    // 6. Query plan of the "all" view on this data (indicative; recorded in M3_REPORT).
    const plan = await db.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
      `EXPLAIN (ANALYZE, BUFFERS)
       SELECT e."id" FROM "exceptions" e
        WHERE e."workspace_id" = $1::uuid
          AND e."category"::text = ANY($2::text[])
          AND e."status" NOT IN ('RESOLVED', 'CLOSED')
          AND (e."snoozed_until" IS NULL OR e."snoozed_until" <= now())
        ORDER BY e."breached_at" IS NULL, e."severity", e."sla_due_at", e."created_at", e."id"
        LIMIT 51`,
      ws,
      ['LOGISTICS', 'DATA', 'COMMERCIAL', 'RETURNS', 'COD', 'INTEGRATION'],
    );
    const planText = plan.map((r) => r['QUERY PLAN']).join('\n');

    const all = Object.values(samples).flat();
    const report = {
      fixture: {
        orders: ORDERS,
        shipments: SHIPMENTS,
        events: SHIPMENTS * EVENTS_PER_SHIPMENT,
        exceptions: raised,
        neighbourWorkspace: {
          orders: NEIGHBOUR_ORDERS,
          shipments: NEIGHBOUR_SHIPMENTS,
          events: NEIGHBOUR_SHIPMENTS * EVENTS_PER_SHIPMENT,
          exceptions: neighbourIds.size,
        },
      },
      buildMs: Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, Math.round(v)])),
      actionCenterMs: {
        requests: all.length,
        p50: Math.round([...all].sort((a, b) => a - b)[Math.floor(all.length / 2)] ?? 0),
        p95: Math.round(p95(all)),
        max: Math.round(Math.max(...all)),
        byView: Object.fromEntries(
          Object.entries(samples).map(([k, v]) => [k, { n: v.length, p95: Math.round(p95(v)) }]),
        ),
      },
      usesActionCenterIndex: planText.includes('exceptions_action_center_idx'),
    };
    console.info(JSON.stringify({ m3Scale: report }));
    console.info(planText);
    // Vitest hides console output of passing tests; the report can also go to a file for M3_REPORT.
    if (process.env.M3_SCALE_REPORT) {
      writeFileSync(
        process.env.M3_SCALE_REPORT,
        `${JSON.stringify(report, null, 2)}

${planText}
`,
        'utf8',
      );
    }
    expect(p95(all)).toBeLessThanOrEqual(1_000);
  }, 900_000);
});
