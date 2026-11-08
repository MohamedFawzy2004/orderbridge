import type { Request, Response } from 'express';
import type { Role } from '@orderbridge/contracts';
import type { Config } from '../config.js';
import type { Db } from '../infra/db.js';
import type { Logger } from '../infra/logger.js';
import type { Mailer } from '../infra/mailer.js';

export interface Deps {
  config: Config;
  db: Db;
  logger: Logger;
  mailer: Mailer;
  now: () => Date;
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
}

/** Narrowing helpers: the route's declared access guarantees these are present. */
export function requireAuth(ctx: { auth: AuthContext | undefined }): AuthContext {
  if (!ctx.auth) throw new Error('route declared session access but no session was attached');
  return ctx.auth;
}

export function requireMembership(ctx: {
  membership: MembershipContext | undefined;
}): MembershipContext {
  if (!ctx.membership)
    throw new Error('route declared workspace access but no membership was attached');
  return ctx.membership;
}
