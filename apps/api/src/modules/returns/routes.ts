import {
  CreateReturnRequestSchema,
  ReturnExportQuerySchema,
  ReturnInspectionRequestSchema,
  ReturnListQuerySchema,
  ReturnListResponseSchema,
  ReturnNoteRequestSchema,
  ReturnPolicyResponseSchema,
  ReturnReceiptRequestSchema,
  ReturnResolutionRequestSchema,
  ReturnResponseSchema,
  ReturnTransitionRequestSchema,
  ReturnableResponseSchema,
  UpdateReturnPolicyRequestSchema,
} from '@orderbridge/contracts';
import { metaOf as meta, recordInTx, requireAuth, requireMembership } from '../../http/context.js';
import { FileResponse, defineRoute } from '../../http/route.js';
import type { ReturnService } from './service.js';

const WS = '/workspaces/:workspaceId';
const ID = `${WS}/returns/:returnId`;

/**
 * Returns, exchanges and refund decisions (FR-029 … FR-036). Each command checks its own permission
 * under the row lock (docs/02 §5); the route gate is the widest role set that can run any of them.
 * Commands answer with the return as it is after the change, stored atomically for Idempotency-Key.
 */
export function createReturnRoutes(service: ReturnService) {
  return [
    defineRoute({
      method: 'get',
      path: `${WS}/return-policy`,
      summary: 'Merchant return policy: window days and inspection requirement (FR-036)',
      tag: 'returns',
      access: { kind: 'workspace', permission: 'return.read' },
      response: ReturnPolicyResponseSchema,
      handler: async (ctx) => ({ data: await service.getPolicy(requireMembership(ctx)) }),
    }),
    defineRoute({
      method: 'put',
      path: `${WS}/return-policy`,
      summary: 'Change the return policy (OWNER); expectedVersion 0 replaces the defaults',
      tag: 'returns',
      access: { kind: 'workspace', permission: 'workspace.settings.manage' },
      idempotent: true,
      body: UpdateReturnPolicyRequestSchema,
      response: ReturnPolicyResponseSchema,
      handler: async (ctx) => ({
        data: await service.updatePolicy(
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
      path: `${WS}/orders/:orderId/returnable`,
      summary: 'Delivery basis, window and returnable units per item for a new return (DR-050)',
      tag: 'returns',
      access: { kind: 'workspace', permission: 'return.create' },
      response: ReturnableResponseSchema,
      handler: async (ctx) => ({
        data: await service.returnable(requireMembership(ctx), ctx.params.orderId ?? ''),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${WS}/orders/:orderId/returns`,
      summary: 'Request a return (R1+R2); 422 QUANTITY_CAP_EXCEEDED; Idempotency-Key',
      tag: 'returns',
      access: { kind: 'workspace', permission: 'return.create' },
      idempotent: true,
      body: CreateReturnRequestSchema,
      response: ReturnResponseSchema,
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
      path: `${WS}/returns`,
      summary: 'Returns list: tabs with counts, filters, newest first, keyset cursor (SCR-11)',
      tag: 'returns',
      access: { kind: 'workspace', permission: 'return.read' },
      query: ReturnListQuerySchema,
      response: ReturnListResponseSchema,
      handler: async (ctx) => service.list(requireMembership(ctx), ctx.query),
    }),
    defineRoute({
      method: 'get',
      path: `${WS}/returns/export`,
      summary: 'Returns list as a formula-safe CSV, up to 5,000 rows (FR-052)',
      tag: 'returns',
      noStore: true,
      rateLimit: 'export',
      access: { kind: 'workspace', permission: 'export.create' },
      query: ReturnExportQuerySchema,
      download: { contentType: 'text/csv; charset=utf-8' },
      handler: async (ctx) => {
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
      method: 'get',
      path: ID,
      summary: 'Return detail: items, caps, resolutions, history, notes and allowed actions',
      tag: 'returns',
      access: { kind: 'workspace', permission: 'return.read' },
      response: ReturnResponseSchema,
      handler: async (ctx) => ({
        data: await service.get(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.returnId ?? '',
        ),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${ID}/transitions`,
      summary: 'Approve, reject, cancel, reopen, link shipment, close, reopen resolution (R3–R13)',
      tag: 'returns',
      access: { kind: 'workspace', permission: 'return.cancel' },
      idempotent: true,
      body: ReturnTransitionRequestSchema,
      response: ReturnResponseSchema,
      handler: async (ctx) => ({
        data: await service.transition(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.returnId ?? '',
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${ID}/receipt`,
      summary: 'Record what arrived (R7); partial allowed, never above approved',
      tag: 'returns',
      access: { kind: 'workspace', permission: 'return.receive_inspect' },
      idempotent: true,
      body: ReturnReceiptRequestSchema,
      response: ReturnResponseSchema,
      handler: async (ctx) => ({
        data: await service.receive(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.returnId ?? '',
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${ID}/inspection`,
      summary: 'Record the condition of each item (R8)',
      tag: 'returns',
      access: { kind: 'workspace', permission: 'return.receive_inspect' },
      idempotent: true,
      body: ReturnInspectionRequestSchema,
      response: ReturnResponseSchema,
      handler: async (ctx) => ({
        data: await service.inspect(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.returnId ?? '',
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${ID}/resolution`,
      summary: 'Record a decision (R9); no money moves (DR-007); 422 REFUND_CAP_EXCEEDED',
      tag: 'returns',
      access: { kind: 'workspace', permission: 'return.resolution.record' },
      idempotent: true,
      body: ReturnResolutionRequestSchema,
      response: ReturnResponseSchema,
      handler: async (ctx) => ({
        data: await service.recordResolution(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.returnId ?? '',
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${ID}/notes`,
      summary: 'Add a note to a return (OWNER, OPERATIONS_MANAGER, SUPPORT_AGENT)',
      tag: 'returns',
      access: { kind: 'workspace', permission: 'note.create' },
      idempotent: true,
      body: ReturnNoteRequestSchema,
      response: ReturnResponseSchema,
      successStatus: 201,
      handler: async (ctx) => ({
        data: await service.addNote(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.returnId ?? '',
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
  ];
}
