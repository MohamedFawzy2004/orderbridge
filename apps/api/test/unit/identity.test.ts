import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError } from '../../src/http/problem.js';
import { parseInput } from '../../src/http/validate.js';
import { pseudonymize, randomToken, safeEqual, sha256Hex } from '../../src/infra/crypto.js';
import { redactSummary } from '../../src/modules/audit/service.js';
import { isBreachedOrCommon } from '../../src/modules/identity/breached-passwords.js';
import {
  readEmailVerification,
  signEmailVerification,
} from '../../src/modules/identity/signed-token.js';
import { LoginThrottle } from '../../src/modules/identity/throttle.js';

const secret = randomBytes(32);
const USER = '0190f5e4-0000-7000-8000-000000000001';

describe('login throttle (SEC-003)', () => {
  it('counts attempts still being checked, so a burst cannot exceed the limit', () => {
    const throttle = new LoginThrottle(3, 60);
    expect([1, 2, 3].map(() => throttle.begin('k', 0))).toEqual([0, 0, 0]);
    expect(throttle.begin('k', 0)).toBe(1); // three checks in flight: wait
    throttle.recordFailure('k', 0);
    throttle.end('k');
    expect(throttle.begin('k', 0)).toBe(1); // one failure + two in flight
    throttle.recordFailure('k', 0);
    throttle.end('k');
    expect(throttle.recordFailure('k', 0)).toBe(60); // third failure starts the lock
    throttle.end('k');
    expect(throttle.begin('k', 0)).toBe(60);
  });

  it('frees the slot when an attempt ends without a failure', () => {
    const throttle = new LoginThrottle(1, 60);
    expect(throttle.begin('k', 0)).toBe(0);
    expect(throttle.begin('k', 0)).toBe(1);
    throttle.recordSuccess('k');
    throttle.end('k');
    expect(throttle.begin('k', 0)).toBe(0);
  });

  it('locks after N failures and doubles the lock each time', () => {
    const throttle = new LoginThrottle(3, 60);
    let now = 0;
    expect(throttle.recordFailure('k', now)).toBe(0);
    expect(throttle.recordFailure('k', now)).toBe(0);
    expect(throttle.recordFailure('k', now)).toBe(60);
    expect(throttle.lockedFor('k', now)).toBe(60);
    now += 61_000;
    expect(throttle.lockedFor('k', now)).toBe(0);
    throttle.recordFailure('k', now);
    throttle.recordFailure('k', now);
    expect(throttle.recordFailure('k', now)).toBe(120);
  });

  it('resets on success and keeps keys independent', () => {
    const throttle = new LoginThrottle(2, 60);
    throttle.recordFailure('a', 0);
    throttle.recordSuccess('a');
    expect(throttle.recordFailure('a', 0)).toBe(0);
    expect(throttle.lockedFor('b', 0)).toBe(0);
  });
});

describe('signed email-verification token', () => {
  const expires = new Date('2026-11-10T00:00:00Z');
  it('round-trips before expiry', () => {
    const token = signEmailVerification(secret, USER, 'a@example.test', expires);
    expect(readEmailVerification(secret, token, new Date('2026-11-09T00:00:00Z'))).toEqual({
      userId: USER,
      email: 'a@example.test',
    });
  });
  it('rejects expiry, another key and tampering', () => {
    const token = signEmailVerification(secret, USER, 'a@example.test', expires);
    expect(readEmailVerification(secret, token, expires)).toBeNull();
    expect(
      readEmailVerification(randomBytes(32), token, new Date('2026-11-09T00:00:00Z')),
    ).toBeNull();
    const [payload, mac] = token.split('.');
    const forged = `${Buffer.from(JSON.stringify({ u: USER, e: 'evil@example.test', x: expires.getTime() })).toString('base64url')}.${mac}`;
    expect(readEmailVerification(secret, forged, new Date('2026-11-09T00:00:00Z'))).toBeNull();
    expect(
      readEmailVerification(secret, `${payload}.`, new Date('2026-11-09T00:00:00Z')),
    ).toBeNull();
    expect(readEmailVerification(secret, 'garbage', new Date('2026-11-09T00:00:00Z'))).toBeNull();
  });
});

describe('crypto helpers', () => {
  it('makes 256-bit url-safe tokens and stable hashes', () => {
    const token = randomToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomToken()).not.toBe(token);
    expect(sha256Hex('x')).toHaveLength(64);
  });
  it('compares in constant time and handles different lengths', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
  it('pseudonymizes per purpose', () => {
    const a = pseudonymize(secret, 'email', 'a@example.test');
    expect(a).toHaveLength(22);
    expect(pseudonymize(secret, 'ip', 'a@example.test')).not.toBe(a);
    expect(a).not.toContain('example');
  });
});

describe('common-password screen (SEC-002, PARTIAL control)', () => {
  it.each(['password1234', 'Password1234', '123456789012', 'qwertyuiop12', 'aaaaaaaaaaaa'])(
    'rejects %s',
    (pw) => {
      expect(isBreachedOrCommon(pw)).toBe(true);
    },
  );
  it('rejects a password equal to the user’s own email, its local part or name', () => {
    expect(isBreachedOrCommon('mona.store.shop', ['mona.store.shop@example.test'])).toBe(true);
    expect(isBreachedOrCommon('Mona Store Fictional', ['Mona Store Fictional'])).toBe(true);
  });
  it('KNOWN LIMITATION: variants such as a suffixed email local part are not caught (documented PARTIAL)', () => {
    expect(isBreachedOrCommon('mona.store.shop2026', ['mona.store.shop@example.test'])).toBe(false);
  });
  it('accepts a long unpredictable passphrase', () => {
    expect(isBreachedOrCommon('Correct-Horse-Battery-Staple-42')).toBe(false);
  });
});

describe('input validation', () => {
  const schema = z.object({ name: z.string().min(1), n: z.number().int() }).strict();
  it('returns JSON pointers for each invalid field', () => {
    try {
      parseInput(schema, { name: '', n: 1.5 });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      const e = error as AppError;
      expect(e.status).toBe(422);
      expect(e.code).toBe('VALIDATION_FAILED');
      expect(e.extra?.errors?.map((x) => x.pointer).sort()).toEqual(['/n', '/name']);
    }
  });
  it('reports unknown keys with their own code', () => {
    try {
      parseInput(schema, { name: 'x', n: 1, isAdmin: true });
      expect.unreachable();
    } catch (error) {
      expect((error as AppError).code).toBe('UNKNOWN_FIELD');
      expect((error as AppError).extra?.errors?.[0]?.pointer).toBe('/isAdmin');
    }
  });
});

describe('audit summary redaction (SEC-019)', () => {
  it('masks secret-like keys but keeps hashes', () => {
    const out = redactSummary({
      password: 'x',
      token: 'y',
      sessionToken: 'z',
      emailHash: 'h',
      role: 'VIEWER',
    });
    expect(out).toEqual({
      password: '[REDACTED]',
      token: '[REDACTED]',
      sessionToken: '[REDACTED]',
      emailHash: 'h',
      role: 'VIEWER',
    });
  });
});
