import { hmacBase64Url, safeEqual } from '../../infra/crypto.js';

/**
 * Stateless, signed, expiring token for email verification links. Verification is idempotent
 * (it only sets `email_verified_at` once), so no server-side token row is needed. The token binds
 * the user ID and the exact email address, so changing the email invalidates older links.
 */
interface Payload {
  u: string;
  e: string;
  x: number;
}

const PURPOSE = 'email-verification:v1';

export function signEmailVerification(
  secret: Buffer,
  userId: string,
  email: string,
  expiresAt: Date,
): string {
  const body = Buffer.from(
    JSON.stringify({ u: userId, e: email, x: expiresAt.getTime() } satisfies Payload),
  ).toString('base64url');
  return `${body}.${hmacBase64Url(secret, `${PURPOSE}:${body}`)}`;
}

export function readEmailVerification(
  secret: Buffer,
  token: string,
  now: Date,
): { userId: string; email: string } | null {
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra !== undefined) return null;
  if (!safeEqual(signature, hmacBase64Url(secret, `${PURPOSE}:${body}`))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Payload;
    if (
      typeof payload.u !== 'string' ||
      typeof payload.e !== 'string' ||
      typeof payload.x !== 'number'
    )
      return null;
    if (payload.x <= now.getTime()) return null;
    return { userId: payload.u, email: payload.e };
  } catch {
    return null;
  }
}

/**
 * Sign-in MFA challenge (M7 D-2): issued after the password is accepted, exchanged with a second
 * factor for a session within 5 minutes. It binds a fingerprint of the password hash, so a password
 * change voids outstanding challenges. It is not a session and grants nothing on its own.
 */
interface ChallengePayload {
  u: string;
  p: string;
  x: number;
}

const CHALLENGE_PURPOSE = 'mfa-login-challenge:v1';

export function signMfaChallenge(
  secret: Buffer,
  userId: string,
  passwordFingerprint: string,
  expiresAt: Date,
): string {
  const body = Buffer.from(
    JSON.stringify({
      u: userId,
      p: passwordFingerprint,
      x: expiresAt.getTime(),
    } satisfies ChallengePayload),
  ).toString('base64url');
  return `${body}.${hmacBase64Url(secret, `${CHALLENGE_PURPOSE}:${body}`)}`;
}

export function readMfaChallenge(
  secret: Buffer,
  token: string,
  now: Date,
): { userId: string; passwordFingerprint: string } | null {
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra !== undefined) return null;
  if (!safeEqual(signature, hmacBase64Url(secret, `${CHALLENGE_PURPOSE}:${body}`))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as ChallengePayload;
    if (
      typeof payload.u !== 'string' ||
      typeof payload.p !== 'string' ||
      typeof payload.x !== 'number'
    )
      return null;
    if (payload.x <= now.getTime()) return null;
    return { userId: payload.u, passwordFingerprint: payload.p };
  } catch {
    return null;
  }
}
