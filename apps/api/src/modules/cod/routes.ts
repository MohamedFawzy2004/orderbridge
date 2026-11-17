import {
  CodAdjustmentListQuerySchema,
  CodAdjustmentListResponseSchema,
  CodAdjustmentResponseSchema,
  CodAdjustmentReviewRequestSchema,
  CodLineDecisionRequestSchema,
  CodLineResponseSchema,
  CodLinesQuerySchema,
  CodLinesResponseSchema,
  CodReviewEventsResponseSchema,
  CodReviewRequestSchema,
  CodRunRequestSchema,
  CodStatementCommitRequestSchema,
  CodStatementImportResponseSchema,
  CodStatementImportRowsQuerySchema,
  CodStatementImportRowsResponseSchema,
  CodStatementListQuerySchema,
  CodStatementListResponseSchema,
  CodStatementPreviewRequestSchema,
  CodStatementResponseSchema,
  CodStatementUploadQuerySchema,
  CreateCodAdjustmentRequestSchema,
  CreateFeeAgreementRequestSchema,
  FeeAgreementListResponseSchema,
  FeeAgreementResponseSchema,
  IMPORT_LIMITS,
  ImportDiscardRequestSchema,
  ShipmentSettlementResponseSchema,
} from '@orderbridge/contracts';
import { metaOf as meta, recordInTx, requireAuth, requireMembership } from '../../http/context.js';
import { FileResponse, defineRoute } from '../../http/route.js';
import type { CodAdjustmentService } from './adjustments.js';
import type { FeeAgreementService } from './fee-agreements.js';
import type { SettlementService } from './settlement.js';
import type { CodStatementImportService } from './statement-import.js';
import type { CodStatementService } from './statements.js';

const WS = '/workspaces/:workspaceId';

export interface CodServices {
  feeAgreements: FeeAgreementService;
  imports: CodStatementImportService;
  statements: CodStatementService;
  adjustments: CodAdjustmentService;
  settlement: SettlementService;
}

