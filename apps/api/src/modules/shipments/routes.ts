import {
  CarrierAccountListResponseSchema,
  CarrierAccountResponseSchema,
  CreateCarrierAccountRequestSchema,
  CreateShipmentRequestSchema,
  CreateStatusMappingVersionRequestSchema,
  IMPORT_LIMITS,
  ImportDiscardRequestSchema,
  ReevaluationResponseSchema,
  ShipmentEventImportBatchResponseSchema,
  ShipmentEventImportCommitRequestSchema,
  ShipmentEventImportPreviewRequestSchema,
  ShipmentEventImportRowsQuerySchema,
  ShipmentEventImportRowsResponseSchema,
  ShipmentEventImportUploadQuerySchema,
  ShipmentEventsQuerySchema,
  ShipmentEventsResponseSchema,
  ShipmentListQuerySchema,
  ShipmentListResponseSchema,
  ShipmentResponseSchema,
  ShipmentTransitionRequestSchema,
  StatusMappingResponseSchema,
} from '@orderbridge/contracts';
import { metaOf as meta, recordInTx, requireAuth, requireMembership } from '../../http/context.js';
import { defineRoute } from '../../http/route.js';
import type { ShipmentEventImportService } from './event-import.js';
import type { ShipmentService } from './service.js';

const WS = '/workspaces/:workspaceId';

