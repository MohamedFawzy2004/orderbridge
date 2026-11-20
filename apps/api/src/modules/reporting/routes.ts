import { KpiOverviewResponseSchema, KpiQuerySchema } from '@orderbridge/contracts';
import { requireMembership } from '../../http/context.js';
import { defineRoute } from '../../http/route.js';
import type { KpiService } from './kpis.js';

/** Overview KPIs (FR-051, M7 D-1). `report.read`; the service narrows the set per role. */
export function createReportingRoutes(service: KpiService) {
  return [
    defineRoute({
      method: 'get',
      path: '/workspaces/:workspaceId/overview/kpis',
      summary: 'KPI-01 … KPI-08 for the current or previous week/month, per role (FR-051)',
      tag: 'reporting',
      access: { kind: 'workspace', permission: 'report.read' },
      query: KpiQuerySchema,
      response: KpiOverviewResponseSchema,
      handler: async (ctx) => ({
        data: await service.overview(requireMembership(ctx), ctx.query.period),
      }),
    }),
  ];
}
