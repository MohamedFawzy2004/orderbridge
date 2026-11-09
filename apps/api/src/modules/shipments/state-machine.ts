import type { NotAppliedReason, ShipmentStatus } from '@orderbridge/contracts';

/**
 * Shipment logistics status machine and the event application decision (docs/02 §6.2, FR-021).
 * Pure functions: the caller holds the row lock and writes the result.
 */

/** Carrier-driven edges from the approved diagram (S3, S4, S6), plus S2 cancellation. */
export const SHIPMENT_EDGES: Readonly<Record<ShipmentStatus, readonly ShipmentStatus[]>> = {
  CREATED: ['READY_FOR_PICKUP', 'PICKED_UP', 'CANCELLED'],
  READY_FOR_PICKUP: ['PICKED_UP', 'CANCELLED'],
  PICKED_UP: ['IN_TRANSIT', 'OUT_FOR_DELIVERY'],
  IN_TRANSIT: ['OUT_FOR_DELIVERY', 'DELIVERY_FAILED', 'RETURN_INITIATED', 'LOST'],
  OUT_FOR_DELIVERY: ['DELIVERED', 'DELIVERY_FAILED', 'IN_TRANSIT'],
  DELIVERY_FAILED: ['OUT_FOR_DELIVERY', 'IN_TRANSIT', 'RETURN_INITIATED'],
  DELIVERED: ['RETURN_INITIATED'],
  RETURN_INITIATED: ['RETURN_IN_TRANSIT', 'RETURNED'],
  RETURN_IN_TRANSIT: ['RETURNED', 'LOST'],
  RETURNED: [],
  LOST: ['DELIVERED', 'RETURNED'],
  CANCELLED: [],
  // "UNKNOWN may move to any state reachable from CREATED" — filled in below.
  UNKNOWN: [],
};

function reachableFrom(start: ShipmentStatus): ShipmentStatus[] {
  const seen = new Set<ShipmentStatus>();
  const queue: ShipmentStatus[] = [start];
  while (queue.length > 0) {
    const next = queue.shift() as ShipmentStatus;
    for (const to of SHIPMENT_EDGES[next]) {
      if (!seen.has(to)) {
        seen.add(to);
        queue.push(to);
      }
    }
  }
  seen.add(start);
  return [...seen];
}

const FROM_UNKNOWN: ReadonlySet<ShipmentStatus> = new Set(reachableFrom('CREATED'));

export function isLegalShipmentTransition(from: ShipmentStatus, to: ShipmentStatus): boolean {
  if (to === 'UNKNOWN') return false;
  if (from === 'UNKNOWN') return FROM_UNKNOWN.has(to);
  return SHIPMENT_EDGES[from].includes(to);
}

/** States with no further normal progress; S5 (declare lost) is allowed from any other. */
const NON_DECLARABLE: ReadonlySet<ShipmentStatus> = new Set([
  'DELIVERED',
  'RETURNED',
  'CANCELLED',
  'LOST',
]);

/** S2: cancel only while the carrier does not have the parcel. */
export function canCancel(status: ShipmentStatus): boolean {
  return status === 'CREATED' || status === 'READY_FOR_PICKUP';
}

/** S5: a merchant may declare a shipment lost from any non-terminal state. */
export function canDeclareLost(status: ShipmentStatus): boolean {
  return !NON_DECLARABLE.has(status);
}

/** "Active" for order guards O8/O9: the carrier has (or had) the parcel. */
export function isBeyondPickupReadiness(status: ShipmentStatus): boolean {
  return status !== 'CREATED' && status !== 'READY_FOR_PICKUP' && status !== 'CANCELLED';
}

/** Outcomes that end a journey; an old event claiming one of these differently is a conflict. */
const TERMINAL_OUTCOMES: ReadonlySet<ShipmentStatus> = new Set(['DELIVERED', 'RETURNED', 'LOST']);

export interface ShipmentPosition {
  status: ShipmentStatus;
  lastAppliedSequence: bigint | null;
  lastAppliedOccurredAt: Date | null;
  lastAppliedReceivedAt: Date | null;
}

export interface IncomingEvent {
  normalizedStatus: ShipmentStatus;
  providerSequence: bigint | null;
  providerOccurredAt: Date;
  receivedAt: Date;
}

export type EventDecision =
  | { applied: true; toStatus: ShipmentStatus; statusChanged: boolean }
  | { applied: false; reason: NotAppliedReason; orderingConflict: boolean };

/**
 * True when `e` is older than the last applied event. The order key is the provider sequence when
 * both sides have one; otherwise the provider time, with ties broken by the time we received it.
 */
export function isOlderThanLastApplied(s: ShipmentPosition, e: IncomingEvent): boolean {
  if (s.lastAppliedOccurredAt === null) return false;
  if (e.providerSequence !== null && s.lastAppliedSequence !== null) {
    return e.providerSequence < s.lastAppliedSequence;
  }
  const a = e.providerOccurredAt.getTime();
  const b = s.lastAppliedOccurredAt.getTime();
  if (a !== b) return a < b;
  return (
    s.lastAppliedReceivedAt !== null && e.receivedAt.getTime() < s.lastAppliedReceivedAt.getTime()
  );
}

/** Steps 2–6 of the FR-021 algorithm (step 1, deduplication, happens at insert time). */
export function decideEvent(s: ShipmentPosition, e: IncomingEvent): EventDecision {
  if (e.normalizedStatus === 'UNKNOWN') {
    return { applied: false, reason: 'UNMAPPED', orderingConflict: false };
  }
  if (isOlderThanLastApplied(s, e)) {
    const conflict = TERMINAL_OUTCOMES.has(e.normalizedStatus) && e.normalizedStatus !== s.status;
    return { applied: false, reason: 'OUT_OF_ORDER', orderingConflict: conflict };
  }
  if (e.normalizedStatus === s.status) {
    return { applied: true, toStatus: s.status, statusChanged: false };
  }
  if (isLegalShipmentTransition(s.status, e.normalizedStatus)) {
    return { applied: true, toStatus: e.normalizedStatus, statusChanged: true };
  }
  return { applied: false, reason: 'ILLEGAL_TRANSITION', orderingConflict: true };
}

/**
 * Tracking numbers are compared without spaces or dashes, upper-cased (DB-02). Returns null when
 * nothing usable is left or characters outside `A–Z 0–9 . _ /` remain.
 */
export function normalizeTrackingNumber(raw: string): string | null {
  const value = raw
    .normalize('NFKC')
    .replace(/[\s-]+/g, '')
    .toUpperCase();
  return /^[A-Z0-9._/]{1,64}$/.test(value) ? value : null;
}
