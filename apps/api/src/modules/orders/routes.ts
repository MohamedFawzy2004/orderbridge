import {
  CreateMappingProfileRequestSchema,
  CreateNoteRequestSchema,
  CreateOrderRequestSchema,
  ImportBatchResponseSchema,
  ImportCommitRequestSchema,
  ImportDiscardRequestSchema,
  ImportPreviewRequestSchema,
  ImportRowsQuerySchema,
  ImportRowsResponseSchema,
  ImportUploadQuerySchema,
  IMPORT_LIMITS,
  MappingProfileListQuerySchema,
  MappingProfileListResponseSchema,
  MappingProfileResponseSchema,
  NoteResponseSchema,
  OrderExportQuerySchema,
  OrderListQuerySchema,
  OrderListResponseSchema,
  OrderResponseSchema,
  OrderTransitionRequestSchema,
  TimelineQuerySchema,
  TimelineResponseSchema,
  UpdateOrderRequestSchema,
} from '@orderbridge/contracts';
import { assertStepUp } from '../identity/index.js';
import { metaOf as meta, recordInTx, requireAuth, requireMembership } from '../../http/context.js';
import { FileResponse, defineRoute } from '../../http/route.js';
import type { ImportService } from './import-service.js';
import type { MappingProfileService } from './mapping-profiles.js';
import type { OrderService } from './service.js';

const WS = '/workspaces/:workspaceId';

