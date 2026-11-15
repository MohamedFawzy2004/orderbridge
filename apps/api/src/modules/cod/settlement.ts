import { z } from 'zod';
import { settlementStatus, type ShipmentSettlement } from '@orderbridge/contracts';
import type { Deps, MembershipContext } from '../../http/context.js';
import { problems } from '../../http/problem.js';
import type { Db, Tx } from '../../infra/db.js';
import {
  DEFAULT_SETTLEMENT_WINDOW_DAYS,
  addDays,
  loadShipmentFacts,
  localDate,
  workspaceTimeZone,
} from './common.js';

/**
 * Settlement per shipment (FR-040, docs/02 §6.5.3), derived on every read from allocations and
 * adjustments, never stored or typed. `settlement` counts finalized statements and finalized
 * adjustments only; `provisional` also counts committed statements and open adjustments (F-04).
 * Unknown expectation → `EXPECTATION_UNKNOWN` (F-05).
 */

const uuid = z.uuid();
const FINAL_STATEMENT = new Set(['FINALIZED', 'CORRECTED_BY_ADJUSTMENT']);

export async function settlementsInTx(
  db: Db | Tx,
  workspaceId: string,
  shipmentIds: readonly string[],
  now: Date,
): Promise<Map<string, ShipmentSettlement>> {
  const result = new Map<string, ShipmentSettlement>();
  const ids = [...new Set(shipmentIds)];
  if (ids.length === 0) return result;
  const timeZone = await workspaceTimeZone(db, workspaceId);
  const today = localDate(now, timeZone);
  const facts = await loadShipmentFacts(db, workspaceId, ids, timeZone, today);
  const allocations = await db.codAllocation.findMany({
    where: { workspaceId, shipmentId: { in: ids } },
    select: {
      id: true,
      shipmentId: true,
      statementId: true,
      amountMinor: true,
      createdAt: true,
      line: { select: { decision: true, carrierFinalFlag: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  const statements = await db.codStatement.findMany({
    where: { workspaceId, id: { in: [...new Set(allocations.map((row) => row.statementId))] } },
    select: { id: true, statementNumber: true, reviewStatus: true },
  });
  const adjustments = await db.codAdjustment.findMany({
    where: { workspaceId, shipmentId: { in: ids }, status: { not: 'DISCARDED' } },
    select: {
      id: true,
      shipmentId: true,
      adjustmentNumber: true,
      amountMinor: true,
      status: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'asc' },
  });
  for (const id of ids) {
    const fact = facts.get(id);
    if (!fact) continue;
    const entries: ShipmentSettlement['entries'] = [];
    const finalAmounts: bigint[] = [];
    const provisionalAmounts: bigint[] = [];
    let finalFlag = false;
    let provisionalFlag = false;
    for (const row of allocations.filter((item) => item.shipmentId === id)) {
      const statement = statements.find((item) => item.id === row.statementId);
      const isFinal = FINAL_STATEMENT.has(statement?.reviewStatus ?? '');
      const flagged = row.line.decision === 'MARK_FINAL_SETTLEMENT' || row.line.carrierFinalFlag;
      provisionalAmounts.push(row.amountMinor);
      provisionalFlag ||= flagged;
      if (isFinal) {
        finalAmounts.push(row.amountMinor);
        finalFlag ||= flagged;
      }
      entries.push({
        kind: 'ALLOCATION',
        id: row.id,
        amountMinor: row.amountMinor.toString(),
        statementId: row.statementId,
        statementNumber: statement?.statementNumber ?? null,
        adjustmentNumber: null,
        reviewStatus: statement?.reviewStatus ?? 'DRAFT',
        counted: isFinal ? 'FINAL' : 'PROVISIONAL',
        createdAt: row.createdAt.toISOString(),
      });
    }
    for (const row of adjustments.filter((item) => item.shipmentId === id)) {
      // F-04: an adjustment counts, in both figures, only once it is finalized.
      const isFinal = row.status === 'FINALIZED';
      if (isFinal) {
        provisionalAmounts.push(row.amountMinor);
        finalAmounts.push(row.amountMinor);
      }
      entries.push({
        kind: 'ADJUSTMENT',
        id: row.id,
        amountMinor: row.amountMinor.toString(),
        statementId: null,
        statementNumber: null,
        adjustmentNumber: row.adjustmentNumber,
        reviewStatus: row.status,
        counted: isFinal ? 'FINAL' : 'NOT_COUNTED',
        createdAt: row.createdAt.toISOString(),
      });
    }
    const window = fact.agreement?.settlementWindowDays ?? DEFAULT_SETTLEMENT_WINDOW_DAYS;
    const windowElapsed = fact.deliveredOn !== null && addDays(fact.deliveredOn, window) < today;
    const expectedMinor = fact.expectation?.remittanceMinor ?? null;
    const final = settlementStatus({
      expectedMinor,
      amountsMinor: finalAmounts,
      finalSettlement: finalFlag,
      windowElapsed,
    });
    const provisional = settlementStatus({
      expectedMinor,
      amountsMinor: provisionalAmounts,
      finalSettlement: provisionalFlag,
      windowElapsed,
    });
    result.set(id, {
      shipmentId: id,
      orderId: fact.orderId,
      isCod: fact.codDueMinor > 0n,
      expected:
        fact.expectation && fact.agreement
          ? {
              collectMinor: fact.expectation.collectMinor.toString(),
              feeMinor: fact.expectation.feeMinor.toString(),
              remittanceMinor: fact.expectation.remittanceMinor.toString(),
              feeAgreementVersion: fact.agreement.version,
            }
          : null,
      expectationReasons: fact.expectationReasons,
      settlement: { status: final.status, allocatedMinor: final.allocatedMinor.toString() },
      provisional: {
        status: provisional.status,
        allocatedMinor: provisional.allocatedMinor.toString(),
      },
      finalSettlement: finalFlag,
      windowElapsed,
      deliveredOn: fact.deliveredOn,
      entries,
    });
  }
  return result;
}

export class SettlementService {
  constructor(private readonly deps: Deps) {}

  /** `cod.read`; OPERATIONS_MANAGER may read this shipment-level view (docs/02 §5 scope). */
  async forShipment(
    membership: MembershipContext,
    shipmentId: string,
  ): Promise<ShipmentSettlement> {
    if (!uuid.safeParse(shipmentId).success) throw problems.notFound();
    const settlement = (
      await settlementsInTx(this.deps.db, membership.workspaceId, [shipmentId], this.deps.now())
    ).get(shipmentId);
    if (!settlement) throw problems.notFound();
    return settlement;
  }
}
