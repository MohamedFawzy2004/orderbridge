import { z } from 'zod';
import type {
  CodAdjustment,
  CodAdjustmentReviewRequest,
  CreateCodAdjustmentRequest,
} from '@orderbridge/contracts';
import type { AuthContext, Deps, MembershipContext } from '../../http/context.js';
import { problems } from '../../http/problem.js';
import { isDbError, type Db, type Prisma, type Tx } from '../../infra/db.js';
import { recordAudit } from '../audit/index.js';
import { confirmActorInTx, type InTx, type Meta } from '../workspaces/index.js';
import { emitCodEventInTx, peopleById, requireFinanceScope, separationOfDuties } from './common.js';
import { lockShipmentsInTx } from './matching.js';

/**
 * Adjustments (FR-042): compensating entries with a signed amount and a reason; the original
 * statement and lines are never edited. Same review as statements with approver ≠ creator (DB-06).
 * Finalizing one that references a finalized statement moves it to CORRECTED_BY_ADJUSTMENT (C5).
 */

const uuid = z.uuid();
type AdjustmentRow = Prisma.CodAdjustmentGetPayload<object>;
type Action = CodAdjustmentReviewRequest['action'];

const TRANSITIONS: Record<Action, { from: AdjustmentRow['status']; to: AdjustmentRow['status'] }> =
  {
    SUBMIT: { from: 'DRAFT', to: 'IN_REVIEW' },
    RETURN: { from: 'IN_REVIEW', to: 'DRAFT' },
    APPROVE: { from: 'IN_REVIEW', to: 'APPROVED' },
    FINALIZE: { from: 'APPROVED', to: 'FINALIZED' },
    DISCARD: { from: 'DRAFT', to: 'DISCARDED' },
  };
const PERMISSION = {
  SUBMIT: 'cod.batch.submit',
  RETURN: 'cod.batch.submit',
  APPROVE: 'cod.batch.approve',
  FINALIZE: 'cod.batch.finalize',
  DISCARD: 'cod.adjustment.create',
} as const;

/** Allocates the next adjustment number of the workspace. */
export async function nextAdjustmentNumberInTx(tx: Tx, workspaceId: string): Promise<number> {
  const counter = await tx.$queryRaw<{ last_adjustment: number }[]>`
    INSERT INTO "cod_number_counters" ("workspace_id", "last_adjustment")
    VALUES (${workspaceId}::uuid, 1)
    ON CONFLICT ("workspace_id")
    DO UPDATE SET "last_adjustment" = "cod_number_counters"."last_adjustment" + 1
    RETURNING "last_adjustment"`;
  return counter[0]?.last_adjustment ?? 1;
}

export class CodAdjustmentService {
  constructor(private readonly deps: Deps) {}

  private async toDtos(db: Db | Tx, rows: readonly AdjustmentRow[]): Promise<CodAdjustment[]> {
    if (rows.length === 0) return [];
    const workspaceId = rows[0]?.workspaceId ?? '';
    const shipments = await db.shipment.findMany({
      where: { workspaceId, id: { in: [...new Set(rows.map((row) => row.shipmentId))] } },
      select: { id: true, trackingNumber: true, order: { select: { orderNumber: true } } },
    });
    const people = await peopleById(
      db,
      rows.flatMap((row) => [row.createdByUserId, row.submittedByUserId, row.approvedByUserId]),
    );
    return rows.map((row): CodAdjustment => {
      const shipment = shipments.find((item) => item.id === row.shipmentId);
      return {
        id: row.id,
        adjustmentNumber: row.adjustmentNumber,
        carrierAccountId: row.carrierAccountId,
        shipment: {
          id: row.shipmentId,
          trackingNumber: shipment?.trackingNumber ?? '',
          orderNumber: shipment?.order.orderNumber ?? 0,
        },
        originalLineId: row.originalLineId,
        originalStatementId: row.originalStatementId,
        returnId: row.returnId,
        amountMinor: row.amountMinor.toString(),
        currency: 'EGP',
        reasonCode: row.reasonCode,
        note: row.note,
        source: row.source,
        status: row.status,
        createdBy: row.createdByUserId ? (people.get(row.createdByUserId) ?? null) : null,
        submittedBy: row.submittedByUserId ? (people.get(row.submittedByUserId) ?? null) : null,
        approvedBy: row.approvedByUserId ? (people.get(row.approvedByUserId) ?? null) : null,
        approvedAt: row.approvedAt?.toISOString() ?? null,
        finalizedAt: row.finalizedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        version: row.version,
      };
    });
  }

