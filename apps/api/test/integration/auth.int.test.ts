import { describe, expect, it } from 'vitest';
import { MemoryMailer, type MailMessage } from '../../src/infra/mailer.js';
import {
  Client,
  ORIGIN,
  PASSWORD,
  makeApp,
  signedInUser,
  testDb,
  tokenFromLink,
  uniqueEmail,
  withMigrator,
} from './harness.js';

const DAY = 24 * 60 * 60 * 1000;

describe('registration and email verification', () => {
  it('answers registration identically whether or not the email exists (T-036)', async () => {
    const t = makeApp();
    const email = uniqueEmail('dup');
    const first = await new Client(t, email).agent
      .post('/api/v1/auth/register')
      .set('Origin', ORIGIN)
      .send({ email, password: PASSWORD, displayName: 'A' });
    await t.settle(); // the account is created in the background (SEC-002)
    const second = await new Client(t, email).agent
      .post('/api/v1/auth/register')
      .set('Origin', ORIGIN)
      .send({ email, password: PASSWORD, displayName: 'B' });
    expect(first.status).toBe(202);
    expect(second.status).toBe(202);
    expect(second.body).toEqual(first.body);
    await t.settle();
    // The existing account owner is told instead, out of band.
    expect(t.mailer.lastTo(email)?.kind).toBe('registration_attempt_existing');
  });

  it('rejects a common password with a field error', async () => {
    const t = makeApp();
    const res = await new Client(t, uniqueEmail()).agent
      .post('/api/v1/auth/register')
      .set('Origin', ORIGIN)
      .send({ email: uniqueEmail(), password: 'password1234', displayName: 'X' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.errors).toEqual([
      expect.objectContaining({ pointer: '/password', code: 'PASSWORD_TOO_COMMON' }),
    ]);
  });

  it('rejects a tampered or expired verification token with 410', async () => {
    const t = makeApp();
    const c = new Client(t, uniqueEmail());
    await c.register();
    const token = tokenFromLink(t.mailer.lastTo(c.email, 'email_verification')?.link);
    const tampered = `${token.slice(0, -2)}${token.endsWith('AA') ? 'BB' : 'AA'}`;
    const bad = await c.agent
      .post('/api/v1/auth/email-verification/confirm')
      .set('Origin', ORIGIN)
      .send({ token: tampered });
    expect(bad.status).toBe(410);
    expect(bad.body.code).toBe('TOKEN_INVALID');
    t.clock.advance(3 * DAY);
    const expired = await c.agent
      .post('/api/v1/auth/email-verification/confirm')
      .set('Origin', ORIGIN)
      .send({ token });
    expect(expired.status).toBe(410);
  });

  it('lets an unverified user sign in but not create a workspace', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'unverified', { verified: false });
    const res = await c.post(
      '/api/v1/workspaces',
      { name: 'Nope' },
      { 'Idempotency-Key': crypto.randomUUID() },
    );
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
  });
});

