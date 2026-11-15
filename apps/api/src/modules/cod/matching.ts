import { evaluateLine, type CodReasonCode } from '@orderbridge/contracts';
import { problems } from '../../http/problem.js';
import type { Prisma, Tx } from '../../infra/db.js';
import { uuidv7 } from '../../infra/ids.js';
import {
  ALGORITHM_VERSION,
  dateOnly,
  emitCodEventInTx,
  loadShipmentFacts,
  localDate,
  workspaceTimeZone,
} from './common.js';

/**
 * Matching run (FR-039, docs/02 §6.5.2). Deterministic: lines in line order, every strict criterion
 * evaluated, `MATCHED` with an AUTO allocation only when none fails. Lines with a recorded decision
 * keep it. Name or phone similarity is never used (T-015). Runs only while the statement is DRAFT.
 */

export interface RunSummary {
  runId: string;
  matched: number;
  needsReview: number;
  kept: number;
  allocatedMinor: string;
}

/** Locks the statement row and returns it; callers check the review status. */
export async function lockStatementInTx(tx: Tx, workspaceId: string, statementId: string) {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "cod_statements"
     WHERE "workspace_id" = ${workspaceId}::uuid AND "id" = ${statementId}::uuid FOR UPDATE`;
  if (locked.length === 0) throw problems.notFound();
  const statement = await tx.codStatement.findFirst({ where: { id: statementId, workspaceId } });
  if (!statement) throw problems.notFound();
  return statement;
}

/** Row locks on shipments in id order, so runs and decisions on the same shipments serialize. */
export async function lockShipmentsInTx(tx: Tx, workspaceId: string, ids: readonly string[]) {
  const unique = [...new Set(ids)].sort();
  if (unique.length === 0) return;
  await tx.$queryRaw`
    SELECT "id" FROM "shipments"
     WHERE "workspace_id" = ${workspaceId}::uuid AND "id" = ANY(${unique}::uuid[])
     ORDER BY "id" FOR UPDATE`;
}

/** Provisional Σ allocations and open adjustments per shipment, optionally excluding one statement. */
export async function provisionalAllocatedInTx(
  tx: Tx,
  workspaceId: string,
  shipmentIds: readonly string[],
  excludeStatementId: string | null,
): Promise<Map<string, bigint>> {
  const map = new Map<string, bigint>();
  if (shipmentIds.length === 0) return map;
  const ids = [...new Set(shipmentIds)];
  const rows = await tx.$queryRaw<{ shipment_id: string; total: bigint }[]>`
    SELECT "shipment_id", sum("amount_minor")::bigint AS "total" FROM (
      SELECT "shipment_id", "amount_minor" FROM "cod_allocations"
       WHERE "workspace_id" = ${workspaceId}::uuid AND "shipment_id" = ANY(${ids}::uuid[])
         AND (${excludeStatementId}::uuid IS NULL OR "statement_id" <> ${excludeStatementId}::uuid)
      UNION ALL
      SELECT "shipment_id", "amount_minor" FROM "cod_adjustments"
       WHERE "workspace_id" = ${workspaceId}::uuid AND "shipment_id" = ANY(${ids}::uuid[])
         AND "status" <> 'DISCARDED'
    ) t GROUP BY "shipment_id"`;
  for (const row of rows) map.set(row.shipment_id, BigInt(row.total));
  return map;
}

export async function runMatchingInTx(
  tx: Tx,
  input: {
    workspaceId: string;
    statementId: string;
    actorUserId: string | null;
    now: Date;
    requestId: string | null;
  },
): Promise<RunSummary> {
  const { workspaceId, statementId, now } = input;
  const statement = await lockStatementInTx(tx, workspaceId, statementId);
  if (statement.reviewStatus !== 'DRAFT') {
    throw problems.illegalTransition(
      'Matching runs only while the statement is a draft.',
      statement.reviewStatus,
      [],
    );
  }
  const timeZone = await workspaceTimeZone(tx, workspaceId);
  const fallbackDate = statement.statementDate
    ? dateOnly(statement.statementDate)
    : localDate(now, timeZone);
  const lines = await tx.codStatementLine.findMany({
    where: { workspaceId, statementId },
    orderBy: { lineNo: 'asc' },
  });
  const runId = uuidv7(now.getTime());

  // Candidates per normalized tracking number in the same carrier account (§6.5.2 criterion 2).
  const trackings = [
    ...new Set(
      lines
        .map((line) => line.trackingNumberNormalized)
        .filter((value): value is string => value !== null),
    ),
  ];
  const shipments = trackings.length
    ? await tx.shipment.findMany({
        where: {
          workspaceId,
          carrierAccountId: statement.carrierAccountId,
          trackingNumberNormalized: { in: trackings },
        },
        select: { id: true, trackingNumberNormalized: true, status: true },
      })
    : [];
  const candidates = new Map<string, string[]>();
  for (const tracking of trackings) {
    const all = shipments.filter((shipment) => shipment.trackingNumberNormalized === tracking);
    const active = all.filter((shipment) => shipment.status !== 'CANCELLED');
    candidates.set(
      tracking,
      (active.length > 0 ? active : all).map((shipment) => shipment.id),
    );
  }
  const decided = lines.filter((line) => line.decision !== null);
  const shipmentIds = [
    ...new Set([
      ...[...candidates.values()].filter((ids) => ids.length === 1).flat(),
      ...decided.map((line) => line.shipmentId).filter((id): id is string => id !== null),
    ]),
  ];
  await lockShipmentsInTx(tx, workspaceId, shipmentIds);

  // Undecided lines are evaluated afresh: their AUTO allocations are removed first (DRAFT only).
  await tx.codAllocation.deleteMany({
    where: { workspaceId, statementId, kind: 'AUTO', line: { decision: null } },
  });
  const facts = await loadShipmentFacts(tx, workspaceId, shipmentIds, timeZone, fallbackDate);
  const allocated = await provisionalAllocatedInTx(tx, workspaceId, shipmentIds, statementId);
  // Allocations this statement keeps (decided lines) count before the undecided ones.
  const kept = await tx.codAllocation.findMany({
    where: { workspaceId, statementId },
    select: { shipmentId: true, amountMinor: true },
  });
  for (const allocation of kept) {
    allocated.set(
      allocation.shipmentId,
      (allocated.get(allocation.shipmentId) ?? 0n) + allocation.amountMinor,
    );
  }

  const totalMismatch =
    statement.headerTotalMinor !== null && statement.headerTotalMinor !== statement.linesTotalMinor;
  const newAllocations: Prisma.CodAllocationCreateManyInput[] = [];
  let matched = 0;
  let needsReview = 0;
  let allocatedMinor = 0n;
  for (const line of lines) {
    if (line.decision !== null) continue;
    const ids = line.trackingNumberNormalized
      ? (candidates.get(line.trackingNumberNormalized) ?? [])
      : [];
    const shipmentId = ids.length === 1 ? (ids[0] ?? null) : null;
    const fact = shipmentId ? (facts.get(shipmentId) ?? null) : null;
    const already = shipmentId ? (allocated.get(shipmentId) ?? 0n) : 0n;
    const evaluation = evaluateLine(
      {
        trackingPresent: line.trackingNumberNormalized !== null,
        candidateCount: ids.length,
        currency: line.currency,
        netRemittedMinor: line.netRemittedMinor,
        feeMinor: line.feeMinor,
        unconfiguredDeductionMinor: line.unconfiguredDeductionMinor,
        duplicate: line.duplicateOfLineId !== null,
        statementTotalMismatch: totalMismatch,
      },
      fact
        ? {
            collected: fact.collected,
            codDueMinor: fact.codDueMinor,
            outboundShipments: fact.outboundShipments,
            terms: fact.agreement?.terms ?? null,
            alreadyAllocatedMinor: already,
          }
        : null,
    );
    const status = evaluation.status;
    await tx.codStatementLine.update({
      where: { id: line.id },
      data: {
        matchingStatus: status,
        reasonCodes: evaluation.reasons as CodReasonCode[],
        shipmentId,
        feeAgreementId: evaluation.expectation ? (fact?.agreement?.id ?? null) : null,
        expectedCollectMinor: evaluation.expectation?.collectMinor ?? null,
        expectedFeeMinor: evaluation.expectation?.feeMinor ?? null,
        expectedRemittanceMinor: evaluation.expectation?.remittanceMinor ?? null,
        remainingBeforeMinor: evaluation.remainingBeforeMinor,
        lastRunId: runId,
        version: { increment: 1 },
        updatedAt: now,
      },
    });
    if (status === 'MATCHED' && shipmentId) {
      matched += 1;
      allocatedMinor += line.netRemittedMinor;
      allocated.set(shipmentId, already + line.netRemittedMinor);
      newAllocations.push({
        workspaceId,
        statementId,
        lineId: line.id,
        shipmentId,
        runId,
        amountMinor: line.netRemittedMinor,
        kind: 'AUTO',
        createdByUserId: input.actorUserId,
        createdAt: now,
      });
    } else {
      needsReview += 1;
    }
  }
  if (newAllocations.length > 0) await tx.codAllocation.createMany({ data: newAllocations });
  const summary: RunSummary = {
    runId,
    matched,
    needsReview,
    kept: decided.length,
    allocatedMinor: allocatedMinor.toString(),
  };
  await tx.reconciliationRun.create({
    data: {
      id: runId,
      workspaceId,
      statementId,
      algorithmVersion: ALGORITHM_VERSION,
      triggeredByUserId: input.actorUserId,
      summaryJson: { ...summary } as Prisma.InputJsonValue,
      startedAt: now,
      finishedAt: new Date(),
    },
  });
  await emitCodEventInTx(tx, {
    workspaceId,
    aggregateType: 'cod_statement',
    aggregateId: statementId,
    eventType: 'cod.run.completed',
    payload: { ...summary } as Prisma.InputJsonValue,
    requestId: input.requestId,
  });
  return summary;
}
