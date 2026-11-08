import { canReach, type OrderStatus, type Role } from '@orderbridge/contracts';

/**
 * Order commercial status machine — docs/02 §6.1 (O1–O13). The edge list is the approved diagram;
 * guards that need shipments, returns or exceptions (M3+) evaluate against the facts available now.
 * In M2 no shipment can exist, so O9 (→ CANCEL_REQUESTED) can never pass its guard, and O10/O11 are
 * unreachable. O13 (→ CLOSED) needs delivery data and is deferred to M3 (docs/milestones/M2_PLAN.md §3).
 */

export const ORDER_EDGES: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  DRAFT: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PROCESSING', 'ON_HOLD', 'CANCELLED'],
  PROCESSING: ['FULFILLED', 'ON_HOLD', 'CANCEL_REQUESTED'],
  ON_HOLD: ['CANCEL_REQUESTED', 'CONFIRMED', 'PROCESSING', 'CANCELLED'],
  CANCEL_REQUESTED: ['CANCELLED', 'PROCESSING'],
  FULFILLED: ['CLOSED'],
  CANCELLED: [],
  CLOSED: [],
};

/** Transitions that need a reason (cancellation, hold, cancellation request, fulfilment evidence). */
export const REASON_REQUIRED: ReadonlySet<string> = new Set([
  'DRAFT>CANCELLED',
  'CONFIRMED>CANCELLED',
  'ON_HOLD>CANCELLED',
  'CANCEL_REQUESTED>CANCELLED',
  'CONFIRMED>ON_HOLD',
  'PROCESSING>ON_HOLD',
  'PROCESSING>CANCEL_REQUESTED',
  'ON_HOLD>CANCEL_REQUESTED',
  'CANCEL_REQUESTED>PROCESSING',
  // O12 without a picked-up shipment: the reason is the manual evidence note.
  'PROCESSING>FULFILLED',
]);

export const OUTBOX_EVENT: Readonly<Partial<Record<OrderStatus, string>>> = {
  CONFIRMED: 'order.confirmed',
  PROCESSING: 'order.processing',
  ON_HOLD: 'order.held',
  CANCEL_REQUESTED: 'order.cancel_requested',
  CANCELLED: 'order.cancelled',
  FULFILLED: 'order.fulfilled',
  CLOSED: 'order.closed',
};

export interface OrderFacts {
  status: OrderStatus;
  heldFromStatus: OrderStatus | null;
  itemsCount: number;
  totalsConsistent: boolean;
  /** A shipment beyond READY_FOR_PICKUP exists (M3). Always false in M2. */
  hasActiveShipment: boolean;
  /** FULFILLED → CLOSED guard can be evaluated (M3). Always false in M2. */
  closeGuardAvailable: boolean;
}

export type TransitionCheck =
  | { ok: true; outboxEvent: string }
  | { ok: false; kind: 'ILLEGAL'; detail: string }
  | { ok: false; kind: 'GUARD'; code: 'TOTALS_INCONSISTENT' | 'NO_ITEMS'; detail: string };

function eventFor(from: OrderStatus, to: OrderStatus): string {
  if (from === 'ON_HOLD' && (to === 'CONFIRMED' || to === 'PROCESSING')) return 'order.resumed';
  if (from === 'CANCEL_REQUESTED' && to === 'PROCESSING') return 'order.cancel_withdrawn';
  return OUTBOX_EVENT[to] ?? `order.${to.toLowerCase()}`;
}

export function checkTransition(order: OrderFacts, to: OrderStatus): TransitionCheck {
  const from = order.status;
  if (!ORDER_EDGES[from].includes(to)) {
    return { ok: false, kind: 'ILLEGAL', detail: `An order cannot move from ${from} to ${to}.` };
  }
  // O7: resume only to the status the order was held from.
  if (
    from === 'ON_HOLD' &&
    (to === 'CONFIRMED' || to === 'PROCESSING') &&
    order.heldFromStatus !== to
  ) {
    return {
      ok: false,
      kind: 'ILLEGAL',
      detail: `This order was held from ${order.heldFromStatus ?? 'an unknown status'} and can only resume to it.`,
    };
  }
  // O8 vs O9: cancel directly only without an active shipment; otherwise request cancellation.
  if (
    to === 'CANCELLED' &&
    (from === 'CONFIRMED' || from === 'ON_HOLD') &&
    order.hasActiveShipment
  ) {
    return {
      ok: false,
      kind: 'ILLEGAL',
      detail: 'A shipment is active. Request cancellation instead.',
    };
  }
  if (to === 'CANCEL_REQUESTED' && !order.hasActiveShipment) {
    return {
      ok: false,
      kind: 'ILLEGAL',
      detail: 'Cancellation requests apply only when a shipment is with the carrier.',
    };
  }
  if (from === 'CANCEL_REQUESTED') {
    return {
      ok: false,
      kind: 'ILLEGAL',
      detail: 'Cancellation requests are handled in a later milestone.',
    };
  }
  if (to === 'CLOSED' && !order.closeGuardAvailable) {
    return {
      ok: false,
      kind: 'ILLEGAL',
      detail: 'Closing needs delivery and return data, which arrive with shipments.',
    };
  }
  // O3: a draft is confirmed only with items and consistent totals.
  if (from === 'DRAFT' && to === 'CONFIRMED') {
    if (order.itemsCount < 1) {
      return { ok: false, kind: 'GUARD', code: 'NO_ITEMS', detail: 'Add at least one item.' };
    }
    if (!order.totalsConsistent) {
      return {
        ok: false,
        kind: 'GUARD',
        code: 'TOTALS_INCONSISTENT',
        detail: 'COD amount due plus prepaid amount must equal the order total.',
      };
    }
  }
  return { ok: true, outboxEvent: eventFor(from, to) };
}

export function reasonRequired(from: OrderStatus, to: OrderStatus): boolean {
  return REASON_REQUIRED.has(`${from}>${to}`);
}

/** The transitions this role may request now (UI hints; the server re-checks on submit). */
export function allowedTransitions(order: OrderFacts, role: Role): OrderStatus[] {
  if (!canReach(role, 'order.transition')) return [];
  return ORDER_EDGES[order.status].filter((to) => checkTransition(order, to).ok);
}
