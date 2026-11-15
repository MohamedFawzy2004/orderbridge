import { settlementsInTx } from '../cod/index.js';
import type { Db, Tx } from '../../infra/db.js';
import type { OutboxMessage } from './rules.js';
import { autoResolveInTx, openExceptionInTx } from './store.js';

/**
 * COD exception rules (docs/02 §6.3 catalogue, DR-052 g). Every rule re-derives the settlement from
 * the database before acting; nothing here trusts the event payload beyond the shipment ids.
 *
 * - `COD_DISCREPANCY` (`shipment:{id}:cod`): on finalization of a statement or adjustment, a
 *   shipment whose final settlement is SHORT_PAID, OVERPAID or REVERSED. Cleared by a later
 *   finalization that leaves it in any other state.
 * - `COD_NOT_REMITTED` (`shipment:{id}:cod_missing`): a delivered COD shipment with nothing
 *   allocated after its agreement's settlement window (sweep). Cleared once money is allocated.
 */

export const COD_RULE_EVENT_TYPES: readonly string[] = [
  'cod.statement.committed',
  'cod.run.completed',
  'cod.line.decided',
  'cod.batch.finalized',
  'cod.batch.corrected',
  'cod.adjustment.finalized',
];

const FINALIZING = new Set([
  'cod.batch.finalized',
  'cod.batch.corrected',
  'cod.adjustment.finalized',
]);
const DISCREPANT = new Set(['SHORT_PAID', 'OVERPAID', 'REVERSED']);

const discrepancyKey = (shipmentId: string) => `shipment:${shipmentId}:cod`;
const missingKey = (shipmentId: string) => `shipment:${shipmentId}:cod_missing`;

/** Shipments touched by a statement: its lines' shipments and its allocations' shipments. */
async function statementShipments(tx: Tx, workspaceId: string, statementId: string) {
  const [lines, allocations] = await Promise.all([
    tx.codStatementLine.findMany({
      where: { workspaceId, statementId, shipmentId: { not: null } },
      select: { shipmentId: true },
    }),
    tx.codAllocation.findMany({
      where: { workspaceId, statementId },
      select: { shipmentId: true },
    }),
  ]);
  return [
    ...new Set([
      ...lines.map((row) => row.shipmentId).filter((id): id is string => id !== null),
      ...allocations.map((row) => row.shipmentId),
    ]),
  ];
}

async function shipmentContext(tx: Tx, workspaceId: string, shipmentId: string) {
  return tx.shipment.findFirst({
    where: { id: shipmentId, workspaceId },
    select: {
      id: true,
      orderId: true,
      carrierAccountId: true,
      trackingNumber: true,
      order: { select: { orderNumber: true } },
    },
  });
}

export async function handleCodRuleEvent(tx: Tx, event: OutboxMessage, now: Date): Promise<void> {
  const workspaceId = event.workspaceId;
  let shipmentIds: string[];
  if (event.aggregateType === 'cod_statement') {
    shipmentIds = await statementShipments(tx, workspaceId, event.aggregateId);
  } else {
    const row = await tx.codAdjustment.findFirst({
      where: { id: event.aggregateId, workspaceId },
      select: { shipmentId: true },
    });
    shipmentIds = row ? [row.shipmentId] : [];
  }
  if (shipmentIds.length === 0) return;
  const settlements = await settlementsInTx(tx, workspaceId, shipmentIds, now);
  for (const shipmentId of shipmentIds) {
    const settlement = settlements.get(shipmentId);
    if (!settlement) continue;
    if (settlement.provisional.allocatedMinor !== '0' || settlement.entries.length > 0) {
      await autoResolveInTx(tx, {
        workspaceId,
        incidentKey: missingKey(shipmentId),
        note: 'Money was allocated to this shipment.',
        now,
      });
    }
    if (!FINALIZING.has(event.eventType)) continue;
    if (DISCREPANT.has(settlement.settlement.status)) {
      const shipment = await shipmentContext(tx, workspaceId, shipmentId);
      if (!shipment) continue;
      await openExceptionInTx(tx, {
        workspaceId,
        type: 'COD_DISCREPANCY',
        incidentKey: discrepancyKey(shipmentId),
        title: `COD ${settlement.settlement.status.toLowerCase().replace('_', ' ')} for ${shipment.trackingNumber}`,
        evidence: {
          trackingNumber: shipment.trackingNumber,
          orderNumber: String(shipment.order.orderNumber),
          settlementStatus: settlement.settlement.status,
          expectedMinor: settlement.expected?.remittanceMinor ?? null,
          settledMinor: settlement.settlement.allocatedMinor,
          sourceEventId: event.id,
        },
        orderId: shipment.orderId,
        shipmentId: shipment.id,
        carrierAccountId: shipment.carrierAccountId,
        actor: { type: 'SYSTEM', userId: null },
        now,
      });
    } else {
      await autoResolveInTx(tx, {
        workspaceId,
        incidentKey: discrepancyKey(shipmentId),
        note: `Final settlement is now ${settlement.settlement.status}.`,
        now,
      });
    }
  }
}

