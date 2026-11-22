import {
  AssignExceptionRequestSchema,
  BulkExceptionRequestSchema,
  BulkExceptionResponseSchema,
  BusinessCalendarResponseSchema,
  CreateExceptionRequestSchema,
  EscalateExceptionRequestSchema,
  ExceptionDetailResponseSchema,
  ExceptionExportQuerySchema,
  ExceptionListQuerySchema,
  ExceptionListResponseSchema,
  ExceptionNoteRequestSchema,
  ExceptionTransitionRequestSchema,
  SlaPoliciesResponseSchema,
  SnoozeExceptionRequestSchema,
  UnassignExceptionRequestSchema,
  UpdateBusinessCalendarRequestSchema,
  UpdateSlaPoliciesRequestSchema,
  type ExceptionDetail,
} from '@orderbridge/contracts';
import {
  metaOf as meta,
  recordInTx,
  requireAuth,
  requireMembership,
  type HandlerContext,
} from '../../http/context.js';
import { FileResponse, defineRoute } from '../../http/route.js';
import type { InTx } from '../workspaces/index.js';
import type { CalendarService } from './calendar.js';
import type { ExceptionService } from './service.js';

const WS = '/workspaces/:workspaceId';
const ID = `${WS}/exceptions/:exceptionId`;

