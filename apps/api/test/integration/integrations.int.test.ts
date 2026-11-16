import { describe, expect, it } from 'vitest';
import { makeApp, signedInUser, testDb, withAppRole, workspaceWithRoles } from './harness.js';
import {
  base,
  connectStore,
  deliver,
  fakeStore,
  key,
  publicIdOf,
  randomCk,
  randomCs,
  randomWebhookSecret,
  storeUrl,
  wooOrder,
} from './m6-harness.js';

/**
 * M6 store connections and the webhook receiver (FR-045, FR-046, FR-049; T-021, T-022, T-026,
 * T-027, T-031, T-032) on real PostgreSQL. The store is a fictional fake behind the network seam.
 */

async function ownerWithStore() {
  const store = fakeStore();
  const t = makeApp({}, { integrationNet: store.net });
  const owner = await signedInUser(t, 'owner');
  const workspaceId = await owner.createWorkspace();
  const connected = await connectStore(owner, workspaceId, store);
  expect(connected.res.status, connected.res.text).toBe(201);
  return {
    t,
    store,
    owner,
    workspaceId,
    ...connected,
    publicId: publicIdOf(connected.integration.webhookUrl),
  };
}

describe('connect a WooCommerce store (FR-045)', () => {
  it('tests read access, stores secrets encrypted, never returns them, audits and queues a backfill', async () => {
    const { owner, workspaceId, integration, store, webhookSecret } = await ownerWithStore();
    expect(integration).toMatchObject({
      kind: 'WOOCOMMERCE',
      status: 'ACTIVE',
      credentialsSet: { restApiKeys: true, webhookSecret: true },
      version: 1,
    });
    expect(integration.webhookUrl).toMatch(/\/api\/v1\/webhooks\/woocommerce\/[A-Za-z0-9_-]{32}$/);
    expect(integration.webhookUrl).not.toContain(workspaceId);
    const text = JSON.stringify(integration);
    for (const secret of [store.accept.consumerKey, store.accept.consumerSecret, webhookSecret]) {
      expect(text).not.toContain(secret);
    }
    // One read-only GET to the orders endpoint.
    expect(store.requests).toHaveLength(1);
    expect(store.requests[0]?.method).toBe('GET');
    expect(store.requests[0]?.path).toMatch(/^\/wp-json\/wc\/v3\/orders\?per_page=1$/);

    const db = testDb();
    const secrets = await db.integrationSecret.findMany({
      where: { integrationId: integration.id },
    });
    expect(secrets.map((s) => s.kind).sort()).toEqual([
      'CONSUMER_KEY',
      'CONSUMER_SECRET',
      'WEBHOOK_SECRET',
    ]);
    for (const row of secrets) {
      expect(row.ciphertext).toMatch(/^v1\./);
      for (const secret of [store.accept.consumerKey, store.accept.consumerSecret, webhookSecret]) {
        expect(row.ciphertext).not.toContain(secret);
      }
    }
    const audit = await db.auditEvent.findFirst({
      where: { workspaceId, action: 'integration.connected' },
    });
    expect(audit).not.toBeNull();
    expect(JSON.stringify(audit?.summaryJson)).not.toContain(store.accept.consumerSecret);
    const job = await db.job.findFirst({
      where: { type: 'integration.backfill', idempotencyKey: `backfill:${integration.id}` },
    });
    expect(job?.status).toBe('QUEUED');
    const cursor = await db.syncCursor.findUnique({
      where: { integrationId_resource: { integrationId: integration.id, resource: 'orders' } },
    });
    expect(cursor?.cursorValue).not.toBeNull();

    const list = await owner.get(`${base(workspaceId)}/integrations`);
    expect(list.status).toBe(200);
    expect(list.headers['cache-control']).toBe('no-store');
    expect(list.body.data).toHaveLength(1);
  });

  it.each([
    ['http://shop.example', 'URL_NOT_HTTPS'],
    ['https://127.0.0.1', 'URL_IP_LITERAL'],
    ['https://[::1]', 'URL_IP_LITERAL'],
    ['https://shop.example/wp-admin', 'URL_HAS_PATH'],
  ])('T-031 refuses %s (%s) without calling it or storing anything', async (url, code) => {
    const store = fakeStore();
    const t = makeApp({}, { integrationNet: store.net });
    const owner = await signedInUser(t, 'owner');
    const workspaceId = await owner.createWorkspace();
    const { res } = await connectStore(owner, workspaceId, store, { storeUrl: url });
    expect(res.status).toBe(422);
    expect(res.body.errors).toEqual([expect.objectContaining({ pointer: '/storeUrl', code })]);
    expect(store.requests).toHaveLength(0);
    expect(await testDb().integration.count({ where: { workspaceId } })).toBe(0);
  });

  it.each(['10.0.0.8', '169.254.169.254', '::ffff:127.0.0.1', 'fd12::1'])(
    'T-031 refuses a store name that resolves to %s',
    async (address) => {
      const store = fakeStore();
      store.addresses = ['93.184.215.14', address];
      const t = makeApp({}, { integrationNet: store.net });
      const owner = await signedInUser(t, 'owner');
      const workspaceId = await owner.createWorkspace();
      const { res } = await connectStore(owner, workspaceId, store);
      expect(res.status).toBe(422);
      expect(res.body.errors[0]).toMatchObject({ code: 'ADDRESS_NOT_PUBLIC' });
      expect(store.requests).toHaveLength(0);
    },
  );

  it('refuses keys the store rejects, a store that redirects, and a second copy of the same store', async () => {
    const store = fakeStore();
    const t = makeApp({}, { integrationNet: store.net });
    const owner = await signedInUser(t, 'owner');
    const workspaceId = await owner.createWorkspace();
    const rejected = await connectStore(owner, workspaceId, store, {
      consumerKey: randomCk(),
      consumerSecret: randomCs(),
    });
    expect(rejected.res.status).toBe(422);
    expect(rejected.res.body.errors[0]).toMatchObject({
      pointer: '/consumerKey',
      code: 'CREDENTIALS_REJECTED',
    });

    store.queued.push({ status: 302, headers: { location: 'http://169.254.169.254/' } });
    const redirected = await connectStore(owner, workspaceId, store);
    expect(redirected.res.status).toBe(422);
    expect(redirected.res.body.errors[0]).toMatchObject({ code: 'STORE_UNREACHABLE' });
    expect(await testDb().integration.count({ where: { workspaceId } })).toBe(0);

    const url = storeUrl();
    expect((await connectStore(owner, workspaceId, store, { storeUrl: url })).res.status).toBe(201);
    expect(
      (await connectStore(owner, workspaceId, store, { storeUrl: `${url}/` })).res.status,
    ).toBe(409);
  });

  it('answers 503 when the server has no integration key', async () => {
    const store = fakeStore();
    const t = makeApp({ INTEGRATION_ENCRYPTION_KEY: '' }, { integrationNet: store.net });
    const owner = await signedInUser(t, 'owner');
    const workspaceId = await owner.createWorkspace();
    const { res } = await connectStore(owner, workspaceId, store);
    expect(res.status).toBe(503);
    expect(res.text).toMatch(/INTEGRATION_ENCRYPTION_KEY/);
    expect(store.requests).toHaveLength(0);
  });

  it('lets operations managers read health but not manage; hides other workspaces (BOLA)', async () => {
    const store = fakeStore();
    const t = makeApp({}, { integrationNet: store.net });
    const { workspaceId, owner, members } = await workspaceWithRoles(t);
    const { integration } = await connectStore(owner, workspaceId, store);
    const ops = members.OPERATIONS_MANAGER;
    expect((await ops.get(`${base(workspaceId)}/integrations/${integration.id}`)).status).toBe(200);
    expect(
      (await ops.post(`${base(workspaceId)}/integrations/${integration.id}/sync`, {}, key()))
        .status,
    ).toBe(403);
    for (const role of ['SUPPORT_AGENT', 'FINANCE', 'VIEWER'] as const) {
      expect((await members[role].get(`${base(workspaceId)}/integrations`)).status).toBe(403);
    }

    const stranger = await signedInUser(t, 'stranger');
    const otherWorkspace = await stranger.createWorkspace();
    expect(
      (await stranger.get(`${base(otherWorkspace)}/integrations/${integration.id}`)).status,
    ).toBe(404);
    expect(
      (
        await stranger.post(
          `${base(otherWorkspace)}/integrations/${integration.id}/disable`,
          { expectedVersion: 1 },
          key(),
        )
      ).status,
    ).toBe(404);
  });
});

