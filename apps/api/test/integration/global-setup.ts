import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';

/**
 * Integration tests run against a REAL PostgreSQL test database (CLAUDE.md §11). Before the run:
 * apply committed migrations as ob_migrator, then empty the tables. Refuses any database whose name
 * does not end in `_test`, so a misconfigured URL can never wipe development or real data.
 */
export default async function setup(): Promise<void> {
  const rootEnv = resolve(import.meta.dirname, '../../../../.env');
  if (existsSync(rootEnv) && !process.env.CI) process.loadEnvFile(rootEnv);

  const migratorUrl = process.env.TEST_MIGRATOR_DATABASE_URL;
  const appUrl = process.env.TEST_DATABASE_URL;
  if (!migratorUrl || !appUrl)
    throw new Error('TEST_MIGRATOR_DATABASE_URL and TEST_DATABASE_URL are required');
  for (const url of [migratorUrl, appUrl]) {
    if (!new URL(url).pathname.endsWith('_test'))
      throw new Error('Refusing to run against a non-_test database');
  }

  const migrate = spawnSync('node', ['scripts/migrate.mjs', 'test'], {
    cwd: resolve(import.meta.dirname, '../..'),
    stdio: 'inherit',
    env: process.env,
  });
  if (migrate.status !== 0) throw new Error('test migrations failed');

  const client = new pg.Client({ connectionString: migratorUrl });
  await client.connect();
  try {
    await client.query(
      'TRUNCATE outbox_events, notes, import_rows, order_revisions, order_status_history, order_items, orders, import_batches, customers, order_number_counters, audit_events, idempotency_keys, invitations, memberships, password_resets, sessions, workspaces, users RESTART IDENTITY CASCADE',
    );
  } finally {
    await client.end();
  }
}
