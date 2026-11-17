import type { Response } from 'express';
import type { Config } from '../../config.js';
import { hmacBase64Url, pseudonymize, randomToken, sha256Hex } from '../../infra/crypto.js';
import type { Db, Tx } from '../../infra/db.js';
import type { AuthContext } from '../../http/context.js';

/** Cookie name fixed by docs/07 §1. */
export const SESSION_COOKIE = 'ob_session';

const TOUCH_INTERVAL_MS = 60 * 1000;

/** CSRF token bound to the session (SEC-006). Not stored; recomputed from the session ID. */
export function csrfTokenFor(secret: Buffer, sessionId: string): string {
  return hmacBase64Url(secret, `csrf:${sessionId}`);
}

export function idleExpiry(config: Config, lastSeenAt: Date): Date {
  return new Date(lastSeenAt.getTime() + config.session.idleMs);
}

/** Creates a session with a fresh 256-bit token. Only the SHA-256 of the token is stored. */
export async function createSession(
  db: Db | Tx,
  config: Config,
  args: {
    userId: string;
    ip: string;
    userAgent: string | undefined;
    now: Date;
    /** Set when the sign-in included a second factor (M7 D-2). */
    mfaVerifiedAt?: Date | null;
  },
): Promise<{ token: string; id: string; expiresAt: Date }> {
  const token = randomToken();
  const expiresAt = new Date(args.now.getTime() + config.session.absoluteMs);
  const session = await db.session.create({
    data: {
      userId: args.userId,
      tokenHash: sha256Hex(token),
      createdAt: args.now,
      lastSeenAt: args.now,
      expiresAt,
      mfaVerifiedAt: args.mfaVerifiedAt ?? null,
      ipHash: pseudonymize(config.sessionSecret, 'ip', args.ip),
      userAgentHash: args.userAgent
        ? pseudonymize(config.sessionSecret, 'ua', args.userAgent)
        : null,
    },
    select: { id: true },
  });
  return { token, id: session.id, expiresAt };
}

/**
 * Resolves a cookie token to a live session: not revoked, within the absolute lifetime (7 d) and
 * within the idle window (12 h) — DR-017. Updates `last_seen_at` at most once a minute, unless
 * `touch` is false (a peek read, which must not extend the idle window).
 */
export async function resolveSession(
  db: Db,
  config: Config,
  token: string,
  now: Date,
  options: { touch?: boolean } = {},
): Promise<AuthContext | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: sha256Hex(token) },
    include: {
      user: {
        select: { id: true, email: true, displayName: true, emailVerifiedAt: true, status: true },
      },
    },
  });
  if (!session || session.revokedAt) return null;
  if (session.expiresAt <= now) return null;
  if (idleExpiry(config, session.lastSeenAt) <= now) return null;
  if (session.user.status !== 'ACTIVE') return null;

  let lastSeenAt = session.lastSeenAt;
  if (options.touch !== false && now.getTime() - lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    await db.session.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { lastSeenAt: now },
    });
    lastSeenAt = now;
  }
  return {
    sessionId: session.id,
    user: {
      id: session.user.id,
      email: session.user.email,
      displayName: session.user.displayName,
      emailVerifiedAt: session.user.emailVerifiedAt,
    },
    createdAt: session.createdAt,
    lastSeenAt,
    expiresAt: session.expiresAt,
    mfaVerifiedAt: session.mfaVerifiedAt,
  };
}

export function setSessionCookie(
  res: Response,
  config: Config,
  token: string,
  expiresAt: Date,
): void {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: Response, config: Config): void {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/',
  });
}

export async function revokeAllSessionsForUser(
  db: Db | Tx,
  userId: string,
  now: Date,
): Promise<number> {
  const result = await db.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: now },
  });
  return result.count;
}
