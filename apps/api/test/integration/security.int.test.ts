import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  ORIGIN,
  PASSWORD,
  makeApp,
  signedInUser,
  testDb,
  tokenFromLink,
  uniqueEmail,
  withAppRole,
  withMigrator,
  workspaceWithRoles,
} from './harness.js';
import { CreateWorkspaceRequestSchema } from '@orderbridge/contracts';
import { IN_FLIGHT_LEASE_MS, claimIdempotencyKey } from '../../src/http/idempotency.js';
import { MemoryMailer, type MailMessage } from '../../src/infra/mailer.js';

describe('CSRF and Origin (T-043, SEC-006)', () => {
  it('blocks a state change without the CSRF header, with a wrong one, or from another Origin', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'csrf');
    const noToken = await c.agent.post('/api/v1/auth/logout').set('Origin', ORIGIN);
    const wrongToken = await c.agent
      .post('/api/v1/auth/logout')
      .set({ Origin: ORIGIN, 'X-OB-CSRF': 'x'.repeat(43) });
    const evilOrigin = await c.agent
      .post('/api/v1/auth/logout')
      .set({ Origin: 'https://evil.example', 'X-OB-CSRF': c.csrf });
    const noOrigin = await c.agent.post('/api/v1/auth/logout').set({ 'X-OB-CSRF': c.csrf });
    for (const res of [noToken, wrongToken, evilOrigin, noOrigin]) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CSRF_FAILED');
    }
    // Still signed in: none of the blocked requests had an effect.
    expect((await c.get('/api/v1/auth/session')).status).toBe(200);
  });

  it('requires the CSRF token on invitation preview and accept (session routes, D-01)', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'owner');
    const ws = await owner.createWorkspace();
    const invitee = await signedInUser(t, 'invitee');
    const invite = await owner.post(
      `/api/v1/workspaces/${ws}/invitations`,
      { email: invitee.email, role: 'VIEWER' },
      { 'Idempotency-Key': randomUUID() },
    );
    expect(invite.status).toBe(201);
    const token = tokenFromLink(t.mailer.lastTo(invitee.email, 'invitation')?.link);
    for (const path of ['/api/v1/invitations/preview', '/api/v1/invitations/accept']) {
      const res = await invitee.agent.post(path).set('Origin', ORIGIN).send({ token });
      expect(res.status, path).toBe(403);
      expect(res.body.code, path).toBe('CSRF_FAILED');
    }
    // The blocked accept had no effect; with the token it works.
    expect((await invitee.get(`/api/v1/workspaces/${ws}`)).status).toBe(404);
    expect((await invitee.post('/api/v1/invitations/accept', { token })).status).toBe(200);
  });

  it('blocks a login from a foreign Origin (login CSRF)', async () => {
    const t = makeApp();
    const res = await request(t.app)
      .post('/api/v1/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: uniqueEmail(), password: PASSWORD });
    expect(res.status).toBe(403);
  });
});

