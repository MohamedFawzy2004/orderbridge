import {
  CreateInvitationRequestSchema,
  CreateWorkspaceRequestSchema,
  InvitationAcceptResponseSchema,
  InvitationListResponseSchema,
  InvitationPreviewResponseSchema,
  InvitationResponseSchema,
  InvitationTokenRequestSchema,
  MemberListResponseSchema,
  MemberResponseSchema,
  NoContentSchema,
  UpdateMemberRequestSchema,
  UpdateWorkspaceSettingsRequestSchema,
  WorkspaceResponseSchema,
} from '@orderbridge/contracts';
import { requireAuth, requireMembership, type HandlerContext } from '../../http/context.js';
import { defineRoute } from '../../http/route.js';
import type { InTx, Meta, WorkspaceService } from './service.js';

const meta = (ctx: HandlerContext<unknown, unknown>): Meta => ({
  requestId: ctx.requestId,
  ipHash: ctx.ipHash,
});
const WS = '/workspaces/:workspaceId';

/** Stores the `{ data }` response in the service's transaction, so it commits with the change. */
const recordInTx =
  <T>(ctx: HandlerContext<unknown, unknown>): InTx<T> =>
  async (tx, result) => {
    await ctx.idempotency?.record(tx, { data: result });
  };

export function createWorkspaceRoutes(service: WorkspaceService) {
  return [
    defineRoute({
      method: 'post',
      path: '/workspaces',
      summary: 'Create a workspace; the caller becomes its OWNER',
      tag: 'workspaces',
      access: { kind: 'session' },
      verifiedEmail: true,
      idempotent: true,
      body: CreateWorkspaceRequestSchema,
      response: WorkspaceResponseSchema,
      successStatus: 201,
      handler: async (ctx) => ({
        data: await service.create(requireAuth(ctx), ctx.body, meta(ctx), recordInTx(ctx)),
      }),
    }),
    defineRoute({
      method: 'get',
      path: WS,
      summary: 'Workspace details and the caller’s role',
      tag: 'workspaces',
      access: { kind: 'workspace', permission: 'workspace.read' },
      response: WorkspaceResponseSchema,
      handler: async (ctx) => ({ data: await service.get(requireMembership(ctx)) }),
    }),
    defineRoute({
      method: 'patch',
      path: `${WS}/settings`,
      summary: 'Update workspace name and time zone (optimistic version)',
      tag: 'workspaces',
      access: { kind: 'workspace', permission: 'workspace.settings.manage' },
      body: UpdateWorkspaceSettingsRequestSchema,
      response: WorkspaceResponseSchema,
      handler: async (ctx) => ({
        data: await service.updateSettings(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.body,
          meta(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'get',
      path: `${WS}/members`,
      summary: 'Active members (emails for OWNER only)',
      tag: 'workspaces',
      access: { kind: 'workspace', permission: 'member.read' },
      response: MemberListResponseSchema,
      handler: async (ctx) => ({ data: await service.listMembers(requireMembership(ctx)) }),
    }),
    defineRoute({
      method: 'patch',
      path: `${WS}/members/:membershipId`,
      summary: 'Change a member’s role (last-owner guard)',
      tag: 'workspaces',
      access: { kind: 'workspace', permission: 'member.manage' },
      body: UpdateMemberRequestSchema,
      response: MemberResponseSchema,
      handler: async (ctx) => ({
        data: await service.changeRole(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.membershipId ?? '',
          ctx.body,
          meta(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'delete',
      path: `${WS}/members/:membershipId`,
      summary: 'Remove a member (last-owner guard)',
      tag: 'workspaces',
      access: { kind: 'workspace', permission: 'member.manage' },
      response: NoContentSchema,
      handler: async (ctx) => ({
        data: await service.removeMember(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.membershipId ?? '',
          meta(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'get',
      path: `${WS}/invitations`,
      summary: 'Pending invitations',
      tag: 'workspaces',
      access: { kind: 'workspace', permission: 'member.manage' },
      response: InvitationListResponseSchema,
      handler: async (ctx) => ({ data: await service.listInvitations(requireMembership(ctx)) }),
    }),
    defineRoute({
      method: 'post',
      path: `${WS}/invitations`,
      summary:
        'Invite a person by email with a role (expires in 7 days; re-inviting revokes the previous link)',
      tag: 'workspaces',
      access: { kind: 'workspace', permission: 'member.manage' },
      idempotent: true,
      body: CreateInvitationRequestSchema,
      response: InvitationResponseSchema,
      successStatus: 201,
      handler: async (ctx) => ({
        data: await service.invite(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'delete',
      path: `${WS}/invitations/:invitationId`,
      summary: 'Revoke a pending invitation',
      tag: 'workspaces',
      access: { kind: 'workspace', permission: 'member.manage' },
      response: NoContentSchema,
      handler: async (ctx) => ({
        data: await service.revokeInvitation(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.invitationId ?? '',
          meta(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'post',
      path: '/invitations/preview',
      summary:
        'Show the workspace name and role of a usable invitation (same 410 for every failure)',
      tag: 'workspaces',
      access: { kind: 'session' },
      rateLimit: 'auth',
      body: InvitationTokenRequestSchema,
      response: InvitationPreviewResponseSchema,
      handler: async (ctx) => ({
        data: await service.previewInvitation(requireAuth(ctx), ctx.body.token),
      }),
    }),
    defineRoute({
      method: 'post',
      path: '/invitations/accept',
      summary:
        'Accept an invitation; the verified session email must equal the invited email (DR-024)',
      tag: 'workspaces',
      access: { kind: 'session' },
      rateLimit: 'auth',
      body: InvitationTokenRequestSchema,
      response: InvitationAcceptResponseSchema,
      handler: async (ctx) => ({
        data: await service.acceptInvitation(requireAuth(ctx), ctx.body.token, meta(ctx)),
      }),
    }),
  ];
}
