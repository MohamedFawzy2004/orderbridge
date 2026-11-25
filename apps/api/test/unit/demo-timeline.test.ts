import { describe, expect, it } from 'vitest';
import { eventsFor, orderTimeline, type Scenario } from '../../prisma-seed/demo-timeline.js';

// Regression for the demo Order Journey showing carrier events before the order or shipment
// existed: the seed now records every order on a timeline that ends before its first event.
const SCENARIOS: Scenario[] = [
  { kind: 'draft' },
  { kind: 'confirmed' },
  { kind: 'onHold' },
  { kind: 'cancelled' },
  { kind: 'processing' },
  { kind: 'labelOnly' },
  { kind: 'returnToOrigin' },
  { kind: 'inTransit' },
  { kind: 'inTransit', unmapped: true },
  { kind: 'outForDelivery' },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((daysAgo): Scenario[] => [
    { kind: 'delivered', daysAgo },
    { kind: 'failed', daysAgo },
  ]),
];

describe('demo timeline', () => {
  it('lists every carrier event oldest first', () => {
    for (const scenario of SCENARIOS) {
      const hours = eventsFor(scenario).map(([, h]) => h);
      expect(hours).toEqual([...hours].sort((a, b) => b - a));
      for (const h of hours) expect(h).toBeGreaterThanOrEqual(0);
    }
  });

  it('places, confirms, moves and labels an order before its first carrier event', () => {
    for (const scenario of SCENARIOS) {
      for (const [fallback, jitter] of [
        [24, 0],
        [26, 3],
        [96, 4],
        [240, 7],
        [1, 0],
      ] as const) {
        const time = orderTimeline(scenario, fallback, jitter);
        const label = `${JSON.stringify(scenario)} fallback ${fallback} jitter ${jitter}`;
        expect(time.placed, label).toBeGreaterThan(time.confirmed);
        expect(time.confirmed, label).toBeGreaterThan(time.next);
        expect(time.next, label).toBeGreaterThan(0);
        const events = eventsFor(scenario);
        const ships = !['draft', 'confirmed', 'onHold', 'cancelled', 'processing'].includes(
          scenario.kind,
        );
        expect(time.shipment === undefined, label).toBe(!ships);
        if (time.shipment !== undefined) {
          expect(time.next, label).toBeGreaterThan(time.shipment);
          expect(time.shipment, label).toBeGreaterThan(0);
          for (const [, hours] of events) expect(time.shipment, label).toBeGreaterThan(hours);
        }
      }
    }
  });

  it('keeps an order with no carrier events at its requested time', () => {
    expect(orderTimeline({ kind: 'processing' }, 50).placed).toBe(50);
    expect(orderTimeline({ kind: 'labelOnly' }, 30)).toEqual({
      placed: 30,
      confirmed: 29,
      next: 28,
      shipment: 27,
    });
  });
});
