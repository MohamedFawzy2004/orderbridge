// The fictional demo's timeline, kept apart from the seed (which runs on import) so it can be
// unit-tested. Every time is in hours before the seed started.

export type Scenario =
  | { kind: 'draft' }
  | { kind: 'confirmed' }
  | { kind: 'onHold' }
  | { kind: 'cancelled' }
  | { kind: 'processing' }
  | { kind: 'labelOnly' }
  | { kind: 'delivered'; daysAgo: number }
  | { kind: 'failed'; daysAgo: number }
  | { kind: 'returnToOrigin' }
  | { kind: 'inTransit'; unmapped?: boolean }
  | { kind: 'outForDelivery' };

/** Carrier events (fictional codes, mapped by the seed) as [code, hours ago], oldest first. */
export function eventsFor(scenario: Scenario): [string, number][] {
  switch (scenario.kind) {
    case 'delivered': {
      const h = scenario.daysAgo * 24;
      return [
        ['PICKED', h + 50],
        ['TRANSIT', h + 26],
        ['OFD', h + 6],
        ['DELIVERED', h],
      ];
    }
    case 'failed': {
      const h = scenario.daysAgo * 24;
      return [
        ['PICKED', h + 30],
        ['OFD', h + 8],
        ['FAILED', h],
      ];
    }
    case 'returnToOrigin':
      return [
        ['PICKED', 150],
        ['OFD', 126],
        ['FAILED', 120],
        ['RTO', 70],
      ];
    case 'inTransit':
      return scenario.unmapped
        ? [
            ['PICKED', 40],
            ['HUB_HOLD', 20],
          ]
        : [
            ['PICKED', 30],
            ['TRANSIT', 12],
          ];
    case 'outForDelivery':
      return [
        ['PICKED', 28],
        ['TRANSIT', 14],
        ['OFD', 3],
      ];
    default:
      return [];
  }
}

const SHIPS = new Set<Scenario['kind']>([
  'labelOnly',
  'delivered',
  'failed',
  'returnToOrigin',
  'inTransit',
  'outForDelivery',
]);

export interface OrderTimeline {
  /** The order was placed and recorded. */
  placed: number;
  /** First status change (CONFIRMED). */
  confirmed: number;
  /** Second status change (PROCESSING, ON_HOLD or CANCELLED). */
  next: number;
  /** The shipment label, when the scenario ships. */
  shipment?: number;
}

/**
 * When each record of a seeded order is created, so the Order Journey reads in order: placed ≥
 * confirmed ≥ next status ≥ shipment label ≥ first carrier event (larger = longer ago).
 * `fallbackPlaced` is used when nothing constrains the order (no carrier events); `jitter`
 * (0–4 h) keeps neighbouring orders apart.
 */
export function orderTimeline(
  scenario: Scenario,
  fallbackPlaced: number,
  jitter = 0,
): OrderTimeline {
  const events = eventsFor(scenario);
  const firstEvent = events.length > 0 ? Math.max(...events.map(([, hours]) => hours)) : undefined;
  const placed =
    firstEvent === undefined ? Math.max(fallbackPlaced, 4) : firstEvent + 18 + (jitter % 5);
  const timeline: OrderTimeline = { placed, confirmed: placed - 1, next: placed - 2 };
  if (SHIPS.has(scenario.kind)) {
    timeline.shipment = firstEvent === undefined ? placed - 3 : firstEvent + 4;
  }
  return timeline;
}
