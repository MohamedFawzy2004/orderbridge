import type { ZodType, z } from 'zod';
import type { PermissionKey } from '@orderbridge/contracts';
import type { HandlerContext } from './context.js';

/**
 * Every route declares its access rule (deny-by-default, SEC-008). There is no way to register a
 * route without one: `defineRoute` is the only registration path and the route-inventory test
 * (T-033) asserts that every mounted Express route came from it.
 */
export type Access =
  { kind: 'public' } | { kind: 'session' } | { kind: 'workspace'; permission: PermissionKey };

/**
 * CSRF model (SEC-006): non-GET routes require the session-bound `X-OB-CSRF` header plus an allowed
 * Origin. Pre-session routes (login, register, reset, invitation accept) use the Origin check only.
 */
export type CsrfMode = 'token' | 'origin-only';

export type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

export interface RouteDef<
  B extends ZodType | undefined = ZodType | undefined,
  Q extends ZodType | undefined = ZodType | undefined,
> {
  method: Method;
  /** Path relative to `/api/v1`, Express syntax. Workspace routes start with `/workspaces/:workspaceId`. */
  path: string;
  summary: string;
  tag: 'identity' | 'workspaces' | 'audit';
  access: Access;
  csrf?: CsrfMode;
  /** Requires `Idempotency-Key` (docs/07 §1 — POST creates). */
  idempotent?: boolean;
  rateLimit?: 'auth';
  /** Requires a verified email before the handler runs. */
  verifiedEmail?: boolean;
  body?: B;
  query?: Q;
  response: ZodType;
  successStatus?: number;
  handler: (
    ctx: HandlerContext<
      B extends ZodType ? z.output<B> : undefined,
      Q extends ZodType ? z.output<Q> : undefined
    >,
  ) => Promise<unknown>;
}

export type AnyRoute = RouteDef<ZodType | undefined, ZodType | undefined>;

export function defineRoute<
  B extends ZodType | undefined = undefined,
  Q extends ZodType | undefined = undefined,
>(def: RouteDef<B, Q>): AnyRoute {
  if (!def.access)
    throw new Error(`Route ${def.method.toUpperCase()} ${def.path} has no access rule`);
  if (def.access.kind === 'workspace' && !def.path.startsWith('/workspaces/:workspaceId')) {
    throw new Error(`Workspace route ${def.path} must be scoped by /workspaces/:workspaceId`);
  }
  return def as unknown as AnyRoute;
}
