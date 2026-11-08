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

export const DisplayNameSchema = z.string().trim().min(1).max(100);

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

export const SessionResponseSchema = z.object({
  data: z.object({
    user: SessionUserSchema,
    memberships: z.array(MembershipSummarySchema),
    csrfToken: z.string(),
    idleExpiresAt: z.iso.datetime(),
    absoluteExpiresAt: z.iso.datetime(),
  }),
});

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
export type MembershipSummary = z.infer<typeof MembershipSummarySchema>;
export type SessionSummary = z.infer<typeof SessionSummarySchema>;