export function createShipmentRoutes(service: ShipmentService) {
  const carrierPath = `${WS}/carrier-accounts/:carrierAccountId`;
  return [
    defineRoute({
      method: 'get',
      path: `${WS}/carrier-accounts`,
      summary: 'Carrier accounts of the workspace (FR-050)',
      tag: 'shipments',
      access: { kind: 'workspace', permission: 'order.read' },
      response: CarrierAccountListResponseSchema,
      handler: async (ctx) => ({ data: await service.listCarrierAccounts(requireMembership(ctx)) }),
    }),
    defineRoute({
      method: 'post',
      path: `${WS}/carrier-accounts`,
      summary: 'Add a carrier account: CSV, or SIMULATED for Bosta (DR-010); no live credentials',
      tag: 'shipments',
      access: { kind: 'workspace', permission: 'shipment.manage' },
      idempotent: true,
      body: CreateCarrierAccountRequestSchema,
      response: CarrierAccountResponseSchema,
      successStatus: 201,
      handler: async (ctx) => ({
        data: await service.createCarrierAccount(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'get',
      path: `${carrierPath}/status-mappings`,
      summary: 'Current status-mapping version with codes seen but not mapped (FR-020)',
      tag: 'shipments',
      access: { kind: 'workspace', permission: 'status_mapping.manage' },
      response: StatusMappingResponseSchema,
      handler: async (ctx) => ({
        data: await service.getStatusMapping(
          requireMembership(ctx),
          ctx.params.carrierAccountId ?? '',
        ),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${carrierPath}/status-mappings/versions`,
      summary: 'Save a new mapping version; existing events are not changed (FR-020)',
      tag: 'shipments',
      access: { kind: 'workspace', permission: 'status_mapping.manage' },
      idempotent: true,
      body: CreateStatusMappingVersionRequestSchema,
      response: StatusMappingResponseSchema,
      successStatus: 201,
      handler: async (ctx) => ({
        data: await service.createStatusMappingVersion(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.carrierAccountId ?? '',
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${carrierPath}/re-evaluate-unmapped`,
      summary: 'Queue re-evaluation of stored unmapped events against the current mapping (FR-020)',
      tag: 'shipments',
      access: { kind: 'workspace', permission: 'status_mapping.manage' },
      idempotent: true,
      response: ReevaluationResponseSchema,
      successStatus: 202,
      handler: async (ctx) => ({
        data: await service.requestReevaluation(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.carrierAccountId ?? '',
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'get',
      path: `${WS}/shipments`,
      summary: 'List shipments: status, carrier, stuck, tracking prefix, date range (SCR-10)',
      tag: 'shipments',
      access: { kind: 'workspace', permission: 'order.read' },
      query: ShipmentListQuerySchema,
      response: ShipmentListResponseSchema,
      handler: async (ctx) => service.list(requireMembership(ctx), ctx.query),
    }),
    defineRoute({
      method: 'post',
      path: `${WS}/orders/:orderId/shipments`,
      summary: 'Add a shipment to an order (FR-018, S1); Idempotency-Key required',
      tag: 'shipments',
      access: { kind: 'workspace', permission: 'shipment.manage' },
      idempotent: true,
      body: CreateShipmentRequestSchema,
      response: ShipmentResponseSchema,
      successStatus: 201,
      handler: async (ctx) => ({
        data: await service.create(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.orderId ?? '',
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'get',
      path: `${WS}/shipments/:shipmentId`,
      summary: 'Shipment detail',
      tag: 'shipments',
      access: { kind: 'workspace', permission: 'order.read' },
      response: ShipmentResponseSchema,
      handler: async (ctx) => ({
        data: await service.get(requireMembership(ctx), ctx.params.shipmentId ?? ''),
      }),
    }),
    defineRoute({
      method: 'get',
      path: `${WS}/shipments/:shipmentId/events`,
      summary: 'Carrier and manual events, newest received first, applied or not (FR-019)',
      tag: 'shipments',
      access: { kind: 'workspace', permission: 'order.read' },
      query: ShipmentEventsQuerySchema,
      response: ShipmentEventsResponseSchema,
      handler: async (ctx) =>
        service.events(requireMembership(ctx), ctx.params.shipmentId ?? '', ctx.query),
    }),
    defineRoute({
      method: 'post',
      path: `${WS}/shipments/:shipmentId/transitions`,
      summary: 'Cancel before handover (S2) or declare lost (S5); reason and expectedVersion',
      tag: 'shipments',
      access: { kind: 'workspace', permission: 'shipment.manage' },
      idempotent: true,
      body: ShipmentTransitionRequestSchema,
      response: ShipmentResponseSchema,
      handler: async (ctx) => ({
        data: await service.transition(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.shipmentId ?? '',
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
  ];
}

export function createShipmentEventImportRoutes(service: ShipmentEventImportService) {
  const batchPath = `${WS}/shipment-event-imports/:batchId`;
  return [
    defineRoute({
      method: 'post',
      path: `${WS}/shipment-event-imports`,
      summary: 'Upload a carrier status CSV as the raw body (FR-019); nothing is applied yet',
      tag: 'imports',
      noStore: true,
      access: { kind: 'workspace', permission: 'shipment.import_events' },
      idempotent: true,
      upload: {
        contentTypes: ['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel'],
        maxBytes: IMPORT_LIMITS.maxBytes,
      },
      query: ShipmentEventImportUploadQuerySchema,
      response: ShipmentEventImportBatchResponseSchema,
      successStatus: 201,
      handler: async (ctx) => ({
        data: await service.upload(
          requireMembership(ctx),
          requireAuth(ctx),
          {
            carrierAccountId: ctx.query.carrierAccountId,
            fileName: ctx.query.fileName,
            bytes: ctx.upload ?? Buffer.alloc(0),
          },
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'get',
      path: batchPath,
      summary: 'Carrier status import: detection results and counts',
      tag: 'imports',
      noStore: true,
      access: { kind: 'workspace', permission: 'shipment.import_events' },
      response: ShipmentEventImportBatchResponseSchema,
      handler: async (ctx) => ({
        data: await service.get(requireMembership(ctx), ctx.params.batchId ?? ''),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${batchPath}/preview`,
      summary: 'Validate rows, resolve tracking numbers and mappings; applies nothing',
      tag: 'imports',
      noStore: true,
      access: { kind: 'workspace', permission: 'shipment.import_events' },
      body: ShipmentEventImportPreviewRequestSchema,
      response: ShipmentEventImportBatchResponseSchema,
      handler: async (ctx) => ({
        data: await service.preview(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.batchId ?? '',
          ctx.body,
          meta(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'get',
      path: `${batchPath}/rows`,
      summary: 'Previewed rows with outcome, parsed event and reasons',
      tag: 'imports',
      noStore: true,
      access: { kind: 'workspace', permission: 'shipment.import_events' },
      query: ShipmentEventImportRowsQuerySchema,
      response: ShipmentEventImportRowsResponseSchema,
      handler: async (ctx) =>
        service.rows(requireMembership(ctx), ctx.params.batchId ?? '', ctx.query),
    }),
    defineRoute({
      method: 'post',
      path: `${batchPath}/commit`,
      summary: 'Store the previewed events and run each through the event algorithm (FR-021)',
      tag: 'imports',
      noStore: true,
      access: { kind: 'workspace', permission: 'shipment.import_events' },
      idempotent: true,
      body: ShipmentEventImportCommitRequestSchema,
      response: ShipmentEventImportBatchResponseSchema,
      handler: async (ctx) => ({
        data: await service.commit(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.batchId ?? '',
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${batchPath}/discard`,
      summary: 'Discard an import that was not committed',
      tag: 'imports',
      noStore: true,
      access: { kind: 'workspace', permission: 'shipment.import_events' },
      body: ImportDiscardRequestSchema,
      response: ShipmentEventImportBatchResponseSchema,
      handler: async (ctx) => ({
        data: await service.discard(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.batchId ?? '',
          ctx.body.expectedVersion,
          meta(ctx),
        ),
      }),
    }),
  ];
}
