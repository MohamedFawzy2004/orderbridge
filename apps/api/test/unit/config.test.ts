import { randomBytes } from 'node:crypto';
import express from 'express';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config.js';

const SECRET = randomBytes(32).toString('base64url');

const productionLike = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://ob_app:Xk2f9qLm@db.internal:5432/orderbridge', // secret-scan: allow (fictional)
  SESSION_SECRET: SECRET,
  APP_ORIGINS: 'https://app.orderbridge.invalid',
  PUBLIC_APP_URL: 'https://app.orderbridge.invalid',
  COOKIE_SECURE: 'true',
  MAIL_TRANSPORT: 'disabled',
};

function problemsOf(env: Record<string, string>): string[] {
  try {
    loadConfig(env);
    return [];
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
}

describe('configuration validation (T-076, SEC-024)', () => {
  it('accepts a correct production configuration', () => {
    const config = loadConfig(productionLike);
    expect(config.strict).toBe(true);
    expect(config.cookieSecure).toBe(true);
    expect(config.argon2.memoryCost).toBeGreaterThanOrEqual(19456);
  });

  it('refuses a missing required variable and names it', () => {
    const { SESSION_SECRET: _drop, ...env } = productionLike;
    expect(problemsOf(env).join()).toMatch(/SESSION_SECRET/);
  });

  it.each([
    ['a short secret', { SESSION_SECRET: 'abc' }, /SESSION_SECRET/],
    ['a placeholder secret', { SESSION_SECRET: '<generated>' }, /SESSION_SECRET/],
    ['insecure cookies', { COOKIE_SECURE: 'false' }, /COOKIE_SECURE/],
    ['an http origin', { APP_ORIGINS: 'http://app.orderbridge.invalid' }, /APP_ORIGINS/],
    ['an origin with a path', { APP_ORIGINS: 'https://app.orderbridge.invalid/x' }, /APP_ORIGINS/],
    ['an http public URL', { PUBLIC_APP_URL: 'http://app.orderbridge.invalid' }, /PUBLIC_APP_URL/],
    ['a debug flag', { DEBUG: '*' }, /DEBUG/],
    // R-023: instances must share one rate-limit count.
    ['a rate-limit namespace', { RATE_LIMIT_NAMESPACE: 'one-instance' }, /RATE_LIMIT_NAMESPACE/],
    ['debug logging', { LOG_LEVEL: 'debug' }, /LOG_LEVEL/],
    ['a development mail transport', { MAIL_TRANSPORT: 'dev-file' }, /MAIL_TRANSPORT/],
    ['weak Argon2 cost', { ARGON2_MEMORY_KIB: '4096' }, /ARGON2/],
    [
      'a default database password',
      { DATABASE_URL: 'postgresql://postgres:postgres@db:5432/x' }, // secret-scan: allow (fictional)
      /DATABASE_URL/,
    ],
  ])('refuses to start in production with %s', (_label, override, pattern) => {
    expect(problemsOf({ ...productionLike, ...override }).join('\n')).toMatch(pattern);
  });

  it('never echoes a secret value in the error', () => {
    const leaked = 'super-secret-value-that-must-not-appear';
    const problems = problemsOf({
      ...productionLike,
      SESSION_SECRET: leaked,
      DATABASE_URL: `postgresql://u:${leaked}@h/x`,
    }).join('\n');
    expect(problems).not.toContain(leaked);
  });

  it('refuses a test configuration that points at a non-test database', () => {
    const env = {
      ...productionLike,
      APP_ENV: 'test',
      COOKIE_SECURE: 'false',
      MAIL_TRANSPORT: 'memory',
      DATABASE_URL: 'postgresql://u:p@localhost/orderbridge_dev',
    };
    expect(problemsOf(env).join()).toMatch(/DATABASE_URL/);
  });

  it('allows relaxed local development settings outside staging/production', () => {
    const config = loadConfig({
      ...productionLike,
      APP_ENV: 'development',
      COOKIE_SECURE: 'false',
      APP_ORIGINS: 'http://localhost:5173',
      PUBLIC_APP_URL: 'http://localhost:5173',
      MAIL_TRANSPORT: 'dev-file',
    });
    expect(config.strict).toBe(false);
    expect(config.session).toEqual({ idleMs: 12 * 3600_000, absoluteMs: 7 * 24 * 3600_000 });
  });
});

describe('TRUST_PROXY parsing (R-7)', () => {
  const withProxy = (value: string) => ({ ...productionLike, TRUST_PROXY: value });

  it.each([
    ['', false],
    ['false', false],
    ['1', 1],
    ['2', 2],
    ['loopback', ['loopback']],
    ['10.0.0.0/8, 192.168.1.5', ['10.0.0.0/8', '192.168.1.5']],
    ['loopback,fd00::/8', ['loopback', 'fd00::/8']],
  ])('accepts %j as %j', (value, expected) => {
    expect(loadConfig(withProxy(value)).trustProxy).toEqual(expected);
  });

  it('is off when unset', () => {
    expect(loadConfig(productionLike).trustProxy).toBe(false);
  });

  it.each(['true', 'yes', '-1', 'proxy.internal', '10.0.0.0/8,evil host', '1.5', '10.0.0.0/33'])(
    'refuses %j without echoing it',
    (value) => {
      const problems = problemsOf(withProxy(value));
      expect(problems.join()).toMatch(/TRUST_PROXY/);
      if (value.length > 3) expect(problems.join()).not.toContain(value);
    },
  );

  it('starts an app with a hop count (it used to stop startup)', () => {
    // Static import: a cold import inside the test took 11 s on a loaded machine (M8).
    const app = express();
    expect(() => app.set('trust proxy', loadConfig(withProxy('1')).trustProxy)).not.toThrow();
    expect(app.get('trust proxy fn')('127.0.0.1', 0)).toBe(true);
    expect(app.get('trust proxy fn')('127.0.0.1', 1)).toBe(false);
  });
});