export function createCodRoutes(services: CodServices) {
  const { feeAgreements, imports, statements, adjustments, settlement } = services;
  const importPath = `${WS}/cod/statement-imports/:importId`;
  const statementPath = `${WS}/cod/statements/:statementId`;
  return [
    // Fee agreements (FR-038)
    defineRoute({
      method: 'get',
      path: `${WS}/carrier-accounts/:carrierAccountId/fee-agreements`,
      summary: 'Fee agreement versions of a carrier account, newest first (FR-038)',
      tag: 'cod',
      access: { kind: 'workspace', permission: 'cod.read' },
      response: FeeAgreementListResponseSchema,
      handler: async (ctx) => ({
        data: await feeAgreements.list(requireMembership(ctx), ctx.params.carrierAccountId ?? ''),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${WS}/carrier-accounts/:carrierAccountId/fee-agreements`,
      summary: 'Add a fee agreement version; versions are never edited (FR-038, DR-052 b)',
      tag: 'cod',
      access: { kind: 'workspace', permission: 'cod.fee_agreement.manage' },
      idempotent: true,
      body: CreateFeeAgreementRequestSchema,
      response: FeeAgreementResponseSchema,
      successStatus: 201,
      handler: async (ctx) => ({
        data: await feeAgreements.create(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.carrierAccountId ?? '',
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),

    // Statement import (FR-037)
    defineRoute({
      method: 'post',
      path: `${WS}/cod/statement-imports`,
      summary:
        'Upload a carrier COD statement CSV as the raw body (FR-037); nothing is counted yet',
      tag: 'cod',
      noStore: true,
      access: { kind: 'workspace', permission: 'cod.statement.import' },
      idempotent: true,
      upload: {
        contentTypes: ['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel'],
        maxBytes: IMPORT_LIMITS.maxBytes,
      },
      query: CodStatementUploadQuerySchema,
      response: CodStatementImportResponseSchema,
      successStatus: 201,
      handler: async (ctx) => ({
        data: await imports.upload(
          requireMembership(ctx),
          requireAuth(ctx),
          {
            carrierAccountId: ctx.query.carrierAccountId,
            fileName: ctx.query.fileName,
            correctsStatementId: ctx.query.correctsStatementId,
            bytes: ctx.upload ?? Buffer.alloc(0),
          },
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'get',
      path: importPath,
      summary: 'COD statement import: detection results, totals and counts',
      tag: 'cod',
      noStore: true,
      access: { kind: 'workspace', permission: 'cod.statement.import' },
      response: CodStatementImportResponseSchema,
      handler: async (ctx) => ({
        data: await imports.get(requireMembership(ctx), ctx.params.importId ?? ''),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${importPath}/preview`,
      summary: 'Parse amounts exactly, flag duplicates, compare the header total; counts nothing',
      tag: 'cod',
      noStore: true,
      access: { kind: 'workspace', permission: 'cod.statement.import' },
      body: CodStatementPreviewRequestSchema,
      response: CodStatementImportResponseSchema,
      handler: async (ctx) => ({
        data: await imports.preview(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.importId ?? '',
          ctx.body,
          meta(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'get',
      path: `${importPath}/rows`,
      summary: 'Previewed rows with parsed amounts and row diagnostics',
      tag: 'cod',
      noStore: true,
      access: { kind: 'workspace', permission: 'cod.statement.import' },
      query: CodStatementImportRowsQuerySchema,
      response: CodStatementImportRowsResponseSchema,
      handler: async (ctx) =>
        imports.rows(requireMembership(ctx), ctx.params.importId ?? '', ctx.query),
    }),
    defineRoute({
      method: 'post',
      path: `${importPath}/commit`,
      summary:
        'Commit the whole statement and run matching (FR-037, FR-039); blocked by any bad row',
      tag: 'cod',
      noStore: true,
      access: { kind: 'workspace', permission: 'cod.statement.import' },
      idempotent: true,
      body: CodStatementCommitRequestSchema,
      response: CodStatementImportResponseSchema,
      handler: async (ctx) => ({
        data: await imports.commit(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.importId ?? '',
          ctx.body,
          meta(ctx),
          recordInTx(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${importPath}/discard`,
      summary: 'Discard a statement import that was not committed',
      tag: 'cod',
      noStore: true,
      access: { kind: 'workspace', permission: 'cod.statement.import' },
      body: ImportDiscardRequestSchema,
      response: CodStatementImportResponseSchema,
      handler: async (ctx) => ({
        data: await imports.discard(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.importId ?? '',
          ctx.body.expectedVersion,
          meta(ctx),
        ),
      }),
    }),

    // Statements, lines and review (FR-039, FR-041, FR-043, FR-044)
    defineRoute({
      method: 'get',
      path: `${WS}/cod/statements`,
      summary: 'COD statements, newest first; filters: review status, carrier, date range (FR-039)',
      tag: 'cod',
      access: { kind: 'workspace', permission: 'cod.read' },
      query: CodStatementListQuerySchema,
      response: CodStatementListResponseSchema,
      handler: async (ctx) => statements.list(requireMembership(ctx), ctx.query),
    }),
    defineRoute({
      method: 'get',
      path: statementPath,
      summary: 'Statement with totals per matching status and submit blockers (FR-039)',
      tag: 'cod',
      access: { kind: 'workspace', permission: 'cod.read' },
      response: CodStatementResponseSchema,
      handler: async (ctx) => ({
        data: await statements.get(requireMembership(ctx), ctx.params.statementId ?? ''),
      }),
    }),
    defineRoute({
      method: 'get',
      path: `${statementPath}/lines`,
      summary: 'Statement lines with reasons, expectation and allocation (FR-039)',
      tag: 'cod',
      access: { kind: 'workspace', permission: 'cod.read' },
      query: CodLinesQuerySchema,
      response: CodLinesResponseSchema,
      handler: async (ctx) =>
        statements.lines(requireMembership(ctx), ctx.params.statementId ?? '', ctx.query),
    }),
    defineRoute({
      method: 'get',
      path: `${statementPath}/review-events`,
      summary: 'Immutable review history of the statement',
      tag: 'cod',
      access: { kind: 'workspace', permission: 'cod.read' },
      response: CodReviewEventsResponseSchema,
      handler: async (ctx) => ({
        data: await statements.reviewEvents(requireMembership(ctx), ctx.params.statementId ?? ''),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${statementPath}/runs`,
      summary: 'Re-run matching on a draft statement; decided lines keep their decision (FR-039)',
      tag: 'cod',
      access: { kind: 'workspace', permission: 'cod.match.manage' },
      idempotent: true,
      body: CodRunRequestSchema,
      response: CodStatementResponseSchema,
      handler: async (ctx) => ({
        data: await statements.rerun(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.statementId ?? '',
          ctx.body.expectedVersion,
          meta(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${WS}/cod/lines/:lineId/decision`,
      summary:
        'Match, accept, mark final, reject, unmatch or dispute a line, with a reason (FR-041)',
      tag: 'cod',
      access: { kind: 'workspace', permission: 'cod.match.manage' },
      idempotent: true,
      body: CodLineDecisionRequestSchema,
      response: CodLineResponseSchema,
      handler: async (ctx) => ({
        data: await statements.decide(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.lineId ?? '',
          ctx.body,
          meta(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'post',
      path: `${statementPath}/review`,
      summary:
        'Submit, return, approve (not the importer, DR-006) or finalize a statement (FR-043); permission per action; approve and finalize need MFA step-up under the policy',
      tag: 'cod',
      access: { kind: 'workspace', permission: 'cod.read' },
      stepUp: (body) => (body.action === 'APPROVE' || body.action === 'FINALIZE' ? 'policy' : null),
      idempotent: true,
      body: CodReviewRequestSchema,
      response: CodStatementResponseSchema,
      handler: async (ctx) => ({
        data: await statements.review(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.statementId ?? '',
          ctx.body,
          meta(ctx),
        ),
      }),
    }),
    defineRoute({
      method: 'get',
      path: `${statementPath}/export`,
      summary: 'Formula-safe CSV of the statement and its reconciliation (FR-044, T-063)',
      tag: 'cod',
      noStore: true,
      access: { kind: 'workspace', permission: 'cod.read' },
      download: { contentType: 'text/csv; charset=utf-8' },
      handler: async (ctx) => {
        const file = await statements.exportCsv(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.statementId ?? '',
          meta(ctx),
        );
        return new FileResponse(file.csv, 'text/csv; charset=utf-8', file.fileName);
      },
    }),

    // Adjustments (FR-042)
    defineRoute({
      method: 'get',
      path: `${WS}/cod/adjustments`,
      summary: 'COD adjustments, newest first',
      tag: 'cod',
      access: { kind: 'workspace', permission: 'cod.read' },
      query: CodAdjustmentListQuerySchema,
      response: CodAdjustmentListResponseSchema,
      handler: async (ctx) => ({ data: await adjustments.list(requireMembership(ctx), ctx.query) }),
    }),
    defineRoute({
      method: 'post',
      path: `${WS}/cod/adjustments`,
      summary: 'Create a compensating adjustment with a signed amount and reason (FR-042)',
      tag: 'cod',
      access: { kind: 'workspace', permission: 'cod.adjustment.create' },
      stepUp: 'policy',
      idempotent: true,
      body: CreateCodAdjustmentRequestSchema,
      response: CodAdjustmentResponseSchema,
      successStatus: 201,
      handler: async (ctx) => ({
        data: await adjustments.create(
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
      path: `${WS}/cod/adjustments/:adjustmentId/review`,
      summary:
        'Submit, return, approve (not the creator), finalize or discard an adjustment (FR-042); permission per action; approve and finalize need MFA step-up under the policy',
      tag: 'cod',
      access: { kind: 'workspace', permission: 'cod.read' },
      stepUp: (body) => (body.action === 'APPROVE' || body.action === 'FINALIZE' ? 'policy' : null),
      idempotent: true,
      body: CodAdjustmentReviewRequestSchema,
      response: CodAdjustmentResponseSchema,
      handler: async (ctx) => ({
        data: await adjustments.review(
          requireMembership(ctx),
          requireAuth(ctx),
          ctx.params.adjustmentId ?? '',
          ctx.body,
          meta(ctx),
        ),
      }),
    }),

    // Settlement (FR-040)
    defineRoute({
      method: 'get',
      path: `${WS}/shipments/:shipmentId/settlement`,
      summary: 'Expected vs counted COD for a shipment: final and provisional status (FR-040)',
      tag: 'cod',
      access: { kind: 'workspace', permission: 'cod.read' },
      response: ShipmentSettlementResponseSchema,
      handler: async (ctx) => ({
        data: await settlement.forShipment(requireMembership(ctx), ctx.params.shipmentId ?? ''),
      }),
    }),
  ];
}