describe('bad payloads are safe and observable (T-043)', () => {
  it('rejects unknown fields (mass assignment)', async () => {
    const t = makeApp();
    const res = await request(t.app).post('/api/v1/auth/register').set('Origin', ORIGIN).send({
      email: uniqueEmail(),
      password: PASSWORD,
      displayName: 'X',
      role: 'OWNER',
      emailVerifiedAt: '2026-01-01',
    });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('UNKNOWN_FIELD');
    expect(res.body.errors.map((e: { pointer: string }) => e.pointer).sort()).toEqual([
      '/emailVerifiedAt',
      '/role',
    ]);
  });

  it('returns field pointers for invalid values', async () => {
    const t = makeApp();
    const res = await request(t.app)
      .post('/api/v1/auth/register')
      .set('Origin', ORIGIN)
      .send({ email: 'not-an-email', password: 'short', displayName: '' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    const pointers = res.body.errors.map((e: { pointer: string }) => e.pointer);
    expect(pointers).toEqual(expect.arrayContaining(['/email', '/password']));
  });

  it('maps malformed JSON, oversize bodies and wrong media types to problem responses', async () => {
    const t = makeApp();
    const malformed = await request(t.app)
      .post('/api/v1/auth/login')
      .set({ Origin: ORIGIN, 'Content-Type': 'application/json' })
      .send('{"email":');
    expect(malformed.status).toBe(400);
    expect(malformed.body.code).toBe('MALFORMED_REQUEST');
    const big = await request(t.app)
      .post('/api/v1/auth/login')
      .set({ Origin: ORIGIN, 'Content-Type': 'application/json' })
      .send(JSON.stringify({ email: 'a@example.test', password: 'x'.repeat(300 * 1024) }));
    expect(big.status).toBe(413);
    const text = await request(t.app)
      .post('/api/v1/auth/login')
      .set({ Origin: ORIGIN, 'Content-Type': 'text/plain' })
      .send('email=a');
    expect(text.status).toBe(415);
    for (const res of [malformed, big, text]) {
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(res.body.instance).toMatch(/^urn:request:/);
      expect(JSON.stringify(res.body)).not.toMatch(/at .*\.(ts|js):\d+/); // no stack traces
    }
  });

  it('returns 404 problem JSON for unknown API paths', async () => {
    const t = makeApp();
    const res = await request(t.app).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/problem\+json/);
  });

  it('rate-limits the auth endpoints (SEC-012)', async () => {
    const t = makeApp({ RATE_LIMIT_AUTH_PER_15_MIN: '3' });
    const send = () =>
      request(t.app)
        .post('/api/v1/auth/password-reset/request')
        .set('Origin', ORIGIN)
        .send({ email: uniqueEmail() });
    for (let i = 0; i < 3; i += 1) expect((await send()).status).toBe(202);
    const limited = await send();
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('rate-limits every API request per IP address (SEC-004)', async () => {
    // The E2E server raises this limit because the whole browser suite shares 127.0.0.1; this test
    // keeps the limit itself covered.
    const t = makeApp({ RATE_LIMIT_GLOBAL_PER_MINUTE: '5' });
    for (let i = 0; i < 5; i += 1)
      expect((await request(t.app).get('/api/v1/nope')).status).toBe(404);
    const limited = await request(t.app).get('/api/v1/auth/session');
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('idempotency (T-039)', () => {
  it('replays the first result for the same key and body, and creates one workspace', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'idem');
    const key = randomUUID();
    const first = await c.post(
      '/api/v1/workspaces',
      { name: 'Once (fictional)' },
      { 'Idempotency-Key': key },
    );
    const second = await c.post(
      '/api/v1/workspaces',
      { name: 'Once (fictional)' },
      { 'Idempotency-Key': key },
    );
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body).toEqual(first.body);
    const memberships = (await c.get('/api/v1/auth/session')).body.data.memberships;
    expect(memberships).toHaveLength(1);
  });

  it('rejects a reused key with a different body, and a missing key', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'idem2');
    const key = randomUUID();
    await c.post('/api/v1/workspaces', { name: 'First (fictional)' }, { 'Idempotency-Key': key });
    const reused = await c.post(
      '/api/v1/workspaces',
      { name: 'Second (fictional)' },
      { 'Idempotency-Key': key },
    );
    expect(reused.status).toBe(422);
    expect(reused.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    const missing = await c.post('/api/v1/workspaces', { name: 'Third (fictional)' });
    expect(missing.status).toBe(422);
    expect(missing.body.errors[0].pointer).toBe('/headers/idempotency-key');
  });

  it('commits the stored response with the change: a retry after a later failure replays it', async () => {
    // The invitation commits, then the email fails (500). The stored response committed with it,
    // so the retry replays the 201 instead of inviting again.
    class FailingInviteMailer extends MemoryMailer {
      override async send(message: MailMessage) {
        if (message.kind === 'invitation') throw new Error('mail provider unavailable');
        await super.send(message);
      }
    }
    const t = makeApp({}, { mailer: new FailingInviteMailer() });
    const owner = await signedInUser(t, 'idem-owner');
    const workspaceId = await owner.createWorkspace();
    const key = randomUUID();
    const body = { email: uniqueEmail('invitee'), role: 'VIEWER' };
    const path = `/api/v1/workspaces/${workspaceId}/invitations`;
    const first = await owner.post(path, body, { 'Idempotency-Key': key });
    expect(first.status).toBe(500);
    const retry = await owner.post(path, body, { 'Idempotency-Key': key });
    expect(retry.status).toBe(201);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(await testDb().invitation.count({ where: { workspaceId } })).toBe(1);
  });

  it('refuses a key while its request may still run, and frees it once the lease runs out', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'idem-lease');
    const key = randomUUID();
    const body = { name: 'Leased (fictional)' };
    // A request that claimed the key and then died before committing anything.
    await claimIdempotencyKey(testDb(), {
      rawKey: key,
      scopeId: c.userId,
      userId: c.userId,
      method: 'post',
      path: '/workspaces',
      body: CreateWorkspaceRequestSchema.parse(body),
      status: 201,
      now: t.clock.now(),
    });
    const send = () => c.post('/api/v1/workspaces', body, { 'Idempotency-Key': key });
    const early = await send();
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('DUPLICATE');
    t.clock.advance(IN_FLIGHT_LEASE_MS + 1000);
    const late = await send();
    expect(late.status).toBe(201);
    const replay = await send();
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(late.body);
  });

  it('rolls the change back if another request took the key over', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'idem-takeover');
    const db = testDb();
    const key = randomUUID();
    const claim = await claimIdempotencyKey(db, {
      rawKey: key,
      scopeId: c.userId,
      userId: c.userId,
      method: 'post',
      path: '/workspaces',
      body: {},
      status: 201,
      now: new Date(),
    });
    // Simulate a takeover after the lease: the claim now belongs to another request.
    await db.idempotencyKey.updateMany({
      where: { key },
      data: { createdAt: new Date(Date.now() + 1000) },
    });
    const name = `Rolled back ${randomUUID().slice(0, 8)}`;
    await expect(
      db.$transaction(async (tx) => {
        await tx.workspace.create({ data: { name, timezone: 'Africa/Cairo' } });
        await claim.recorder?.record(tx, { data: 'ignored' });
      }),
    ).rejects.toMatchObject({ code: 'DUPLICATE' });
    expect(await db.workspace.count({ where: { name } })).toBe(0);
  });
});

