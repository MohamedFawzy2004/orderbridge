import { createHash } from 'node:crypto';
import type { NotAppliedReason, ShipmentStatus } from '@orderbridge/contracts';
import type { Prisma, Tx } from '../../infra/db.js';
import { uuidv7 } from '../../infra/ids.js';
import { decideEvent, type EventDecision } from './state-machine.js';

/**
 * The shipment event handler (docs/02 §6.2, FR-021): one normalized event against one shipment,
 * under `SELECT … FOR UPDATE` on the shipment. The event row is immutable; whether it was applied
 * is decided before the insert and never rewritten.
 */

export interface EventInput {
  workspaceId: string;
  shipmentId: string;
  providerEventKey: string | null;
  rawStatus: string;
  normalizedStatus: ShipmentStatus;
  mappingVersion: number | null;
  providerSequence: bigint | null;
  providerOccurredAt: Date;
  providerOccurredRaw: string;
  assumedTimezone: string | null;
  location: string | null;
  receivedAt: Date;
  source: 'CSV' | 'ADAPTER' | 'REEVALUATION';
  importBatchId: string | null;
  importRowNo: number | null;
  reevaluatesEventId: string | null;
  requestId: string | null;
}

export type ApplyResult =
  | { outcome: 'DUPLICATE' }
  | {
      outcome: 'STORED';
      eventId: string;
      decision: EventDecision;
      fromStatus: ShipmentStatus;
      toStatus: ShipmentStatus;
      orderId: string;
      carrierAccountId: string;
    };

interface LockedShipment {
  id: string;
  order_id: string;
  carrier_account_id: string;
  status: ShipmentStatus;
  last_applied_sequence: bigint | null;
  last_applied_occurred_at: Date | null;
  last_applied_received_at: Date | null;
  version: number;
}

export async function lockShipment(
  tx: Tx,
  workspaceId: string,
  shipmentId: string,
): Promise<LockedShipment | null> {
  const rows = await tx.$queryRaw<LockedShipment[]>`
    SELECT "id", "order_id", "carrier_account_id", "status"::text AS "status",
           "last_applied_sequence", "last_applied_occurred_at", "last_applied_received_at", "version"
      FROM "shipments"
     WHERE "workspace_id" = ${workspaceId}::uuid AND "id" = ${shipmentId}::uuid
       FOR UPDATE`;
  return rows[0] ?? null;
}

/**
 * Deduplication key for events (docs/08 fingerprint strategy). Carrier events: the shipment, the
 * upper-cased provider code, the provider time to the millisecond, the sequence, the location and
 * the provider key. Two rows with all of these equal are the same observation; the caveat is that a
 * carrier repeating an identical scan at the identical second is stored once.
 */
