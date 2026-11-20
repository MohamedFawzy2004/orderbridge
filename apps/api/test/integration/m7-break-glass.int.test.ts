import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { base32Decode, hotp, totpStep } from '../../src/modules/identity/totp.js';
import {
  type Client,
  type TestApp,
  ORIGIN,
  PASSWORD,
  makeApp,
  signedInUser,
  testDb,
  withMigrator,
} from './harness.js';

/**
 * M7 slice 10 — the break-glass MFA reset (SEC-030, SEC-032, E-2 default) runs the committed SQL
 * file exactly as an operator would (psql variables substituted as quoted literals), as the
 * schema owner ob_migrator. Fictional data only.
 */

const db = testDb();
const SQL = readFileSync(
  resolve(import.meta.dirname, '../../../../scripts/sql/break-glass-mfa-reset.sql'),
  'utf8',
);

const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;
const runBreakGlass = (userId: string, ticket: string) =>
  withMigrator((client) =>
    client.query(
      SQL.replaceAll(":'user_id'", literal(userId)).replaceAll(":'ticket'", literal(ticket)),
    ),
  );

async function enrol(t: TestApp, c: Client) {
  const start = await c.post('/api/v1/auth/mfa/totp/enroll', { password: PASSWORD });
  const secret = start.body.data.secret as string;
  const code = hotp(base32Decode(secret), totpStep(t.clock.now()));
  const confirm = await c.post('/api/v1/auth/mfa/totp/confirm', { code });
  expect(confirm.status).toBe(200);
  c.csrf = confirm.body.data.session.csrfToken;
  t.clock.advance(30_000);
}

const login = (c: Client) =>
  c.agent
    .post('/api/v1/auth/login')
    .set('Origin', ORIGIN)
    .send({ email: c.email, password: PASSWORD });

describe('Break-glass MFA reset (SEC-030)', () => {
  let t: TestApp;
  beforeAll(() => {
    t = makeApp();
  });

  it('disables the factor, revokes codes and sessions, audits the ticket, touches no one else', async () => {
    const lost = await signedInUser(t, 'lost');
    const other = await signedInUser(t, 'other');
    await enrol(t, lost);
    await enrol(t, other);
    expect((await login(lost)).body.data.mfaRequired).toBe(true);
    expect((await lost.get('/api/v1/auth/session')).status).toBe(200);

    await runBreakGlass(lost.userId, 'OPS-2026-0042');

    // The session the user had is gone; the password alone now signs in (no factor left).
    expect((await lost.get('/api/v1/auth/session')).status).toBe(401);
    const fresh = await login(lost);
    expect(fresh.status).toBe(200);
    expect(fresh.body.data.mfaRequired).not.toBe(true);

    const factor = await db.userMfa.findUnique({ where: { userId: lost.userId } });
    expect(factor?.status).toBe('DISABLED');
    expect(
      await db.mfaRecoveryCode.count({
        where: { userId: lost.userId, usedAt: null, revokedAt: null },
      }),
    ).toBe(0);
    const audit = await db.auditEvent.findMany({
      where: { action: 'ops.break_glass_mfa_reset', targetId: lost.userId },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actorType).toBe('SYSTEM');
    expect(audit[0]?.summaryJson).toMatchObject({
      ticket: 'OPS-2026-0042',
      operator: 'ob_migrator',
    });

    // Another user's factor, codes and session are untouched.
    expect((await db.userMfa.findUnique({ where: { userId: other.userId } }))?.status).toBe(
      'ACTIVE',
    );
    expect(
      await db.mfaRecoveryCode.count({ where: { userId: other.userId, revokedAt: null } }),
    ).toBe(10);
    expect((await other.get('/api/v1/auth/session')).status).toBe(200);
  });

  it('refuses an unknown user or a missing ticket and changes nothing', async () => {
    const c = await signedInUser(t, 'keep');
    await enrol(t, c);
    await expect(runBreakGlass(randomUUID(), 'OPS-1')).rejects.toThrow(/no such user/);
    await expect(runBreakGlass(c.userId, '')).rejects.toThrow(/ticket id/);
    await expect(runBreakGlass(c.userId, "x'; DROP TABLE users; --")).rejects.toThrow(/ticket id/);
    expect((await db.userMfa.findUnique({ where: { userId: c.userId } }))?.status).toBe('ACTIVE');
    expect((await c.get('/api/v1/auth/session')).status).toBe(200);
    expect(
      await db.auditEvent.count({
        where: { action: 'ops.break_glass_mfa_reset', targetId: c.userId },
      }),
    ).toBe(0);
  });
});
