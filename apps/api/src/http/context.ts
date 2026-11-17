import type { Request, Response } from 'express';
import type { Role } from '@orderbridge/contracts';
import type { Config } from '../config.js';
import type { BackgroundTasks } from '../infra/background.js';
import type { Db } from '../infra/db.js';
import type { Logger } from '../infra/logger.js';
import type { Mailer } from '../infra/mailer.js';
import type { IntegrationNet } from '../modules/integrations/index.js';
import type { IdempotencyRecorder } from './idempotency.js';

export interface Deps {
  config: Config;
  db: Db;
  logger: Logger;
  mailer: Mailer;
  background: BackgroundTasks;
  now: () => Date;
  /** Store network seam (DNS and HTTP); tests inject fakes. Defaults to real DNS + pinned HTTP. */
  integrationNet?: IntegrationNet;
}

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  emailVerifiedAt: Date | null;
}

export interface AuthContext {
  sessionId: string;
  user: AuthUser;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  /** Last second-factor check on this session (sign-in or step-up), or null (M7 D-2). */
  mfaVerifiedAt: Date | null;
}

export interface MembershipContext {
  id: string;
  workspaceId: string;
  role: Role;
}

declare module 'express-serve-static-core' {
  interface Request {
    requestId: string;
    ipHash: string;
    auth?: AuthContext;
  }
}

/** What a route handler receives after the access pipeline has run. */
export interface HandlerContext<Body, Query> {
  req: Request;
  res: Response;
  deps: Deps;
  requestId: string;
  ipHash: string;
  auth: AuthContext | undefined;
  membership: MembershipContext | undefined;
  params: Record<string, string>;
  body: Body;
  query: Query;
  /** Set on `upload` and `webhook` routes: the raw body bytes (already size-capped). */
  upload: Buffer | undefined;
  /** Set on `idempotent` routes: record the response inside the transaction that makes the change. */
  idempotency: IdempotencyRecorder | undefined;
}

/** Narrowing helpers: the route's declared access guarantees these are present. */
export function requireAuth(ctx: { auth: AuthContext | undefined }): AuthContext {
  if (!ctx.auth) throw new Error('route declared session access but no session was attached');
  return ctx.auth;
}

/** Request metadata services put on audit rows. */
export function metaOf(ctx: { requestId: string; ipHash: string }): {
  requestId: string;
  ipHash: string;
} {
  return { requestId: ctx.requestId, ipHash: ctx.ipHash };
}

/** Stores the `{ data }` response in the service's transaction, so it commits with the change. */
export function recordInTx<T>(ctx: {
  idempotency: IdempotencyRecorder | undefined;
}): (tx: Parameters<IdempotencyRecorder['record']>[0], result: T) => Promise<void> {
  return async (tx, result) => {
    await ctx.idempotency?.record(tx, { data: result });
  };
}

export function requireMembership(ctx: {
  membership: MembershipContext | undefined;
}): MembershipContext {
  if (!ctx.membership)
    throw new Error('route declared workspace access but no membership was attached');
  return ctx.membership;
}
