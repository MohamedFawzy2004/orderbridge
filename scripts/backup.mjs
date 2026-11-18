#!/usr/bin/env node
// Encrypted logical backup (M7 slice 10, T-074, NFR-009, SEC-031).
//   BACKUP_ENCRYPTION_KEY=<43-char base64url> node scripts/backup.mjs [--db orderbridge_dev]
//     [--container orderbridge-db-1] [--out backups]
// pg_dump (custom format) runs inside the database container and is streamed straight into an
// AES-256-GCM file; no plaintext dump touches the disk. A manifest beside it records sizes, the
// plaintext SHA-256, the key id and timings, never data values. The key stays outside the backup
// (environment / secret store); losing it makes the backup unrecoverable by design.
import { spawn } from 'node:child_process';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { encryptToFile, keyId, parseKey, VERSION } from './lib/backup-crypto.mjs';
import { run } from './lib/db-snapshot.mjs';

const { values } = parseArgs({
  options: {
    db: { type: 'string', default: 'orderbridge_dev' },
    container: { type: 'string', default: 'orderbridge-db-1' },
    out: { type: 'string', default: 'backups' },
  },
});

const key = parseKey(process.env.BACKUP_ENCRYPTION_KEY);
if (!/^[a-z][a-z0-9_]{0,62}$/.test(values.db)) throw new Error('invalid database name');
const outDir = resolve(values.out);
mkdirSync(outDir, { recursive: true });
const stamp = new Date()
  .toISOString()
  .replace(/[-:]/g, '')
  .replace(/\.\d+Z$/, 'Z');
const file = join(outDir, `${values.db}-${stamp}.obbackup`);

const started = Date.now();
const pgVersion = (await run('docker', ['exec', values.container, 'pg_dump', '--version'])).trim();
const dump = spawn(
  'docker',
  ['exec', values.container, 'pg_dump', '-U', 'postgres', '-Fc', '--no-password', values.db],
  {
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);
let stderr = '';
dump.stderr.on('data', (d) => {
  stderr += d;
});
const exited = new Promise((res) => dump.on('close', res));

let meta;
try {
  meta = await encryptToFile(dump.stdout, file, key);
  const code = await exited;
  if (code !== 0) throw new Error(`pg_dump exited ${code}: ${stderr.trim().slice(0, 400)}`);
  if (meta.plainBytes < 5) throw new Error('pg_dump produced no output');
} catch (error) {
  try {
    unlinkSync(file); // only the partial file this run created
  } catch {
    /* nothing written */
  }
  throw error;
}

const manifest = {
  format: `OBBACKUP v${VERSION} (AES-256-GCM, pg_dump custom format inside)`,
  database: values.db,
  createdAt: new Date(started).toISOString(),
  pgDump: pgVersion,
  keyId: keyId(key),
  fileBytes: meta.fileBytes,
  dumpBytes: meta.plainBytes,
  dumpSha256: meta.plainSha256,
  durationMs: Date.now() - started,
};
writeFileSync(`${file}.manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`, {
  flag: 'wx',
  mode: 0o600,
});
console.log(JSON.stringify({ file, ...manifest }, null, 2));
