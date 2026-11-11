import {
  canReach,
  grantFor,
  type ReturnAction,
  type ReturnStatus,
  type Role,
  type ShipmentStatus,
} from '@orderbridge/contracts';

/**
 * Pure rules of the return state machine (docs/02 §6.4, R1–R13) and the refund cap (docs/02 §7.4,
 * DR-050). No I/O here: the service locks rows, then asks these functions what is allowed.
 */

export interface ReturnFacts {
  status: ReturnStatus;
  createdByUserId: string;
  returnShipmentId: string | null;
  inspectedAt: Date | null;
}

/** R12: a return can be cancelled until the goods arrive (no cancel after receipt). */
const CANCELLABLE: readonly ReturnStatus[] = ['REQUESTED', 'ELIGIBILITY_REVIEW', 'APPROVED'];

/** Roles that may write notes on a return (note.create without the FINANCE COD-only scope). */
export function mayNote(role: Role): boolean {
  return role === 'OWNER' || role === 'OPERATIONS_MANAGER' || role === 'SUPPORT_AGENT';
}

/** OWNER/OPERATIONS_MANAGER may create a return without delivery evidence (DR-050). */
export function mayOverrideDelivery(role: Role): boolean {
  return role === 'OWNER' || role === 'OPERATIONS_MANAGER';
}

/** SUPPORT_AGENT's `return.cancel` is scoped: only returns they created. */
export function mayCancel(role: Role, userId: string, createdByUserId: string): boolean {
  const grant = grantFor(role, 'return.cancel');
  return grant === 'Y' || (grant === 'S' && userId === createdByUserId);
}

/** The commands this caller may run on the return now. */
export function allowedReturnActions(input: {
  role: Role;
  userId: string;
  facts: ReturnFacts;
  requireInspection: boolean;
}): ReturnAction[] {
  const { role, userId, facts } = input;
  const review = canReach(role, 'return.review');
  const handle = canReach(role, 'return.receive_inspect');
  const resolve = canReach(role, 'return.resolution.record');
  const out: ReturnAction[] = [];
  switch (facts.status) {
    case 'REQUESTED':
    case 'ELIGIBILITY_REVIEW':
      if (review && facts.status === 'ELIGIBILITY_REVIEW') out.push('APPROVE', 'REJECT');
      break;
    case 'APPROVED':
      if (handle && facts.returnShipmentId === null) out.push('LINK_SHIPMENT');
      if (handle) out.push('RECEIVE');
      break;
    case 'RETURN_IN_TRANSIT':
      if (handle) out.push('RECEIVE');
      break;
    case 'RECEIVED':
      if (handle) out.push('INSPECT');
      if (resolve && !input.requireInspection) out.push('RECORD_RESOLUTION');
      break;
    case 'INSPECTED':
    case 'RESOLUTION_RECORDED':
      if (resolve) out.push('RECORD_RESOLUTION');
      if (review && facts.status === 'RESOLUTION_RECORDED') out.push('CLOSE');
      break;
    case 'CLOSED':
      if (review) out.push('REOPEN_RESOLUTION');
      break;
    case 'REJECTED':
    case 'CANCELLED':
      if (review) out.push('REOPEN');
      break;
  }
  if (CANCELLABLE.includes(facts.status) && mayCancel(role, userId, facts.createdByUserId)) {
    out.push('CANCEL');
  }
  if (mayNote(role)) out.push('ADD_NOTE');
  return out;
}

/** The status REOPEN_RESOLUTION goes back to: INSPECTED, or RECEIVED when inspection was skipped. */
export function reopenResolutionTarget(facts: Pick<ReturnFacts, 'inspectedAt'>): ReturnStatus {
  return facts.inspectedAt ? 'INSPECTED' : 'RECEIVED';
}

// ------------------------------------------------------------------------------------------------
// Shipments (DR-050, P-8)
// ------------------------------------------------------------------------------------------------

/** Outbound shipment statuses that mean the parcel is on its way to the customer. */
const MOVING: ReadonlySet<ShipmentStatus> = new Set([
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERY_FAILED',
]);

/** A linked return shipment at one of these statuses has left the customer (R6). */
const RETURN_LEG_MOVING: ReadonlySet<ShipmentStatus> = new Set([
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERY_FAILED',
  'DELIVERED',
  'RETURN_IN_TRANSIT',
  'RETURNED',
]);

/** Statuses a shipment may have when it is linked as the return leg. */
const LINKABLE: ReadonlySet<ShipmentStatus> = new Set([
  'CREATED',
  'READY_FOR_PICKUP',
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERY_FAILED',
  'RETURN_INITIATED',
  'RETURN_IN_TRANSIT',
]);

