import type { Request, RequestHandler, Response, Router } from 'express';
import { canReach } from '@orderbridge/contracts';
import { safeEqual } from '../infra/crypto.js';
import { csrfTokenFor } from '../modules/identity/index.js';
import { findActiveMembership } from '../modules/workspaces/index.js';
import type { Deps, HandlerContext, MembershipContext } from './context.js';
import { claimIdempotencyKey } from './idempotency.js';
import { problems } from './problem.js';
import type { AnyRoute } from './route.js';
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

/**
 * The access pipeline every route runs through, in this order:
 * Origin → authentication → CSRF token → verified email → workspace membership (404 if absent)
 * → permission (403) → input validation (422) → idempotency → handler.
 * Membership is checked before input validation so a non-member learns nothing (T-034).
 */
async function runRoute(route: AnyRoute, req: Request, res: Response, deps: Deps): Promise<void> {
  res.locals.routePattern = `/api/v1${route.path}`;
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

  let body: unknown = undefined;
  if (route.body) {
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
      body,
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
  res.status(status).json(result);
}

export function mountRoutes(
  router: Router,
  routes: AnyRoute[],
  deps: Deps,
  authLimiter: RequestHandler,
): void {
  for (const route of routes) {
    const handlers: RequestHandler[] = [];
    if (route.rateLimit === 'auth') handlers.push(authLimiter);
    handlers.push(async (req, res) => {
      await runRoute(route, req, res, deps);
    });
    router[route.method](route.path, ...handlers);
  }
}