export function createOrderRoutes(service: OrderService) {
  return [
    defineRoute({
      method: 'get',
      path: `${WS}/orders`,
      summary: 'List orders: server-side filters, stable keyset pagination (FR-013)',
      tag: 'orders',
      access: { kind: 'workspace', permission: 'order.read' },
      query: OrderListQuerySchema,
      response: OrderListResponseSchema,
      handler: async (ctx) => service.list(requireMembership(ctx), ctx.query),
    }),
    defineRoute({
      method: 'get',
      path: `${WS}/orders/export`,
      summary:
        'Orders list as a formula-safe CSV, up to 5,000 rows; contact details only on opt-in (FR-052)',
      tag: 'orders',
      noStore: true,
      rateLimit: 'export',
      access: { kind: 'workspace', permission: 'export.create' },
      query: OrderExportQuerySchema,
      download: { contentType: 'text/csv; charset=utf-8' },
      handler: async (ctx) => {
        // Full contact details for up to 5,000 customers: a privileged action like the others
        // under step-up (M7 D-2); the masked export needs none. M7 security review.
        if (ctx.query.includeContact === 'true') {
          await assertStepUp(ctx.deps, requireAuth(ctx), requireMembership(ctx), 'policy');
        }
        const file = await service.exportCsv(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.query,
          meta(ctx),
        );
        return new FileResponse(file.csv, 'text/csv; charset=utf-8', file.fileName);
      },
    }),
    defineRoute({
      method: 'post',
      path: `${WS}/orders`,
      summary: 'Create a manual order as DRAFT (FR-011); Idempotency-Key required',
      tag: 'orders',
      access: { kind: 'workspace', permission: 'order.create' },
      idempotent: true,
      body: CreateOrderRequestSchema,
      response: OrderResponseSchema,
      successStatus: 201,
      handler: async (ctx) => ({
        data: await service.create(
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
      path: `${WS}/orders/:orderId`,
      summary: 'Order detail with masked customer contact (FR-014, FR-016)',
      tag: 'orders',
      access: { kind: 'workspace', permission: 'order.read' },
      response: OrderResponseSchema,
      handler: async (ctx) => ({
        data: await service.get(requireMembership(ctx), ctx.params.orderId ?? ''),
      }),
    }),
    defineRoute({
      method: 'patch',
      path: `${WS}/orders/:orderId`,
      summary: 'Edit a manual DRAFT order (M2-D3); expectedVersion required',
      tag: 'orders',
      access: { kind: 'workspace', permission: 'order.create' },
      body: UpdateOrderRequestSchema,
      response: OrderResponseSchema,
      handler: async (ctx) => ({
        data: await service.update(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.orderId ?? '',
          ctx.body,
          meta(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'get',
      path: `${WS}/orders/:orderId/timeline`,
      summary:
        'Status history, edits and notes, newest first; cursor by exact time (FR-014, DR-035b)',
      tag: 'orders',
      access: { kind: 'workspace', permission: 'order.read' },
      query: TimelineQuerySchema,
      response: TimelineResponseSchema,
      handler: async (ctx) =>
        service.timeline(requireMembership(ctx), ctx.params.orderId ?? '', ctx.query),
    }),
    defineRoute({
      method: 'post',
      path: `${WS}/orders/:orderId/transitions`,
      summary: 'Change order status (FR-015); expectedVersion and Idempotency-Key required',
      tag: 'orders',
      access: { kind: 'workspace', permission: 'order.transition' },
      idempotent: true,
      body: OrderTransitionRequestSchema,
      response: OrderResponseSchema,
      handler: async (ctx) => ({
        data: await service.transition(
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
      method: 'post',
      path: `${WS}/orders/:orderId/notes`,
      summary: 'Add an append-only plain-text note (FR-017)',
      tag: 'orders',
      access: { kind: 'workspace', permission: 'note.create' },
      idempotent: true,
      body: CreateNoteRequestSchema,
      response: NoteResponseSchema,
      successStatus: 201,
      handler: async (ctx) => ({
        data: await service.addNote(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.orderId ?? '',
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
  ];
}

export function createImportRoutes(service: ImportService) {
  const batchPath = `${WS}/imports/:batchId`;
  return [
    defineRoute({
      method: 'post',
      path: `${WS}/imports`,
      summary: 'Upload a CSV file as the raw request body (M2-D1); nothing is imported yet',
      tag: 'imports',
      noStore: true,
      access: { kind: 'workspace', permission: 'order.import' },
      idempotent: true,
      upload: {
        contentTypes: ['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel'],
        maxBytes: IMPORT_LIMITS.maxBytes,
      },
      query: ImportUploadQuerySchema,
      response: ImportBatchResponseSchema,
      successStatus: 201,
      handler: async (ctx) => ({
        data: await service.upload(
          requireMembership(ctx),
          requireAuth(ctx),
          { fileName: ctx.query.fileName, bytes: ctx.upload ?? Buffer.alloc(0) },
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'get',
      path: batchPath,
      summary: 'Import batch status, detection results and counts',
      tag: 'imports',
      noStore: true,
      access: { kind: 'workspace', permission: 'order.import' },
      response: ImportBatchResponseSchema,
      handler: async (ctx) => ({
        data: await service.get(requireMembership(ctx), ctx.params.batchId ?? ''),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${batchPath}/preview`,
      summary: 'Confirm encoding and mapping, validate every row; creates no orders',
      tag: 'imports',
      noStore: true,
      access: { kind: 'workspace', permission: 'order.import' },
      body: ImportPreviewRequestSchema,
      response: ImportBatchResponseSchema,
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
      summary:
        'Previewed rows with outcome and reasons; mapped columns only, phone and street masked (FR-016)',
      tag: 'imports',
      noStore: true,
      access: { kind: 'workspace', permission: 'order.import' },
      query: ImportRowsQuerySchema,
      response: ImportRowsResponseSchema,
      handler: async (ctx) =>
        service.rows(requireMembership(ctx), ctx.params.batchId ?? '', ctx.query),
    }),
    defineRoute({
      method: 'post',
      path: `${batchPath}/commit`,
      summary: 'Import the previewed rows: all-or-nothing or valid rows only (FR-012)',
      tag: 'imports',
      noStore: true,
      access: { kind: 'workspace', permission: 'order.import' },
      idempotent: true,
      body: ImportCommitRequestSchema,
      response: ImportBatchResponseSchema,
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
      access: { kind: 'workspace', permission: 'order.import' },
      body: ImportDiscardRequestSchema,
      response: ImportBatchResponseSchema,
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
    defineRoute({
      method: 'get',
      path: `${batchPath}/error-report`,
      summary:
        'CSV of rows that were not imported, with reasons and original cells (formula-safe; needs contact-reveal permission, audited, rate limited)',
      tag: 'imports',
      noStore: true,
      access: { kind: 'workspace', permission: 'order.import' },
      rateLimit: 'reveal',
      download: { contentType: 'text/csv; charset=utf-8' },
      handler: async (ctx) => {
        const report = await service.errorReport(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.batchId ?? '',
          meta(ctx),
        );
        return new FileResponse(report.csv, 'text/csv; charset=utf-8', report.fileName);
      },
    }),
  ];
}

export function createMappingProfileRoutes(service: MappingProfileService) {
  return [
    defineRoute({
      method: 'get',
      path: `${WS}/mapping-profiles`,
      summary: 'Saved CSV column mappings: latest version of each name (DR-034)',
      tag: 'imports',
      access: { kind: 'workspace', permission: 'order.import' },
      query: MappingProfileListQuerySchema,
      response: MappingProfileListResponseSchema,
      handler: async (ctx) => ({ data: await service.list(requireMembership(ctx)) }),
    }),
    defineRoute({
      method: 'post',
      path: `${WS}/mapping-profiles`,
      summary: 'Save a column mapping; an existing name gets a new version, never an edit (DR-034)',
      tag: 'imports',
      access: { kind: 'workspace', permission: 'order.import' },
      idempotent: true,
      body: CreateMappingProfileRequestSchema,
      response: MappingProfileResponseSchema,
      successStatus: 201,
      handler: async (ctx) => ({
        data: await service.create(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
  ];
}
