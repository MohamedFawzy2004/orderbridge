import type { Problem } from '@orderbridge/contracts';

/**
 * Thin fetch wrapper for /api/v1. Same-origin cookies only; state-changing calls carry the
 * session-bound CSRF header (SEC-006). Errors are RFC 9457 problems turned into ApiError so screens
 * can show the title, field errors and the request ID (SCR-22).
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: string,
    readonly requestId: string | undefined,
    readonly fieldErrors: { pointer: string; code: string; message: string }[] = [],
    readonly retryAfterSeconds: number | undefined = undefined,
  ) {
    super(detail);
    this.name = 'ApiError';
  }
  get isNetwork() {
    return this.status === 0;
  }
}

let csrfToken = '';
export function setCsrfToken(token: string) {
  csrfToken = token;
}

/** Listeners for "your session ended" (401 on a call that had a session). */
const unauthenticatedListeners = new Set<() => void>();
export function onUnauthenticated(listener: () => void): () => void {
  unauthenticatedListeners.add(listener);
  return () => unauthenticatedListeners.delete(listener);
}

export async function parseProblem(res: Response): Promise<ApiError> {
  let body: Partial<Problem> & { errors?: ApiError['fieldErrors'] } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    /* not JSON (proxy error page): fall through to a generic error */
  }
  const requestId =
    body.instance?.replace(/^urn:request:/, '') ?? res.headers.get('x-request-id') ?? undefined;
  const retryAfter = res.headers.get('retry-after');
  return new ApiError(
    res.status,
    body.code ?? 'INTERNAL',
    body.detail ?? 'Something went wrong.',
    requestId,
    body.errors ?? [],
    retryAfter ? Number(retryAfter) : undefined,
  );
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** The API accepts only a UUID as `Idempotency-Key` (docs/07 §1); anything else is a 422. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A non-UUID key is a programming error: fail here (and in mocked tests), not at the API. */
function checkedKey(key: string): string {
  if (!UUID.test(key)) throw new Error('Idempotency-Key must be a UUID.');
  return key;
}

export async function api<T>(
  method: Method,
  path: string,
  options: { body?: unknown; idempotencyKey?: string; signal?: AbortSignal } = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['X-OB-CSRF'] = csrfToken;
  if (options.idempotencyKey !== undefined) {
    headers['Idempotency-Key'] = checkedKey(options.idempotencyKey);
  }
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    });
  } catch {
    throw new ApiError(
      0,
      'NETWORK',
      'You appear to be offline or the server is unreachable.',
      undefined,
    );
  }
  if (!res.ok) {
    const error = await parseProblem(res);
    if (error.status === 401 && path !== '/auth/login' && path !== '/auth/session') {
      for (const listener of unauthenticatedListeners) listener();
    }
    throw error;
  }
  return (await res.json()) as T;
}

/**
 * Uploads a file as the raw request body (M2-D1). The server reads it only after authorization and
 * caps its size; the client never parses or evaluates the file.
 */
export async function apiUpload<T>(
  path: string,
  file: Blob,
  options: { idempotencyKey: string },
): Promise<T> {
  const idempotencyKey = checkedKey(options.idempotencyKey);
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'text/csv',
        'X-OB-CSRF': csrfToken,
        'Idempotency-Key': idempotencyKey,
      },
      credentials: 'same-origin',
      body: file,
    });
  } catch {
    throw new ApiError(
      0,
      'NETWORK',
      'You appear to be offline or the server is unreachable.',
      undefined,
    );
  }
  if (!res.ok) {
    const error = await parseProblem(res);
    if (error.status === 401) for (const listener of unauthenticatedListeners) listener();
    throw error;
  }
  return (await res.json()) as T;
}

/** Maps API field pointers (`/email`) to form field names (`email`). */
export function fieldErrorsByName(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) return {};
  const out: Record<string, string> = {};
  for (const e of error.fieldErrors) {
    const name = e.pointer.replace(/^\//, '').split('/')[0] ?? '';
    if (name && !out[name]) out[name] = e.message;
  }
  return out;
}
