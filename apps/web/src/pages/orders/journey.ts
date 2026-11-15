import type {
  ExceptionListItem,
  ExceptionStatus,
  OrderStatus,
  ReturnListItem,
  ReturnStatus,
  SettlementStatus,
  Shipment,
  ShipmentStatus,
  TimelineEntry,
} from '@orderbridge/contracts';

/**
 * Order Journey (DESIGN_SYSTEM §9.6): one lane per state machine — order, shipment, return, issue,
 * COD settlement —
 * each from its own status. Lanes never merge or overwrite each other (CLAUDE.md §6).
 *
 * A step is `done` when the loaded history shows it was entered, or when it lies before the current
 * position on that machine's main path. Times are shown only when the history has them; nothing is
 * invented. Off-path states (on hold, delivery failed, rejected, …) are reported as `offPath`.
 */

export type StepState = 'done' | 'current' | 'todo' | 'problem';

export interface JourneyStep<S extends string = string> {
  key: S;
  state: StepState;
  /** When this step was last entered, if the loaded history says so. */
  at?: string | undefined;
}

export interface JourneyLane<S extends string = string> {
  steps: JourneyStep<S>[];
  /** Current status when it is not on the main path (shown after the steps). */
  offPath?: { status: string; at?: string | undefined } | undefined;
}

function walk<S extends string>(
  path: readonly S[],
  positionIndex: number,
  currentOnPath: boolean,
  times: Map<string, string>,
  problemAtPosition = false,
): JourneyStep<S>[] {
  return path.map((key, index) => {
    let state: StepState;
    if (index < positionIndex) state = 'done';
    else if (index === positionIndex)
      state = currentOnPath ? 'current' : problemAtPosition ? 'problem' : 'done';
    else state = times.has(key) && !currentOnPath ? 'done' : 'todo';
    return { key, state, at: times.get(key) };
  });
}

/* ---------- Order ---------- */

export const ORDER_PATH: readonly OrderStatus[] = [
  'CONFIRMED',
  'PROCESSING',
  'FULFILLED',
  'CLOSED',
];

/** Latest time each order status was entered, from STATUS timeline entries (newest first). */
export function orderStatusTimes(entries: readonly TimelineEntry[]): Map<string, string> {
  const times = new Map<string, string>();
  for (const entry of entries) {
    if (entry.kind === 'STATUS' && entry.toStatus && !times.has(entry.toStatus)) {
      times.set(entry.toStatus, entry.occurredAt);
    }
  }
  return times;
}

export function orderLane(
  status: OrderStatus,
  heldFromStatus: OrderStatus | null,
  entries: readonly TimelineEntry[],
): JourneyLane<OrderStatus> {
  const times = orderStatusTimes(entries);
  const path: OrderStatus[] = status === 'DRAFT' ? ['DRAFT', ...ORDER_PATH] : [...ORDER_PATH];
  const onPath = path.indexOf(status);
  if (onPath >= 0) return { steps: walk(path, onPath, true, times) };
  // Off the main path: place it after the last main-path status it came from.
  let reference: OrderStatus | null = status === 'ON_HOLD' ? heldFromStatus : null;
  if (!reference) {
    const fromEntry = entries.find((e) => e.kind === 'STATUS' && e.toStatus === status);
    const from = fromEntry?.fromStatus ?? null;
    if (from && path.includes(from)) reference = from;
  }
  if (!reference) {
    // Fall back to the furthest main-path status the loaded history shows.
    for (let i = path.length - 1; i >= 0; i -= 1) {
      if (times.has(path[i]!)) {
        reference = path[i]!;
        break;
      }
    }
  }
  const position = reference ? path.indexOf(reference) : -1;
  return {
    steps: path.map((key, index) => ({
      key,
      state: index <= position ? 'done' : 'todo',
      at: times.get(key),
    })),
    offPath: { status, at: times.get(status) },
  };
}

/* ---------- Shipment ---------- */

export const SHIPMENT_PATH = [
  'CREATED',
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
] as const satisfies readonly ShipmentStatus[];
export type ShipmentStep = (typeof SHIPMENT_PATH)[number];

const SHIPMENT_POSITION: Partial<Record<ShipmentStatus, number>> = {
  CREATED: 0,
  READY_FOR_PICKUP: 0,
  PICKED_UP: 1,
  IN_TRANSIT: 2,
  OUT_FOR_DELIVERY: 3,
  DELIVERED: 4,
};

/** Latest time each shipment status was entered, from applied SHIPMENT timeline entries. */
export function shipmentStatusTimes(
  entries: readonly TimelineEntry[],
  shipmentId: string,
): Map<string, string> {
  const times = new Map<string, string>();
  for (const entry of entries) {
    const event = entry.shipmentEvent;
    if (entry.kind !== 'SHIPMENT' || !event || !event.applied || event.shipmentId !== shipmentId) {
      continue;
    }
    const key = event.toStatus === 'READY_FOR_PICKUP' ? 'CREATED' : event.toStatus;
    if (!times.has(key)) times.set(key, entry.occurredAt);
  }
  return times;
}

