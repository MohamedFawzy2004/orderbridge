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
import { metaOf as meta, recordInTx, requireAuth, requireMembership } from '../../http/context.js';
import { defineRoute } from '../../http/route.js';
import type { WorkspaceService } from './service.js';

const WS = '/workspaces/:workspaceId';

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
      summary:
        'Update workspace name, time zone and MFA policy (optimistic version; changing requireMfa needs MFA step-up)',
      tag: 'workspaces',
      access: { kind: 'workspace', permission: 'workspace.settings.manage' },
      // Changing the MFA policy always needs a fresh verification (M7 D-2).
      stepUp: (body) => (body.requireMfa !== undefined ? 'always' : null),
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
      stepUp: 'policy',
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
      stepUp: 'policy',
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
      // Granting a role is a role change: a stolen session must not invite a new owner.
      stepUp: 'policy',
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
