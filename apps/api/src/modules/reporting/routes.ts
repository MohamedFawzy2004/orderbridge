import {
  AggregateWindowQuerySchema,
  KpiOverviewResponseSchema,
  KpiQuerySchema,
  ShipmentGeographyResponseSchema,
  ShipmentTransitionsResponseSchema,
} from '@orderbridge/contracts';
import { requireMembership } from '../../http/context.js';
import { defineRoute } from '../../http/route.js';
import type { KpiService } from './kpis.js';
import type { ShipmentAggregateService } from './shipment-aggregates.js';

/** Overview KPIs (FR-051, M7 D-1). `report.read`; the service narrows the set per role. */
export function createReportingRoutes(service: KpiService, aggregates: ShipmentAggregateService) {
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
    // Counts of the shipments the shipment list already shows to `order.read` (same permission),
    // so these add no new visibility: no address text, customer or tracking number is returned.
    defineRoute({
      method: 'get',
      path: '/workspaces/:workspaceId/reports/shipments-by-governorate',
      summary: 'Shipments created in the last 7/30/90 days per governorate, carrier and status',
      tag: 'reporting',
      access: { kind: 'workspace', permission: 'order.read' },
      query: AggregateWindowQuerySchema,
      response: ShipmentGeographyResponseSchema,
      handler: async (ctx) => ({
        data: await aggregates.geography(requireMembership(ctx), ctx.query),
      }),
    }),
    defineRoute({
      method: 'get',
      path: '/workspaces/:workspaceId/reports/shipment-transitions',
      summary: 'Applied shipment status changes in the last 7/30/90 days, per carrier',
      tag: 'reporting',
      access: { kind: 'workspace', permission: 'order.read' },
      query: AggregateWindowQuerySchema,
      response: ShipmentTransitionsResponseSchema,
      handler: async (ctx) => ({
        data: await aggregates.transitions(requireMembership(ctx), ctx.query),
      }),
    }),
  ];
}
