import { z } from 'zod';
import { RoleSchema } from './roles.js';

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

/** Emails are compared case-insensitively; the server stores the trimmed lower-case form. */
export const EmailSchema = z
  .string()
  .trim()
  .max(254)
  .pipe(z.email())
  .transform((value) => value.toLowerCase());

/** SEC-001: length only (12..128), no composition rules; the breached-list check is server-side. */
export const PasswordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH);

/** Opaque single-use tokens are 256-bit values encoded as base64url (43 characters). */
export const OpaqueTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** Email verification tokens are signed, self-describing strings. */
export const SignedTokenSchema = z
  .string()
  .min(20)
  .max(512)
  .regex(/^[A-Za-z0-9_.-]+$/);

/**
 * Names other members see (team list, audit, invitations). Line breaks, other control characters
 * and bidirectional overrides are refused so a name cannot fake extra lines or reorder text
 * (SEC-038, F-M8-2).
 */
// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
export const NAME_FORBIDDEN_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;

export const DisplayNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((value) => !NAME_FORBIDDEN_CHARACTERS.test(value), {
    message: 'Use visible characters only.',
  });

export const LoginRequestSchema = z
  .object({ email: EmailSchema, password: z.string().min(1).max(PASSWORD_MAX_LENGTH) })
  .strict();

export const RegisterRequestSchema = z
  .object({ email: EmailSchema, password: PasswordSchema, displayName: DisplayNameSchema })
  .strict();

export const EmailVerificationConfirmSchema = z.object({ token: SignedTokenSchema }).strict();
export const EmailVerificationResendSchema = z.object({}).strict();

export const PasswordResetRequestSchema = z.object({ email: EmailSchema }).strict();

export const PasswordResetConfirmSchema = z
  .object({ token: OpaqueTokenSchema, password: PasswordSchema })
  .strict();

export const MembershipSummarySchema = z.object({
  workspaceId: z.uuid(),
  workspaceName: z.string(),
  role: RoleSchema,
});

export const SessionUserSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  emailVerified: z.boolean(),
});

/**
 * `GET /auth/session?peek=true` reads the session without counting as activity, so it does not move
 * the idle limit (DR-017). Used only by the expiry warning; every other request counts as activity.
 */
export const SessionQuerySchema = z
  .object({
    peek: z
      .enum(['true'])
      .optional()
      .describe('true: read without extending the idle limit (expiry warning re-check)'),
  })
  .strict();

/** MFA state of the signed-in user and session (FR-010, M7 D-2). */
export const SessionMfaSchema = z.object({
  /** The user has a confirmed authenticator app. */
  enrolled: z.boolean(),
  /** End of the step-up window (15 min after the last verification), or null when not verified. */
  verifiedUntil: z.iso.datetime().nullable(),
});

export const SessionDataSchema = z.object({
  user: SessionUserSchema,
  memberships: z.array(MembershipSummarySchema),
  csrfToken: z.string(),
  idleExpiresAt: z.iso.datetime(),
  absoluteExpiresAt: z.iso.datetime(),
  mfa: SessionMfaSchema,
});

export const SessionResponseSchema = z.object({ data: SessionDataSchema });

// --- MFA (FR-010, SEC-032, M7 D-2) -------------------------------------------------------------

/** A 6-digit TOTP code (RFC 6238, 30-second steps). */
export const TotpCodeSchema = z.string().regex(/^[0-9]{6}$/, 'Enter the 6-digit code.');

/** A recovery code: 10 base32 characters, shown as `XXXXX-XXXXX`; case, spaces and dashes ignored. */
export const RecoveryCodeSchema = z
  .string()
  .max(32)
  .transform((value) => value.replace(/[\s-]/g, '').toUpperCase())
  .pipe(z.string().regex(/^[A-Z2-7]{10}$/, 'Enter a recovery code like ABCDE-23456.'));

