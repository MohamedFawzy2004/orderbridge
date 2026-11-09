import type { ShipmentStatus } from '@orderbridge/contracts';
import type { Db } from '../../infra/db.js';
import { applyShipmentEventInTx } from './apply.js';

/**
 * FR-020 re-evaluation job (`shipments.reevaluate_unmapped`). Every stored `UNKNOWN` event of the
 * carrier whose code is mapped in the current version gets one `REEVALUATION` event (the original
 * row is immutable), applied through the FR-021 algorithm in event order. Work is done in batches
 * of `BATCH` events per transaction; a crash resumes where it stopped because a re-evaluated event
 * is recognised by its `reevaluates_event_id` (and its fingerprint is unique).
 */

const BATCH = 300;

interface Candidate {
  id: string;
  shipment_id: string;
  raw_status: string;
  code: string;
  provider_sequence: bigint | null;
  provider_occurred_at: Date;
  provider_occurred_raw: string;
  assumed_timezone: string | null;
  location: string | null;
  normalized: ShipmentStatus;
}

export async function runReevaluation(
  db: Db,
  input: { workspaceId: string; carrierAccountId: string; now: () => Date },
): Promise<{ reevaluated: number; codes: string[] }> {
  const carrier = await db.carrierAccount.findFirst({
    where: { id: input.carrierAccountId, workspaceId: input.workspaceId },
    select: { id: true, statusMappingVersion: true },
  });
  if (!carrier) return { reevaluated: 0, codes: [] };
  const codes = new Set<string>();
  let total = 0;
  for (;;) {
    const done = await db.$transaction(
      async (tx) => {
        const batch = await tx.$queryRaw<Candidate[]>`
          SELECT e."id", e."shipment_id", e."raw_status", upper(btrim(e."raw_status")) AS "code",
                 e."provider_sequence", e."provider_occurred_at", e."provider_occurred_raw",
                 e."assumed_timezone", e."location", m."normalized_status"::text AS "normalized"
            FROM "shipment_events" e
            JOIN "status_mappings" m
              ON m."carrier_account_id" = e."carrier_account_id"
             AND m."version" = ${carrier.statusMappingVersion}
             AND m."raw_code" = upper(btrim(e."raw_status"))
           WHERE e."workspace_id" = ${input.workspaceId}::uuid
             AND e."carrier_account_id" = ${carrier.id}::uuid
             AND e."normalized_status" = 'UNKNOWN'
             AND e."source" <> 'REEVALUATION'
             AND NOT EXISTS (SELECT 1 FROM "shipment_events" r
                              WHERE r."workspace_id" = e."workspace_id" AND r."reevaluates_event_id" = e."id")
           ORDER BY e."shipment_id", e."provider_occurred_at", e."provider_sequence" NULLS FIRST, e."received_at", e."id"
           LIMIT ${BATCH}`;
        for (const event of batch) {
          codes.add(event.code);
          const result = await applyShipmentEventInTx(tx, {
            workspaceId: input.workspaceId,
            shipmentId: event.shipment_id,
            providerEventKey: null,
            rawStatus: event.raw_status,
            normalizedStatus: event.normalized,
            mappingVersion: carrier.statusMappingVersion,
            providerSequence: event.provider_sequence,
            providerOccurredAt: event.provider_occurred_at,
            providerOccurredRaw: event.provider_occurred_raw,
            assumedTimezone: event.assumed_timezone,
            location: event.location,
            receivedAt: input.now(),
            source: 'REEVALUATION',
            importBatchId: null,
            importRowNo: null,
            reevaluatesEventId: event.id,
            requestId: null,
          });
          if (result.outcome === 'STORED') total += 1;
        }
        if (batch.length < BATCH) {
          // Tells the exception rules which codes to re-check (UNMAPPED_STATUS auto-resolve).
          await tx.outboxEvent.create({
            data: {
              workspaceId: input.workspaceId,
              aggregateType: 'carrier_account',
              aggregateId: carrier.id,
              eventType: 'status_mapping.reevaluated',
              payloadJson: {
                carrierAccountId: carrier.id,
                mappingVersion: carrier.statusMappingVersion,
                codes: [...codes].sort(),
                reevaluated: total,
              },
            },
          });
          return true;
        }
        return false;
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
    if (done) break;
  }
  return { reevaluated: total, codes: [...codes].sort() };
}
