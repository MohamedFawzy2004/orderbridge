#!/usr/bin/env node
// Isolated restore drill (M7 slice 10, T-074, NFR-009). Local databases hold fictional data only.
//   BACKUP_ENCRYPTION_KEY=... node scripts/restore-drill.mjs --file backups/<x>.obbackup
//     [--source orderbridge_dev] [--target orderbridge_restore_drill] [--container orderbridge-db-1] [--keep]
// 1. Authenticates the whole backup (GCM tag) before anything is restored.
// 2. Creates a NEW database (must be named *_restore_drill and must not exist) with the same
//    database-level grants as the init script, and restores into it as ob_migrator.
// 3. Compares it with the source: row counts, per-table content md5, sums of *_minor columns,
//    constraints, triggers, functions, indexes, _prisma_migrations, table/function/schema grants.
// 4. Checks the restored rights still hold: ob_app cannot run DDL or delete audit rows.
// 5. Drops the drill database (only that copy) unless --keep, and writes a report with timings.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { decryptTo, parseKey, verifyFile } from './lib/backup-crypto.mjs';
import {
  assertDrillTarget,
  compareSnapshots,
  psql,
  snapshotSummary,
  takeSnapshot,
} from './lib/db-snapshot.mjs';

const { values } = parseArgs({
  options: {
    file: { type: 'string' },
    source: { type: 'string', default: 'orderbridge_dev' },
    target: { type: 'string', default: 'orderbridge_restore_drill' },
    container: { type: 'string', default: 'orderbridge-db-1' },
    keep: { type: 'boolean', default: false },
  },
});
if (!values.file) throw new Error('--file is required');
const key = parseKey(process.env.BACKUP_ENCRYPTION_KEY);
const { container, source, target } = values;
const manifest = JSON.parse(readFileSync(`${values.file}.manifest.json`, 'utf8'));
const t = { start: Date.now() };

// 1. Authenticate before restoring.
const checked = await verifyFile(values.file, key);
if (checked.plainSha256 !== manifest.dumpSha256)
  throw new Error('backup does not match its manifest');
t.verified = Date.now();

// 2. New, isolated database.
const existing = (await psql(container, 'postgres', 'SELECT datname FROM pg_database;')).split(
  '\n',
);
assertDrillTarget(target, existing);
await psql(
  container,
  'postgres',
  `CREATE DATABASE ${target} OWNER ob_migrator;
   REVOKE ALL ON DATABASE ${target} FROM PUBLIC;
   GRANT CONNECT, TEMPORARY ON DATABASE ${target} TO ob_app;
   GRANT CONNECT ON DATABASE ${target} TO ob_readonly;
   GRANT CONNECT ON DATABASE ${target} TO ob_worker;`,
);
t.created = Date.now();

let report;
try {
  const restore = spawn(
    'docker',
    [
      'exec',
      '-i',
      container,
      'pg_restore',
      '-U',
      'postgres',
      '-d',
      target,
      '--no-owner',
      '--role=ob_migrator',
      '--exit-on-error',
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] },
  );
  let stderr = '';
  restore.stderr.on('data', (d) => {
    stderr += d;
  });
  const exited = new Promise((res) => restore.on('close', res));
  await decryptTo(values.file, key, restore.stdin);
  const code = await exited;
  if (code !== 0) throw new Error(`pg_restore exited ${code}: ${stderr.trim().slice(0, 400)}`);
  t.restored = Date.now();

  // 3. Compare.
  const [a, b] = await Promise.all([
    takeSnapshot(container, source),
    takeSnapshot(container, target),
  ]);
  const diffs = compareSnapshots(a, b);
  t.compared = Date.now();

  // 4. Rights still enforced after restore (expected to fail).
  const denied = {};
  for (const [name, sql] of Object.entries({
    appDdl: 'SET ROLE ob_app; CREATE TABLE drill_probe (id int);',
    appAuditDelete: 'SET ROLE ob_app; DELETE FROM audit_events;',
    workerIdentityRead: 'SET ROLE ob_worker; SELECT count(*) FROM sessions;',
  })) {
    try {
      await psql(container, target, `BEGIN; ${sql} ROLLBACK;`);
      denied[name] = false;
    } catch {
      denied[name] = true;
    }
  }
  const allowed = await psql(
    container,
    target,
    'BEGIN; SET ROLE ob_app; SELECT count(*) FROM orders; ROLLBACK;',
  )
    .then(() => true)
    .catch(() => false);

  report = {
    drillAt: new Date(t.start).toISOString(),
    backup: {
      file: values.file.replace(/^.*[\\/]/, ''),
      createdAt: manifest.createdAt,
      keyId: manifest.keyId,
      fileBytes: manifest.fileBytes,
      dumpBytes: manifest.dumpBytes,
    },
    source,
    target,
    pgDump: manifest.pgDump,
    covered: snapshotSummary(a),
    differences: diffs,
    rightsAfterRestore: { ...denied, appCanReadOrders: allowed },
    timingsMs: {
      authenticate: t.verified - t.start,
      createDatabase: t.created - t.verified,
      restore: t.restored - t.created,
      compare: t.compared - t.restored,
      authenticateAndRestore: t.restored - t.start,
      backupAgeAtRestore: t.restored - Date.parse(manifest.createdAt),
    },
  };
} finally {
  if (!values.keep) {
    await psql(container, 'postgres', `DROP DATABASE IF EXISTS ${target};`);
  }
}
report.dropped = !values.keep;
const ok =
  report.differences.length === 0 &&
  Object.entries(report.rightsAfterRestore).every(([k, v]) =>
    k === 'appCanReadOrders' ? v : v === true,
  );
report.result = ok ? 'PASS' : 'FAIL';
writeFileSync(`${values.file}.drill-${Date.now()}.json`, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
process.exitCode = ok ? 0 : 1;
