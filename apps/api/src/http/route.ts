import type { ZodType, z } from 'zod';
import type { PermissionKey } from '@orderbridge/contracts';
import type { HandlerContext } from './context.js';

/**
 * MFA step-up (M7 D-2, T-044). `policy`: the workspace's "Require MFA for OWNER and FINANCE" applies.
 * `always`: an MFA-verified session is needed whatever the policy (changing the policy itself).
 */
export type StepUpRule = 'policy' | 'always';

/**
 * Every route declares its access rule (deny-by-default, SEC-008). There is no way to register a
 * route without one: `defineRoute` is the only registration path and the route-inventory test
 * (T-033) asserts that every mounted Express route came from it.
 */
export type Access =
  | { kind: 'public' }
  | { kind: 'session' }
  | { kind: 'workspace'; permission: PermissionKey }
  /**
   * Provider webhook (SEC-015, SEC-006 exemption for `/webhooks/*`): no cookie, session, Origin or
   * CSRF; the handler authenticates the raw body by signature. Mounted before the JSON parser.
   */
  | { kind: 'webhook'; maxBytes: number };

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
  tag:
    | 'identity'
    | 'workspaces'
    | 'audit'
    | 'orders'
    | 'customers'
    | 'imports'
    | 'shipments'
    | 'exceptions'
    | 'returns'
    | 'cod'
    | 'settings'
    | 'integrations'
    | 'jobs'
    | 'reporting'
    | 'system'
    | 'webhooks';
  access: Access;
  csrf?: CsrfMode;
  /** Requires `Idempotency-Key` (docs/07 §1 — POST creates). */
  idempotent?: boolean;
  /** `auth`: per-IP limit for credential routes. `reveal`: per-user limit on PII reveals (T-038). */
  rateLimit?: 'auth' | 'reveal' | 'export';
  /**
   * The request body is a raw file (M2-D1), not JSON. It is read only after authentication,
   * membership and permission checks pass, and is capped at `maxBytes` (413 above it).
   */
  upload?: { contentTypes: readonly string[]; maxBytes: number };
  /** The handler returns a `FileResponse` (a download) instead of a JSON body. */
  download?: { contentType: string };
  /** Sends `Cache-Control: no-store` on every response, including errors and idempotent replays. */
  noStore?: boolean;
  /** Requires a verified email before the handler runs. */
  verifiedEmail?: boolean;
  /**
   * Privileged action (M7 D-2): needs an MFA-verified session (15 min) under the rule. A function
   * decides from the validated body, for routes where only some actions are privileged.
   * Workspace routes only.
   */
  stepUp?: StepUpRule | ((body: B extends ZodType ? z.output<B> : undefined) => StepUpRule | null);
  body?: B;
  query?: Q;
  /** JSON response schema. Omitted only on `download` routes. */
  response?: ZodType;
  successStatus?: number;
  handler: (
    ctx: HandlerContext<
      B extends ZodType ? z.output<B> : undefined,
      Q extends ZodType ? z.output<Q> : undefined
    >,
  ) => Promise<unknown>;
}

/** A file download produced by a `download` route. */
export class FileResponse {
  constructor(
    readonly body: string,
    readonly contentType: string,
    readonly fileName: string,
  ) {}
}

export type AnyRoute = RouteDef<ZodType | undefined, ZodType | undefined>;

export function defineRoute<
  B extends ZodType | undefined = undefined,
  Q extends ZodType | undefined = undefined,
>(def: RouteDef<B, Q>): AnyRoute {
  if (!def.access)
    throw new Error(`Route ${def.method.toUpperCase()} ${def.path} has no access rule`);
  if (!def.response && !def.download) throw new Error(`Route ${def.path} needs a response schema`);
  if (def.upload && def.body)
    throw new Error(`Upload route ${def.path} cannot also take a JSON body`);
  if ((def.access.kind === 'webhook') !== def.path.startsWith('/webhooks/')) {
    throw new Error(`Route ${def.path}: webhook access is for /webhooks/* paths only`);
  }
  if (def.access.kind === 'webhook' && (def.method !== 'post' || def.body || def.idempotent)) {
    throw new Error(`Webhook route ${def.path} must be a POST without a JSON body or idempotency`);
  }
  if (def.stepUp && def.access.kind !== 'workspace') {
    throw new Error(`Route ${def.path}: stepUp is for workspace routes only`);
  }
  if (def.access.kind === 'workspace' && !def.path.startsWith('/workspaces/:workspaceId')) {
    throw new Error(`Workspace route ${def.path} must be scoped by /workspaces/:workspaceId`);
  }
  return def as unknown as AnyRoute;
}
