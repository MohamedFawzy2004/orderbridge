import type { Response } from 'express';
import type { MfaChallenge, SessionData, SessionSummary } from '@orderbridge/contracts';
import { pseudonymize, randomToken, sha256Hex } from '../../infra/crypto.js';
import { isUniqueViolation, type Tx } from '../../infra/db.js';
import type { AuthContext, AuthUser, Deps } from '../../http/context.js';
import { problems, type AppError } from '../../http/problem.js';
import { recordAudit } from '../audit/index.js';
import { listMembershipSummaries } from '../workspaces/index.js';
import { isBreachedOrCommon } from './breached-passwords.js';
import { isMfaEnrolled, MfaService, stepUpUntil } from './mfa.js';
import { PasswordHasher } from './passwords.js';
import {
  clearSessionCookie,
  createSession,
  csrfTokenFor,
  idleExpiry,
  revokeAllSessionsForUser,
  setSessionCookie,
} from './sessions.js';
import { readEmailVerification, signEmailVerification } from './signed-token.js';
import type { AttemptThrottle } from './throttle.js';
import { PgAttemptThrottle, throttleRules } from './throttle-store.js';

const RESET_TTL_MS = 30 * 60 * 1000; // FR-003: ≤ 30 min
const VERIFY_TTL_MS = 48 * 60 * 60 * 1000;

const ACCEPTED_REGISTER =
  'If this email can be used, we sent a link to it. Check your inbox to continue.';
const ACCEPTED_RESET = 'If an account uses this email, we sent a password reset link to it.';

export interface RequestMeta {
  requestId: string;
  ip: string;
  ipHash: string;
  userAgent: string | undefined;
}

function commonPasswordError(): AppError {
  return problems.validation([
    {
      pointer: '/password',
      code: 'PASSWORD_TOO_COMMON',
      message: 'This password is too common. Choose a longer, less predictable one.',
    },
  ]);
}

export class IdentityService {
  readonly hasher: PasswordHasher;
  readonly throttle: AttemptThrottle;
  readonly mfa: MfaService;

  constructor(private readonly deps: Deps) {
    this.hasher = new PasswordHasher(deps.config.argon2);
    // SEC-003 state in PostgreSQL, shared by every API instance and kept across restarts (R-023).
    this.throttle = new PgAttemptThrottle(deps.db, 'login', throttleRules(deps));
    this.mfa = new MfaService(deps, this);
  }

  private emailHash(email: string): string {
    return pseudonymize(this.deps.config.sessionSecret, 'email', email);
  }

  async buildSessionPayload(auth: AuthContext): Promise<SessionData> {
    const { config, db } = this.deps;
    return {
      user: {
        id: auth.user.id,
        email: auth.user.email,
        displayName: auth.user.displayName,
        emailVerified: auth.user.emailVerifiedAt !== null,
      },
      memberships: await listMembershipSummaries(db, auth.user.id),
      csrfToken: csrfTokenFor(config.sessionSecret, auth.sessionId),
      idleExpiresAt: idleExpiry(config, auth.lastSeenAt).toISOString(),
      absoluteExpiresAt: auth.expiresAt.toISOString(),
      mfa: {
        enrolled: await isMfaEnrolled(db, auth.user.id),
        verifiedUntil: stepUpUntil(auth, this.deps.now())?.toISOString() ?? null,
      },
    };
  }

  async register(
    input: { email: string; password: string; displayName: string },
    meta: RequestMeta,
  ) {
    if (isBreachedOrCommon(input.password, [input.email, input.displayName]))
      throw commonPasswordError();

    // The hash runs in the request: it costs the same for every caller and keeps back-pressure on
    // this endpoint. Everything that depends on whether the account exists runs in the background,
    // so neither the response nor its timing reveals it (SEC-002).
    const passwordHash = await this.hasher.hash(input.password);
    this.deps.background.run('register', () =>
      this.completeRegistration(input, passwordHash, meta),
    );
    return { status: 'accepted' as const, message: ACCEPTED_REGISTER };
  }

