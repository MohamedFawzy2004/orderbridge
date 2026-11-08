// Applies committed migrations (`prisma migrate deploy`, never destructive) as ob_migrator.
// Usage: node scripts/migrate.mjs dev|test
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const target = process.argv[2];
const rootEnv = resolve(import.meta.dirname, '../../../.env');
if (existsSync(rootEnv) && !process.env.CI) process.loadEnvFile(rootEnv);

const urlVar = { dev: 'MIGRATOR_DATABASE_URL', test: 'TEST_MIGRATOR_DATABASE_URL' }[target];
if (!urlVar) {
  console.error('Usage: migrate.mjs dev|test');
  process.exit(2);
}
const url = process.env[urlVar];
if (!url) {
  console.error(`${urlVar} is not set. Run npm run setup:env (local) or set it in CI.`);
  process.exit(2);
}
const dbName = new URL(url).pathname.slice(1);
if (target === 'test' && !dbName.endsWith('_test')) {
  console.error(
    `Refusing: test migrations must target a database ending in _test (got ${dbName}).`,
  );
  process.exit(2);
}

const result = spawnSync('npx', ['prisma', 'migrate', 'deploy'], {
  cwd: resolve(import.meta.dirname, '..'),
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, MIGRATOR_DATABASE_URL: url },
});
process.exit(result.status ?? 1);
