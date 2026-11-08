import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** 256-bit random token, base64url (43 chars). Used for sessions, resets and invitations. */
export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function hmacBase64Url(key: Buffer, value: string): string {
  return createHmac('sha256', key).update(value, 'utf8').digest('base64url');
}

/** Constant-time comparison of two strings; false when lengths differ. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Keyed, truncated hash used to correlate identifiers in logs and audit rows without storing
 * the raw value (SEC-020): IPs, emails, user-agents, workspace IDs.
 */
export function pseudonymize(key: Buffer, purpose: string, value: string): string {
  return hmacBase64Url(key, `${purpose}:${value}`).slice(0, 22);
}
