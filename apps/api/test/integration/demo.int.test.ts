import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildRoutes } from '../../src/app.js';
import { createDb } from '../../src/infra/db.js';
import {
  DEMO_BLOCKED_ROUTES,
  DemoGuardError,
  assertDemoDatabase,
  demoIntegrationNet,
} from '../../src/modules/demo/index.js';
import { manualOrderBody } from '../fixtures/orders.js';
import { Client, ORIGIN, makeApp, testDb, workspaceWithRoles } from './harness.js';
import { fakeStore, randomWebhookSecret, storeUrl } from './m6-harness.js';

/**
 * T-072 (FR-053, SEC-028, US-047; restrictions DR-058): the demo refuses account, team, storefront
 * and erasure actions before anything runs, keeps operational work available, tells the web app it
 * is the demo, never calls a store, and refuses to start next to non-demo workspaces.
 */

const DEMO = { DEMO_MODE: 'true' };
const apiRoot = resolve(import.meta.dirname, '../..');

/** Users and a workspace made the normal way (the demo refuses sign-up), then signed in on `app`. */
async function demoSetup(options: Parameters<typeof makeApp>[1] = {}) {
  const normal = makeApp();
  const { workspaceId: ws, owner, members } = await workspaceWithRoles(normal);
  const demo = makeApp(DEMO, options);
  const signIn = async (email: string) => {
    const client = new Client(demo, email);
    await client.login();
    return client;
  };
  return {
    ws,
    demo,
    owner: await signIn(owner.email),
    finance: await signIn(members.FINANCE.email),
    ops: await signIn(members.OPERATIONS_MANAGER.email),
  };
}

const pathFor = (path: string, ws: string) =>
  `/api/v1${path.replace(':workspaceId', ws).replace(/:[A-Za-z]+/g, () => randomUUID())}`;

function send(client: Client, key: string, ws: string) {
  const [method = '', path = ''] = key.split(' ');
  const url = pathFor(path, ws);
  const headers = {
    Origin: ORIGIN,
    'X-OB-CSRF': client.csrf,
    'Idempotency-Key': randomUUID(),
  };
  if (method === 'DELETE') return client.agent.delete(url).set(headers);
  const verb = method.toLowerCase() as 'post' | 'put' | 'patch';
  return client.agent[verb](url).set(headers).send({});
}

async function snapshot(ws: string, ownerId: string) {
  const db = testDb();
  return {
    memberships: await db.membership.count({ where: { userId: ownerId } }),
    members: await db.membership.findMany({
      where: { workspaceId: ws },
      select: { id: true, role: true, status: true, version: true },
      orderBy: { id: 'asc' },
    }),
    invitations: await db.invitation.count({ where: { workspaceId: ws } }),
    sessions: await db.session.count({ where: { userId: ownerId, revokedAt: null } }),
    integrations: await db.integration.count({ where: { workspaceId: ws } }),
    audit: await db.auditEvent.count({ where: { workspaceId: ws } }),
    workspace: await db.workspace.findUniqueOrThrow({ where: { id: ws } }),
  };
}

