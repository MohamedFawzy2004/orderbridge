import { z } from 'zod';
import {
  AcceptedResponseSchema,
  EmailVerificationConfirmSchema,
  EmailVerificationResendSchema,
  LoginRequestSchema,
  NoContentSchema,
  PasswordResetConfirmSchema,
  PasswordResetRequestSchema,
  RegisterRequestSchema,
  SessionListResponseSchema,
  SessionQuerySchema,
  SessionResponseSchema,
} from '@orderbridge/contracts';
import { requireAuth, type HandlerContext } from '../../http/context.js';
import { problems } from '../../http/problem.js';
import { defineRoute } from '../../http/route.js';
import type { IdentityService, RequestMeta } from './service.js';

function meta(ctx: HandlerContext<unknown, unknown>): RequestMeta {
  return {
    requestId: ctx.requestId,
    ip: ctx.req.ip ?? 'unknown',
    ipHash: ctx.ipHash,
    userAgent: ctx.req.get('user-agent') ?? undefined,
  };
}

const uuidParam = z.uuid();

export function createIdentityRoutes(service: IdentityService) {
  return [
    defineRoute({
      method: 'post',
      path: '/auth/register',
      summary:
        'Create an account; a verification link is emailed (response identical whether or not the email exists)',
      tag: 'identity',
      access: { kind: 'public' },
      csrf: 'origin-only',
      rateLimit: 'auth',
      body: RegisterRequestSchema,
      response: AcceptedResponseSchema,
      successStatus: 202,
      handler: async (ctx) => ({ data: await service.register(ctx.body, meta(ctx)) }),
    }),
    defineRoute({
      method: 'post',
      path: '/auth/email-verification/confirm',
      summary: 'Confirm an email address from a signed link',
      tag: 'identity',
      access: { kind: 'public' },
      csrf: 'origin-only',
      rateLimit: 'auth',
      body: EmailVerificationConfirmSchema,
      response: AcceptedResponseSchema,
      handler: async (ctx) => ({ data: await service.verifyEmail(ctx.body.token, meta(ctx)) }),
    }),
    defineRoute({
      method: 'post',
      path: '/auth/email-verification/resend',
      summary: 'Send a new verification link to the signed-in user',
      tag: 'identity',
      access: { kind: 'session' },
      rateLimit: 'auth',
      body: EmailVerificationResendSchema,
      response: AcceptedResponseSchema,
      successStatus: 202,
      handler: async (ctx) => ({ data: await service.resendVerification(requireAuth(ctx)) }),
    }),
    defineRoute({
      method: 'post',
      path: '/auth/login',
      summary: 'Sign in with email and password; sets the ob_session cookie',
      tag: 'identity',
      access: { kind: 'public' },
      csrf: 'origin-only',
      rateLimit: 'auth',
      body: LoginRequestSchema,
      response: SessionResponseSchema,
      handler: async (ctx) => ({
        data: await service.login(ctx.body, meta(ctx), ctx.res, ctx.auth?.sessionId),
      }),
    }),
    defineRoute({
      method: 'post',
      path: '/auth/logout',
      summary: 'Sign out: revokes the current session',
      tag: 'identity',
      access: { kind: 'session' },
      response: NoContentSchema,
      handler: async (ctx) => ({
        data: await service.logout(requireAuth(ctx), meta(ctx), ctx.res),
      }),
    }),
    defineRoute({
      method: 'get',
      path: '/auth/session',
      summary: 'Current user, memberships and CSRF token',
      tag: 'identity',
      access: { kind: 'session' },
      query: SessionQuerySchema,
      response: SessionResponseSchema,
      handler: async (ctx) => {
        ctx.res.setHeader('Cache-Control', 'no-store');
        return { data: await service.buildSessionPayload(requireAuth(ctx)) };
      },
    }),
    defineRoute({
      method: 'get',
      path: '/auth/sessions',
      summary: "The caller's active sessions",
      tag: 'identity',
      access: { kind: 'session' },
      response: SessionListResponseSchema,
      handler: async (ctx) => ({ data: await service.listSessions(requireAuth(ctx)) }),
    }),
    defineRoute({
      method: 'delete',
      path: '/auth/sessions/:sessionId',
      summary: 'Revoke one of the caller’s own sessions',
      tag: 'identity',
      access: { kind: 'session' },
      response: NoContentSchema,
      handler: async (ctx) => {
        const id = uuidParam.safeParse(ctx.params.sessionId);
        if (!id.success) throw problems.notFound();
        return { data: await service.revokeSession(requireAuth(ctx), id.data, meta(ctx), ctx.res) };
      },
    }),
    defineRoute({
      method: 'post',
      path: '/auth/sessions/revoke-all',
      summary: 'Sign out everywhere: revokes all of the caller’s sessions',
      tag: 'identity',
      access: { kind: 'session' },
      body: z.object({}).strict(),
      response: NoContentSchema,
      handler: async (ctx) => ({
        data: await service.revokeAll(requireAuth(ctx), meta(ctx), ctx.res),
      }),
    }),
    defineRoute({
      method: 'post',
      path: '/auth/password-reset/request',
      summary: 'Email a single-use reset link (identical response whether or not the email exists)',
      tag: 'identity',
      access: { kind: 'public' },
      csrf: 'origin-only',
      rateLimit: 'auth',
      body: PasswordResetRequestSchema,
      response: AcceptedResponseSchema,
      successStatus: 202,
      handler: async (ctx) => ({
        data: await service.requestPasswordReset(ctx.body.email, meta(ctx)),
      }),
    }),
    defineRoute({
      method: 'post',
      path: '/auth/password-reset/confirm',
      summary: 'Set a new password with a reset token; revokes every session of the account',
      tag: 'identity',
      access: { kind: 'public' },
      csrf: 'origin-only',
      rateLimit: 'auth',
      body: PasswordResetConfirmSchema,
      response: AcceptedResponseSchema,
      handler: async (ctx) => ({
        data: await service.confirmPasswordReset(ctx.body, meta(ctx), ctx.res),
      }),
    }),
  ];
}