describe('logs never contain secrets (T-040, SEC-019)', () => {
  it('keeps passwords, tokens, cookies and emails out of the log stream', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'logs');
    await c.post('/api/v1/auth/password-reset/request', { email: c.email });
    await c.agent
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: c.email, password: 'Wrong-Password-123' });
    await c.agent.post('/api/v1/auth/login').set('Origin', ORIGIN).send('{"broken":');
    await t.settle();
    const all = t.logs.join('\n');
    expect(t.logs.length).toBeGreaterThan(3);
    const resetLink = t.mailer.lastTo(c.email, 'password_reset')?.link ?? '';
    for (const secret of [
      PASSWORD,
      'Wrong-Password-123',
      c.csrf,
      c.email,
      resetLink.split('#token=')[1] ?? 'unused',
    ]) {
      expect(all).not.toContain(secret);
    }
    expect(all).not.toMatch(/ob_session=/);
    // Every request line carries a request id and the route pattern, not raw ids.
    const lines = t.logs
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => l.msg === 'request');
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line.requestId).toEqual(expect.any(String));
  });
});

describe('audit log (T-041, SEC-021)', () => {
  it('the runtime role cannot update or delete audit events', async () => {
    const t = makeApp();
    await signedInUser(t, 'audit');
    await expect(
      withAppRole((db) => db.query("UPDATE audit_events SET action = 'x'")),
    ).rejects.toThrow(/permission denied/);
    await expect(withAppRole((db) => db.query('DELETE FROM audit_events'))).rejects.toThrow(
      /permission denied/,
    );
  });

  it('even the migration role is stopped by the append-only trigger', async () => {
    await expect(
      withMigrator((db) => db.query("UPDATE audit_events SET action = 'x' WHERE true")),
    ).rejects.toThrow(/append-only|AUDIT/i);
  });

  it('scopes the audit list by role and pages with a signed cursor', async () => {
    const t = makeApp();
    const { workspaceId, members } = await workspaceWithRoles(t);
    const owner = await members.OWNER.get(`/api/v1/workspaces/${workspaceId}/audit-events?limit=2`);
    expect(owner.status).toBe(200);
    expect(owner.body.data).toHaveLength(2);
    const cursor = owner.body.page.nextCursor as string;
    expect(cursor).toBeTruthy();
    const next = await members.OWNER.get(
      `/api/v1/workspaces/${workspaceId}/audit-events?limit=2&cursor=${encodeURIComponent(cursor)}`,
    );
    expect(next.status).toBe(200);
    expect(next.body.data[0].id).not.toBe(owner.body.data[0].id);
    const mismatch = await members.OWNER.get(
      `/api/v1/workspaces/${workspaceId}/audit-events?limit=2&action=auth.login_succeeded&cursor=${encodeURIComponent(cursor)}`,
    );
    expect(mismatch.status).toBe(400);
    const forged = await members.OWNER.get(
      `/api/v1/workspaces/${workspaceId}/audit-events?cursor=${'A'.repeat(40)}`,
    );
    expect(forged.status).toBe(400);
    expect(
      (await members.VIEWER.get(`/api/v1/workspaces/${workspaceId}/audit-events`)).status,
    ).toBe(403);
    const support = await members.SUPPORT_AGENT.get(
      `/api/v1/workspaces/${workspaceId}/audit-events`,
    );
    expect(support.status).toBe(200);
    expect(
      support.body.data.every(
        (e: { actorUserId: string | null }) => e.actorUserId === members.SUPPORT_AGENT.userId,
      ),
    ).toBe(true);
    const finance = await members.FINANCE.get(`/api/v1/workspaces/${workspaceId}/audit-events`);
    expect(finance.body.data.every((e: { category: string }) => e.category === 'financial')).toBe(
      true,
    );
  });
});

describe('health and headers', () => {
  it('reports live and ready, with security headers', async () => {
    const t = makeApp();
    const live = await request(t.app).get('/health/live');
    const ready = await request(t.app).get('/health/ready');
    expect(live.status).toBe(200);
    expect(ready.status).toBe(200);
    expect(ready.headers['content-security-policy']).toMatch(/default-src 'self'/);
    expect(ready.headers['content-security-policy']).toMatch(/frame-ancestors 'none'/);
    expect(ready.headers['x-content-type-options']).toBe('nosniff');
    expect(ready.headers['referrer-policy']).toBe('same-origin'); // SEC-013
    expect(ready.headers['x-powered-by']).toBeUndefined();
    expect(ready.headers['x-request-id']).toEqual(expect.any(String));
  });
});
