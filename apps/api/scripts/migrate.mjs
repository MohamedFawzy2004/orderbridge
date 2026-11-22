// Applies committed migrations (`prisma migrate deploy`, never destructive) as ob_migrator.
// Usage: node scripts/migrate.mjs dev|test
//        node scripts/migrate.mjs drill <name>_restore_drill   (M7: upgrade rehearsal on a restored
//        copy; same server and migrator login as dev, only a *_restore_drill database is accepted)
//        node scripts/migrate.mjs demo <name>_demo   (M8: the fictional demo database, DR-058)
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const target = process.argv[2];
const rootEnv = resolve(import.meta.dirname, '../../../.env');
if (existsSync(rootEnv) && !process.env.CI) process.loadEnvFile(rootEnv);

const urlVar = {
  dev: 'MIGRATOR_DATABASE_URL',
  test: 'TEST_MIGRATOR_DATABASE_URL',
  drill: 'MIGRATOR_DATABASE_URL',
  demo: 'MIGRATOR_DATABASE_URL',
}[target];
if (!urlVar) {
  console.error('Usage: migrate.mjs dev|test|drill <name>_restore_drill|demo <name>_demo');
  process.exit(2);
}
let url = process.env[urlVar];
if (!url) {
  console.error(`${urlVar} is not set. Run npm run setup:env (local) or set it in CI.`);
  process.exit(2);
}
if (target === 'drill') {
  const drillDb = process.argv[3] ?? '';
  if (!/^[a-z][a-z0-9_]{0,40}_restore_drill$/.test(drillDb)) {
    console.error('Refusing: drill migrations must target a database named *_restore_drill.');
    process.exit(2);
  }
  const u = new URL(url);
  u.pathname = `/${drillDb}`;
  url = u.toString();
}
if (target === 'demo') {
  const demoDb = process.argv[3] ?? '';
  if (!/^[a-z][a-z0-9_]{0,40}_demo$/.test(demoDb)) {
    console.error('Refusing: demo migrations must target a database named *_demo.');
    process.exit(2);
  }
  const u = new URL(url);
  u.pathname = `/${demoDb}`;
  url = u.toString();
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
