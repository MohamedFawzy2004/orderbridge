// Encrypted backup files (M7 slice 10, T-074, NFR-009). AES-256-GCM with a 32-byte key that is
// kept outside the backup (BACKUP_ENCRYPTION_KEY, base64url). File layout:
//   "OBBACKUP" | version 0x01 | 12-byte IV | ciphertext | 16-byte GCM tag
// The 9-byte header is authenticated as additional data, so a changed header fails like a
// changed byte of ciphertext. Nothing is restored before the whole file has been authenticated.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const MAGIC = Buffer.from('OBBACKUP', 'ascii');
export const VERSION = 1;
const HEADER = Buffer.concat([MAGIC, Buffer.from([VERSION])]);
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** The key from its base64url text; refuses anything that is not exactly 32 bytes. */
export function parseKey(text) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(text)) {
    throw new Error('BACKUP_ENCRYPTION_KEY must be 32 random bytes, base64url (43 characters)');
  }
  const key = Buffer.from(text, 'base64url');
  if (key.length !== 32) throw new Error('BACKUP_ENCRYPTION_KEY must decode to 32 bytes');
  return key;
}

/** A short identifier of the key (first 8 hex digits of its SHA-256), for the manifest. */
export const keyId = (key) => createHash('sha256').update(key).digest('hex').slice(0, 8);

/** Encrypts `source` (a readable stream) into `outPath`. Returns sizes and the plaintext hash. */
export async function encryptToFile(source, outPath, key) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(HEADER);
  const plainHash = createHash('sha256');
  let plainBytes = 0;
  const count = new Transform({
    transform(chunk, _enc, done) {
      plainBytes += chunk.length;
      plainHash.update(chunk);
      done(null, chunk);
    },
  });
  const out = createWriteStream(outPath, { flags: 'wx', mode: 0o600 });
  out.write(HEADER);
  out.write(iv);
  await pipeline(source, count, cipher, out, { end: false });
  await new Promise((resolve, reject) => {
    out.end(cipher.getAuthTag(), (error) => (error ? reject(error) : resolve()));
  });
  return { plainBytes, plainSha256: plainHash.digest('hex'), fileBytes: statSync(outPath).size };
}

async function readFrame(path) {
  const size = statSync(path).size;
  if (size < HEADER.length + IV_BYTES + TAG_BYTES) throw new Error('not an OrderBridge backup');
  const handle = await open(path, 'r');
  try {
    const head = Buffer.alloc(HEADER.length + IV_BYTES);
    await handle.read(head, 0, head.length, 0);
    if (!head.subarray(0, HEADER.length).equals(HEADER)) {
      throw new Error('not an OrderBridge backup (or an unsupported version)');
    }
    const tag = Buffer.alloc(TAG_BYTES);
    await handle.read(tag, 0, TAG_BYTES, size - TAG_BYTES);
    return {
      iv: head.subarray(HEADER.length),
      tag,
      start: HEADER.length + IV_BYTES,
      end: size - TAG_BYTES - 1,
    };
  } finally {
    await handle.close();
  }
}

/** A readable stream of the plaintext. Its last chunk fails if the file was changed. */
async function decipherStream(path, key) {
  const frame = await readFrame(path);
  const decipher = createDecipheriv('aes-256-gcm', key, frame.iv);
  decipher.setAAD(HEADER);
  decipher.setAuthTag(frame.tag);
  if (frame.end < frame.start) {
    // An empty plaintext: authenticate the tag alone.
    return Readable.from([]).pipe(decipher);
  }
  return createReadStream(path, { start: frame.start, end: frame.end }).pipe(decipher);
}

/** Authenticates the whole file without keeping any plaintext; returns its SHA-256 and size. */
export async function verifyFile(path, key) {
  const hash = createHash('sha256');
  let bytes = 0;
  const stream = await decipherStream(path, key);
  for await (const chunk of stream) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { plainBytes: bytes, plainSha256: hash.digest('hex') };
}

/** Writes the plaintext into `target` (e.g. a restore process's stdin). Call `verifyFile` first. */
export async function decryptTo(path, key, target) {
  const stream = await decipherStream(path, key);
  await pipeline(stream, target);
}
