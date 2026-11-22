#!/usr/bin/env node
// Fictional demo reset (M8 D-7: FR-053, SEC-028, DR-058). Local, fictional data only.
//   npm run demo:reset [-- --name orderbridge_demo] [--container orderbridge-db-1]
// 1. Refuses any database whose name does not end in _demo.
//    Refuses while anything is connected to it: stop `npm run demo:start` first, so no running
//    worker picks up the seed's jobs and no visitor sees a half-built workspace.
// 2. Drops and recreates that database (only it) with the init script's grants.
// 3. Applies the committed migrations as ob_migrator.
// 4. Creates .demo/demo.env once (demo-only session secret, integration key, shared password).
// 5. Seeds it through the real API in-process (apps/api/prisma-seed/demo-seed.ts).
// Connection URLs come from the repository .env and are never printed.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { psql } from './lib/db-snapshot.mjs';
import {
  activeConnectionsSql,
  assertDemoTarget,
  completeDemoEnv,
  formatDemoEnv,
  parseDemoEnv,
  recreateSql,
  withDatabase,
} from './lib/demo-target.mjs';

const root = resolve(import.meta.dirname, '..');
const { values } = parseArgs({
  options: {
    name: { type: 'string', default: 'orderbridge_demo' },
    container: { type: 'string', default: 'orderbridge-db-1' },
  },
});
const name = values.name;
assertDemoTarget(name);

const rootEnv = resolve(root, '.env');
if (existsSync(rootEnv) && !process.env.CI) process.loadEnvFile(rootEnv);
for (const variable of ['DATABASE_URL', 'MIGRATOR_DATABASE_URL']) {
  if (!process.env[variable]) {
    console.error(`${variable} is not set. Run npm run setup:env first.`);
    process.exit(2);
  }
}

const step = (label) => console.log(`demo:reset — ${label}`);
const started = Date.now();

const connected = Number(
  (await psql(values.container, 'postgres', activeConnectionsSql(name))).trim(),
);
if (connected > 0) {
  console.error(
    `demo:reset refused: ${connected} connection(s) are open on ${name}. Stop the running demo (npm run demo:start) and try again.`,
  );
  process.exit(3);
}

step(`recreating ${name}`);
await psql(values.container, 'postgres', recreateSql(name));

step('applying migrations');
const migrate = spawnSync(process.execPath, ['apps/api/scripts/migrate.mjs', 'demo', name], {
  cwd: root,
  stdio: 'inherit',
});
if (migrate.status !== 0) process.exit(migrate.status ?? 1);

const demoDir = resolve(root, '.demo');
const demoEnvFile = resolve(demoDir, 'demo.env');
mkdirSync(demoDir, { recursive: true });
const before = existsSync(demoEnvFile) ? parseDemoEnv(readFileSync(demoEnvFile, 'utf8')) : {};
const demoEnv = completeDemoEnv(before, randomBytes);
writeFileSync(demoEnvFile, formatDemoEnv(demoEnv), { mode: 0o600 });

step('seeding fictional data through the API');
const seed = spawnSync(
  process.execPath,
  [resolve(root, 'node_modules/tsx/dist/cli.mjs'), 'prisma-seed/demo-seed.ts'],
  {
    cwd: resolve(root, 'apps/api'),
    stdio: 'inherit',
    env: {
      PATH: process.env.PATH ?? '',
      SYSTEMROOT: process.env.SYSTEMROOT ?? '',
      ...(process.env.NODE_OPTIONS ? { NODE_OPTIONS: process.env.NODE_OPTIONS } : {}),
      DATABASE_URL: withDatabase(process.env.DATABASE_URL, name),
      MIGRATOR_DATABASE_URL: withDatabase(process.env.MIGRATOR_DATABASE_URL, name),
      ...demoEnv,
    },
  },
);
if (seed.status !== 0) process.exit(seed.status ?? 1);
step(`done in ${Math.round((Date.now() - started) / 1000)} s. Start it with: npm run demo:start`);
console.log(`Shared demo password: in ${demoEnvFile} (DEMO_USER_PASSWORD).`);