  private async completeRegistration(
    input: { email: string; displayName: string },
    passwordHash: string,
    meta: RequestMeta,
  ): Promise<void> {
    const { db, mailer, config, now } = this.deps;
    const existing = await db.user.findUnique({
      where: { email: input.email },
      select: { id: true },
    });
    if (existing) {
      await mailer.send({
        kind: 'registration_attempt_existing',
        to: input.email,
        subject: 'Someone tried to create an OrderBridge account with your email',
        text: `An account already uses this email. If this was you, sign in or reset your password at ${config.publicAppUrl}/forgot-password.`,
      });
      return;
    }

    let userId: string;
    try {
      userId = await db.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { email: input.email, passwordHash, displayName: input.displayName },
          select: { id: true },
        });
        await recordAudit(tx, {
          actor: { type: 'USER', userId: user.id },
          action: 'auth.registered',
          target: { type: 'user', id: user.id },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
        });
        return user.id;
      });
    } catch (error) {
      // A concurrent registration for the same email won: nothing more to do.
      if (isUniqueViolation(error)) return;
      throw error;
    }

    await this.sendVerification(userId, input.email, now());
  }

  private async sendVerification(userId: string, email: string, now: Date): Promise<void> {
    const { config, mailer } = this.deps;
    const token = signEmailVerification(
      config.sessionSecret,
      userId,
      email,
      new Date(now.getTime() + VERIFY_TTL_MS),
    );
    const link = `${config.publicAppUrl}/verify-email#token=${token}`;
    await mailer.send({
      kind: 'email_verification',
      to: email,
      subject: 'Verify your email for OrderBridge',
      text: `Confirm your email address by opening this link within 48 hours: ${link}`,
      link,
    });
  }

  async resendVerification(auth: AuthContext) {
    if (!auth.user.emailVerifiedAt)
      await this.sendVerification(auth.user.id, auth.user.email, this.deps.now());
    return {
      status: 'accepted' as const,
      message: 'If your email still needs verifying, we sent a new link.',
    };
  }

  async verifyEmail(token: string, meta: RequestMeta) {
    const { db, config, now } = this.deps;
    const claim = readEmailVerification(config.sessionSecret, token, now());
    if (!claim) throw problems.tokenInvalid();
    await db.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: { id: claim.userId, email: claim.email, emailVerifiedAt: null },
        data: { emailVerifiedAt: now() },
      });
      if (updated.count === 1) {
        await recordAudit(tx, {
          actor: { type: 'USER', userId: claim.userId },
          action: 'auth.email_verified',
          target: { type: 'user', id: claim.userId },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
        });
        return;
      }
      const user = await tx.user.findFirst({
        where: { id: claim.userId, email: claim.email },
        select: { id: true },
      });
      if (!user) throw problems.tokenInvalid();
    });
    return { status: 'accepted' as const, message: 'Your email is verified.' };
  }

  /**
   * Checks the password (or a dummy hash, so unknown accounts take as long). Returns the user when
   * the password matches, otherwise null. Touches neither the throttle nor the audit log.
   */
  private async checkCredentials(input: { email: string; password: string }) {
    const user = await this.deps.db.user.findUnique({
      where: { email: input.email },
      select: {
        id: true,
        email: true,
        displayName: true,
        emailVerifiedAt: true,
        status: true,
        passwordHash: true,
      },
    });
    const ok =
      user && user.status === 'ACTIVE'
        ? await this.hasher.verify(user.passwordHash, input.password)
        : await this.hasher.verifyAgainstDummy(input.password);
    return ok && user ? user : null;
  }

  async login(
    input: { email: string; password: string },
    meta: RequestMeta,
    res: Response,
    presentedSessionId: string | undefined,
  ): Promise<SessionData | MfaChallenge> {
    const { db } = this.deps;
    const at = this.deps.now();
    const key = this.emailHash(input.email);

    const waitSeconds = await this.throttle.begin(key, at);
    if (waitSeconds > 0) throw problems.rateLimited(waitSeconds);
    let user;
    try {
      user = await this.checkCredentials(input);
    } catch (error) {
      await this.throttle.finish(key, 'aborted', at);
      throw error;
    }
    // SEC-003: the outcome is recorded and the slot freed in one transaction. Otherwise a recorded
    // failure would also still count as in flight, and attempts could be refused while fewer checks
    // than the limit had run, so a burst could end without a lock.
    const lockSeconds = await this.throttle.finish(key, user ? 'success' : 'failure', at);

    if (!user) {
      await this.auditLoginFailure(key, lockSeconds, meta);
      throw problems.unauthenticated('Email or password is incorrect.');
    }

    // M7 D-2: with MFA on, the password alone yields a short challenge, never a session.
    if (await isMfaEnrolled(db, user.id)) return this.mfa.challengeFor(user);
    return this.signIn(user, meta, res, presentedSessionId, { secondFactor: null });
  }

  private async auditLoginFailure(key: string, lockSeconds: number, meta: RequestMeta) {
    const { db } = this.deps;
    await recordAudit(db, {
      actor: { type: 'ANONYMOUS' },
      action: 'auth.login_failed',
      requestId: meta.requestId,
      ipHash: meta.ipHash,
      summary: { emailHash: key },
    });
    if (lockSeconds > 0) {
      await recordAudit(db, {
        actor: { type: 'ANONYMOUS' },
        action: 'auth.login_locked',
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { emailHash: key, lockSeconds },
      });
    }
  }

  /**
   * Re-checks the signed-in user's password before a sensitive change (MFA enrolment and disable).
   * Uses the sign-in throttle, so guesses here count towards the same lock-out (SEC-003).
   */
  async recheckPassword(auth: AuthContext, password: string, meta: RequestMeta): Promise<void> {
    const at = this.deps.now();
    const key = this.emailHash(auth.user.email);
    const waitSeconds = await this.throttle.begin(key, at);
    if (waitSeconds > 0) throw problems.rateLimited(waitSeconds);
    let ok: boolean;
    try {
      ok = (await this.checkCredentials({ email: auth.user.email, password }))?.id === auth.user.id;
    } catch (error) {
      await this.throttle.finish(key, 'aborted', at);
      throw error;
    }
    const lockSeconds = await this.throttle.finish(key, ok ? 'success' : 'failure', at);
    if (!ok) {
      await this.auditLoginFailure(key, lockSeconds, meta);
      throw problems.validation([
        { pointer: '/password', code: 'PASSWORD_INCORRECT', message: 'The password is incorrect.' },
      ]);
    }
  }

  /** Creates a session row inside a transaction (sign-in, MFA enrolment and disable rotation). */
  async openSessionInTx(
    tx: Tx,
    userId: string,
    meta: RequestMeta,
    at: Date,
    mfaVerifiedAt: Date | null,
  ) {
    return createSession(tx, this.deps.config, {
      userId,
      ip: meta.ip,
      userAgent: meta.userAgent,
      now: at,
      mfaVerifiedAt,
    });
  }

  /** Sets the cookie of a new session and returns its payload (with the new CSRF token). */
  async finishSession(
    res: Response,
    user: AuthUser,
    session: { id: string; token: string; expiresAt: Date },
    at: Date,
    mfaVerifiedAt: Date | null,
  ): Promise<SessionData> {
    setSessionCookie(res, this.deps.config, session.token, session.expiresAt);
    return this.buildSessionPayload({
      sessionId: session.id,
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        emailVerifiedAt: user.emailVerifiedAt,
      },
      createdAt: at,
      lastSeenAt: at,
      expiresAt: session.expiresAt,
      mfaVerifiedAt,
    });
  }

  /**
   * Opens a session after a successful sign-in. Rotates: a new session every time, and any session
   * presented with the request is revoked. `secondFactor` is set when MFA was part of the sign-in.
   */
  async signIn(
    user: AuthUser,
    meta: RequestMeta,
    res: Response,
    presentedSessionId: string | undefined,
    options: { secondFactor: 'totp' | 'recovery' | null },
  ): Promise<SessionData> {
    const { db } = this.deps;
    const at = this.deps.now();
    const mfaVerifiedAt = options.secondFactor ? at : null;
    const session = await db.$transaction(async (tx) => {
      if (presentedSessionId) {
        await tx.session.updateMany({
          where: { id: presentedSessionId, revokedAt: null },
          data: { revokedAt: at },
        });
      }
      const created = await this.openSessionInTx(tx, user.id, meta, at, mfaVerifiedAt);
      await recordAudit(tx, {
        actor: { type: 'USER', userId: user.id },
        action: 'auth.login_succeeded',
        target: { type: 'session', id: created.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        ...(options.secondFactor ? { summary: { secondFactor: options.secondFactor } } : {}),
      });
      return created;
    });
    return this.finishSession(res, user, session, at, mfaVerifiedAt);
  }

  async logout(auth: AuthContext, meta: RequestMeta, res: Response) {
    const { db, config } = this.deps;
    const at = this.deps.now();
    await db.$transaction(async (tx) => {
      await tx.session.updateMany({
        where: { id: auth.sessionId, revokedAt: null },
        data: { revokedAt: at },
      });
      await recordAudit(tx, {
        actor: { type: 'USER', userId: auth.user.id },
        action: 'auth.logout',
        target: { type: 'session', id: auth.sessionId },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
      });
    });
    clearSessionCookie(res, config);
    return { ok: true as const };
  }

  async listSessions(auth: AuthContext): Promise<SessionSummary[]> {
    const at = this.deps.now();
    const idleCutoff = new Date(at.getTime() - this.deps.config.session.idleMs);
    const rows = await this.deps.db.session.findMany({
      where: {
        userId: auth.user.id,
        revokedAt: null,
        expiresAt: { gt: at },
        lastSeenAt: { gt: idleCutoff },
      },
      orderBy: { lastSeenAt: 'desc' },
      select: { id: true, createdAt: true, lastSeenAt: true, expiresAt: true },
    });
    return rows.map((row) => ({
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      lastSeenAt: row.lastSeenAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      current: row.id === auth.sessionId,
    }));
  }

  async revokeSession(auth: AuthContext, sessionId: string, meta: RequestMeta, res: Response) {
    const { db, config } = this.deps;
    const at = this.deps.now();
    await db.$transaction(async (tx) => {
      // Scoped to the caller: another user's session ID is indistinguishable from a missing one.
      const result = await tx.session.updateMany({
        where: { id: sessionId, userId: auth.user.id, revokedAt: null },
        data: { revokedAt: at },
      });
      if (result.count === 0) throw problems.notFound();
      await recordAudit(tx, {
        actor: { type: 'USER', userId: auth.user.id },
        action: 'auth.session_revoked',
        target: { type: 'session', id: sessionId },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
      });
    });
    if (sessionId === auth.sessionId) clearSessionCookie(res, config);
    return { ok: true as const };
  }

  async revokeAll(auth: AuthContext, meta: RequestMeta, res: Response) {
    const { db, config } = this.deps;
    const at = this.deps.now();
    await db.$transaction(async (tx) => {
      const count = await revokeAllSessionsForUser(tx, auth.user.id, at);
      await recordAudit(tx, {
        actor: { type: 'USER', userId: auth.user.id },
        action: 'auth.sessions_revoked_all',
        target: { type: 'user', id: auth.user.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { revoked: count },
      });
    });
    clearSessionCookie(res, config);
    return { ok: true as const };
  }

  /**
   * Always answers the same way at once. The lookup, the token and the email run in the background,
   * so the response timing does not reveal whether the account exists (SEC-002).
   */
  async requestPasswordReset(email: string, meta: RequestMeta) {
    this.deps.background.run('password-reset', () => this.sendPasswordReset(email, meta));
    return { status: 'accepted' as const, message: ACCEPTED_RESET };
  }

  private async sendPasswordReset(email: string, meta: RequestMeta): Promise<void> {
    const { db, config, mailer } = this.deps;
    const at = this.deps.now();
    const user = await db.user.findUnique({ where: { email }, select: { id: true, status: true } });
    if (user && user.status === 'ACTIVE') {
      const token = randomToken();
      await db.$transaction(async (tx) => {
        // Only the newest link works: older unused links are retired.
        await tx.passwordReset.updateMany({
          where: { userId: user.id, usedAt: null },
          data: { usedAt: at },
        });
        await tx.passwordReset.create({
          data: {
            userId: user.id,
            tokenHash: sha256Hex(token),
            createdAt: at,
            expiresAt: new Date(at.getTime() + RESET_TTL_MS),
          },
        });
        await recordAudit(tx, {
          actor: { type: 'ANONYMOUS' },
          action: 'auth.password_reset_requested',
          target: { type: 'user', id: user.id },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
        });
      });
      const link = `${config.publicAppUrl}/reset-password#token=${token}`;
      await mailer.send({
        kind: 'password_reset',
        to: email,
        subject: 'Reset your OrderBridge password',
        text: `Open this link within 30 minutes to choose a new password: ${link}\nIf you did not ask for this, ignore this email.`,
        link,
      });
    }
  }

  async confirmPasswordReset(
    input: { token: string; password: string },
    meta: RequestMeta,
    res: Response,
  ) {
    const { db, config } = this.deps;
    const at = this.deps.now();
    const reset = await db.passwordReset.findUnique({
      where: { tokenHash: sha256Hex(input.token) },
      include: { user: { select: { id: true, email: true, displayName: true, status: true } } },
    });
    if (!reset || reset.usedAt || reset.expiresAt <= at || reset.user.status !== 'ACTIVE')
      throw problems.tokenInvalid();
    if (isBreachedOrCommon(input.password, [reset.user.email, reset.user.displayName]))
      throw commonPasswordError();

    const passwordHash = await this.hasher.hash(input.password);
    await db.$transaction(async (tx) => {
      const used = await tx.passwordReset.updateMany({
        where: { id: reset.id, usedAt: null },
        data: { usedAt: at },
      });
      if (used.count !== 1) throw problems.tokenInvalid();
      await tx.user.update({ where: { id: reset.user.id }, data: { passwordHash } });
      const revoked = await revokeAllSessionsForUser(tx, reset.user.id, at);
      await recordAudit(tx, {
        actor: { type: 'USER', userId: reset.user.id },
        action: 'auth.password_reset_completed',
        target: { type: 'user', id: reset.user.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { sessionsRevoked: revoked },
      });
    });
    await this.throttle.clear(this.emailHash(reset.user.email));
    clearSessionCookie(res, config);
    return {
      status: 'accepted' as const,
      message: 'Your password was changed. Sign in with the new password.',
    };
  }
}
