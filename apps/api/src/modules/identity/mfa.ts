import { randomBytes } from 'node:crypto';
import type { Response } from 'express';
import type { MfaStatus, SessionData } from '@orderbridge/contracts';
import { hmacBase64Url, sha256Hex } from '../../infra/crypto.js';
import type { Db, Tx } from '../../infra/db.js';
import { openSecret, sealSecret, type IntegrationKeys } from '../../infra/secret-box.js';
import type { AuthContext, Deps, MembershipContext } from '../../http/context.js';
import { AppError, problems } from '../../http/problem.js';
import { recordAudit } from '../audit/index.js';
import type { IdentityService, RequestMeta } from './service.js';
import { revokeAllSessionsForUser } from './sessions.js';
import { readMfaChallenge, signMfaChallenge } from './signed-token.js';
import { LoginThrottle } from './throttle.js';
import { base32Encode, matchTotp, newTotpSecret, otpauthUri } from './totp.js';

/**
 * TOTP MFA (FR-010, SEC-032, M7 D-2 / DR-055).
 *
 * - Enrolment re-checks the password, shows the key and an `otpauth://` link (no QR code), and
 *   becomes active only after a valid code. Confirming it rotates every session of the user.
 * - Ten single-use recovery codes, stored as a keyed hash. Shown once; regenerating revokes the rest.
 * - Sign-in with MFA: the password step returns a 5-minute challenge, not a session.
 * - Step-up: a verification is valid for 15 minutes on the session that made it.
 * - A code from a step already used is refused (RFC 6238 §5.2), atomically in SQL.
 * - Wrong codes are throttled per user (5 failures, then an exponential lock).
 */
export const STEP_UP_WINDOW_MS = 15 * 60 * 1000;
export const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const RECOVERY_CODE_COUNT = 10;
export const MFA_ISSUER = 'OrderBridge';

/** "Require MFA for OWNER and FINANCE" (M7 D-2). */
const POLICY_ROLES: ReadonlySet<string> = new Set(['OWNER', 'FINANCE']);

/**
 * `policy`: needs a verified session when the workspace requires MFA and the actor is OWNER or
 * FINANCE. `always`: needs one whatever the policy and role (changing the policy itself).
 */
export type StepUpMode = 'policy' | 'always';

type Factor =
  { code: string; recoveryCode?: undefined } | { code?: undefined; recoveryCode: string };
type FactorInput = { code?: string | undefined; recoveryCode?: string | undefined };

function asFactor(input: FactorInput): Factor {
  if (input.code !== undefined) return { code: input.code };
  if (input.recoveryCode !== undefined) return { recoveryCode: input.recoveryCode };
  throw problems.validation([
    { pointer: '/code', code: 'REQUIRED', message: 'Enter the 6-digit code.' },
  ]);
}

export function mfaRequired(enrolled: boolean): AppError {
  return new AppError(
    401,
    'MFA_REQUIRED',
    'Verification required',
    enrolled
      ? 'Confirm it is you with a code from your authenticator app.'
      : 'This workspace requires two-step verification for this action. Set it up under Account security first.',
    { extensions: { mfaEnrolled: enrolled } },
  );
}

function invalidCode(pointer: '/code' | '/recoveryCode'): AppError {
  return problems.validation([
    {
      pointer,
      code: 'MFA_CODE_INVALID',
      message:
        pointer === '/code'
          ? 'That code is not valid. Wait for a new code and try again.'
          : 'That recovery code is not valid or was already used.',
    },
  ]);
}

function notEnrolled(): AppError {
  return problems.validation(
    [
      {
        pointer: '/',
        code: 'MFA_NOT_ENROLLED',
        message: 'Two-step verification is not set up for this account.',
      },
    ],
    'VALIDATION_FAILED',
  );
}

function keysOf(deps: Deps): IntegrationKeys {
  const keys = deps.config.integrations.keys;
  if (!keys) {
    throw new AppError(
      503,
      'UNAVAILABLE',
      'Two-step verification is not configured',
      'This server has no encryption key for authenticator secrets. Ask the administrator to set INTEGRATION_ENCRYPTION_KEY.',
    );
  }
  return keys;
}

