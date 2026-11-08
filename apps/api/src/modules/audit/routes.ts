import { AuditListQuerySchema, AuditListResponseSchema } from '@orderbridge/contracts';
import { requireAuth, requireMembership } from '../../http/context.js';
import { defineRoute } from '../../http/route.js';
import { listAuditEvents } from './service.js';

export const auditRoutes = [
  defineRoute({
    method: 'get',
    path: '/workspaces/:workspaceId/audit-events',
    summary: 'List audit events visible to the caller (scoped audit.read)',
    tag: 'audit',
    access: { kind: 'workspace', permission: 'audit.read' },
    query: AuditListQuerySchema,
    response: AuditListResponseSchema,
    handler: async (ctx) => {
      const membership = requireMembership(ctx);
      return listAuditEvents(ctx.deps.db, ctx.deps.config.sessionSecret, {
        workspaceId: membership.workspaceId,
        role: membership.role,
        userId: requireAuth(ctx).user.id,
        query: ctx.query,
      });
    },
  }),
];