/** One second factor: an authenticator code or a single-use recovery code, never both. */
const secondFactor = {
  code: TotpCodeSchema.optional(),
  recoveryCode: RecoveryCodeSchema.optional(),
};
function exactlyOneFactor(value: { code?: string | undefined; recoveryCode?: string | undefined }) {
  return (value.code === undefined) !== (value.recoveryCode === undefined);
}
const ONE_FACTOR = { message: 'Send either code or recoveryCode.', path: ['code'] };

/** `POST /auth/login` answers with a challenge instead of a session when the user has MFA. */
export const MfaChallengeSchema = z.object({
  mfaRequired: z.literal(true),
  challengeToken: z.string(),
  expiresAt: z.iso.datetime(),
});

export const LoginResponseSchema = z.object({
  data: z.union([SessionDataSchema, MfaChallengeSchema]),
});

export const MfaChallengeRequestSchema = z
  .object({ challengeToken: SignedTokenSchema, ...secondFactor })
  .strict()
  .refine(exactlyOneFactor, ONE_FACTOR);

export const MfaStatusSchema = z.object({
  enrolled: z.boolean(),
  enrolledAt: z.iso.datetime().nullable(),
  recoveryCodesRemaining: z.number().int().min(0),
  verifiedUntil: z.iso.datetime().nullable(),
});
export const MfaStatusResponseSchema = z.object({ data: MfaStatusSchema });

/** Starting enrolment re-checks the password, so a stolen session cannot bind its own app. */
export const MfaEnrolStartRequestSchema = z
  .object({ password: z.string().min(1).max(PASSWORD_MAX_LENGTH) })
  .strict();
export const MfaEnrolStartResponseSchema = z.object({
  data: z.object({
    /** Base32 key for manual entry. No QR code (M7 D-2). */
    secret: z.string(),
    otpauthUri: z.string(),
    issuer: z.string(),
    accountName: z.string(),
  }),
});

export const MfaEnrolConfirmRequestSchema = z.object({ code: TotpCodeSchema }).strict();
/** Recovery codes are shown once. The session is rotated, so the response carries the new one. */
export const MfaRecoveryCodesSchema = z.array(z.string()).length(10);
export const MfaEnrolConfirmResponseSchema = z.object({
  data: z.object({ recoveryCodes: MfaRecoveryCodesSchema, session: SessionDataSchema }),
});

export const MfaVerifyRequestSchema = z
  .object(secondFactor)
  .strict()
  .refine(exactlyOneFactor, ONE_FACTOR);
export const MfaVerifyResponseSchema = z.object({
  data: z.object({ verifiedUntil: z.iso.datetime(), recoveryCodesRemaining: z.number().int() }),
});

export const MfaRegenerateRequestSchema = z.object({ code: TotpCodeSchema }).strict();
export const MfaRegenerateResponseSchema = z.object({
  data: z.object({ recoveryCodes: MfaRecoveryCodesSchema }),
});

export const MfaDisableRequestSchema = z
  .object({ password: z.string().min(1).max(PASSWORD_MAX_LENGTH), ...secondFactor })
  .strict()
  .refine(exactlyOneFactor, ONE_FACTOR);

export const SessionSummarySchema = z.object({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  current: z.boolean(),
});

export const SessionListResponseSchema = z.object({ data: z.array(SessionSummarySchema) });

export const AcceptedResponseSchema = z.object({
  data: z.object({ status: z.literal('accepted'), message: z.string() }),
});

export type LoginRequest = z.infer<typeof LoginRequestSchema>;
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;
export type SessionResponse = z.infer<typeof SessionResponseSchema>;
export type SessionData = SessionResponse['data'];
export type SessionMfa = z.infer<typeof SessionMfaSchema>;
export type LoginResponse = z.infer<typeof LoginResponseSchema>;
export type MfaChallenge = z.infer<typeof MfaChallengeSchema>;
export type MfaStatus = z.infer<typeof MfaStatusSchema>;
export type MembershipSummary = z.infer<typeof MembershipSummarySchema>;
export type SessionSummary = z.infer<typeof SessionSummarySchema>;