describe('sign in, sessions and sign out', () => {
  it('signs in with a secure cookie and returns no secrets in the body', async () => {
    const t = makeApp();
    const c = new Client(t, uniqueEmail('owner'));
    await c.register();
    await c.verifyEmail();
    const res = await c.login();
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/^ob_session=[A-Za-z0-9_-]{43};/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|tokenHash/);
    expect(res.body.data.user.emailVerified).toBe(true);
    const session = await c.get('/api/v1/auth/session');
    expect(session.status).toBe(200);
    expect(session.headers['cache-control']).toBe('no-store');
  });

  it('answers a wrong password and an unknown email the same way (T-036)', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'known');
    const wrong = await c.agent
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: c.email, password: 'Wrong-Password-123' });
    const unknown = await c.agent
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: uniqueEmail('ghost'), password: 'Wrong-Password-123' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect({ ...wrong.body, instance: '' }).toEqual({ ...unknown.body, instance: '' });
  });

  it('locks an email after repeated failures and audits it (T-036)', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'locked');
    const attempt = () =>
      c.agent
        .post('/api/v1/auth/login')
        .set('Origin', ORIGIN)
        .send({ email: c.email, password: 'Wrong-Password-123' });
    for (let i = 0; i < 5; i += 1) expect((await attempt()).status).toBe(401);
    const locked = await attempt();
    expect(locked.status).toBe(429);
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
    // The right password is also refused while the lock lasts.
    const right = await c.agent
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: c.email, password: PASSWORD });
    expect(right.status).toBe(429);
    const started = await withMigrator((db) =>
      db.query("SELECT count(*)::int AS n FROM audit_events WHERE action = 'auth.login_locked'"),
    );
    expect(started.rows[0]?.n).toBeGreaterThanOrEqual(1);
  });

  it('rotates the session on sign-in and revokes the presented one', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'rotate');
    const before = (await c.get('/api/v1/auth/session')).body.data;
    const res = await c.login();
    expect(res.body.data.csrfToken).not.toBe(before.csrfToken);
    const sessions = await c.get('/api/v1/auth/sessions');
    expect(sessions.body.data).toHaveLength(1);
  });

  it('signs out: the old cookie can no longer reach a protected endpoint', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'logout');
    const cookie = String((await c.login()).headers['set-cookie']).split(';')[0] ?? '';
    expect((await c.post('/api/v1/auth/logout')).status).toBe(200);
    const replay = await c.agent.get('/api/v1/auth/session').set('Cookie', cookie);
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe('UNAUTHENTICATED');
  });

  it('expires a session after 12 hours idle', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'idle');
    t.clock.advance(12 * 60 * 60 * 1000 + 1000);
    expect((await c.get('/api/v1/auth/session')).status).toBe(401);
  });

  it('a peek read does not count as activity, so the idle limit still applies (F-01)', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'peek');
    const before = await c.get('/api/v1/auth/session?peek=true');
    expect(before.status).toBe(200);
    const idleAt = before.body.data.idleExpiresAt as string;
    // The expiry warning re-checks 2 minutes before the idle limit. That check must not extend it.
    t.clock.advance(12 * 60 * 60 * 1000 - 2 * 60 * 1000);
    const peek = await c.get('/api/v1/auth/session?peek=true');
    expect(peek.status).toBe(200);
    expect(peek.body.data.idleExpiresAt).toBe(idleAt);
    t.clock.advance(2 * 60 * 1000 + 1000);
    expect((await c.get('/api/v1/auth/session?peek=true')).status).toBe(401);
  });

  it('rejects an unknown session query value (strict query schema)', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'peek-bad');
    const res = await c.get('/api/v1/auth/session?peek=yes');
    expect(res.status).toBe(422);
    expect((await c.get('/api/v1/auth/session?touch=0')).status).toBe(422);
  });

  it('expires a session at its absolute lifetime even when active', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'absolute');
    const HOUR = 60 * 60 * 1000;
    for (let i = 0; i < 15; i += 1) {
      t.clock.advance(11 * HOUR); // active every 11 h: inside the 12 h idle window, 165 h in total
      expect((await c.get('/api/v1/auth/session')).status).toBe(200);
    }
    t.clock.advance(4 * HOUR); // 169 h > 7 days, still not idle
    expect((await c.get('/api/v1/auth/session')).status).toBe(401);
  });

  it('revokes a session from another device; a revoked session is refused', async () => {
    const t = makeApp();
    const laptop = await signedInUser(t, 'devices');
    const phone = new Client(t, laptop.email);
    await phone.login();
    const list = await phone.get('/api/v1/auth/sessions');
    const laptopSession = (list.body.data as { id: string; current: boolean }[]).find(
      (s) => !s.current,
    );
    expect(laptopSession).toBeDefined();
    expect((await phone.delete(`/api/v1/auth/sessions/${laptopSession?.id}`)).status).toBe(200);
    expect((await laptop.get('/api/v1/auth/session')).status).toBe(401);
    expect((await phone.get('/api/v1/auth/session')).status).toBe(200);
  });

  it('cannot revoke another user’s session (404, not 403)', async () => {
    const t = makeApp();
    const alice = await signedInUser(t, 'alice');
    const bob = await signedInUser(t, 'bob');
    const bobSession = (await bob.get('/api/v1/auth/sessions')).body.data[0].id as string;
    const res = await alice.delete(`/api/v1/auth/sessions/${bobSession}`);
    expect(res.status).toBe(404);
    expect((await bob.get('/api/v1/auth/session')).status).toBe(200);
  });

  it('signs out everywhere', async () => {
    const t = makeApp();
    const a = await signedInUser(t, 'everywhere');
    const b = new Client(t, a.email);
    await b.login();
    expect((await a.post('/api/v1/auth/sessions/revoke-all')).status).toBe(200);
    expect((await a.get('/api/v1/auth/session')).status).toBe(401);
    expect((await b.get('/api/v1/auth/session')).status).toBe(401);
  });
});

