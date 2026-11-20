import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { Writable } from 'node:stream';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { BackgroundTasks } from '../../src/infra/background.js';
import { createLogger } from '../../src/infra/logger.js';
import { MemoryMailer } from '../../src/infra/mailer.js';
import { PASSWORD, testDb } from './harness.js';

/**
 * M7 slice 9: what a production start actually does, rather than what the config unit tests say it
 * would. T-076 (SEC-024): a wrong setting stops the process with the setting's name, no value and
 * no stack. SEC-013 / SEC-005: with a valid production configuration, the headers and the session
 * cookie flags are the hardened ones. Fictional hosts only; nothing is exposed on a network.
 */

const ORIGIN = 'https://app.orderbridge.invalid';
const apiRoot = resolve(import.meta.dirname, '../..');
const SECRET = randomBytes(48).toString('base64url');

function productionEnv(): Record<string, string> {
  return {
    APP_ENV: 'production',
    NODE_ENV: 'production',
    DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
    SESSION_SECRET: SECRET,
    APP_ORIGINS: ORIGIN,
    PUBLIC_APP_URL: ORIGIN,
    COOKIE_SECURE: 'true',
    MAIL_TRANSPORT: 'disabled',
    LOG_LEVEL: 'info',
    TRUST_PROXY: '1',
  };
}

describe('boot-time configuration checks (T-076, SEC-024)', () => {
  it('a production process with unsafe settings exits, naming them without values or a stack', () => {
    const leaked = `leak-${randomUUID()}`;
    const result = spawnSync(
      process.execPath,
      [resolve(apiRoot, '../../node_modules/tsx/dist/cli.mjs'), 'src/server.ts'],
      {
        cwd: apiRoot,
        encoding: 'utf8',
        timeout: 60_000,
        env: {
          PATH: process.env.PATH ?? '',
          SYSTEMROOT: process.env.SYSTEMROOT ?? '',
          ...productionEnv(),
          SESSION_SECRET: leaked,
          COOKIE_SECURE: 'false',
          DEBUG: '*',
          MAIL_TRANSPORT: 'dev-file',
        },
      },
    );
    expect(result.status).toBe(1);
    const output = `${result.stdout}${result.stderr}`;
    for (const name of ['SESSION_SECRET', 'COOKIE_SECURE', 'DEBUG', 'MAIL_TRANSPORT']) {
      expect(output).toContain(name);
    }
    expect(output).not.toContain(leaked);
    expect(output).not.toMatch(/\n\s+at /); // no stack frames
    expect(output).not.toMatch(/SELECT|INSERT|postgres(ql)?:\/\//i); // no SQL, no connection string
    expect(output).not.toContain('api listening');
  });
});

describe('production-mode headers and cookies (SEC-013, SEC-005)', () => {
  it('sends HSTS, CSP and secure session cookies, and no stack in errors', async () => {
    const config = loadConfig(productionEnv());
    expect(config.strict).toBe(true);
    const sink = new Writable({
      write(_chunk, _enc, done) {
        done();
      },
    });
    const logger = createLogger('info', sink);
    const mailer = new MemoryMailer();
    const app = createApp({
      config,
      db: testDb(),
      logger,
      mailer,
      background: new BackgroundTasks(logger),
      now: () => new Date(),
    });

    const health = await request(app).get('/health/ready');
    expect(health.status).toBe(200);
    expect(health.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    expect(health.headers['content-security-policy']).toMatch(/default-src 'self'/);
    expect(health.headers['content-security-policy']).toMatch(/script-src 'self'(;|$)/);
    expect(health.headers['content-security-policy']).toMatch(/frame-ancestors 'none'/);
    expect(health.headers['x-content-type-options']).toBe('nosniff');
    expect(health.headers['referrer-policy']).toBe('same-origin');
    expect(health.headers['permissions-policy']).toMatch(/camera=\(\)/);
    expect(health.headers['x-powered-by']).toBeUndefined();

    // Register and sign in through the real routes (fictional account).
    const email = `prod.${randomUUID().slice(0, 8)}@example.test`;
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .set('Origin', ORIGIN)
      .send({ email, password: PASSWORD, displayName: 'Fictional Owner' });
    // Accepted without saying whether the email exists (SEC-002); no session yet.
    expect(reg.status, reg.text).toBe(202);
    expect(reg.headers['set-cookie']).toBeUndefined();
    const login = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ email, password: PASSWORD });
    expect(login.status, login.text).toBe(200);
    const cookies = ([] as string[]).concat(login.headers['set-cookie'] ?? []);
    const session = cookies.find((c) => c.startsWith('ob_session='));
    expect(session).toBeDefined();
    expect(session).toMatch(/; HttpOnly/);
    expect(session).toMatch(/; Secure/);
    expect(session).toMatch(/; SameSite=Lax/);
    expect(session).toMatch(/; Path=\//);

    // Another origin cannot sign in (CSRF Origin check, SEC-006), and errors carry no stack.
    const foreign = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email, password: PASSWORD });
    expect(foreign.status).toBe(403);
    const malformed = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .set('Content-Type', 'application/json')
      .send('{"email":');
    expect(malformed.status).toBe(400);
    for (const res of [foreign, malformed]) {
      expect(JSON.stringify(res.body)).not.toMatch(/\s+at |node_modules|stack/i);
      expect(res.headers['content-type']).toMatch(/problem\+json/);
    }
  });
});
