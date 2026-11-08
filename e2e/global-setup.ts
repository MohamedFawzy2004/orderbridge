import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

/**
 * Applies committed migrations to the `_test` database (migrate.mjs refuses any other name). Tests create
 * their own uniquely named fictional users, so no table is truncated here. The mailbox is emptied by
 * support/server.mjs: Playwright starts the web server BEFORE global setup runs.
 */
export default function globalSetup(): void {
  const root = resolve(import.meta.dirname, '..');
  const migrate = spawnSync(process.execPath, ['scripts/migrate.mjs', 'test'], {
    cwd: resolve(root, 'apps/api'),
    stdio: 'inherit',
    env: process.env,
  });
  if (migrate.status !== 0) throw new Error('E2E: test-database migrations failed');
}
