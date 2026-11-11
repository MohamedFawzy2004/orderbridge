import type { Tx } from '../../infra/db.js';
import { markInTransitInTx } from './service.js';
import { returnLegHasLeft } from './state.js';
import type { ShipmentStatus } from '@orderbridge/contracts';

/** Outbox consumer name (the worker records processed events per consumer). */
export const RETURNS_CONSUMER = 'returns.shipment_progress';
export const RETURNS_EVENT_TYPES: readonly string[] = ['shipment.status_changed'];

interface ShipmentMessage {
  workspaceId: string;
  aggregateType: string;
  aggregateId: string;
}

/**
 * R6 (P-8): when a shipment linked as a return leg leaves the customer, its APPROVED return moves to
 * RETURN_IN_TRANSIT. Re-reads the shipment under lock, so a replayed or late event is harmless.
 */
export async function handleReturnShipmentEvent(
  tx: Tx,
  event: ShipmentMessage,
  now: Date,
): Promise<void> {
  if (event.aggregateType !== 'shipment') return;
  const shipment = await tx.shipment.findFirst({
    where: { id: event.aggregateId, workspaceId: event.workspaceId },
    select: { status: true },
  });
  if (!shipment || !returnLegHasLeft(shipment.status as ShipmentStatus)) return;
  const returns = await tx.return.findMany({
    where: {
      workspaceId: event.workspaceId,
      returnShipmentId: event.aggregateId,
      status: 'APPROVED',
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  for (const row of returns) {
    await tx.$queryRaw`
      SELECT "id" FROM "returns"
       WHERE "workspace_id" = ${event.workspaceId}::uuid AND "id" = ${row.id}::uuid FOR UPDATE`;
    await markInTransitInTx(tx, {
      workspaceId: event.workspaceId,
      returnId: row.id,
      actorUserId: null,
      now,
    });
  }
}
