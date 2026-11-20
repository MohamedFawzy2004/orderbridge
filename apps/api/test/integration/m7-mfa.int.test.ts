import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../../src/modules/identity/passwords.js';
import { base32Decode, hotp, totpStep } from '../../src/modules/identity/totp.js';
import {
  Client,
  type TestApp,
  ORIGIN,
  PASSWORD,
  makeApp,
  membershipIdOf,
  signedInUser,
  testDb,
  withAppRole,
  workspaceWithRoles,
} from './harness.js';
import { fakeStore, randomCk, randomCs, randomWebhookSecret, storeUrl } from './m6-harness.js';

/**
 * M7 slice 4 — TOTP MFA (FR-010, SEC-032, M7 D-2): enrolment, sign-in challenge, replay refusal,
 * recovery codes, brute-force throttle, disable, session rotation, audit, and the T-044 step-up
 * matrix (401 MFA_REQUIRED when the policy is on; allowed after verification). Fictional data only.
 */

const db = testDb();

function codeFor(t: TestApp, secret: string, offsetSteps = 0): string {
  return hotp(base32Decode(secret), totpStep(t.clock.now()) + offsetSteps);
}

async function auditActions(userId: string): Promise<string[]> {
  const res = await withAppRole((client) =>
    client.query(
      'SELECT action FROM audit_events WHERE actor_user_id = $1 ORDER BY occurred_at, id',
      [userId],
    ),
  );
  return res.rows.map((row: { action: string }) => row.action);
}

/** Enrols the client's account and moves the clock to the next step (the code used is spent). */
async function enrol(t: TestApp, c: Client) {
  const start = await c.post('/api/v1/auth/mfa/totp/enroll', { password: PASSWORD });
  expect(start.status).toBe(200);
  const secret = start.body.data.secret as string;
  const confirm = await c.post('/api/v1/auth/mfa/totp/confirm', { code: codeFor(t, secret) });
  expect(confirm.status).toBe(200);
  c.csrf = confirm.body.data.session.csrfToken;
  t.clock.advance(30_000);
  return { secret, recoveryCodes: confirm.body.data.recoveryCodes as string[] };
}

async function passwordStep(c: Client) {
  return c.agent
    .post('/api/v1/auth/login')
    .set('Origin', ORIGIN)
    .send({ email: c.email, password: PASSWORD });
}

async function challenge(c: Client, body: object) {
  return c.agent.post('/api/v1/auth/mfa/challenge').set('Origin', ORIGIN).send(body);
}

