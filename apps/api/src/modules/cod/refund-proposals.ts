import type { Tx } from '../../infra/db.js';
import { recordAudit } from '../audit/index.js';
import { nextAdjustmentNumberInTx } from './adjustments.js';
import { emitCodEventInTx } from './common.js';
import { lockShipmentsInTx } from './matching.js';

/**
 * DR-052 h / T-010: a refund decision recorded on a return of a COD order whose outbound shipment
 * already has money in a finalized statement creates a `DRAFT` adjustment proposal of minus the
 * decided amount (source `RETURN_REFUND_DECISION`, creator SYSTEM). FINANCE reviews it like any
 * adjustment; nothing is paid, refunded or changed in the finalized statement.
 *
 * A later resolution revision supersedes an unreviewed (`DRAFT`) proposal: it is discarded and a
 * new one is proposed. A proposal already in review or beyond is left to FINANCE.
 */

export const COD_CONSUMER = 'cod.refund_proposals';
export const COD_EVENT_TYPES: readonly string[] = ['return.resolution_recorded'];

interface ReturnEvent {
  id: string;
  workspaceId: string;
  aggregateId: string;
  payload: Record<string, unknown>;
}

const FINAL = ['FINALIZED', 'CORRECTED_BY_ADJUSTMENT'] as const;