describe('password reset', () => {
  it('resets once, revokes every session and refuses token reuse (T-037)', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'reset');
    const request = await c.agent
      .post('/api/v1/auth/password-reset/request')
      .set('Origin', ORIGIN)
      .send({ email: c.email });
    const unknown = await c.agent
      .post('/api/v1/auth/password-reset/request')
      .set('Origin', ORIGIN)
      .send({ email: uniqueEmail('ghost') });
    expect(request.status).toBe(202);
    expect(unknown.body).toEqual(request.body);
    await t.settle();
    const token = tokenFromLink(t.mailer.lastTo(c.email, 'password_reset')?.link);
    const newPassword = 'Another-Long-Passphrase-77';
    const confirm = await c.agent
      .post('/api/v1/auth/password-reset/confirm')
      .set('Origin', ORIGIN)
      .send({ token, password: newPassword });
    expect(confirm.status).toBe(200);
    expect((await c.get('/api/v1/auth/session')).status).toBe(401);
    const reuse = await c.agent
      .post('/api/v1/auth/password-reset/confirm')
      .set('Origin', ORIGIN)
      .send({ token, password: 'Third-Long-Passphrase-99' });
    expect(reuse.status).toBe(410);
    await expect(c.login(PASSWORD)).rejects.toThrow(/401/);
    await c.login(newPassword);
  });

  it('refuses an expired reset token and an older superseded one', async () => {
    const t = makeApp();
    const c = await signedInUser(t, 'reset2');
    const ask = () =>
      c.agent
        .post('/api/v1/auth/password-reset/request')
        .set('Origin', ORIGIN)
        .send({ email: c.email });
    await ask();
    await t.settle();
    const older = tokenFromLink(t.mailer.lastTo(c.email, 'password_reset')?.link);
    await ask();
    await t.settle();
    const newer = tokenFromLink(t.mailer.lastTo(c.email, 'password_reset')?.link);
    const confirm = (token: string) =>
      c.agent
        .post('/api/v1/auth/password-reset/confirm')
        .set('Origin', ORIGIN)
        .send({ token, password: 'Another-Long-Passphrase-77' });
    expect((await confirm(older)).status).toBe(410);
    t.clock.advance(31 * 60 * 1000);
    expect((await confirm(newer)).status).toBe(410);
  });
});

/** Holds every email until `open()`, to show which responses wait for account-specific work. */
class GatedMailer extends MemoryMailer {
  private wait: Promise<void> = Promise.resolve();
  private release: () => void = () => {};
  hold() {
    this.wait = new Promise((resolve) => {
      this.release = resolve;
    });
  }
  open() {
    this.release();
  }
  override async send(message: MailMessage) {
    await this.wait;
    await super.send(message);
  }
}

