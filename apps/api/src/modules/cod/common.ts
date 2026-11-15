import {
  expectedRemittance,
  type CodReasonCode,
  type Expectation,
  type FeeTerms,
} from '@orderbridge/contracts';
import type { MembershipContext } from '../../http/context.js';
import { AppError, problems } from '../../http/problem.js';
import type { Db, Prisma, Tx } from '../../infra/db.js';

/** Shared COD helpers: expectations per shipment (DR-052 a–c), people, amounts, outbox. */

export const ALGORITHM_VERSION = 'm5-strict-1';
export const DEFAULT_SETTLEMENT_WINDOW_DAYS = 14;

/** OPERATIONS_MANAGER has `cod.read` scoped to shipment-level settlement only (docs/02 §5). */
export function requireFinanceScope(membership: MembershipContext): void {
  if (membership.role === 'OPERATIONS_MANAGER') throw problems.forbidden();
}

export const minor = (value: bigint): string => value.toString();
export const minorOrNull = (value: bigint | null | undefined): string | null =>
  value === null || value === undefined ? null : value.toString();

export const separationOfDuties = (detail: string) =>
  new AppError(403, 'SEPARATION_OF_DUTIES', 'Separation of duties', detail);
export const overAllocation = (detail: string) =>
  new AppError(409, 'OVER_ALLOCATION', 'Over-allocation', detail);

/** YYYY-MM-DD of an instant in a time zone. */
export function localDate(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export const dateOnly = (value: Date): string => value.toISOString().slice(0, 10);
export const parseDateOnly = (value: string): Date => new Date(`${value}T00:00:00.000Z`);

export function addDays(date: string, days: number): string {
  return dateOnly(new Date(parseDateOnly(date).getTime() + days * 86_400_000));
}

export async function workspaceTimeZone(db: Db | Tx, workspaceId: string): Promise<string> {
  const workspace = await db.workspace.findUnique({
    where: { id: workspaceId },
    select: { timezone: true },
  });
  return workspace?.timezone ?? 'Africa/Cairo';
}

export async function peopleById(
  db: Db | Tx,
  ids: readonly (string | null | undefined)[],
): Promise<Map<string, { id: string; displayName: string }>> {
  const unique = [...new Set(ids.filter((id): id is string => typeof id === 'string'))];
  if (unique.length === 0) return new Map();
  const users = await db.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, displayName: true },
  });
  return new Map(users.map((user) => [user.id, user]));
}

export async function emitCodEventInTx(
  tx: Tx,
  input: {
    workspaceId: string;
    aggregateType: 'cod_statement' | 'cod_adjustment' | 'shipment_settlement';
    aggregateId: string;
    eventType: string;
    payload: Prisma.InputJsonValue;
    requestId?: string | null;
  },
): Promise<void> {
  await tx.outboxEvent.create({
    data: {
      workspaceId: input.workspaceId,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      eventType: input.eventType,
      payloadJson: input.payload,
      requestId: input.requestId ?? null,
    },
  });
}

export interface AgreementVersion {
  id: string;
  version: number;
  effectiveFrom: string;
  terms: FeeTerms;
  settlementWindowDays: number;
  lockedAt: Date | null;
}

/** All versions of the given carrier accounts, ascending by effective date (DR-052 b). */
export async function agreementsByCarrier(
  db: Db | Tx,
  workspaceId: string,
  carrierAccountIds: readonly string[],
): Promise<Map<string, AgreementVersion[]>> {
  const rows = await db.feeAgreement.findMany({
    where: { workspaceId, carrierAccountId: { in: [...new Set(carrierAccountIds)] } },
    orderBy: [{ carrierAccountId: 'asc' }, { effectiveFrom: 'asc' }],
  });
  const map = new Map<string, AgreementVersion[]>();
  for (const row of rows) {
    const list = map.get(row.carrierAccountId) ?? [];
    list.push({
      id: row.id,
      version: row.version,
      effectiveFrom: dateOnly(row.effectiveFrom),
      terms: { fixedFeeMinor: row.fixedFeeMinor, percentFeeBps: row.percentFeeBps },
      settlementWindowDays: row.settlementWindowDays,
      lockedAt: row.lockedAt,
    });
    map.set(row.carrierAccountId, list);
  }
  return map;
}