describe('MFA enrolment (FR-010)', () => {
  let t: TestApp;
  beforeAll(() => {
    t = makeApp();
  });

  it('re-checks the password, then activates only after a valid code', async () => {
    const c = await signedInUser(t, 'enrol');
    const wrong = await c.post('/api/v1/auth/mfa/totp/enroll', { password: 'not-the-password' });
    expect(wrong.status).toBe(422);
    expect(wrong.body.errors[0]).toMatchObject({
      pointer: '/password',
      code: 'PASSWORD_INCORRECT',
    });

    const start = await c.post('/api/v1/auth/mfa/totp/enroll', { password: PASSWORD });
    expect(start.status).toBe(200);
    expect(start.headers['cache-control']).toBe('no-store');
    const { secret, otpauthUri, issuer, accountName } = start.body.data;
    expect(secret).toMatch(/^[A-Z2-7]{32}$/); // 20 bytes
    expect(issuer).toBe('OrderBridge');
    expect(accountName).toBe(c.email);
    expect(new URL(otpauthUri).searchParams.get('secret')).toBe(secret);

    // Pending: not enrolled yet, and the sealed secret is not the clear key.
    expect((await c.get('/api/v1/auth/mfa')).body.data.enrolled).toBe(false);
    const row = await db.userMfa.findUniqueOrThrow({ where: { userId: c.userId } });
    expect(row.status).toBe('PENDING');
    expect(row.secretCiphertext).not.toContain(secret);
    expect(row.secretCiphertext).toMatch(/^v1\./);

    const bad = await c.post('/api/v1/auth/mfa/totp/confirm', {
      code: codeFor(t, secret) === '000000' ? '111111' : '000000',
    });
    expect(bad.status).toBe(422);
    expect(bad.body.errors[0].code).toBe('MFA_CODE_INVALID');

    const confirm = await c.post('/api/v1/auth/mfa/totp/confirm', { code: codeFor(t, secret) });
    expect(confirm.status).toBe(200);
    const codes = confirm.body.data.recoveryCodes as string[];
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
    expect(confirm.body.data.session.mfa.enrolled).toBe(true);
    expect(confirm.body.data.session.mfa.verifiedUntil).not.toBeNull();
    // The session was rotated: the old CSRF token belongs to a revoked session.
    c.csrf = confirm.body.data.session.csrfToken;

    // Recovery codes are stored as keyed hashes only.
    const stored = await db.mfaRecoveryCode.findMany({ where: { userId: c.userId } });
    expect(stored).toHaveLength(10);
    for (const code of codes) {
      expect(stored.some((s) => s.codeHash.includes(code.replace('-', '')))).toBe(false);
    }

    const again = await c.post('/api/v1/auth/mfa/totp/enroll', { password: PASSWORD });
    expect(again.status).toBe(409);
  });

  it('rotates every session of the user on enrolment', async () => {
    const c = await signedInUser(t, 'rotate');
    const other = await signedInUser(t, 'other');
    // A second browser of the same user.
    const second = new Client(t, c.email);
    await second.login();
    const oldCsrf = c.csrf;

    const { secret } = await enrol(t, c);
    expect(secret).toBeTruthy();
    expect(c.csrf).not.toBe(oldCsrf);
    expect((await second.get('/api/v1/auth/session')).status).toBe(401);
    expect((await c.get('/api/v1/auth/session')).status).toBe(200);
    // Another user's sessions are untouched.
    expect((await other.get('/api/v1/auth/session')).status).toBe(200);

    expect(await auditActions(c.userId)).toEqual(
      expect.arrayContaining(['auth.mfa_enrolment_started', 'auth.mfa_enabled']),
    );
  });

  it('refuses to enrol when the server has no encryption key (503)', async () => {
    const noKey = makeApp({ INTEGRATION_ENCRYPTION_KEY: '' });
    const c = await signedInUser(noKey, 'nokey');
    const res = await c.post('/api/v1/auth/mfa/totp/enroll', { password: PASSWORD });
    expect(res.status).toBe(503);
    expect(await db.userMfa.findUnique({ where: { userId: c.userId } })).toBeNull();
  });
});