/** A recovery code: 10 base32 characters (50 bits), shown as `XXXXX-XXXXX`. */
function newRecoveryCode(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bytes = randomBytes(10);
  let code = '';
  for (const byte of bytes) code += alphabet[byte & 31];
  return code;
}

function displayRecoveryCode(code: string): string {
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

/** Fingerprint of the password hash: a password change voids outstanding sign-in challenges. */
function passwordFingerprint(passwordHash: string): string {
  return sha256Hex(`mfa-challenge:${passwordHash}`).slice(0, 32);
}

export async function isMfaEnrolled(db: Db | Tx, userId: string): Promise<boolean> {
  const row = await db.userMfa.findUnique({ where: { userId }, select: { status: true } });
  return row?.status === 'ACTIVE';
}

export function stepUpUntil(auth: { mfaVerifiedAt: Date | null }, now: Date): Date | null {
  if (!auth.mfaVerifiedAt) return null;
  const until = new Date(auth.mfaVerifiedAt.getTime() + STEP_UP_WINDOW_MS);
  return until > now ? until : null;
}

/**
 * The step-up gate the access pipeline runs on privileged routes (T-044). Throws 401
 * `MFA_REQUIRED` (with `mfaEnrolled`) when a verification is needed and the session has none
 * within the last 15 minutes.
 */
export async function assertStepUp(
  deps: Deps,
  auth: AuthContext,
  membership: MembershipContext,
  mode: StepUpMode,
): Promise<void> {
  if (mode === 'policy') {
    if (!POLICY_ROLES.has(membership.role)) return;
    const workspace = await deps.db.workspace.findUnique({
      where: { id: membership.workspaceId },
      select: { requireMfa: true },
    });
    if (!workspace?.requireMfa) return;
  }
  if (stepUpUntil(auth, deps.now())) return;
  throw mfaRequired(await isMfaEnrolled(deps.db, auth.user.id));
}

export class MfaService {
  /** Wrong-code throttle, per user. In process memory, like the login throttle (SEC-003). */
  readonly throttle: LoginThrottle;

  constructor(
    private readonly deps: Deps,
    private readonly identity: IdentityService,
  ) {
    this.throttle = new LoginThrottle(
      deps.config.rateLimits.loginFailuresBeforeLock,
      deps.config.rateLimits.loginLockBaseSeconds,
    );
  }

  private recoveryHash(userId: string, code: string): string {
    return hmacBase64Url(this.deps.config.sessionSecret, `mfa-recovery:${userId}:${code}`);
  }

  async status(auth: AuthContext): Promise<MfaStatus> {
    const { db } = this.deps;
    const row = await db.userMfa.findUnique({ where: { userId: auth.user.id } });
    const active = row?.status === 'ACTIVE';
    const remaining = active
      ? await db.mfaRecoveryCode.count({
          where: { userId: auth.user.id, usedAt: null, revokedAt: null },
        })
      : 0;
    return {
      enrolled: active,
      enrolledAt: active && row.confirmedAt ? row.confirmedAt.toISOString() : null,
      recoveryCodesRemaining: remaining,
      verifiedUntil: stepUpUntil(auth, this.deps.now())?.toISOString() ?? null,
    };
  }

  // --- factor checks ---------------------------------------------------------------------------

  /**
   * Checks a TOTP code against the user's factor in `status` and consumes its step: the update only
   * succeeds when the step is newer than the last one used, so a replayed or concurrent duplicate
   * code is refused.
   */
  private async consumeTotp(
    userId: string,
    code: string,
    status: 'PENDING' | 'ACTIVE',
  ): Promise<boolean> {
    const { db } = this.deps;
    const row = await db.userMfa.findUnique({ where: { userId } });
    if (!row || row.status !== status) return false;
    const secret = Buffer.from(
      openSecret(keysOf(this.deps), { userId, kind: 'mfa_totp' }, row.secretCiphertext),
      'base64url',
    );
    const step = matchTotp(secret, code, this.deps.now());
    if (step === null) return false;
    const used = await db.userMfa.updateMany({
      where: {
        userId,
        status,
        OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: BigInt(step) } }],
      },
      data: { lastUsedStep: BigInt(step) },
    });
    return used.count === 1;
  }

  private async consumeRecoveryCode(userId: string, code: string): Promise<boolean> {
    const used = await this.deps.db.mfaRecoveryCode.updateMany({
      where: { userId, codeHash: this.recoveryHash(userId, code), usedAt: null, revokedAt: null },
      data: { usedAt: this.deps.now() },
    });
    return used.count === 1;
  }

  /**
   * Throttled second-factor check. Wrong codes are audited; the fifth in a row locks the user's
   * MFA checks with an exponential back-off (429 with Retry-After).
   */
  private async checkFactor(
    userId: string,
    factor: Factor,
    meta: RequestMeta,
    options: { status?: 'PENDING' | 'ACTIVE'; workspaceId?: string } = {},
  ): Promise<'totp' | 'recovery'> {
    const { db } = this.deps;
    const at = this.deps.now();
    const key = `mfa:${userId}`;
    const wait = this.throttle.begin(key, at.getTime());
    if (wait > 0) throw problems.rateLimited(wait);
    let ok: boolean;
    let lockSeconds = 0;
    try {
      ok =
        factor.code !== undefined
          ? await this.consumeTotp(userId, factor.code, options.status ?? 'ACTIVE')
          : await this.consumeRecoveryCode(userId, factor.recoveryCode);
      if (ok) this.throttle.recordSuccess(key);
      else lockSeconds = this.throttle.recordFailure(key, at.getTime());
    } finally {
      this.throttle.end(key);
    }
    const method = factor.code !== undefined ? 'totp' : 'recovery';
    if (!ok) {
      await recordAudit(db, {
        actor: { type: 'USER', userId },
        action: 'auth.mfa_failed',
        target: { type: 'user', id: userId },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { method },
      });
      if (lockSeconds > 0) {
        await recordAudit(db, {
          actor: { type: 'USER', userId },
          action: 'auth.mfa_locked',
          target: { type: 'user', id: userId },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: { lockSeconds },
        });
      }
      throw invalidCode(factor.code !== undefined ? '/code' : '/recoveryCode');
    }
    if (method === 'recovery') {
      const remaining = await db.mfaRecoveryCode.count({
        where: { userId, usedAt: null, revokedAt: null },
      });
      await recordAudit(db, {
        actor: { type: 'USER', userId },
        action: 'auth.mfa_recovery_code_used',
        target: { type: 'user', id: userId },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { remaining },
      });
    }
    return method;
  }

  private async issueRecoveryCodes(tx: Tx, userId: string, now: Date): Promise<string[]> {
    await tx.mfaRecoveryCode.updateMany({
      where: { userId, usedAt: null, revokedAt: null },
      data: { revokedAt: now },
    });
    const codes = new Set<string>();
    while (codes.size < RECOVERY_CODE_COUNT) codes.add(newRecoveryCode());
    await tx.mfaRecoveryCode.createMany({
      data: [...codes].map((code) => ({
        userId,
        codeHash: this.recoveryHash(userId, code),
        createdAt: now,
      })),
    });
    return [...codes].map(displayRecoveryCode);
  }

  // --- enrolment -------------------------------------------------------------------------------

  async startEnrolment(auth: AuthContext, password: string, meta: RequestMeta) {
    const { db } = this.deps;
    const keys = keysOf(this.deps);
    await this.identity.recheckPassword(auth, password, meta);
    const at = this.deps.now();
    const secret = newTotpSecret();
    const sealed = sealSecret(
      keys,
      { userId: auth.user.id, kind: 'mfa_totp' },
      secret.toString('base64url'),
    );
    await db.$transaction(async (tx) => {
      const existing = await tx.userMfa.findUnique({ where: { userId: auth.user.id } });
      if (existing?.status === 'ACTIVE') {
        throw problems.duplicate(
          'Two-step verification is already on. Turn it off first to set up a new app.',
        );
      }
      const data = {
        status: 'PENDING' as const,
        secretCiphertext: sealed.ciphertext,
        keyVersion: sealed.keyVersion,
        lastUsedStep: null,
        confirmedAt: null,
        disabledAt: null,
      };
      if (existing) await tx.userMfa.update({ where: { userId: auth.user.id }, data });
      else await tx.userMfa.create({ data: { userId: auth.user.id, createdAt: at, ...data } });
      await recordAudit(tx, {
        actor: { type: 'USER', userId: auth.user.id },
        action: 'auth.mfa_enrolment_started',
        target: { type: 'user', id: auth.user.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
      });
    });
    const secretBase32 = base32Encode(secret);
    return {
      secret: secretBase32,
      otpauthUri: otpauthUri(secretBase32, MFA_ISSUER, auth.user.email),
      issuer: MFA_ISSUER,
      accountName: auth.user.email,
    };
  }

  /** Activates the factor, issues recovery codes and rotates every session of the user. */
  async confirmEnrolment(auth: AuthContext, code: string, meta: RequestMeta, res: Response) {
    const { db } = this.deps;
    const pending = await db.userMfa.findUnique({
      where: { userId: auth.user.id },
      select: { status: true },
    });
    if (pending?.status !== 'PENDING') {
      throw problems.validation([
        {
          pointer: '/',
          code: 'MFA_NOT_PENDING',
          message: 'Start the setup again: there is no authenticator waiting to be confirmed.',
        },
      ]);
    }
    await this.checkFactor(auth.user.id, { code }, meta, { status: 'PENDING' });
    const at = this.deps.now();
    const result = await db.$transaction(async (tx) => {
      const activated = await tx.userMfa.updateMany({
        where: { userId: auth.user.id, status: 'PENDING' },
        data: { status: 'ACTIVE', confirmedAt: at },
      });
      if (activated.count !== 1) throw problems.versionConflict();
      const recoveryCodes = await this.issueRecoveryCodes(tx, auth.user.id, at);
      const revoked = await revokeAllSessionsForUser(tx, auth.user.id, at);
      const session = await this.identity.openSessionInTx(tx, auth.user.id, meta, at, at);
      await recordAudit(tx, {
        actor: { type: 'USER', userId: auth.user.id },
        action: 'auth.mfa_enabled',
        target: { type: 'user', id: auth.user.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { sessionsRevoked: revoked },
      });
      return { recoveryCodes, session };
    });
    const session: SessionData = await this.identity.finishSession(
      res,
      auth.user,
      result.session,
      at,
      at,
    );
    return { recoveryCodes: result.recoveryCodes, session };
  }

  // --- verification ----------------------------------------------------------------------------

  /** Step-up on the current session: privileged actions are allowed for the next 15 minutes. */
  async verify(auth: AuthContext, input: FactorInput, meta: RequestMeta) {
    const { db } = this.deps;
    if (!(await isMfaEnrolled(db, auth.user.id))) throw notEnrolled();
    const method = await this.checkFactor(auth.user.id, asFactor(input), meta);
    const at = this.deps.now();
    await db.$transaction(async (tx) => {
      await tx.session.updateMany({
        where: { id: auth.sessionId, revokedAt: null },
        data: { mfaVerifiedAt: at },
      });
      await recordAudit(tx, {
        actor: { type: 'USER', userId: auth.user.id },
        action: 'auth.mfa_verified',
        target: { type: 'session', id: auth.sessionId },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { method },
      });
    });
    const remaining = await db.mfaRecoveryCode.count({
      where: { userId: auth.user.id, usedAt: null, revokedAt: null },
    });
    return {
      verifiedUntil: new Date(at.getTime() + STEP_UP_WINDOW_MS).toISOString(),
      recoveryCodesRemaining: remaining,
    };
  }

  /** Issued by `login` once the password is accepted for a user with MFA. */
  challengeFor(user: { id: string; passwordHash: string }) {
    const expiresAt = new Date(this.deps.now().getTime() + MFA_CHALLENGE_TTL_MS);
    return {
      mfaRequired: true as const,
      challengeToken: signMfaChallenge(
        this.deps.config.sessionSecret,
        user.id,
        passwordFingerprint(user.passwordHash),
        expiresAt,
      ),
      expiresAt: expiresAt.toISOString(),
    };
  }

  /** Second step of sign-in: exchanges the challenge and a factor for a new, verified session. */
  async completeChallenge(
    input: { challengeToken: string } & FactorInput,
    meta: RequestMeta,
    res: Response,
    presentedSessionId: string | undefined,
  ): Promise<SessionData> {
    const { db, config } = this.deps;
    const claim = readMfaChallenge(config.sessionSecret, input.challengeToken, this.deps.now());
    if (!claim) throw problems.tokenInvalid();
    const user = await db.user.findUnique({
      where: { id: claim.userId },
      select: {
        id: true,
        email: true,
        displayName: true,
        emailVerifiedAt: true,
        status: true,
        passwordHash: true,
      },
    });
    if (
      !user ||
      user.status !== 'ACTIVE' ||
      passwordFingerprint(user.passwordHash) !== claim.passwordFingerprint ||
      !(await isMfaEnrolled(db, user.id))
    ) {
      throw problems.tokenInvalid();
    }
    const method = await this.checkFactor(user.id, asFactor(input), meta);
    return this.identity.signIn(user, meta, res, presentedSessionId, { secondFactor: method });
  }

  // --- maintenance -----------------------------------------------------------------------------

  async regenerateRecoveryCodes(auth: AuthContext, code: string, meta: RequestMeta) {
    const { db } = this.deps;
    if (!(await isMfaEnrolled(db, auth.user.id))) throw notEnrolled();
    await this.checkFactor(auth.user.id, { code }, meta);
    const at = this.deps.now();
    const recoveryCodes = await db.$transaction(async (tx) => {
      const codes = await this.issueRecoveryCodes(tx, auth.user.id, at);
      await recordAudit(tx, {
        actor: { type: 'USER', userId: auth.user.id },
        action: 'auth.mfa_recovery_codes_regenerated',
        target: { type: 'user', id: auth.user.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
      });
      return codes;
    });
    return { recoveryCodes };
  }

  /** Turns MFA off: needs the password and a factor; rotates every session of the user. */
  async disable(
    auth: AuthContext,
    input: { password: string } & FactorInput,
    meta: RequestMeta,
    res: Response,
  ): Promise<SessionData> {
    const { db } = this.deps;
    if (!(await isMfaEnrolled(db, auth.user.id))) throw notEnrolled();
    await this.identity.recheckPassword(auth, input.password, meta);
    await this.checkFactor(auth.user.id, asFactor(input), meta);
    const at = this.deps.now();
    const session = await db.$transaction(async (tx) => {
      const disabled = await tx.userMfa.updateMany({
        where: { userId: auth.user.id, status: 'ACTIVE' },
        data: { status: 'DISABLED', disabledAt: at },
      });
      if (disabled.count !== 1) throw problems.versionConflict();
      await tx.mfaRecoveryCode.updateMany({
        where: { userId: auth.user.id, usedAt: null, revokedAt: null },
        data: { revokedAt: at },
      });
      const revoked = await revokeAllSessionsForUser(tx, auth.user.id, at);
      const created = await this.identity.openSessionInTx(tx, auth.user.id, meta, at, null);
      await recordAudit(tx, {
        actor: { type: 'USER', userId: auth.user.id },
        action: 'auth.mfa_disabled',
        target: { type: 'user', id: auth.user.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { sessionsRevoked: revoked },
      });
      return created;
    });
    return this.identity.finishSession(res, auth.user, session, at, null);
  }
}