export function returnLegHasLeft(status: ShipmentStatus): boolean {
  return RETURN_LEG_MOVING.has(status);
}

export function isLinkableStatus(status: ShipmentStatus): boolean {
  return LINKABLE.has(status);
}

export type Eligibility =
  'DELIVERED' | 'NO_SHIPMENT' | 'NOT_DELIVERED' | 'SHIPMENT_IN_PROGRESS' | 'ORDER_NOT_RETURNABLE';

/**
 * DR-050: an order's items are returnable when one outbound shipment is DELIVERED and no other
 * outbound shipment is still moving. Shipments linked to a return are the return leg, not outbound.
 */
export function orderEligibility(input: {
  orderStatus: string;
  outboundStatuses: readonly ShipmentStatus[];
}): Eligibility {
  if (['DRAFT', 'CANCELLED', 'CLOSED'].includes(input.orderStatus)) return 'ORDER_NOT_RETURNABLE';
  const live = input.outboundStatuses.filter((status) => status !== 'CANCELLED');
  if (live.length === 0) return 'NO_SHIPMENT';
  if (live.some((status) => MOVING.has(status))) return 'SHIPMENT_IN_PROGRESS';
  if (live.includes('DELIVERED')) return 'DELIVERED';
  return 'NOT_DELIVERED';
}

/** Outside the merchant's window: more than `windowDays` whole days since delivery. */
export function isOutsideWindow(deliveredAt: Date | null, windowDays: number, now: Date): boolean {
  if (!deliveredAt) return false;
  return now.getTime() > deliveredAt.getTime() + windowDays * 86_400_000;
}

// ------------------------------------------------------------------------------------------------
// Money (docs/02 §7.4, DR-050): exact integer piasters, no floats.
// ------------------------------------------------------------------------------------------------

export interface CapLine {
  id: string;
  lineNo: number;
  quantity: number;
  unitPriceMinor: bigint;
  discountAllocatedMinor: bigint;
}

/**
 * The order discount per line. Stored allocations are used when they add up to the order discount;
 * otherwise the discount is split by line total with the largest-remainder method (ties: lower
 * line number first), so the parts always add up exactly.
 */
export function allocateDiscount(
  lines: readonly CapLine[],
  discountMinor: bigint,
): Map<string, bigint> {
  const out = new Map<string, bigint>();
  const stored = lines.reduce((sum, line) => sum + line.discountAllocatedMinor, 0n);
  if (stored === discountMinor) {
    for (const line of lines) out.set(line.id, line.discountAllocatedMinor);
    return out;
  }
  const totals = lines.map((line) => line.unitPriceMinor * BigInt(line.quantity));
  const sum = totals.reduce((a, b) => a + b, 0n);
  if (sum <= 0n || discountMinor <= 0n) {
    for (const line of lines) out.set(line.id, 0n);
    return out;
  }
  const discount = discountMinor > sum ? sum : discountMinor;
  const shares = lines.map((line, index) => {
    const exact = discount * (totals[index] ?? 0n);
    return { line, share: exact / sum, remainder: exact % sum };
  });
  let left = discount - shares.reduce((a, s) => a + s.share, 0n);
  const order = [...shares].sort((a, b) =>
    a.remainder === b.remainder
      ? a.line.lineNo - b.line.lineNo
      : a.remainder > b.remainder
        ? -1
        : 1,
  );
  for (const entry of order) {
    if (left <= 0n) break;
    entry.share += 1n;
    left -= 1n;
  }
  for (const entry of shares) out.set(entry.line.id, entry.share);
  return out;
}

/**
 * Item refund cap for one return: Σ ⌊approved × (line total − line discount) / ordered quantity⌋.
 * Flooring per return means several returns of the same line can never add up to more than it.
 */
export function itemsRefundCap(
  lines: readonly CapLine[],
  discountMinor: bigint,
  approved: ReadonlyMap<string, number>,
): bigint {
  const discounts = allocateDiscount(lines, discountMinor);
  let cap = 0n;
  for (const line of lines) {
    const units = approved.get(line.id) ?? 0;
    if (units <= 0 || line.quantity <= 0) continue;
    const net = line.unitPriceMinor * BigInt(line.quantity) - (discounts.get(line.id) ?? 0n);
    if (net <= 0n) continue;
    cap += (BigInt(units) * net) / BigInt(line.quantity);
  }
  return cap;
}