describe('rotation, disable and sync (FR-045, FR-047, T-032)', () => {
  it('keeps the previous webhook secret valid for the grace window only', async () => {
    const { t, owner, workspaceId, integration, webhookSecret, publicId } = await ownerWithStore();
    const next = randomWebhookSecret();
    const rotated = await owner.agent
      .put(`/api/v1/workspaces/${workspaceId}/integrations/${integration.id}/secrets`)
      .set({ Origin: 'http://localhost:5173', 'X-OB-CSRF': owner.csrf })
      .send({ expectedVersion: 1, webhookSecret: next });
    expect(rotated.status, rotated.text).toBe(200);
    expect(rotated.body.data.version).toBe(2);
    expect(rotated.body.data.previousWebhookSecretValidUntil).not.toBeNull();

    const stale = await owner.agent
      .put(`/api/v1/workspaces/${workspaceId}/integrations/${integration.id}/secrets`)
      .set({ Origin: 'http://localhost:5173', 'X-OB-CSRF': owner.csrf })
      .send({ expectedVersion: 1, webhookSecret: randomWebhookSecret() });
    expect(stale.status).toBe(409);

    const body = (id: number) => JSON.stringify(wooOrder({ id }));
    expect((await deliver(t, publicId, body(1), { secret: next })).status).toBe(200);
    expect((await deliver(t, publicId, body(2), { secret: webhookSecret })).status).toBe(200);
    t.clock.advance(25 * 3_600_000);
    expect((await deliver(t, publicId, body(3), { secret: webhookSecret })).status).toBe(401);
    expect((await deliver(t, publicId, body(4), { secret: next })).status).toBe(200);
    // Signature-verification metadata (CLAUDE.md §6): which secret accepted each delivery.
    const rows = await testDb().webhookInbox.findMany({
      where: { integrationId: integration.id, channel: 'WEBHOOK' },
      select: { resourceId: true, signatureKey: true },
    });
    expect(Object.fromEntries(rows.map((row) => [row.resourceId, row.signatureKey]))).toEqual({
      '1': 'CURRENT',
      '2': 'PREVIOUS',
      '4': 'CURRENT',
    });
  });

  it('tests new REST keys before storing them and keeps the old ones when the store refuses', async () => {
    const { owner, workspaceId, integration, store } = await ownerWithStore();
    const put = (body: object) =>
      owner.agent
        .put(`/api/v1/workspaces/${workspaceId}/integrations/${integration.id}/secrets`)
        .set({ Origin: 'http://localhost:5173', 'X-OB-CSRF': owner.csrf })
        .send(body);
    const refused = await put({
      expectedVersion: 1,
      consumerKey: randomCk(),
      consumerSecret: randomCs(),
    });
    expect(refused.status).toBe(422);
    expect(
      await testDb().integrationSecret.count({ where: { integrationId: integration.id } }),
    ).toBe(3);
    expect((await put({ expectedVersion: 1, consumerKey: randomCk() })).status).toBe(422);

    store.accept = { consumerKey: randomCk(), consumerSecret: randomCs() };
    const ok = await put({ expectedVersion: 1, ...store.accept });
    expect(ok.status, ok.text).toBe(200);
    const rows = await testDb().integrationSecret.findMany({
      where: { integrationId: integration.id },
    });
    expect(rows.filter((r) => r.rotatedAt === null)).toHaveLength(3);
    expect(
      rows
        .filter((r) => r.rotatedAt !== null)
        .map((r) => r.kind)
        .sort(),
    ).toEqual(['CONSUMER_KEY', 'CONSUMER_SECRET']);
  });

  it('disables a connection: webhooks get 404, sync is refused, disabling twice is refused', async () => {
    const { t, owner, workspaceId, integration, webhookSecret, publicId } = await ownerWithStore();
    const sync = await owner.post(
      `${base(workspaceId)}/integrations/${integration.id}/sync`,
      {},
      key(),
    );
    expect(sync.status).toBe(202);
    expect(sync.body.data.alreadyQueued).toBe(true); // the initial backfill is still queued

    const disabled = await owner.post(
      `${base(workspaceId)}/integrations/${integration.id}/disable`,
      { expectedVersion: 1 },
      key(),
    );
    expect(disabled.status, disabled.text).toBe(200);
    expect(disabled.body.data.status).toBe('DISABLED');
    expect(
      (await deliver(t, publicId, JSON.stringify(wooOrder()), { secret: webhookSecret })).status,
    ).toBe(404);
    expect(
      (await owner.post(`${base(workspaceId)}/integrations/${integration.id}/sync`, {}, key()))
        .status,
    ).toBe(409);
    expect(
      (
        await owner.post(
          `${base(workspaceId)}/integrations/${integration.id}/disable`,
          { expectedVersion: 2 },
          key(),
        )
      ).status,
    ).toBe(409);
  });
});