describe('demo mode (T-072, FR-053, SEC-028, DR-058)', () => {
  it('every listed restriction names a real route', () => {
    const t = makeApp(DEMO);
    const { routes } = buildRoutes({
      config: t.config,
      db: testDb(),
      logger: undefined as never,
      mailer: t.mailer,
      background: t.background,
      now: () => new Date(),
    });
    const keys = new Set(routes.map((route) => `${route.method.toUpperCase()} ${route.path}`));
    const unknown = DEMO_BLOCKED_ROUTES.filter((key) => !keys.has(key));
    expect(unknown).toEqual([]);
    expect(new Set(DEMO_BLOCKED_ROUTES).size).toBe(DEMO_BLOCKED_ROUTES.length);
  });

  it('refuses each restricted action with DEMO_RESTRICTED and changes nothing', async () => {
    const store = fakeStore();
    const { ws, demo, owner } = await demoSetup({ integrationNet: store.net });
    const before = await snapshot(ws, owner.userId);
    for (const key of DEMO_BLOCKED_ROUTES) {
      const res = await send(owner, key, ws);
      expect(res.status, `${key}: ${res.text}`).toBe(403);
      expect(res.body.code, key).toBe('DEMO_RESTRICTED');
    }
    // A full connect body, as a visitor would send it: refused before any lookup or request.
    const connect = await owner.post(
      `/api/v1/workspaces/${ws}/integrations/woocommerce`,
      {
        name: 'Fictional Linen Shop',
        storeUrl: storeUrl(),
        consumerKey: store.accept.consumerKey,
        consumerSecret: store.accept.consumerSecret,
        webhookSecret: randomWebhookSecret(),
      },
      { 'Idempotency-Key': randomUUID() },
    );
    expect(connect.body.code).toBe('DEMO_RESTRICTED');
    await demo.settle();
    expect(await snapshot(ws, owner.userId)).toEqual(before);
    expect(demo.mailer.sent).toEqual([]);
    expect(store.requests).toEqual([]);

    // Signed out, the account routes are refused the same way.
    const visitor = new Client(demo, `visitor-${randomUUID()}@example.test`);
    const register = await visitor.agent
      .post('/api/v1/auth/register')
      .set('Origin', ORIGIN)
      .send({ email: visitor.email, password: randomUUID(), displayName: 'Visitor' });
    expect(register.status).toBe(403);
    expect(register.body.code).toBe('DEMO_RESTRICTED');
    expect(await testDb().user.count({ where: { email: visitor.email } })).toBe(0);
  });

  it('keeps operational work available to the shared role accounts', async () => {
    const { ws, owner, finance, ops } = await demoSetup();
    const created = await owner.post(`/api/v1/workspaces/${ws}/orders`, manualOrderBody(), {
      'Idempotency-Key': randomUUID(),
    });
    expect(created.status, created.text).toBe(201);
    const confirmed = await ops.post(
      `/api/v1/workspaces/${ws}/orders/${created.body.data.id}/transitions`,
      { to: 'CONFIRMED', expectedVersion: created.body.data.version },
      { 'Idempotency-Key': randomUUID() },
    );
    expect(confirmed.status, confirmed.text).toBe(200);
    expect((await finance.get(`/api/v1/workspaces/${ws}/cod/statements`)).status).toBe(200);
    expect((await owner.get(`/api/v1/workspaces/${ws}/members`)).status).toBe(200);
  });

  it('tells the web app whether this server is the demo, without signing in', async () => {
    const demo = await request(makeApp(DEMO).app).get('/api/v1/meta');
    expect(demo.status).toBe(200);
    expect(demo.body).toEqual({ data: { demoMode: true } });
    const normal = await request(makeApp().app).get('/api/v1/meta');
    expect(normal.body).toEqual({ data: { demoMode: false } });
    // Outside demo mode the restricted routes work as before.
    expect((await request(makeApp().app).post('/api/v1/workspaces')).body.code).not.toBe(
      'DEMO_RESTRICTED',
    );
  });

  it('the demo network refuses every lookup and request', async () => {
    await expect(demoIntegrationNet.resolve('store.example')).rejects.toThrow(/switched off/);
    await expect(
      demoIntegrationNet.transport(undefined as never, undefined as never),
    ).rejects.toThrow(/switched off/);
  });
});

describe('demo start-up guard (SEC-028)', () => {
  it('refuses a database that holds a non-demo workspace, and accepts one that does not', async () => {
    const t = makeApp();
    await workspaceWithRoles(t); // at least one non-demo workspace exists
    await expect(assertDemoDatabase(testDb())).rejects.toBeInstanceOf(DemoGuardError);

    // Same check inside a migrator transaction where every workspace is a demo one, rolled back.
    const migrator = createDb(process.env.TEST_MIGRATOR_DATABASE_URL ?? '');
    const rollback = new Error('rollback');
    try {
      await expect(
        migrator.$transaction(async (tx) => {
          await tx.$executeRaw`UPDATE "workspaces" SET "is_demo" = true WHERE "is_demo" = false`;
          await assertDemoDatabase(tx);
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    } finally {
      await migrator.$disconnect();
    }
  });

  it.each([['src/server.ts'], ['src/worker.ts']])(
    'the real %s exits before serving when demo mode meets non-demo workspaces',
    (entry) => {
      const result = spawnSync(
        process.execPath,
        [resolve(apiRoot, '../../node_modules/tsx/dist/cli.mjs'), entry],
        {
          cwd: apiRoot,
          encoding: 'utf8',
          timeout: 60_000,
          env: {
            PATH: process.env.PATH ?? '',
            SYSTEMROOT: process.env.SYSTEMROOT ?? '',
            APP_ENV: 'test',
            DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
            SESSION_SECRET: randomBytes(48).toString('base64url'),
            APP_ORIGINS: ORIGIN,
            PUBLIC_APP_URL: ORIGIN,
            COOKIE_SECURE: 'false',
            MAIL_TRANSPORT: 'memory',
            LOG_LEVEL: 'info',
            PORT: '39871', // never opened: the guard stops the process first
            DEMO_MODE: 'true',
          },
        },
      );
      const output = `${result.stdout}${result.stderr}`;
      expect(result.status, output).toBe(1);
      expect(output).toMatch(/DEMO_MODE refused: this database has \d+ workspace\(s\)/);
      expect(output).not.toContain('api listening');
      expect(output).not.toContain('worker started');
      expect(output).not.toMatch(/postgres(ql)?:\/\//i);
    },
  );
});
