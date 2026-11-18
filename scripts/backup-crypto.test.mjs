// T-074 (M7 slice 10): the backup format. A wrong key, a changed byte anywhere (header, body or
// tag) or a truncated file must fail before anything is restored.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { test } from 'node:test';
import { decryptTo, encryptToFile, keyId, parseKey, verifyFile } from './lib/backup-crypto.mjs';

const dir = mkdtempSync(join(tmpdir(), 'ob-backup-test-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

const key = randomBytes(32);
const plain = Buffer.concat([Buffer.from('PGDMP fictional dump '), randomBytes(200_000)]);

async function encrypted(name) {
  const path = join(dir, name);
  const meta = await encryptToFile(Readable.from([plain]), path, key);
  return { path, meta };
}

test('round-trips and reports the plaintext hash', async () => {
  const { path, meta } = await encrypted('ok.enc');
  assert.equal(meta.plainBytes, plain.length);
  const checked = await verifyFile(path, key);
  assert.equal(checked.plainSha256, meta.plainSha256);
  const chunks = [];
  await decryptTo(
    path,
    key,
    new Writable({
      write(chunk, _e, done) {
        chunks.push(chunk);
        done();
      },
    }),
  );
  assert.deepEqual(Buffer.concat(chunks), plain);
  // The plaintext does not appear in the file.
  assert.equal(readFileSync(path).includes(Buffer.from('PGDMP fictional dump')), false);
});

test('refuses a wrong key, any changed byte and a truncated file', async () => {
  const { path } = await encrypted('tamper.enc');
  await assert.rejects(verifyFile(path, randomBytes(32)));
  const original = readFileSync(path);
  for (const offset of [3, 9, 30, Math.floor(original.length / 2), original.length - 1]) {
    const copy = Buffer.from(original);
    copy[offset] ^= 0x01;
    const changed = join(dir, `changed-${offset}.enc`);
    writeFileSync(changed, copy);
    await assert.rejects(verifyFile(changed, key), undefined, `offset ${offset} accepted`);
  }
  const short = join(dir, 'short.enc');
  writeFileSync(short, original.subarray(0, original.length - 100));
  await assert.rejects(verifyFile(short, key));
});

test('never overwrites an existing backup', async () => {
  const { path } = await encrypted('once.enc');
  await assert.rejects(encryptToFile(Readable.from([plain]), path, key));
});

test('accepts only a 32-byte base64url key and identifies it without revealing it', () => {
  const text = key.toString('base64url');
  assert.deepEqual(parseKey(text), key);
  for (const bad of ['', 'short', `${text}x`, randomBytes(16).toString('base64url')]) {
    assert.throws(() => parseKey(bad));
  }
  assert.match(keyId(key), /^[0-9a-f]{8}$/);
  assert.equal(text.includes(keyId(key)), false);
});

test('an empty plaintext still authenticates', async () => {
  const path = join(dir, 'empty.enc');
  await encryptToFile(Readable.from([]), path, key);
  assert.equal((await verifyFile(path, key)).plainBytes, 0);
  await assert.rejects(verifyFile(path, randomBytes(32)));
});
