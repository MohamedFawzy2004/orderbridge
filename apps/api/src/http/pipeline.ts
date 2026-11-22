import { createHash } from 'node:crypto';
import express, { type Request, type RequestHandler, type Response, type Router } from 'express';
import { canReach } from '@orderbridge/contracts';
import { safeEqual } from '../infra/crypto.js';
import { isDemoBlocked } from '../modules/demo/index.js';
import { assertStepUp, csrfTokenFor } from '../modules/identity/index.js';
import { findActiveMembership } from '../modules/workspaces/index.js';
import type { Deps, HandlerContext, MembershipContext } from './context.js';
import { claimIdempotencyKey } from './idempotency.js';
import { problems } from './problem.js';
import { FileResponse, type AnyRoute } from './route.js';
import { parseInput } from './validate.js';

/** SEC-006: every state-changing request must come from an allowed Origin. */
function checkOrigin(req: Request, deps: Deps): void {
  const origin = req.get('origin');
  if (!origin || !deps.config.appOrigins.includes(origin)) throw problems.csrf();
}

function checkCsrfToken(req: Request, deps: Deps, sessionId: string): void {
  const presented = req.get('x-ob-csrf') ?? '';
  if (!presented || !safeEqual(presented, csrfTokenFor(deps.config.sessionSecret, sessionId))) {
    throw problems.csrf();
  }
}

function hasBody(req: Request): boolean {
  const length = Number(req.get('content-length') ?? '0');
  return length > 0 || req.get('transfer-encoding') !== undefined;
}

/** Reads the raw body under a byte cap (413 above it); nothing is parsed. */
async function readRaw(req: Request, res: Response, maxBytes: number): Promise<Buffer> {
  await new Promise<void>((resolve, reject) => {
    express.raw({ type: () => true, limit: maxBytes })(req, res, (error?: unknown) =>
      error ? reject(error as Error) : resolve(),
    );
  });
  return Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
}

/**
 * Webhook routes (docs/08 §3): no Origin, cookie, session or CSRF — the provider is not a browser.
 * The handler gets the exact bytes and authenticates them by signature before parsing anything.
 */
async function runWebhookRoute(
  route: AnyRoute,
  req: Request,
  res: Response,
  deps: Deps,
  maxBytes: number,
): Promise<void> {
  res.locals.routePattern = `/api/v1${route.path}`;
  res.setHeader('Cache-Control', 'no-store');
  const upload = await readRaw(req, res, maxBytes);
  const ctx: HandlerContext<unknown, unknown> = {
    req,
    res,
    deps,
    requestId: req.requestId,
    ipHash: req.ipHash,
    auth: undefined,
    membership: undefined,
    params: req.params as Record<string, string>,
    body: undefined,
    query: undefined,
    upload,
    idempotency: undefined,
  };
  const result = await route.handler(ctx as never);
  res.status(route.successStatus ?? 200).json(result);
}

/**
 * The access pipeline every route runs through, in this order:
 * Origin → authentication → CSRF token → verified email → workspace membership (404 if absent)
 * → permission (403) → input validation (422) → MFA step-up (401 MFA_REQUIRED) → idempotency
 * → handler.
 * Membership is checked before input validation so a non-member learns nothing (T-034).
 * Webhook routes take their own path (runWebhookRoute).
 */