/** The version in force on `date`: the latest one with effective_from ≤ date. */
export function agreementOn(
  versions: readonly AgreementVersion[] | undefined,
  date: string,
): AgreementVersion | null {
  let found: AgreementVersion | null = null;
  for (const version of versions ?? []) {
    if (version.effectiveFrom <= date) found = version;
  }
  return found;
}

export interface ShipmentCodFacts {
  shipmentId: string;
  orderId: string;
  orderNumber: number;
  trackingNumber: string;
  status: string;
  carrierAccountId: string;
  codDueMinor: bigint;
  isReturnLeg: boolean;
  outboundShipments: number;
  collected: boolean;
  deliveredOn: string | null;
  agreement: AgreementVersion | null;
  /** Why no expectation exists (F-05); empty when `expectation` is set. */
  expectationReasons: CodReasonCode[];
  expectation: Expectation | null;
}

/**
 * Facts behind the expected remittance of each shipment (DR-052 a–c). `fallbackDate` picks the fee
 * agreement for a shipment that is not delivered (the statement date, else today).
 */
export async function loadShipmentFacts(
  db: Db | Tx,
  workspaceId: string,
  shipmentIds: readonly string[],
  timeZone: string,
  fallbackDate: string,
): Promise<Map<string, ShipmentCodFacts>> {
  const result = new Map<string, ShipmentCodFacts>();
  const ids = [...new Set(shipmentIds)];
  if (ids.length === 0) return result;
  const shipments = await db.shipment.findMany({
    where: { workspaceId, id: { in: ids } },
    select: {
      id: true,
      orderId: true,
      trackingNumber: true,
      status: true,
      carrierAccountId: true,
      lastAppliedOccurredAt: true,
      order: {
        select: { orderNumber: true, codAmountDueMinor: true, paymentMethod: true },
      },
    },
  });
  const orderIds = [...new Set(shipments.map((shipment) => shipment.orderId))];
  const siblings = await db.shipment.findMany({
    where: { workspaceId, orderId: { in: orderIds } },
    select: { id: true, orderId: true, status: true },
  });
  const legs = await db.return.findMany({
    where: { workspaceId, orderId: { in: orderIds }, returnShipmentId: { not: null } },
    select: { returnShipmentId: true },
  });
  const legIds = new Set(legs.map((leg) => leg.returnShipmentId));
  const outboundByOrder = new Map<string, number>();
  for (const sibling of siblings) {
    if (legIds.has(sibling.id) || sibling.status === 'CANCELLED') continue;
    outboundByOrder.set(sibling.orderId, (outboundByOrder.get(sibling.orderId) ?? 0) + 1);
  }
  const agreements = await agreementsByCarrier(
    db,
    workspaceId,
    shipments.map((shipment) => shipment.carrierAccountId),
  );
  for (const shipment of shipments) {
    const isReturnLeg = legIds.has(shipment.id);
    const collected = shipment.status === 'DELIVERED' && !isReturnLeg;
    const deliveredOn =
      collected && shipment.lastAppliedOccurredAt
        ? localDate(shipment.lastAppliedOccurredAt, timeZone)
        : null;
    const agreement = agreementOn(
      agreements.get(shipment.carrierAccountId),
      deliveredOn ?? fallbackDate,
    );
    const codDueMinor =
      shipment.order.paymentMethod === 'COD' ? shipment.order.codAmountDueMinor : 0n;
    const outboundShipments = outboundByOrder.get(shipment.orderId) ?? 0;
    const reasons: CodReasonCode[] = [];
    if (codDueMinor <= 0n || isReturnLeg) reasons.push('NOT_COD_SHIPMENT');
    else if (outboundShipments !== 1) reasons.push('MULTIPLE_SHIPMENTS');
    else if (!agreement) reasons.push('FEE_UNKNOWN');
    result.set(shipment.id, {
      shipmentId: shipment.id,
      orderId: shipment.orderId,
      orderNumber: shipment.order.orderNumber,
      trackingNumber: shipment.trackingNumber,
      status: shipment.status,
      carrierAccountId: shipment.carrierAccountId,
      codDueMinor: isReturnLeg ? 0n : codDueMinor,
      isReturnLeg,
      outboundShipments,
      collected,
      deliveredOn,
      agreement,
      expectationReasons: reasons,
      expectation:
        reasons.length === 0 && agreement ? expectedRemittance(codDueMinor, agreement.terms) : null,
    });
  }
  return result;
}
