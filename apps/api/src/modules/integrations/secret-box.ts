import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Config } from '../../config.js';

/**
 * Integration secrets at rest (SEC-018): AES-256-GCM, a random 96-bit nonce per value, the key
 * version in the stored text, and the owning row's identity as additional authenticated data, so a
 * ciphertext copied to another integration, workspace or secret kind does not decrypt.
 *
 * Stored form: `v{keyVersion}.{nonce}.{ciphertext}.{tag}`, each part base64url.
 */

export type IntegrationKeys = NonNullable<Config['integrations']['keys']>;

export interface SecretContext {
  workspaceId: string;
  integrationId: string;
  kind: string;
}

export class SecretBoxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretBoxError';
  }
}

function aad(context: SecretContext): Buffer {
  return Buffer.from(`${context.workspaceId}|${context.integrationId}|${context.kind}`, 'utf8');
}

export function sealSecret(
  keys: IntegrationKeys,
  context: SecretContext,
  plaintext: string,
): { ciphertext: string; keyVersion: number } {
  const key = keys.byVersion.get(keys.current);
  if (!key) throw new SecretBoxError('the current integration key is missing');
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(aad(context));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: `v${keys.current}.${nonce.toString('base64url')}.${body.toString('base64url')}.${tag.toString('base64url')}`,
    keyVersion: keys.current,
  };
}

export function openSecret(keys: IntegrationKeys, context: SecretContext, stored: string): string {
  const match = /^v([0-9]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(stored);
  if (!match) throw new SecretBoxError('stored secret has an unknown format');
  const key = keys.byVersion.get(Number(match[1]));
  if (!key) throw new SecretBoxError(`integration key version ${match[1]} is not configured`);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(match[2] ?? '', 'base64url'));
    decipher.setAAD(aad(context));
    decipher.setAuthTag(Buffer.from(match[4] ?? '', 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(match[3] ?? '', 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    // Never echo key material or ciphertext.
    throw new SecretBoxError('stored secret could not be decrypted');
  }
}