export async function handleRefundDecision(tx: Tx, event: ReturnEvent, now: Date): Promise<void> {
  const workspaceId = event.workspaceId;
  const returnId = event.aggregateId;
  const ret = await tx.return.findFirst({
    where: { id: returnId, workspaceId },
    select: {
      id: true,
      returnNumber: true,
      orderId: true,
      returnShipmentId: true,
      order: { select: { paymentMethod: true } },
    },
  });
  if (!ret || ret.order.paymentMethod !== 'COD') return;
  // Re-read the current decision instead of trusting the payload (a newer revision may exist).
  const resolution = await tx.returnResolution.findFirst({
    where: { workspaceId, returnId, supersededAt: null },
    orderBy: { revisionNo: 'desc' },
    select: {
      revisionNo: true,
      type: true,
      refundDecisionMinor: true,
      shippingRefundDecisionMinor: true,
      currency: true,
    },
  });
  // An event for a superseded revision (e.g. queued by `worker:replay` after a later revision was
  // proposed) changes nothing: the current revision's own event owns the proposal. Without this,
  // a replay could re-propose what FINANCE already discarded (M7 COD review).
  const eventRevision = event.payload.revisionNo;
  if (typeof eventRevision === 'number' && eventRevision !== resolution?.revisionNo) return;
  const decided =
    resolution?.type === 'REFUND_DECISION'
      ? resolution.refundDecisionMinor + resolution.shippingRefundDecisionMinor
      : 0n;

  // The outbound shipment(s) of the order with money in a finalized statement.
  const orderShipments = await tx.shipment.findMany({
    where: {
      workspaceId,
      orderId: ret.orderId,
      ...(ret.returnShipmentId ? { NOT: { id: ret.returnShipmentId } } : {}),
    },
    select: { id: true },
  });
  const allocations =
    orderShipments.length === 0
      ? []
      : await tx.codAllocation.findMany({
          where: { workspaceId, shipmentId: { in: orderShipments.map((row) => row.id) } },
          select: { shipmentId: true, lineId: true, statementId: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
        });
  const finalStatementIds = new Set(
    (
      await tx.codStatement.findMany({
        where: {
          workspaceId,
          id: { in: [...new Set(allocations.map((row) => row.statementId))] },
          reviewStatus: { in: [...FINAL] },
        },
        select: { id: true },
      })
    ).map((row) => row.id),
  );
  const finalized = allocations.filter((row) => finalStatementIds.has(row.statementId));
  const shipmentIds = [...new Set(finalized.map((row) => row.shipmentId))];

  const existing = await tx.codAdjustment.findFirst({
    where: { workspaceId, returnId, status: { not: 'DISCARDED' } },
  });
  if (existing) {
    const unchanged =
      existing.amountMinor === -decided &&
      shipmentIds.length === 1 &&
      existing.shipmentId === shipmentIds[0];
    if (unchanged || existing.status !== 'DRAFT') return;
    await tx.$queryRaw`
      SELECT "id" FROM "cod_adjustments"
       WHERE "workspace_id" = ${workspaceId}::uuid AND "id" = ${existing.id}::uuid FOR UPDATE`;
    const discarded = await tx.codAdjustment.update({
      where: { id: existing.id },
      data: { status: 'DISCARDED', version: { increment: 1 }, updatedAt: now },
    });
    await tx.codReviewEvent.create({
      data: {
        workspaceId,
        adjustmentId: existing.id,
        action: 'DISCARD',
        fromStatus: 'DRAFT',
        toStatus: 'DISCARDED',
        actorType: 'SYSTEM',
        comment: `Superseded by resolution revision ${resolution?.revisionNo ?? '—'} of RT-${ret.returnNumber}.`,
        subjectVersion: discarded.version,
        payloadJson: { returnId, sourceEventId: event.id },
        occurredAt: now,
      },
    });
    await recordAudit(tx, {
      workspaceId,
      actor: { type: 'SYSTEM' },
      action: 'cod_adjustment.reviewed',
      target: { type: 'cod_adjustment', id: existing.id },
      summary: {
        adjustmentNumber: existing.adjustmentNumber,
        action: 'DISCARD',
        from: 'DRAFT',
        to: 'DISCARDED',
      },
    });
    await emitCodEventInTx(tx, {
      workspaceId,
      aggregateType: 'cod_adjustment',
      aggregateId: existing.id,
      eventType: 'cod.adjustment.discarded',
      payload: { shipmentIds: [existing.shipmentId] },
      requestId: null,
    });
  }

  // Nothing to propose: no refund, not EGP, or no single paid-out shipment to attach it to.
  if (decided <= 0n || resolution?.currency !== 'EGP' || shipmentIds.length !== 1) return;
  const shipmentId = shipmentIds[0] as string;
  await lockShipmentsInTx(tx, workspaceId, [shipmentId]);
  const shipment = await tx.shipment.findFirstOrThrow({
    where: { id: shipmentId, workspaceId },
    select: { carrierAccountId: true },
  });
  const latest = finalized.find((row) => row.shipmentId === shipmentId);
  const row = await tx.codAdjustment.create({
    data: {
      workspaceId,
      adjustmentNumber: await nextAdjustmentNumberInTx(tx, workspaceId),
      carrierAccountId: shipment.carrierAccountId,
      shipmentId,
      originalLineId: latest?.lineId ?? null,
      originalStatementId: latest?.statementId ?? null,
      returnId,
      amountMinor: -decided,
      reasonCode: 'RETURN_REFUND',
      note: `Refund decision on RT-${ret.returnNumber} (revision ${resolution.revisionNo}) after COD payout. Proposed by the system; no money was moved.`,
      source: 'RETURN_REFUND_DECISION',
      createdByUserId: null,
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
      actorType: 'SYSTEM',
      subjectVersion: row.version,
      payloadJson: { returnId, revisionNo: resolution.revisionNo, sourceEventId: event.id },
      occurredAt: now,
    },
  });
  await recordAudit(tx, {
    workspaceId,
    actor: { type: 'SYSTEM' },
    action: 'cod_adjustment.created',
    target: { type: 'cod_adjustment', id: row.id },
    summary: {
      adjustmentNumber: row.adjustmentNumber,
      amountMinor: row.amountMinor.toString(),
      reasonCode: row.reasonCode,
      returnNumber: ret.returnNumber,
    },
  });
  await emitCodEventInTx(tx, {
    workspaceId,
    aggregateType: 'cod_adjustment',
    aggregateId: row.id,
    eventType: 'cod.adjustment.created',
    payload: { shipmentId, amountMinor: row.amountMinor.toString(), returnId },
    requestId: null,
  });
}