export function eventFingerprint(input: {
  shipmentId: string;
  rawStatus: string;
  providerOccurredAt: Date;
  providerSequence: bigint | null;
  location: string | null;
  providerEventKey: string | null;
  reevaluatesEventId?: string | null;
  manualId?: string | null;
}): string {
  const parts = input.reevaluatesEventId
    ? ['reevaluation', input.reevaluatesEventId]
    : input.manualId
      ? ['manual', input.manualId]
      : [
          'carrier',
          input.shipmentId,
          input.rawStatus.trim().toUpperCase(),
          input.providerOccurredAt.toISOString(),
          input.providerSequence === null ? '' : input.providerSequence.toString(),
          (input.location ?? '').trim().toLowerCase(),
          input.providerEventKey ?? '',
        ];
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

const IS_ATTEMPT: ReadonlySet<ShipmentStatus> = new Set(['DELIVERED', 'DELIVERY_FAILED']);

export async function applyShipmentEventInTx(tx: Tx, input: EventInput): Promise<ApplyResult> {
  const shipment = await lockShipment(tx, input.workspaceId, input.shipmentId);
  if (!shipment) throw new Error('shipment to apply an event to does not exist');
  const fingerprint = eventFingerprint({
    shipmentId: shipment.id,
    rawStatus: input.rawStatus,
    providerOccurredAt: input.providerOccurredAt,
    providerSequence: input.providerSequence,
    location: input.location,
    providerEventKey: input.providerEventKey,
    reevaluatesEventId: input.reevaluatesEventId,
  });

  const decision = decideEvent(
    {
      status: shipment.status,
      lastAppliedSequence: shipment.last_applied_sequence,
      lastAppliedOccurredAt: shipment.last_applied_occurred_at,
      lastAppliedReceivedAt: shipment.last_applied_received_at,
    },
    {
      normalizedStatus: input.normalizedStatus,
      providerSequence: input.providerSequence,
      providerOccurredAt: input.providerOccurredAt,
      receivedAt: input.receivedAt,
    },
  );
  const toStatus = decision.applied ? decision.toStatus : shipment.status;
  const reason: NotAppliedReason | null = decision.applied ? null : decision.reason;
  const eventId = uuidv7(input.receivedAt.getTime());

  // Step 1: insert or stop. ON CONFLICT keeps a duplicate from aborting the transaction.
  const inserted = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO "shipment_events" (
      "id", "workspace_id", "shipment_id", "carrier_account_id", "provider_event_key", "fingerprint",
      "raw_status", "normalized_status", "mapping_version", "provider_sequence",
      "provider_occurred_at", "provider_occurred_raw", "assumed_timezone", "location", "received_at",
      "source", "import_batch_id", "import_row_no", "reevaluates_event_id", "applied",
      "not_applied_reason", "from_status", "to_status", "request_id")
    VALUES (
      ${eventId}::uuid, ${input.workspaceId}::uuid, ${shipment.id}::uuid,
      ${shipment.carrier_account_id}::uuid, ${input.providerEventKey}, ${fingerprint},
      ${input.rawStatus}, ${input.normalizedStatus}::"shipment_status", ${input.mappingVersion},
      ${input.providerSequence}, ${input.providerOccurredAt}::timestamptz,
      ${input.providerOccurredRaw}, ${input.assumedTimezone}, ${input.location},
      ${input.receivedAt}::timestamptz, ${input.source}::"shipment_event_source",
      ${input.importBatchId}::uuid, ${input.importRowNo}, ${input.reevaluatesEventId}::uuid,
      ${decision.applied}, ${reason}, ${shipment.status}::"shipment_status",
      ${toStatus}::"shipment_status", ${input.requestId})
    ON CONFLICT DO NOTHING
    RETURNING "id"`;
  if (inserted.length === 0) return { outcome: 'DUPLICATE' };

  if (decision.applied) {
    await tx.shipment.update({
      where: { id: shipment.id },
      data: {
        status: toStatus,
        lastAppliedEventId: eventId,
        lastAppliedSequence: input.providerSequence,
        lastAppliedOccurredAt: input.providerOccurredAt,
        lastAppliedReceivedAt: input.receivedAt,
        lastEventAt: input.receivedAt,
        lastProgressAt: input.receivedAt,
        deliveryAttempts:
          decision.statusChanged && IS_ATTEMPT.has(toStatus) ? { increment: 1 } : undefined,
        version: { increment: 1 },
        updatedAt: input.receivedAt,
      },
    });
  } else {
    // Not applied: only the "data as of" time moves. The version stays, so user commands opened
    // before an ignored event do not conflict with it.
    await tx.shipment.update({
      where: { id: shipment.id },
      data: { lastEventAt: input.receivedAt },
    });
  }

  const payload: Prisma.InputJsonValue = {
    eventId,
    orderId: shipment.order_id,
    carrierAccountId: shipment.carrier_account_id,
    rawStatus: input.rawStatus,
    normalizedStatus: input.normalizedStatus,
    from: shipment.status,
    to: toStatus,
    applied: decision.applied,
    reason,
    orderingConflict: decision.applied ? false : decision.orderingConflict,
    source: input.source,
  };
  const eventType = !decision.applied
    ? 'shipment.event_not_applied'
    : decision.statusChanged
      ? 'shipment.status_changed'
      : 'shipment.event_applied';
  await tx.outboxEvent.create({
    data: {
      workspaceId: input.workspaceId,
      aggregateType: 'shipment',
      aggregateId: shipment.id,
      eventType,
      payloadJson: payload,
      requestId: input.requestId,
    },
  });
  return {
    outcome: 'STORED',
    eventId,
    decision,
    fromStatus: shipment.status,
    toStatus,
    orderId: shipment.order_id,
    carrierAccountId: shipment.carrier_account_id,
  };
}