async function runRoute(route: AnyRoute, req: Request, res: Response, deps: Deps): Promise<void> {
  if (route.access.kind === 'webhook') {
    return runWebhookRoute(route, req, res, deps, route.access.maxBytes);
  }
  res.locals.routePattern = `/api/v1${route.path}`;
  if (route.noStore) res.setHeader('Cache-Control', 'no-store');
  if (typeof req.params.workspaceId === 'string') res.locals.workspaceId = req.params.workspaceId;
  const safeMethod = route.method === 'get';
  if (!safeMethod) checkOrigin(req, deps);

  const auth = req.auth;
  if (route.access.kind !== 'public' && !auth) throw problems.unauthenticated();
  if (
    !safeMethod &&
    auth &&
    route.access.kind !== 'public' &&
    (route.csrf ?? 'token') === 'token'
  ) {
    checkCsrfToken(req, deps, auth.sessionId);
  }
  if (route.verifiedEmail && !auth?.user.emailVerifiedAt) throw problems.emailNotVerified();

  let membership: MembershipContext | undefined;
  if (route.access.kind === 'workspace' && auth) {
    const workspaceId = req.params.workspaceId;
    const found = await findActiveMembership(
      deps.db,
      typeof workspaceId === 'string' ? workspaceId : '',
      auth.user.id,
    );
    if (!found) throw problems.notFound();
    if (!canReach(found.role, route.access.permission)) throw problems.forbidden();
    membership = found;
  }

  let upload: Buffer | undefined;
  if (route.upload) {
    // Read the file only now: unauthenticated callers and non-members never get it buffered.
    if (!route.upload.contentTypes.some((type) => req.is(type)))
      throw problems.unsupportedMediaType();
    upload = await readRaw(req, res, route.upload.maxBytes);
  }

  let body: unknown = undefined;
  if (route.upload) {
    // Idempotency compares the file by hash, never by its bytes.
    body = undefined;
  } else if (route.body) {
    if (hasBody(req) && !req.is('application/json')) throw problems.unsupportedMediaType();
    body = parseInput(route.body, req.body ?? {});
  } else if (
    !safeMethod &&
    hasBody(req) &&
    req.body &&
    Object.keys(req.body as object).length > 0
  ) {
    throw problems.validation(
      [{ pointer: '/', code: 'UNKNOWN_FIELD', message: 'This request takes no body.' }],
      'UNKNOWN_FIELD',
    );
  }
  const query = route.query ? parseInput(route.query, req.query, ['query']) : undefined;

  if (route.stepUp && auth && membership) {
    const rule =
      typeof route.stepUp === 'function'
        ? (route.stepUp as (b: unknown) => 'policy' | 'always' | null)(body)
        : route.stepUp;
    if (rule) await assertStepUp(deps, auth, membership, rule);
  }

  const ctx: HandlerContext<unknown, unknown> = {
    req,
    res,
    deps,
    requestId: req.requestId,
    ipHash: req.ipHash,
    auth,
    membership,
    params: req.params as Record<string, string>,
    body,
    query,
    upload,
    idempotency: undefined,
  };

  const status = route.successStatus ?? 200;
  if (route.idempotent && auth) {
    const claim = await claimIdempotencyKey(deps.db, {
      rawKey: req.get('idempotency-key'),
      scopeId: membership?.workspaceId ?? auth.user.id,
      userId: auth.user.id,
      method: route.method,
      path: req.path,
      body: upload
        ? { fileSha256: createHash('sha256').update(upload).digest('hex'), query }
        : body,
      status,
      now: deps.now(),
    });
    if (claim.replay) {
      res.setHeader('Idempotent-Replayed', 'true');
      res.status(claim.replay.status).json(claim.replay.body);
      return;
    }
    ctx.idempotency = claim.recorder;
    try {
      const result = await route.handler(ctx as never);
      if (!claim.recorder?.recorded) {
        // Every idempotent handler should record inside its transaction; this fallback is not atomic.
        deps.logger.warn(
          { requestId: req.requestId, route: res.locals.routePattern },
          'idempotent handler did not record its response in its transaction',
        );
        await claim.recordOutside?.(result);
      }
      res.status(status).json(result);
    } catch (error) {
      await claim.release?.();
      throw error;
    }
    return;
  }

  const result = await route.handler(ctx as never);
  if (result instanceof FileResponse) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.attachment(result.fileName);
    res.status(status).type(result.contentType).send(result.body);
    return;
  }
  res.status(status).json(result);
}

export function mountRoutes(
  router: Router,
  routes: AnyRoute[],
  deps: Deps,
  limiters: { auth: RequestHandler; reveal: RequestHandler; export: RequestHandler },
): void {
  for (const route of routes) {
    const handlers: RequestHandler[] = [];
    if (deps.config.demoMode && isDemoBlocked(route.method, route.path)) {
      // DR-058: switched off before anything else runs, so nothing is read, sent or changed.
      handlers.push((_req, res) => {
        res.locals.routePattern = `/api/v1${route.path}`;
        throw problems.demoRestricted();
      });
      router[route.method](route.path, ...handlers);
      continue;
    }
    if (route.rateLimit) handlers.push(limiters[route.rateLimit]);
    handlers.push(async (req, res) => {
      await runRoute(route, req, res, deps);
    });
    router[route.method](route.path, ...handlers);
  }
}