describe('Sign-in with MFA', () => {
  let t: TestApp;
  beforeAll(() => {
    t = makeApp();
  });

  it('the password alone gives a challenge, not a session', async () => {
    const c = await signedInUser(t, 'signin');
    const { secret } = await enrol(t, c);
    await c.post('/api/v1/auth/logout');

    const first = await passwordStep(c);
    expect(first.status).toBe(200);
    expect(first.body.data.mfaRequired).toBe(true);
    expect(first.body.data.csrfToken).toBeUndefined();
    expect(String(first.headers['set-cookie'] ?? '')).not.toContain('ob_session=');
    expect((await c.get('/api/v1/auth/session')).status).toBe(401);

    const token = first.body.data.challengeToken as string;
    const code = codeFor(t, secret);
    const done = await challenge(c, { challengeToken: token, code });
    expect(done.status).toBe(200);
    expect(done.headers['cache-control']).toBe('no-store');
    expect(done.body.data.mfa).toMatchObject({ enrolled: true });
    expect(done.body.data.mfa.verifiedUntil).not.toBeNull();
    expect((await c.get('/api/v1/auth/session')).status).toBe(200);

    // Replay: the same code (same step) is refused, even with a fresh challenge.
    const replayChallenge = (await passwordStep(c)).body.data.challengeToken as string;
    const replay = await challenge(c, { challengeToken: replayChallenge, code });
    expect(replay.status).toBe(422);
    expect(replay.body.errors[0].code).toBe('MFA_CODE_INVALID');
    // An older step than the last one used is refused as well.
    const older = await challenge(c, {
      challengeToken: replayChallenge,
      code: codeFor(t, secret, -1),
    });
    expect(older.status).toBe(422);

    t.clock.advance(30_000);
    const next = await challenge(c, { challengeToken: replayChallenge, code: codeFor(t, secret) });
    expect(next.status).toBe(200);

    const actions = await auditActions(c.userId);
    expect(actions.filter((a) => a === 'auth.mfa_failed').length).toBeGreaterThanOrEqual(2);
  });

  it('two concurrent uses of one code: exactly one session', async () => {
    const c = await signedInUser(t, 'race');
    const { secret } = await enrol(t, c);
    const tokens = await Promise.all([passwordStep(c), passwordStep(c)]);
    const code = codeFor(t, secret);
    const results = await Promise.all(
      tokens.map((res) => challenge(c, { challengeToken: res.body.data.challengeToken, code })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 422]);
  });

  it('a recovery code works once', async () => {
    const c = await signedInUser(t, 'recovery');
    const { recoveryCodes } = await enrol(t, c);
    const token = (await passwordStep(c)).body.data.challengeToken as string;
    const code = recoveryCodes[3] ?? '';
    // Case, spaces and the dash are ignored.
    const ok = await challenge(c, {
      challengeToken: token,
      recoveryCode: ` ${code.toLowerCase().replace('-', ' ')} `,
    });
    expect(ok.status).toBe(200);
    const again = await challenge(c, { challengeToken: token, recoveryCode: code });
    expect(again.status).toBe(422);
    expect(again.body.errors[0]).toMatchObject({
      pointer: '/recoveryCode',
      code: 'MFA_CODE_INVALID',
    });
    const status = await c.agent.get('/api/v1/auth/mfa');
    expect(status.body.data.recoveryCodesRemaining).toBe(9);
    expect(await auditActions(c.userId)).toContain('auth.mfa_recovery_code_used');
  });

  it('refuses an expired, tampered or password-stale challenge, and both factors at once', async () => {
    const c = await signedInUser(t, 'stale');
    const { secret } = await enrol(t, c);
    const token = (await passwordStep(c)).body.data.challengeToken as string;

    const [body, sig] = token.split('.');
    const tampered = `${body}x.${sig}`;
    expect(
      (await challenge(c, { challengeToken: tampered, code: codeFor(t, secret) })).status,
    ).toBe(410);
    const both = await challenge(c, {
      challengeToken: token,
      code: codeFor(t, secret),
      recoveryCode: 'ABCDE-23456',
    });
    expect(both.status).toBe(422);

    t.clock.advance(5 * 60_000 + 1_000);
    expect((await challenge(c, { challengeToken: token, code: codeFor(t, secret) })).status).toBe(
      410,
    );

    // A password change voids challenges issued before it.
    const fresh = (await passwordStep(c)).body.data.challengeToken as string;
    await db.user.update({
      where: { id: c.userId },
      data: {
        passwordHash: await new PasswordHasher(t.config.argon2).hash(
          'Another-Fictional-Passphrase-77',
        ),
      },
    });
    expect((await challenge(c, { challengeToken: fresh, code: codeFor(t, secret) })).status).toBe(
      410,
    );
  });

  it('locks MFA checks after 5 wrong codes, even for the right code (429)', async () => {
    const c = await signedInUser(t, 'brute');
    const { secret } = await enrol(t, c);
    const token = (await passwordStep(c)).body.data.challengeToken as string;
    const right = codeFor(t, secret);
    const wrong = right === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i += 1) {
      expect((await challenge(c, { challengeToken: token, code: wrong })).status).toBe(422);
    }
    const locked = await challenge(c, { challengeToken: token, code: right });
    expect(locked.status).toBe(429);
    expect(Number(locked.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(await auditActions(c.userId)).toContain('auth.mfa_locked');

    t.clock.advance(61_000);
    const after = await challenge(c, { challengeToken: token, code: codeFor(t, secret) });
    expect(after.status).toBe(200);
  });
});

describe('Recovery codes and disabling MFA', () => {
  let t: TestApp;
  beforeAll(() => {
    t = makeApp();
  });

  it('regenerating revokes the old codes', async () => {
    const c = await signedInUser(t, 'regen');
    const { secret, recoveryCodes } = await enrol(t, c);
    const res = await c.post('/api/v1/auth/mfa/recovery-codes', { code: codeFor(t, secret) });
    expect(res.status).toBe(200);
    const fresh = res.body.data.recoveryCodes as string[];
    expect(fresh).toHaveLength(10);
    expect(fresh.some((code) => recoveryCodes.includes(code))).toBe(false);
    t.clock.advance(30_000);

    const token = (await passwordStep(c)).body.data.challengeToken as string;
    expect(
      (await challenge(c, { challengeToken: token, recoveryCode: recoveryCodes[0] })).status,
    ).toBe(422);
    expect((await challenge(c, { challengeToken: token, recoveryCode: fresh[0] })).status).toBe(
      200,
    );
    expect(await auditActions(c.userId)).toContain('auth.mfa_recovery_codes_regenerated');
  });

  it('disabling needs the password and a code, rotates sessions, and sign-in is one step again', async () => {
    const c = await signedInUser(t, 'disable');
    const { secret } = await enrol(t, c);
    const noPassword = await c.post('/api/v1/auth/mfa/disable', {
      password: 'wrong-password-here',
      code: codeFor(t, secret),
    });
    expect(noPassword.status).toBe(422);
    expect(noPassword.body.errors[0].code).toBe('PASSWORD_INCORRECT');

    const oldCsrf = c.csrf;
    const off = await c.post('/api/v1/auth/mfa/disable', {
      password: PASSWORD,
      code: codeFor(t, secret),
    });
    expect(off.status).toBe(200);
    expect(off.body.data.mfa).toEqual({ enrolled: false, verifiedUntil: null });
    expect(off.body.data.csrfToken).not.toBe(oldCsrf);
    c.csrf = off.body.data.csrfToken;

    const row = await db.userMfa.findUniqueOrThrow({ where: { userId: c.userId } });
    expect(row.status).toBe('DISABLED');
    expect(
      await db.mfaRecoveryCode.count({
        where: { userId: c.userId, revokedAt: null, usedAt: null },
      }),
    ).toBe(0);

    const login = await passwordStep(c);
    expect(login.status).toBe(200);
    expect(login.body.data.csrfToken).toBeTruthy();
    c.csrf = login.body.data.csrfToken;
    expect(await auditActions(c.userId)).toContain('auth.mfa_disabled');

    // Enrolling again starts from a new secret.
    const again = await enrol(t, c);
    expect(again.secret).not.toBe(secret);
  });
});

describe('T-044 step-up matrix (policy "Require MFA for OWNER and FINANCE")', () => {
  let t: TestApp;
  let ws: string;
  let owner: Client;
  let members: Record<string, Client>;
  let ownerSecret = '';
  let financeMembership: { id: string; version: number };

  /** Every privileged route with a valid body, so the step-up gate is what answers. */
  function privileged(c: Client) {
    const base = `/api/v1/workspaces/${ws}`;
    const id = randomUUID();
    return [
      [
        'PATCH member role',
        () =>
          c.patch(`${base}/members/${financeMembership.id}`, {
            role: 'FINANCE',
            expectedVersion: financeMembership.version,
          }),
      ],
      ['DELETE member', () => c.delete(`${base}/members/${randomUUID()}`)],
      [
        'POST invitation',
        () =>
          c.post(
            `${base}/invitations`,
            { email: `n.${id.slice(0, 8)}@example.test`, role: 'VIEWER' },
            { 'Idempotency-Key': randomUUID() },
          ),
      ],
      [
        'POST connect store',
        () =>
          c.post(
            `${base}/integrations/woocommerce`,
            {
              name: 'Fictional',
              storeUrl: storeUrl(),
              consumerKey: randomCk(),
              consumerSecret: randomCs(),
              webhookSecret: randomWebhookSecret(),
            },
            { 'Idempotency-Key': randomUUID() },
          ),
      ],
      [
        'PUT rotate secrets',
        () =>
          c.agent
            .put(`${base}/integrations/${id}/secrets`)
            .set({ Origin: ORIGIN, 'X-OB-CSRF': c.csrf })
            .send({ expectedVersion: 1, webhookSecret: randomWebhookSecret() }),
      ],
      [
        'POST disable store',
        () =>
          c.post(
            `${base}/integrations/${id}/disable`,
            { expectedVersion: 1 },
            { 'Idempotency-Key': randomUUID() },
          ),
      ],
      [
        'POST statement APPROVE',
        () =>
          c.post(
            `${base}/cod/statements/${id}/review`,
            { action: 'APPROVE', expectedVersion: 1 },
            { 'Idempotency-Key': randomUUID() },
          ),
      ],
      [
        'POST statement FINALIZE',
        () =>
          c.post(
            `${base}/cod/statements/${id}/review`,
            { action: 'FINALIZE', expectedVersion: 1 },
            { 'Idempotency-Key': randomUUID() },
          ),
      ],
      [
        'POST adjustment',
        () =>
          c.post(
            `${base}/cod/adjustments`,
            {
              shipmentId: id,
              amountMinor: '-500',
              reasonCode: 'CARRIER_FEE',
              note: 'Fictional adjustment',
            },
            { 'Idempotency-Key': randomUUID() },
          ),
      ],
      [
        'POST adjustment APPROVE',
        () =>
          c.post(
            `${base}/cod/adjustments/${id}/review`,
            { action: 'APPROVE', expectedVersion: 1 },
            { 'Idempotency-Key': randomUUID() },
          ),
      ],
      [
        'POST adjustment FINALIZE',
        () =>
          c.post(
            `${base}/cod/adjustments/${id}/review`,
            { action: 'FINALIZE', expectedVersion: 1 },
            { 'Idempotency-Key': randomUUID() },
          ),
      ],
    ] as const;
  }

  async function setPolicy(requireMfa: boolean) {
    const current = await owner.get(`/api/v1/workspaces/${ws}`);
    return owner.patch(`/api/v1/workspaces/${ws}/settings`, {
      requireMfa,
      expectedVersion: current.body.data.version,
    });
  }

  beforeAll(async () => {
    // A fake store network: no test reaches real DNS (the connect call runs once verified).
    t = makeApp({}, { integrationNet: fakeStore().net });
    const setup = await workspaceWithRoles(t);
    ws = setup.workspaceId;
    owner = setup.owner;
    members = setup.members;
    financeMembership = await membershipIdOf(owner, ws, members.FINANCE?.userId ?? '');
  });

  it('policy off (default): no step-up for anyone', async () => {
    expect((await owner.get(`/api/v1/workspaces/${ws}`)).body.data.requireMfa).toBe(false);
    for (const [name, send] of privileged(owner)) {
      const res = await send();
      expect(res.body.code, name).not.toBe('MFA_REQUIRED');
    }
  });

  it('changing the policy always needs a verified session, and is audited', async () => {
    const refused = await setPolicy(true);
    expect(refused.status).toBe(401);
    expect(refused.body).toMatchObject({ code: 'MFA_REQUIRED', mfaEnrolled: false });

    ownerSecret = (await enrol(t, owner)).secret;
    const on = await setPolicy(true);
    expect(on.status).toBe(200);
    expect(on.body.data.requireMfa).toBe(true);
    const audit = await db.auditEvent.findFirst({
      where: { workspaceId: ws, action: 'workspace.mfa_policy_changed' },
    });
    expect(audit?.summaryJson).toEqual({ requireMfaBefore: false, requireMfaAfter: true });
    expect(audit?.category).toBe('security');
  });

  it('policy on: OWNER needs a verification within 15 minutes for every privileged route', async () => {
    t.clock.advance(15 * 60_000 + 1_000); // the enrolment verification has expired
    for (const [name, send] of privileged(owner)) {
      const res = await send();
      expect(res.status, name).toBe(401);
      expect(res.body, name).toMatchObject({ code: 'MFA_REQUIRED', mfaEnrolled: true });
    }
    // The session is still valid: 401 MFA_REQUIRED is not a sign-out.
    expect((await owner.get('/api/v1/auth/session')).status).toBe(200);

    const verify = await owner.post('/api/v1/auth/mfa/verify', { code: codeFor(t, ownerSecret) });
    expect(verify.status).toBe(200);
    for (const [name, send] of privileged(owner)) {
      const res = await send();
      expect(res.body.code, name).not.toBe('MFA_REQUIRED');
    }
    expect(await auditActions(owner.userId)).toContain('auth.mfa_verified');

    t.clock.advance(15 * 60_000 + 1_000);
    const [, first] = privileged(owner)[0];
    expect((await first()).body.code).toBe('MFA_REQUIRED');
  });

  it('policy on: FINANCE without MFA is told to enrol; non-privileged actions are not gated', async () => {
    const finance = members.FINANCE as Client;
    const base = `/api/v1/workspaces/${ws}`;
    const id = randomUUID();
    const adjust = await finance.post(
      `${base}/cod/adjustments`,
      {
        shipmentId: id,
        amountMinor: '-500',
        reasonCode: 'CARRIER_FEE',
        note: 'Fictional adjustment',
      },
      { 'Idempotency-Key': randomUUID() },
    );
    expect(adjust.status).toBe(401);
    expect(adjust.body).toMatchObject({ code: 'MFA_REQUIRED', mfaEnrolled: false });
    // SUBMIT and RETURN are not step-up actions.
    const submit = await finance.post(
      `${base}/cod/statements/${id}/review`,
      { action: 'SUBMIT', expectedVersion: 1 },
      { 'Idempotency-Key': randomUUID() },
    );
    expect(submit.status).toBe(404);
  });

  it('roles outside the policy are refused by permission (403), never asked for MFA', async () => {
    for (const role of ['OPERATIONS_MANAGER', 'SUPPORT_AGENT', 'VIEWER'] as const) {
      const c = members[role] as Client;
      const res = await c.patch(`/api/v1/workspaces/${ws}/members/${financeMembership.id}`, {
        role: 'VIEWER',
        expectedVersion: financeMembership.version,
      });
      expect(res.status, role).toBe(403);
    }
  });

  it('a failed step-up does not leave an idempotency key claimed', async () => {
    const key = randomUUID();
    const body = { email: `k.${key.slice(0, 8)}@example.test`, role: 'VIEWER' };
    const first = await owner.post(`/api/v1/workspaces/${ws}/invitations`, body, {
      'Idempotency-Key': key,
    });
    expect(first.status).toBe(401);
    t.clock.advance(30_000);
    expect(
      (await owner.post('/api/v1/auth/mfa/verify', { code: codeFor(t, ownerSecret) })).status,
    ).toBe(200);
    const retry = await owner.post(`/api/v1/workspaces/${ws}/invitations`, body, {
      'Idempotency-Key': key,
    });
    expect(retry.status).toBe(201);
  });

  it('turning the policy off again also needs verification', async () => {
    t.clock.advance(15 * 60_000 + 1_000);
    expect((await setPolicy(false)).status).toBe(401);
    t.clock.advance(30_000);
    await owner.post('/api/v1/auth/mfa/verify', { code: codeFor(t, ownerSecret) });
    const off = await setPolicy(false);
    expect(off.status).toBe(200);
    expect(off.body.data.requireMfa).toBe(false);
  });
});
