#!/usr/bin/env node
/**
 * Starts the built API for Playwright: APP_ENV=test, the `_test` database (app role), the built SPA
 * served from the same origin, and the dev-file mailer writing into `.e2e-mail/`. Locally the
 * repository `.env` supplies TEST_DATABASE_URL and SESSION_SECRET; CI injects them.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const rootEnv = resolve(root, '.env');
if (existsSync(rootEnv) && !process.env.CI) process.loadEnvFile(rootEnv);

const serverJs = resolve(root, 'apps/api/dist/server.js');
const webIndex = resolve(root, 'apps/web/dist/index.html');
if (!existsSync(serverJs) || !existsSync(webIndex)) {
  console.error('Build output missing. Run `npm run build` before the E2E suite.');
  process.exit(2);
}
if (!process.env.TEST_DATABASE_URL) {
  console.error('TEST_DATABASE_URL is not set. Run npm run setup:env (local) or set it in CI.');
  process.exit(2);
}

// Start each run with an empty mailbox (one-time links from earlier runs are useless and sensitive).
rmSync(resolve(root, '.e2e-mail'), { recursive: true, force: true });

const port = process.env.E2E_PORT ?? '3100';
const origin = `http://localhost:${port}`;
const child = spawn(process.execPath, [serverJs], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    APP_ENV: 'test',
    NODE_ENV: 'production',
    PORT: port,
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    APP_ORIGINS: origin,
    PUBLIC_APP_URL: origin,
    COOKIE_SECURE: 'false',
    MAIL_TRANSPORT: 'dev-file',
    DEV_MAIL_DIR: '.e2e-mail',
    WEB_DIST_DIR: resolve(root, 'apps/web/dist'),
    LOG_LEVEL: 'warn',
    // M3: the outbox relay and exception rules run inside this process (allowed in dev/test only;
    // config refuses it in staging/production), so imported carrier events raise issues.
    WORKER_IN_PROCESS: 'true',
    // Every journey signs up and in from 127.0.0.1, so the whole suite shares one auth budget. The
    // limit itself is tested in apps/api/test/integration/security.int.test.ts (limit 3), the same
    // way the integration harness raises it for its other tests.
    RATE_LIMIT_AUTH_PER_15_MIN: '1000',
    // Same reason for the per-IP limit on all API requests (300 per minute by default): the
    // timeline journey alone adds 60 notes. Covered by security.int.test.ts "per IP address".
    RATE_LIMIT_GLOBAL_PER_MINUTE: '5000',
    // The auth, reveal and export counters live in PostgreSQL (R-023): a fresh namespace per run,
    // so a second run within 15 minutes does not inherit the first run's count.
    RATE_LIMIT_NAMESPACE: `e2e-${randomBytes(4).toString('hex')}`,
    // M6: a throwaway key per run so the connect form reaches the address check; nothing real is
    // stored (fictional data, test database). An explicitly set key wins.
    INTEGRATION_ENCRYPTION_KEY:
      process.env.INTEGRATION_ENCRYPTION_KEY ?? randomBytes(32).toString('base64url'),
  },
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code) => process.exit(code ?? 1));