describe('no account enumeration through timing (SEC-002)', () => {
  it('answers a password reset before any lookup or email, known and unknown alike', async () => {
    const mailer = new GatedMailer();
    const t = makeApp({}, { mailer });
    const c = await signedInUser(t, 'gated');
    const ghost = uniqueEmail('ghost');
    mailer.hold();
    const ask = (email: string) =>
      c.agent.post('/api/v1/auth/password-reset/request').set('Origin', ORIGIN).send({ email });
    const [known, unknown] = await Promise.all([ask(c.email), ask(ghost)]);
    expect(known.status).toBe(202);
    expect(known.body).toEqual(unknown.body);
    // The response did not wait for the email (it is still held).
    expect(mailer.lastTo(c.email, 'password_reset')).toBeUndefined();
    mailer.open();
    await t.settle();
    expect(mailer.lastTo(c.email, 'password_reset')).toBeDefined();
    expect(mailer.lastTo(ghost)).toBeUndefined();
  });

  it('answers a registration before the account check, for new and existing emails', async () => {
    const mailer = new GatedMailer();
    const t = makeApp({}, { mailer });
    const existing = await signedInUser(t, 'taken');
    const fresh = uniqueEmail('fresh');
    mailer.hold();
    const register = (email: string) =>
      new Client(t, email).agent
        .post('/api/v1/auth/register')
        .set('Origin', ORIGIN)
        .send({ email, password: PASSWORD, displayName: 'Fictional' });
    const [again, created] = await Promise.all([register(existing.email), register(fresh)]);
    expect(again.status).toBe(202);
    expect(again.body).toEqual(created.body);
    expect(mailer.lastTo(existing.email, 'registration_attempt_existing')).toBeUndefined();
    mailer.open();
    await t.settle();
    expect(mailer.lastTo(existing.email, 'registration_attempt_existing')).toBeDefined();
    expect(mailer.lastTo(fresh, 'email_verification')).toBeDefined();
  });

  it('logs a failed reset email by task name only, and still answers 202', async () => {
    class BrokenResetMailer extends MemoryMailer {
      override async send(message: MailMessage) {
        if (message.kind === 'password_reset') throw new Error('mail provider unavailable');
        await super.send(message);
      }
    }
    const t = makeApp({}, { mailer: new BrokenResetMailer() });
    const c = await signedInUser(t, 'broken');
    const res = await c.agent
      .post('/api/v1/auth/password-reset/request')
      .set('Origin', ORIGIN)
      .send({ email: c.email });
    expect(res.status).toBe(202);
    await t.settle();
    const failure = t.logs.find((line) => line.includes('background task failed'));
    expect(failure).toContain('"task":"password-reset"');
    expect(failure).toContain('mail provider unavailable');
    expect(t.logs.join('\n')).not.toContain(c.email);
  });
});

describe('concurrent sign-in attempts (SEC-003)', () => {
  it('cannot run more password checks at once than the lock allows', async () => {
    const t = makeApp({ LOGIN_FAILURES_BEFORE_LOCK: '3' });
    const c = await signedInUser(t, 'burst');
    const attempt = (password: string) =>
      c.agent.post('/api/v1/auth/login').set('Origin', ORIGIN).send({ email: c.email, password });
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => attempt(`Wrong-Guess-${i}-xyz`)),
    );
    const statuses = results.map((res) => res.status);
    expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(3);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(7);
    expect(statuses.every((s) => s === 401 || s === 429)).toBe(true);
    // The account is now locked, so even the right password waits.
    expect((await attempt(PASSWORD)).status).toBe(429);
  });

  it('frees a failed check’s slot before writing its audit entry, so a burst still ends in a lock', async () => {
    // Holds the first `auth.login_failed` audit write open. That is the window where an attempt
    // whose failure is already recorded could still be counted as in flight too.
    let entered: () => void = () => {};
    const auditStarted = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = false;
    const db = testDb();
    const auditEvent = new Proxy(db.auditEvent, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (prop !== 'create' || typeof value !== 'function') return value;
        return async (args: { data: { action: string } }) => {
          if (!held && args.data.action === 'auth.login_failed') {
            held = true;
            entered();
            await gate;
          }
          return value.call(target, args);
        };
      },
    });
    const gatedDb = new Proxy(db, {
      get(target, prop, receiver) {
        return prop === 'auditEvent' ? auditEvent : Reflect.get(target, prop, receiver);
      },
    });

    const t = makeApp({ LOGIN_FAILURES_BEFORE_LOCK: '2' }, { db: gatedDb });
    const c = await signedInUser(t, 'slot');
    const attempt = (password: string) =>
      c.agent.post('/api/v1/auth/login').set('Origin', ORIGIN).send({ email: c.email, password });

    const first = attempt('Wrong-Guess-1-xyz').then((res) => res);
    await auditStarted; // the first failure is recorded; its audit entry is still being written
    // Only one of the two allowed checks has been used, so this one must be checked, not refused.
    const second = await attempt('Wrong-Guess-2-xyz');
    release();
    expect((await first).status).toBe(401);
    expect(second.status).toBe(401);
    // Two failed checks: the account is locked, so even the right password waits.
    expect((await attempt(PASSWORD)).status).toBe(429);
  });
});
