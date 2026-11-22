import { z } from 'zod';

/** Error codes — docs/07_API_CONTRACTS.md §2, plus the M1 additions listed in the M1 report, M3 `ALREADY_CLAIMED` (FR-025) and the M5 COD codes `SEPARATION_OF_DUTIES` and `OVER_ALLOCATION` (docs/07 §3.7). */
export const PROBLEM_CODES = [
  'MALFORMED_REQUEST',
  'CURSOR_FILTER_MISMATCH',
  'UNAUTHENTICATED',
  'MFA_REQUIRED',
  'FORBIDDEN',
  'SEPARATION_OF_DUTIES',
  /** M8 demo mode (FR-053, DR-058): the action is switched off on the fictional demo. */
  'DEMO_RESTRICTED',
  'CSRF_FAILED',
  'EMAIL_NOT_VERIFIED',
  'NOT_FOUND',
  'VERSION_CONFLICT',
  'ALREADY_CLAIMED',
  'ILLEGAL_TRANSITION',
  'OVER_ALLOCATION',
  'DUPLICATE',
  'LAST_OWNER',
  'INVITATION_INVALID',
  'TOKEN_INVALID',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'VALIDATION_FAILED',
  'UNKNOWN_FIELD',
  'IDEMPOTENCY_KEY_REUSED',
  'RATE_LIMITED',
  'EXPORT_TOO_LARGE',
  'INTERNAL',
  'UNAVAILABLE',
] as const;

export type ProblemCode = (typeof PROBLEM_CODES)[number];

export const FieldErrorSchema = z.object({
  pointer: z.string(),
  code: z.string(),
  message: z.string(),
});

export const ProblemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  instance: z.string(),
  code: z.enum(PROBLEM_CODES),
  errors: z.array(FieldErrorSchema).optional(),
  /** ILLEGAL_TRANSITION only (docs/07 §2). */
  currentState: z.string().optional(),
  allowedTransitions: z.array(z.string()).optional(),
});

export type Problem = z.infer<typeof ProblemSchema>;
export type FieldError = z.infer<typeof FieldErrorSchema>;

export const PROBLEM_TYPE_BASE = 'https://orderbridge.invalid/problems/';