export function shipmentLane(
  shipment: Pick<Shipment, 'id' | 'status' | 'createdAt' | 'deliveryAttempts'>,
  entries: readonly TimelineEntry[],
): JourneyLane<ShipmentStep> {
  const times = shipmentStatusTimes(entries, shipment.id);
  if (!times.has('CREATED')) times.set('CREATED', shipment.createdAt);
  const position = SHIPMENT_POSITION[shipment.status];
  if (position !== undefined) return { steps: walk(SHIPMENT_PATH, position, true, times) };
  // Off the path. A failed delivery means a delivery attempt happened (it was out for delivery).
  let reached = -1;
  if (shipment.status === 'DELIVERY_FAILED' || shipment.deliveryAttempts > 0) reached = 3;
  for (let i = SHIPMENT_PATH.length - 1; i > reached; i -= 1) {
    if (times.has(SHIPMENT_PATH[i]!)) {
      reached = i;
      break;
    }
  }
  if (reached < 0) reached = 0; // it exists, so it was created
  return {
    steps: SHIPMENT_PATH.map((key, index) => ({
      key,
      state: index < reached ? 'done' : index === reached ? 'problem' : 'todo',
      at: times.get(key),
    })),
    offPath: { status: shipment.status, at: times.get(shipment.status) },
  };
}

/* ---------- Return ---------- */

export const RETURN_PATH = [
  'REQUESTED',
  'APPROVED',
  'RETURN_IN_TRANSIT',
  'RECEIVED',
  'INSPECTED',
  'RESOLUTION_RECORDED',
  'CLOSED',
] as const satisfies readonly ReturnStatus[];
export type ReturnStep = (typeof RETURN_PATH)[number];

const RETURN_POSITION: Partial<Record<ReturnStatus, number>> = {
  REQUESTED: 0,
  ELIGIBILITY_REVIEW: 0,
  APPROVED: 1,
  RETURN_IN_TRANSIT: 2,
  RECEIVED: 3,
  INSPECTED: 4,
  RESOLUTION_RECORDED: 5,
  CLOSED: 6,
};

/** Return list items carry the current status only: earlier steps are positional, timed if known. */
export function returnLane(
  item: Pick<ReturnListItem, 'status' | 'createdAt' | 'updatedAt'>,
): JourneyLane<ReturnStep> {
  const times = new Map<string, string>([['REQUESTED', item.createdAt]]);
  const position = RETURN_POSITION[item.status];
  if (position !== undefined) {
    if (position > 0) times.set(RETURN_PATH[position]!, item.updatedAt);
    return { steps: walk(RETURN_PATH, position, true, times) };
  }
  // REJECTED or CANCELLED: only the request is known for certain.
  return {
    steps: RETURN_PATH.map((key, index) => ({
      key,
      state: index === 0 ? 'done' : 'todo',
      at: times.get(key),
    })),
    offPath: { status: item.status, at: item.updatedAt },
  };
}

/* ---------- Issues (exceptions) ---------- */

export const ISSUE_PATH = [
  'OPEN',
  'ASSIGNED',
  'IN_PROGRESS',
  'RESOLVED',
] as const satisfies readonly ExceptionStatus[];
export type IssueStep = (typeof ISSUE_PATH)[number];

const ISSUE_POSITION: Partial<Record<ExceptionStatus, number>> = {
  OPEN: 0,
  ASSIGNED: 1,
  IN_PROGRESS: 2,
  RESOLVED: 3,
  CLOSED: 3,
};

/** The issue lane follows the most urgent open issue; WAITING_EXTERNAL is an off-path pause. */
export function issueLane(item: Pick<ExceptionListItem, 'status' | 'createdAt' | 'updatedAt'>) {
  const times = new Map<string, string>([['OPEN', item.createdAt]]);
  const position = ISSUE_POSITION[item.status];
  if (position !== undefined) {
    if (position > 0) times.set(ISSUE_PATH[position]!, item.updatedAt);
    return { steps: walk(ISSUE_PATH, position, true, times) } satisfies JourneyLane<IssueStep>;
  }
  return {
    steps: ISSUE_PATH.map((key, index) => ({
      key,
      state: index <= 2 ? ('done' as const) : ('todo' as const),
      at: times.get(key),
    })),
    offPath: { status: item.status, at: item.updatedAt },
  } satisfies JourneyLane<IssueStep>;
}

/** Severity rank (S1 highest) for "highest open severity". */
export function highestSeverity(
  items: readonly Pick<ExceptionListItem, 'severity'>[],
): string | null {
  const order = ['S1', 'S2', 'S3', 'S4'];
  let best: string | null = null;
  for (const item of items) {
    if (best === null || order.indexOf(item.severity) < order.indexOf(best)) best = item.severity;
  }
  return best;
}

/* ---------- COD settlement (M5, FR-040) ---------- */

export const COD_PATH = [
  'NOT_RECEIVED',
  'PARTIAL',
  'COMPLETE',
] as const satisfies readonly SettlementStatus[];
export type CodStep = (typeof COD_PATH)[number];

const COD_POSITION: Partial<Record<SettlementStatus, number>> = {
  NOT_RECEIVED: 0,
  PARTIAL: 1,
  COMPLETE: 2,
};

/**
 * Finalized settlement of one shipment. The read model carries no per-status times, so no step is
 * timed. Short paid, overpaid, reversed and unknown expectations are off the main path.
 */
export function codLane(status: SettlementStatus): JourneyLane<CodStep> {
  const position = COD_POSITION[status];
  if (position !== undefined) return { steps: walk(COD_PATH, position, true, new Map()) };
  return {
    steps: COD_PATH.map((key) => ({ key, state: 'todo' as StepState, at: undefined })),
    offPath: { status },
  };
}
