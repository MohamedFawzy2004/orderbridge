import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { pseudonymize } from '../../src/infra/crypto.js';
import { ORIGIN, PASSWORD, makeApp, signedInUser, testDb, workerTestDb } from './harness.js';

/**
 * R-023 (M7 slice 9): the sign-in lock-out (SEC-003) and the credential rate limit (SEC-004) were
 * kept in process memory, so a restart cleared them and a second API instance did not see them.
 * Two `makeApp` instances on the same database stand in for two processes (or one restarted).
 */

const login = (app: ReturnType<typeof makeApp>['app'], email: string, password: string) =>
  request(app).post('/api/v1/auth/login').set('Origin', ORIGIN).send({ email, password });

describe('shared sign-in throttle (R-023, SEC-003)', () => {
  it('a lock started on one instance holds on another and after a restart', async () => {
    const first = makeApp();
    const user = await signedInUser(first, 'shared-lock');
    for (let i = 0; i < 5; i += 1) {
      expect((await login(first.app, user.email, 'Wrong-Password-123')).status).toBe(401);
    }
    const second = makeApp();
    const elsewhere = await login(second.app, user.email, PASSWORD);
    expect(elsewhere.status).toBe(429);
    expect(Number(elsewhere.headers['retry-after'])).toBeGreaterThan(0);
    const restarted = makeApp();
    expect((await login(restarted.app, user.email, PASSWORD)).status).toBe(429);
  });

  it('a concurrent burst over two instances runs at most the limit of password checks', async () => {
    const one = makeApp();
    const two = makeApp();
    const user = await signedInUser(one, 'burst');
    const results = await Promise.all(
      Array.from({ length: 16 }, (_, i) =>
        login(i % 2 ? one.app : two.app, user.email, 'Wrong-Password-123'),
      ),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(5);
    expect(statuses.every((s) => s === 401 || s === 429)).toBe(true);
    // Whatever the interleaving, the account ends locked: the right password is refused too.
    expect((await login(one.app, user.email, PASSWORD)).status).toBe(429);
  });

  it('a slot held by a crashed attempt is released after its lease, not kept for ever', async () => {
    const t = makeApp();
    const user = await signedInUser(t, 'crashed');
    // Five attempts reserved by a process that died before reporting back. The key is the
    // pseudonymized email, as the service computes it.
    const hashKey = pseudonymize(t.config.sessionSecret, 'email', user.email);
    const leaseEnds = new Date(t.clock.now().getTime() + 60_000);
    await testDb().$executeRaw`
      INSERT INTO "auth_throttle" ("scope", "key", "in_flight", "in_flight_until")
      VALUES ('login', ${hashKey}, 5, ${leaseEnds})
      ON CONFLICT ("scope", "key") DO UPDATE
        SET "in_flight" = 5, "in_flight_until" = ${leaseEnds}, "failures" = 0`;
    expect((await login(t.app, user.email, PASSWORD)).status).toBe(429);
    t.clock.advance(61_000);
    expect((await login(t.app, user.email, PASSWORD)).status).toBe(200);
  });

  it('a successful sign-in removes the row; wrong MFA codes use their own scope', async () => {
    const t = makeApp();
    const user = await signedInUser(t, 'cleanup');
    expect((await login(t.app, user.email, 'Wrong-Password-123')).status).toBe(401);
    const hashKey = pseudonymize(t.config.sessionSecret, 'email', user.email);
    const rows = async () =>
      (
        await testDb().$queryRaw<{ n: bigint }[]>`
          SELECT count(*) AS n FROM "auth_throttle" WHERE "scope" = 'login' AND "key" = ${hashKey}`
      )[0]?.n;
    expect(await rows()).toBe(1n);
    expect((await login(t.app, user.email, PASSWORD)).status).toBe(200);
    expect(await rows()).toBe(0n);
    const left = await testDb().$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM "auth_throttle" WHERE "scope" = 'mfa' AND "key" = ${user.userId}`;
    expect(left[0]?.n).toBe(0n);
  });
});

describe('shared credential rate limit (R-023, SEC-004)', () => {
  it('two instances and a restart share one per-IP budget', async () => {
    const namespace = `shared-${randomUUID().slice(0, 8)}`;
    const env = { RATE_LIMIT_AUTH_PER_15_MIN: '3', RATE_LIMIT_NAMESPACE: namespace };
    const one = makeApp(env);
    const two = makeApp(env);
    const email = `nobody.${randomUUID().slice(0, 6)}@example.test`;
    const statuses = [];
    for (const app of [one.app, two.app, one.app]) {
      statuses.push((await login(app, email, 'Wrong-Password-123')).status);
    }
    expect(statuses).toEqual([401, 401, 401]);
    const limited = await login(two.app, email, 'Wrong-Password-123');
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('RATE_LIMITED');
    const restarted = makeApp(env);
    expect((await login(restarted.app, email, 'Wrong-Password-123')).status).toBe(429);
    // Another namespace (another test app) is not affected.
    expect((await login(makeApp().app, email, 'Wrong-Password-123')).status).toBe(401);
  });
});

describe('throttle retention (R-023)', () => {
  it('the worker purges idle rows only', async () => {
    const idle = `idle-${randomUUID()}`;
    const locked = `locked-${randomUUID()}`;
    const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    await testDb().$executeRaw`
      INSERT INTO "auth_throttle" ("scope", "key", "failures", "last_failure_at")
      VALUES ('login', ${idle}, 2, ${old})`;
    await testDb().$executeRaw`
      INSERT INTO "auth_throttle" ("scope", "key", "locked_until", "last_failure_at")
      VALUES ('login', ${locked}, ${new Date(Date.now() + 3_600_000)}, ${old})`;
    const [row] = await workerTestDb().$queryRaw<{ n: number }[]>`
      SELECT "ob_purge_idle_throttle"() AS n`;
    expect(Number(row?.n)).toBeGreaterThanOrEqual(1);
    const left = await testDb().$queryRaw<{ key: string }[]>`
      SELECT "key" FROM "auth_throttle" WHERE "key" IN (${idle}, ${locked})`;
    expect(left.map((r) => r.key)).toEqual([locked]);
    // The worker role cannot touch the table directly.
    await expect(
      workerTestDb().$executeRaw`DELETE FROM "auth_throttle" WHERE "key" = ${locked}`,
    ).rejects.toThrow();
    await testDb().$executeRaw`DELETE FROM "auth_throttle" WHERE "key" = ${locked}`;
  });
});