const SWEEP_BATCH = 200;

/**
 * COD_NOT_REMITTED sweep: delivered COD shipments with no allocation and no adjustment. The
 * settlement window is checked per shipment through the settlement read model (agreement in force
 * on the delivery date, default 14 days), under a lock on the shipment row.
 */
export async function sweepCodNotRemitted(db: Db, now: Date): Promise<number> {
  const candidates = await db.$queryRaw<{ id: string; workspace_id: string }[]>`
    SELECT s."id", s."workspace_id"
      FROM "shipments" s
      JOIN "orders" o ON o."workspace_id" = s."workspace_id" AND o."id" = s."order_id"
     WHERE s."status" = 'DELIVERED'
       AND o."payment_method" = 'COD'
       AND o."cod_amount_due_minor" > 0
       AND s."last_applied_occurred_at" < ${new Date(now.getTime() - 86_400_000)}
       AND NOT EXISTS (SELECT 1 FROM "cod_allocations" a
                        WHERE a."workspace_id" = s."workspace_id" AND a."shipment_id" = s."id")
       AND NOT EXISTS (SELECT 1 FROM "cod_adjustments" j
                        WHERE j."workspace_id" = s."workspace_id" AND j."shipment_id" = s."id"
                          AND j."status" <> 'DISCARDED')
       AND NOT EXISTS (SELECT 1 FROM "exceptions" e
                        WHERE e."workspace_id" = s."workspace_id"
                          AND e."incident_key" = 'shipment:' || s."id"::text || ':cod_missing'
                          AND e."status" NOT IN ('RESOLVED', 'CLOSED'))
     ORDER BY s."last_applied_occurred_at" ASC
     LIMIT ${SWEEP_BATCH}`;
  let opened = 0;
  for (const candidate of candidates) {
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "shipments"
         WHERE "workspace_id" = ${candidate.workspace_id}::uuid AND "id" = ${candidate.id}::uuid
           FOR UPDATE`;
      const settlement = (
        await settlementsInTx(tx, candidate.workspace_id, [candidate.id], now)
      ).get(candidate.id);
      if (!settlement || !settlement.isCod || !settlement.windowElapsed) return;
      if (settlement.entries.length > 0) return;
      const shipment = await shipmentContext(tx, candidate.workspace_id, candidate.id);
      if (!shipment) return;
      const result = await openExceptionInTx(tx, {
        workspaceId: candidate.workspace_id,
        type: 'COD_NOT_REMITTED',
        incidentKey: missingKey(candidate.id),
        title: `No COD remitted yet for ${shipment.trackingNumber}`,
        evidence: {
          trackingNumber: shipment.trackingNumber,
          orderNumber: String(shipment.order.orderNumber),
          deliveredOn: settlement.deliveredOn,
          expectedMinor: settlement.expected?.remittanceMinor ?? null,
          expectationReasons: settlement.expectationReasons.join(' ') || null,
        },
        orderId: shipment.orderId,
        shipmentId: shipment.id,
        carrierAccountId: shipment.carrierAccountId,
        actor: { type: 'SYSTEM', userId: null },
        now,
      });
      if (result.created) opened += 1;
    });
  }
  return opened;
}
