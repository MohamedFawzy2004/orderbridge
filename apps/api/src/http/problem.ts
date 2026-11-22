import type { Response } from 'express';
import type { FieldError, ProblemCode } from '@orderbridge/contracts';
import { PROBLEM_TYPE_BASE } from '@orderbridge/contracts';

/** RFC 9457 problem details (docs/07 §2). Bodies never include stack traces, SQL or secrets. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: ProblemCode,
    readonly title: string,
    readonly detail?: string,
    readonly extra: {
      errors?: FieldError[];
      headers?: Record<string, string>;
      /** Extra problem members, for example `currentState` (docs/07 §2). */
      extensions?: Record<string, unknown>;
    } = {},
  ) {
    super(detail ?? title);
    this.name = 'AppError';
  }
}

export const problems = {
  malformed: (detail = 'The request body could not be parsed.') =>
    new AppError(400, 'MALFORMED_REQUEST', 'Malformed request', detail),
  unauthenticated: (detail = 'Sign in to continue.') =>
    new AppError(401, 'UNAUTHENTICATED', 'Authentication required', detail),
  forbidden: (detail = "You don't have access to this. Ask a workspace owner.") =>
    new AppError(403, 'FORBIDDEN', 'Forbidden', detail),
  demoRestricted: () =>
    new AppError(
      403,
      'DEMO_RESTRICTED',
      'Not available in the demo',
      'This action is switched off in the fictional demo.',
    ),
  csrf: () =>
    new AppError(
      403,
      'CSRF_FAILED',
      'Request blocked',
      'The request could not be verified. Reload the page and try again.',
    ),
  emailNotVerified: () =>
    new AppError(
      403,
      'EMAIL_NOT_VERIFIED',
      'Email not verified',
      'Verify your email address first.',
    ),
  notFound: () => new AppError(404, 'NOT_FOUND', 'Not found', 'The resource does not exist.'),
  versionConflict: () =>
    new AppError(
      409,
      'VERSION_CONFLICT',
      'Conflict',
      'This item changed since you opened it. Reload and try again.',
    ),
  duplicate: (detail: string) => new AppError(409, 'DUPLICATE', 'Duplicate', detail),
  illegalTransition: (
    detail: string,
    currentState: string,
    allowedTransitions: readonly string[],
  ) =>
    new AppError(409, 'ILLEGAL_TRANSITION', 'Transition not allowed', detail, {
      extensions: { currentState, allowedTransitions: [...allowedTransitions] },
    }),
  lastOwner: () =>
    new AppError(409, 'LAST_OWNER', 'Last owner', 'A workspace must keep at least one owner.'),
  invitationInvalid: () =>
    new AppError(
      410,
      'INVITATION_INVALID',
      'Invitation not valid',
      'This invitation is no longer valid.',
    ),
  tokenInvalid: () =>
    new AppError(
      410,
      'TOKEN_INVALID',
      'Link not valid',
      'This link is no longer valid. Request a new one.',
    ),
  tooLarge: () =>
    new AppError(413, 'PAYLOAD_TOO_LARGE', 'Payload too large', 'The request body is too large.'),
  unsupportedMediaType: () =>
    new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported media type', 'Send application/json.'),
  validation: (errors: FieldError[], code: ProblemCode = 'VALIDATION_FAILED') =>
    new AppError(422, code, 'Validation failed', 'Some fields are not valid.', { errors }),
  idempotencyReused: () =>
    new AppError(
      422,
      'IDEMPOTENCY_KEY_REUSED',
      'Idempotency key reused',
      'This Idempotency-Key was used with a different request.',
    ),
  rateLimited: (retryAfterSeconds: number) =>
    new AppError(429, 'RATE_LIMITED', 'Too many requests', 'Too many attempts. Try again later.', {
      headers: { 'Retry-After': String(Math.max(1, Math.ceil(retryAfterSeconds))) },
    }),
  internal: () =>
    new AppError(
      500,
      'INTERNAL',
      'Internal error',
      'Something went wrong. Quote the request ID if you contact support.',
    ),
  unavailable: () =>
    new AppError(503, 'UNAVAILABLE', 'Unavailable', 'The service is temporarily unavailable.'),
};

export function sendProblem(res: Response, error: AppError, requestId: string): void {
  for (const [name, value] of Object.entries(error.extra.headers ?? {})) res.setHeader(name, value);
  res
    .status(error.status)
    .type('application/problem+json')
    .send(
      JSON.stringify({
        type: `${PROBLEM_TYPE_BASE}${error.code.toLowerCase().replace(/_/g, '-')}`,
        title: error.title,
        status: error.status,
        detail: error.detail,
        instance: `urn:request:${requestId}`,
        code: error.code,
        ...(error.extra.errors ? { errors: error.extra.errors } : {}),
        ...(error.extra.extensions ?? {}),
      }),
    );
}