describe('webhook receiver (FR-046)', () => {
  it('T-021 stores the same delivery once and answers 200 every time', async () => {
    const { t, publicId, webhookSecret, integration } = await ownerWithStore();
    const body = JSON.stringify(wooOrder());
    const results = [];
    for (let i = 0; i < 3; i += 1)
      results.push(await deliver(t, publicId, body, { secret: webhookSecret }));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(results.map((r) => r.body.data.status)).toEqual(['ACCEPTED', 'DUPLICATE', 'DUPLICATE']);
    const db = testDb();
    const rows = await db.webhookInbox.findMany({ where: { integrationId: integration.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: 'RECEIVED',
      topic: 'order.updated',
      resourceId: '5001',
      channel: 'WEBHOOK',
    });
    expect(
      await db.job.count({
        where: { type: 'integration.process_inbox', idempotencyKey: `inbox:${rows[0]?.id}` },
      }),
    ).toBe(1);
  });

  it('T-022 refuses a missing or wrong signature and stores nothing', async () => {
    const { t, publicId, integration } = await ownerWithStore();
    const body = JSON.stringify(wooOrder());
    const missing = await deliver(t, publicId, body);
    const wrong = await deliver(t, publicId, body, { secret: randomWebhookSecret() });
    const garbage = await deliver(t, publicId, body, { signature: 'not-base64!' });
    for (const res of [missing, wrong, garbage]) {
      expect(res.status).toBe(401);
      expect(res.text).not.toContain('5001');
    }
    expect(await testDb().webhookInbox.count({ where: { integrationId: integration.id } })).toBe(0);
    expect(t.logs.join('')).toMatch(/webhook rejected/);
    expect(t.logs.join('')).not.toContain('Linen shirt');
  });

  it('answers 404 for an unknown or malformed public ID', async () => {
    const { t, webhookSecret } = await ownerWithStore();
    const body = JSON.stringify(wooOrder());
    expect((await deliver(t, 'A'.repeat(32), body, { secret: webhookSecret })).status).toBe(404);
    expect((await deliver(t, 'short', body, { secret: webhookSecret })).status).toBe(404);
  });

  it('T-027 refuses an oversized body, malformed JSON and a wrong content type without storing', async () => {
    const { t, publicId, webhookSecret, integration } = await ownerWithStore();
    const big = Buffer.alloc(1024 * 1024 + 1, 32);
    expect((await deliver(t, publicId, big, { secret: webhookSecret })).status).toBe(413);
    expect((await deliver(t, publicId, '{"id":', { secret: webhookSecret })).status).toBe(400);
    expect(
      (
        await deliver(t, publicId, JSON.stringify(wooOrder()), {
          secret: webhookSecret,
          contentType: 'text/plain',
        })
      ).status,
    ).toBe(415);
    expect(await testDb().webhookInbox.count({ where: { integrationId: integration.id } })).toBe(0);
  });

  it('T-032 stores a signed ping and non-order topics as IGNORED; answers an unsigned ping without storing', async () => {
    const { t, publicId, webhookSecret, integration } = await ownerWithStore();
    const form = 'application/x-www-form-urlencoded';
    const unsigned = await deliver(t, publicId, 'webhook_id=7', { contentType: form });
    expect(unsigned.status).toBe(200);
    expect(unsigned.body.data.status).toBe('IGNORED');
    expect(await testDb().webhookInbox.count({ where: { integrationId: integration.id } })).toBe(0);

    const signed = await deliver(t, publicId, 'webhook_id=7', {
      contentType: form,
      secret: webhookSecret,
    });
    expect(signed.body.data.status).toBe('IGNORED');
    const product = await deliver(t, publicId, JSON.stringify({ id: 9, name: 'Shirt' }), {
      secret: webhookSecret,
      topic: 'product.updated',
    });
    expect(product.body.data.status).toBe('IGNORED');
    const rows = await testDb().webhookInbox.findMany({
      where: { integrationId: integration.id },
      orderBy: { receivedAt: 'asc' },
    });
    expect(rows.map((r) => [r.topic, r.status, r.reason])).toEqual([
      ['webhook.ping', 'IGNORED', 'PING'],
      ['product.updated', 'IGNORED', 'TOPIC_NOT_HANDLED'],
    ]);
    expect(
      await testDb().job.count({
        where: { idempotencyKey: { in: rows.map((r) => `inbox:${r.id}`) } },
      }),
    ).toBe(0);
  });

  it('T-026 isolates tenants by integration: the same order ID in two workspaces, payload tenant ignored', async () => {
    const a = await ownerWithStore();
    const owner2 = await signedInUser(a.t, 'owner2');
    const ws2 = await owner2.createWorkspace();
    const b = await connectStore(owner2, ws2, a.store);
    expect(b.res.status, b.res.text).toBe(201);
    const publicIdB = publicIdOf(b.integration.webhookUrl);

    // The payload names the other workspace; only the path decides the tenant.
    const body = JSON.stringify(
      wooOrder({ workspace_id: ws2, meta_data: [{ key: 'workspace', value: ws2 }] }),
    );
    expect(
      (await deliver(a.t, a.publicId, body, { secret: a.webhookSecret })).body.data.status,
    ).toBe('ACCEPTED');
    expect(
      (await deliver(a.t, publicIdB, body, { secret: b.webhookSecret })).body.data.status,
    ).toBe('ACCEPTED');
    // A's secret does not open B's endpoint.
    expect((await deliver(a.t, publicIdB, body, { secret: a.webhookSecret })).status).toBe(401);

    const db = testDb();
    const rowA = await db.webhookInbox.findMany({ where: { integrationId: a.integration.id } });
    const rowB = await db.webhookInbox.findMany({ where: { integrationId: b.integration.id } });
    expect(rowA.map((r) => r.workspaceId)).toEqual([a.workspaceId]);
    expect(rowB.map((r) => r.workspaceId)).toEqual([ws2]);
    expect(rowA[0]?.dedupKey).toBe(rowB[0]?.dedupKey);
  });

  it('keeps inbox facts immutable and secrets undeletable for the application role', async () => {
    const { t, publicId, webhookSecret, integration } = await ownerWithStore();
    await deliver(t, publicId, JSON.stringify(wooOrder()), { secret: webhookSecret });
    await withAppRole(async (client) => {
      await expect(
        client.query(
          `UPDATE webhook_inbox SET payload_sha256 = repeat('0', 64) WHERE integration_id = $1`,
          [integration.id],
        ),
      ).rejects.toThrow();
      await expect(
        client.query(
          `UPDATE webhook_inbox SET signature_key = 'PREVIOUS' WHERE integration_id = $1`,
          [integration.id],
        ),
      ).rejects.toThrow('inbox facts are immutable');
      await expect(
        client.query(`DELETE FROM webhook_inbox WHERE integration_id = $1`, [integration.id]),
      ).rejects.toThrow();
      await expect(
        client.query(`DELETE FROM integration_secrets WHERE integration_id = $1`, [integration.id]),
      ).rejects.toThrow();
      await expect(
        client.query(
          `UPDATE integration_secrets SET ciphertext = 'v1.a.b.c' WHERE integration_id = $1`,
          [integration.id],
        ),
      ).rejects.toThrow();
    });
  });

  it('lists inbox entries without payloads, newest first, with a signed cursor', async () => {
    const { t, owner, workspaceId, publicId, webhookSecret, integration } = await ownerWithStore();
    for (const id of [11, 12, 13]) {
      t.clock.advance(1000);
      await deliver(t, publicId, JSON.stringify(wooOrder({ id })), { secret: webhookSecret });
    }
    const path = `${base(workspaceId)}/integrations/${integration.id}/inbox`;
    const first = await owner.get(`${path}?limit=2`);
    expect(first.status).toBe(200);
    expect(first.body.data.map((r: { resourceId: string }) => r.resourceId)).toEqual(['13', '12']);
    expect(JSON.stringify(first.body)).not.toContain('Linen shirt');
    expect(first.body.page.hasMore).toBe(true);
    const second = await owner.get(
      `${path}?limit=2&cursor=${encodeURIComponent(first.body.page.nextCursor)}`,
    );
    expect(second.body.data.map((r: { resourceId: string }) => r.resourceId)).toEqual(['11']);
    expect((await owner.get(`${path}?cursor=forged.cursor`)).status).toBe(400);
  });
});