  async list(
    membership: MembershipContext,
    query: {
      status?: AdjustmentRow['status'] | undefined;
      shipmentId?: string | undefined;
      limit: number;
    },
  ): Promise<CodAdjustment[]> {
    requireFinanceScope(membership);
    const rows = await this.deps.db.codAdjustment.findMany({
      where: {
        workspaceId: membership.workspaceId,
        ...(query.status ? { status: query.status } : {}),
        ...(query.shipmentId ? { shipmentId: query.shipmentId } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
    return this.toDtos(this.deps.db, rows);
  }

  async create(
    membership: MembershipContext,
    auth: AuthContext,
    input: CreateCodAdjustmentRequest,
    meta: Meta,
    inTx?: InTx<CodAdjustment>,
  ): Promise<CodAdjustment> {
    requireFinanceScope(membership);
    const workspaceId = membership.workspaceId;
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'cod.adjustment.create');
      const shipment = await tx.shipment.findFirst({
        where: { id: input.shipmentId, workspaceId },
        select: { id: true, carrierAccountId: true },
      });
      if (!shipment) {
        throw problems.validation([
          { pointer: '/shipmentId', code: 'SHIPMENT_NOT_FOUND', message: 'Shipment not found.' },
        ]);
      }
      let originalStatementId: string | null = null;
      if (input.originalLineId) {
        const line = await tx.codStatementLine.findFirst({
          where: { id: input.originalLineId, workspaceId },
          select: { statementId: true, carrierAccountId: true },
        });
        if (!line || line.carrierAccountId !== shipment.carrierAccountId) {
          throw problems.validation([
            {
              pointer: '/originalLineId',
              code: 'LINE_NOT_FOUND',
              message: 'Statement line not found for this shipment’s carrier.',
            },
          ]);
        }
        originalStatementId = line.statementId;
      }
      await lockShipmentsInTx(tx, workspaceId, [shipment.id]);
      const now = this.deps.now();
      const row = await tx.codAdjustment.create({
        data: {
          workspaceId,
          adjustmentNumber: await nextAdjustmentNumberInTx(tx, workspaceId),
          carrierAccountId: shipment.carrierAccountId,
          shipmentId: shipment.id,
          originalLineId: input.originalLineId ?? null,
          originalStatementId,
          amountMinor: BigInt(input.amountMinor),
          reasonCode: input.reasonCode,
          note: input.note,
          source: input.originalLineId ? 'CARRIER_CORRECTION' : 'MANUAL',
          createdByUserId: auth.user.id,
          createdAt: now,
          updatedAt: now,
        },
      });
      await tx.codReviewEvent.create({
        data: {
          workspaceId,
          adjustmentId: row.id,
          action: 'CREATE',
          fromStatus: null,
          toStatus: 'DRAFT',
          actorType: 'USER',
          actorUserId: auth.user.id,
          subjectVersion: row.version,
          requestId: meta.requestId,
          occurredAt: now,
        },
      });
      await recordAudit(tx, {
        workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'cod_adjustment.created',
        target: { type: 'cod_adjustment', id: row.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: {
          adjustmentNumber: row.adjustmentNumber,
          amountMinor: input.amountMinor,
          reasonCode: input.reasonCode,
        },
      });
      await emitCodEventInTx(tx, {
        workspaceId,
        aggregateType: 'cod_adjustment',
        aggregateId: row.id,
        eventType: 'cod.adjustment.created',
        payload: { shipmentId: shipment.id, amountMinor: input.amountMinor },
        requestId: meta.requestId,
      });
      const [dto] = await this.toDtos(tx, [row]);
      if (!dto) throw problems.internal();
      await inTx?.(tx, dto);
      return dto;
    });
  }

  async review(
    membership: MembershipContext,
    auth: AuthContext,
    adjustmentId: string,
    input: CodAdjustmentReviewRequest,
    meta: Meta,
  ): Promise<CodAdjustment> {
    requireFinanceScope(membership);
    if (!uuid.safeParse(adjustmentId).success) throw problems.notFound();
    const workspaceId = membership.workspaceId;
    try {
      return await this.deps.db.$transaction(async (tx) => {
        await confirmActorInTx(tx, membership, PERMISSION[input.action]);
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "cod_adjustments"
           WHERE "workspace_id" = ${workspaceId}::uuid AND "id" = ${adjustmentId}::uuid FOR UPDATE`;
        if (locked.length === 0) throw problems.notFound();
        const current = await tx.codAdjustment.findFirstOrThrow({ where: { id: adjustmentId } });
        const transition = TRANSITIONS[input.action];
        if (current.status !== transition.from) {
          throw problems.illegalTransition(
            `This adjustment is ${current.status.toLowerCase()}.`,
            current.status,
            (Object.keys(TRANSITIONS) as Action[]).filter(
              (action) => TRANSITIONS[action].from === current.status,
            ),
          );
        }
        if (current.version !== input.expectedVersion) throw problems.versionConflict();
        if (input.action === 'RETURN' && !input.comment) {
          throw problems.validation([
            { pointer: '/comment', code: 'REQUIRED', message: 'Say what needs to change.' },
          ]);
        }
        const now = this.deps.now();
        const data: Prisma.CodAdjustmentUpdateInput = {
          status: transition.to,
          version: { increment: 1 },
          updatedAt: now,
        };
        if (input.action === 'SUBMIT') data.submittedByUserId = auth.user.id;
        if (input.action === 'APPROVE') {
          // A system proposal (DR-052 h) belongs to whoever submitted it for review.
          const responsible = current.createdByUserId ?? current.submittedByUserId;
          if (responsible === auth.user.id) {
            throw separationOfDuties(
              current.createdByUserId
                ? 'You created this adjustment, so another OWNER or FINANCE member must approve it (DB-06).'
                : 'You submitted this system proposal, so another OWNER or FINANCE member must approve it (DB-06).',
            );
          }
          data.approvedByUserId = auth.user.id;
          data.approvedAt = now;
        }
        if (input.action === 'FINALIZE') {
          data.finalizedByUserId = auth.user.id;
          data.finalizedAt = now;
          await lockShipmentsInTx(tx, workspaceId, [current.shipmentId]);
        }
        const updated = await tx.codAdjustment.update({ where: { id: adjustmentId }, data });
        await tx.codReviewEvent.create({
          data: {
            workspaceId,
            adjustmentId,
            action: input.action,
            fromStatus: current.status,
            toStatus: transition.to,
            actorType: 'USER',
            actorUserId: auth.user.id,
            comment: input.comment ?? null,
            subjectVersion: updated.version,
            requestId: meta.requestId,
            occurredAt: now,
          },
        });
        // C5: a finalized adjustment corrects the finalized statement it references.
        if (input.action === 'FINALIZE' && current.originalStatementId) {
          const statement = await tx.codStatement.findFirst({
            where: { id: current.originalStatementId, workspaceId },
            select: { id: true, reviewStatus: true, version: true },
          });
          if (statement?.reviewStatus === 'FINALIZED') {
            const corrected = await tx.codStatement.update({
              where: { id: statement.id },
              data: {
                reviewStatus: 'CORRECTED_BY_ADJUSTMENT',
                version: { increment: 1 },
                updatedAt: now,
              },
            });
            await tx.codReviewEvent.create({
              data: {
                workspaceId,
                statementId: statement.id,
                action: 'CORRECT',
                fromStatus: 'FINALIZED',
                toStatus: 'CORRECTED_BY_ADJUSTMENT',
                actorType: 'SYSTEM',
                subjectVersion: corrected.version,
                payloadJson: { adjustmentId, adjustmentNumber: current.adjustmentNumber },
                requestId: meta.requestId,
                occurredAt: now,
              },
            });
            await emitCodEventInTx(tx, {
              workspaceId,
              aggregateType: 'cod_statement',
              aggregateId: statement.id,
              eventType: 'cod.batch.corrected',
              payload: { adjustmentId, shipmentIds: [current.shipmentId] },
              requestId: meta.requestId,
            });
          }
        }
        await recordAudit(tx, {
          workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action: 'cod_adjustment.reviewed',
          target: { type: 'cod_adjustment', id: adjustmentId },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: {
            adjustmentNumber: current.adjustmentNumber,
            action: input.action,
            from: current.status,
            to: transition.to,
          },
        });
        await emitCodEventInTx(tx, {
          workspaceId,
          aggregateType: 'cod_adjustment',
          aggregateId: adjustmentId,
          eventType: `cod.adjustment.${transition.to.toLowerCase()}`,
          payload: { shipmentIds: [current.shipmentId] },
          requestId: meta.requestId,
        });
        const [dto] = await this.toDtos(tx, [updated]);
        if (!dto) throw problems.internal();
        return dto;
      });
    } catch (error) {
      if (isDbError(error, 'cod_adjustments_sod_check')) {
        throw separationOfDuties('The creator cannot approve this adjustment (DB-06).');
      }
      throw error;
    }
  }
}