export function createExceptionRoutes(service: ExceptionService) {
  /**
   * Commands answer with the exception as it is after the change. The response is read and stored
   * for `Idempotency-Key` replays inside the command's transaction (F-M8-1).
   */
  const detailInTx = async (
    ctx: Pick<HandlerContext<unknown, unknown>, 'idempotency'>,
    run: (inTx: InTx<ExceptionDetail>) => Promise<unknown>,
  ) => {
    const record = recordInTx<ExceptionDetail>(ctx);
    let detail: ExceptionDetail | undefined;
    await run(async (tx, value) => {
      detail = value;
      await record(tx, value);
    });
    if (!detail) throw new Error('exception command finished without a detail');
    return { data: detail };
  };

  return [
    defineRoute({
      method: 'get',
      path: `${WS}/exceptions`,
      summary: 'Action Center queue: tabs with counts, fixed ordering, keyset cursor (FR-024)',
      tag: 'exceptions',
      access: { kind: 'workspace', permission: 'exception.read' },
      query: ExceptionListQuerySchema,
      response: ExceptionListResponseSchema,
      handler: async (ctx) => service.list(requireMembership(ctx), requireAuth(ctx), ctx.query),
    }),
    defineRoute({
      method: 'get',
      path: `${WS}/exceptions/export`,
      summary: 'Action Center list as a formula-safe CSV, up to 5,000 rows (FR-052)',
      tag: 'exceptions',
      noStore: true,
      rateLimit: 'export',
      access: { kind: 'workspace', permission: 'export.create' },
      query: ExceptionExportQuerySchema,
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
      method: 'post',
      path: `${WS}/exceptions`,
      summary: 'Open a MANUAL exception linked to an order or shipment (FR-023); Idempotency-Key',
      tag: 'exceptions',
      access: { kind: 'workspace', permission: 'exception.create' },
      idempotent: true,
      body: CreateExceptionRequestSchema,
      response: ExceptionDetailResponseSchema,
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
      method: 'post',
      path: `${WS}/exceptions/bulk`,
      summary: 'Bulk action on up to 100 exceptions; one result per item (FR-028); Idempotency-Key',
      tag: 'exceptions',
      access: { kind: 'workspace', permission: 'exception.bulk' },
      idempotent: true,
      body: BulkExceptionRequestSchema,
      response: BulkExceptionResponseSchema,
      handler: async (ctx) => ({
        data: await service.bulk(requireMembership(ctx), requireAuth(ctx), ctx.body, meta(ctx)),
      }),
    }),
    defineRoute({
      method: 'get',
      path: ID,
      summary: 'Exception detail with its action history and the commands the caller may run',
      tag: 'exceptions',
      access: { kind: 'workspace', permission: 'exception.read' },
      response: ExceptionDetailResponseSchema,
      handler: async (ctx) => ({
        data: await service.get(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.exceptionId ?? '',
        ),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${ID}/assign`,
      summary: 'Assign, or claim with assigneeUserId null; 409 ALREADY_CLAIMED (FR-025)',
      tag: 'exceptions',
      access: { kind: 'workspace', permission: 'exception.assign' },
      idempotent: true,
      body: AssignExceptionRequestSchema,
      response: ExceptionDetailResponseSchema,
      handler: async (ctx) =>
        detailInTx(ctx, (inTx) =>
          service.assign(
            requireMembership(ctx),
            requireAuth(ctx),
            ctx.params.exceptionId ?? '',
            ctx.body,
            meta(ctx),
            inTx,
          ),
        ),
    }),
    defineRoute({
      method: 'post',
      path: `${ID}/unassign`,
      summary: 'Return an assigned exception to the unassigned queue (DR-041)',
      tag: 'exceptions',
      access: { kind: 'workspace', permission: 'exception.assign' },
      idempotent: true,
      body: UnassignExceptionRequestSchema,
      response: ExceptionDetailResponseSchema,
      handler: async (ctx) =>
        detailInTx(ctx, (inTx) =>
          service.unassign(
            requireMembership(ctx),
            requireAuth(ctx),
            ctx.params.exceptionId ?? '',
            ctx.body,
            meta(ctx),
            inTx,
          ),
        ),
    }),
    defineRoute({
      method: 'post',
      path: `${ID}/transitions`,
      summary: 'Start, wait, resume, resolve, close or reopen (E4–E11); expectedVersion required',
      tag: 'exceptions',
      access: { kind: 'workspace', permission: 'exception.transition' },
      idempotent: true,
      body: ExceptionTransitionRequestSchema,
      response: ExceptionDetailResponseSchema,
      handler: async (ctx) =>
        detailInTx(ctx, (inTx) =>
          service.transition(
            requireMembership(ctx),
            requireAuth(ctx),
            ctx.params.exceptionId ?? '',
            ctx.body,
            meta(ctx),
            inTx,
          ),
        ),
    }),
    defineRoute({
      method: 'post',
      path: `${ID}/snooze`,
      summary: 'Snooze up to 14 days with a reason, or end a snooze with until null (DR-043)',
      tag: 'exceptions',
      access: { kind: 'workspace', permission: 'exception.transition' },
      idempotent: true,
      body: SnoozeExceptionRequestSchema,
      response: ExceptionDetailResponseSchema,
      handler: async (ctx) =>
        detailInTx(ctx, (inTx) =>
          service.snooze(
            requireMembership(ctx),
            requireAuth(ctx),
            ctx.params.exceptionId ?? '',
            ctx.body,
            meta(ctx),
            inTx,
          ),
        ),
    }),
    defineRoute({
      method: 'post',
      path: `${ID}/escalate`,
      summary: 'Raise severity; the due time can only move earlier (DR-037)',
      tag: 'exceptions',
      access: { kind: 'workspace', permission: 'exception.transition' },
      idempotent: true,
      body: EscalateExceptionRequestSchema,
      response: ExceptionDetailResponseSchema,
      handler: async (ctx) =>
        detailInTx(ctx, (inTx) =>
          service.escalate(
            requireMembership(ctx),
            requireAuth(ctx),
            ctx.params.exceptionId ?? '',
            ctx.body,
            meta(ctx),
            inTx,
          ),
        ),
    }),
    defineRoute({
      method: 'post',
      path: `${ID}/notes`,
      summary: 'Add an append-only note to an exception (FR-017)',
      tag: 'exceptions',
      access: { kind: 'workspace', permission: 'note.create' },
      idempotent: true,
      body: ExceptionNoteRequestSchema,
      response: ExceptionDetailResponseSchema,
      successStatus: 201,
      handler: async (ctx) =>
        detailInTx(ctx, (inTx) =>
          service.addNote(
            requireMembership(ctx),
            requireAuth(ctx),
            ctx.params.exceptionId ?? '',
            ctx.body,
            meta(ctx),
            inTx,
          ),
        ),
    }),
  ];
}

export function createSettingsRoutes(service: CalendarService) {
  return [
    defineRoute({
      method: 'get',
      path: `${WS}/business-calendar`,
      summary: 'Business hours, holidays and stuck threshold used for SLA due times (DR-020)',
      tag: 'settings',
      access: { kind: 'workspace', permission: 'workspace.read' },
      response: BusinessCalendarResponseSchema,
      handler: async (ctx) => ({ data: await service.getCalendar(requireMembership(ctx)) }),
    }),
    defineRoute({
      method: 'put',
      path: `${WS}/business-calendar`,
      summary: 'Replace the business calendar; applies to due times computed afterwards (DR-020)',
      tag: 'settings',
      access: { kind: 'workspace', permission: 'workspace.settings.manage' },
      body: UpdateBusinessCalendarRequestSchema,
      response: BusinessCalendarResponseSchema,
      handler: async (ctx) => ({
        data: await service.updateCalendar(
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
      path: `${WS}/sla-policies`,
      summary: 'SLA hours per severity (FR-027)',
      tag: 'settings',
      access: { kind: 'workspace', permission: 'workspace.read' },
      response: SlaPoliciesResponseSchema,
      handler: async (ctx) => ({ data: await service.getSlaPolicies(requireMembership(ctx)) }),
    }),
    defineRoute({
      method: 'put',
      path: `${WS}/sla-policies`,
      summary: 'Set SLA hours per severity (FR-027, DR-020)',
      tag: 'settings',
      access: { kind: 'workspace', permission: 'workspace.settings.manage' },
      body: UpdateSlaPoliciesRequestSchema,
      response: SlaPoliciesResponseSchema,
      handler: async (ctx) => ({
        data: await service.updateSlaPolicies(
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
