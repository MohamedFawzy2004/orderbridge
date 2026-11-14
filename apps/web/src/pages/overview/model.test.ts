import type { ExceptionListItem, Shipment, ShipmentStatus } from '@orderbridge/contracts';
import { SHIPMENT_STATUSES } from '@orderbridge/contracts';
import { describe, expect, it } from 'vitest';
import {
  STAGE_OF,
  buildNetwork,
  countBy,
  dayKey,
  deliveredPercent,
  ordersPerDay,
  startOfLocalDay,
  summarizeSla,
  withinSlaPercent,
} from './model';

const issue = (over: Partial<ExceptionListItem>) =>
  ({
    breachedAt: null,
    dueSoon: false,
    severity: 'S3',
    category: 'LOGISTICS',
    ...over,
  }) as ExceptionListItem;

const shipment = (n: number, status: ShipmentStatus, carrier = 'a', issues = 0) =>
  ({
    id: `s${n}`,
    status,
    carrierAccountId: carrier,
    carrierDisplayName: `Carrier ${carrier.toUpperCase()}`,
    openExceptionCount: issues,
  }) as Shipment;

describe('summarizeSla', () => {
  const counts = { all: 4, mine: 0, unassigned: 0, breached: 1, snoozed: 0 };

  it('is exact when the whole queue is loaded', () => {
    const sample = [
      issue({ breachedAt: '2026-11-14T08:00:00Z' }),
      issue({ dueSoon: true }),
      issue({}),
      issue({}),
    ];
    expect(summarizeSla(counts, sample, true)).toEqual({
      exact: true,
      total: 4,
      breached: 1,
      dueSoon: 1,
      onTrack: 2,
    });
  });

  it('never presents a sample as a total when more issues exist', () => {
    const big = { ...counts, all: 250, breached: 30 };
    const sample = [issue({ dueSoon: true }), issue({ dueSoon: true }), issue({})];
    expect(summarizeSla(big, sample, false)).toEqual({
      exact: false,
      total: 250,
      breached: 30,
      notBreached: 220,
      dueSoonAtLeast: 2,
      sampleSize: 3,
    });
  });

  it('a breached issue is never also counted as due soon', () => {
    const sample = [issue({ breachedAt: '2026-11-14T08:00:00Z', dueSoon: true })];
    const result = summarizeSla({ ...counts, all: 1 }, sample, true);
    expect(result).toMatchObject({ breached: 1, dueSoon: 0, onTrack: 0 });
  });
});

describe('withinSlaPercent', () => {
  it('rounds down so a breach is never rounded away', () => {
    expect(withinSlaPercent(1000, 1)).toBe(99);
    expect(withinSlaPercent(3, 1)).toBe(66);
  });
  it('is null with no open issues', () => {
    expect(withinSlaPercent(0, 0)).toBeNull();
  });
});

describe('countBy', () => {
  it('keeps the given order and reports zeros', () => {
    const items = [issue({ severity: 'S2' }), issue({ severity: 'S2' }), issue({ severity: 'S4' })];
    expect(countBy(items, (i) => i.severity, ['S1', 'S2', 'S3', 'S4'] as const)).toEqual([
      { key: 'S1', value: 0 },
      { key: 'S2', value: 2 },
      { key: 'S3', value: 0 },
      { key: 'S4', value: 1 },
    ]);
  });
});

describe('Operations map network', () => {
  it('places every normalized shipment status on exactly one stage', () => {
    for (const status of SHIPMENT_STATUSES) expect(STAGE_OF[status], status).toBeTruthy();
  });

  it('counts shipments per carrier and stage, and totals every shipment', () => {
    const { rows, totals } = buildNetwork([
      shipment(1, 'DELIVERED', 'a'),
      shipment(2, 'IN_TRANSIT', 'a', 2),
      shipment(3, 'DELIVERY_FAILED', 'b', 1),
      shipment(4, 'READY_FOR_PICKUP', 'b'),
      shipment(5, 'RETURNED', 'b'),
    ]);
    expect(rows.map((r) => [r.key, r.total])).toEqual([
      ['b', 3],
      ['a', 2],
    ]);
    expect(totals.total).toBe(5);
    expect(totals.cells.transit).toEqual({ count: 1, withIssues: 1 });
    expect(totals.cells.prep.count).toBe(1);
    expect(totals.cells.failed).toEqual({ count: 1, withIssues: 1 });
    expect(totals.cells.returning.count).toBe(1);
    expect(totals.openIssues).toBe(3);
  });

  it('folds carriers beyond the limit into one "other" row without losing shipments', () => {
    const list = ['a', 'b', 'c', 'd', 'e'].flatMap((c, i) =>
      Array.from({ length: 5 - i }, (_, k) => shipment(i * 10 + k, 'DELIVERED', c)),
    );
    const { rows, totals } = buildNetwork(list, 3, 'Other carriers');
    expect(rows.map((r) => r.key)).toEqual(['a', 'b', 'other']);
    expect(rows[2]).toMatchObject({ name: 'Other carriers', total: 3 + 2 + 1 });
    expect(rows.reduce((sum, r) => sum + r.total, 0)).toBe(totals.total);
  });

  it('delivered share is a floor of delivered over all shipments, null when empty', () => {
    const { rows, totals } = buildNetwork([
      shipment(1, 'DELIVERED'),
      shipment(2, 'IN_TRANSIT'),
      shipment(3, 'IN_TRANSIT'),
    ]);
    expect(deliveredPercent(rows[0]!)).toBe(33);
    expect(deliveredPercent({ ...totals, total: 0 })).toBeNull();
  });
});

describe('orders per local day', () => {
  const tz = 'Africa/Cairo';
  // 14 Nov 2026, 12:00 UTC = 14:00 in Cairo (UTC+2 in November).
  const now = new Date('2026-11-14T12:00:00Z');

  it('local midnight is computed in the workspace time zone', () => {
    expect(startOfLocalDay(now, tz).toISOString()).toBe('2026-11-13T22:00:00.000Z');
    expect(startOfLocalDay(now, tz, 6).toISOString()).toBe('2026-11-07T22:00:00.000Z');
    expect(dayKey('2026-11-13T22:30:00Z', tz)).toBe('2026-11-14');
  });

  it('buckets by local day, oldest first, with zeros for quiet days', () => {
    const orders = [
      { placedAt: '2026-11-14T09:00:00Z' },
      { placedAt: '2026-11-13T22:10:00Z' }, // 00:10 on the 14th in Cairo
      { placedAt: '2026-11-12T10:00:00Z' },
    ];
    const days = ordersPerDay(orders, now, tz, true);
    expect(days.map((d) => d.key)).toEqual([
      '2026-11-08',
      '2026-11-09',
      '2026-11-10',
      '2026-11-11',
      '2026-11-12',
      '2026-11-13',
      '2026-11-14',
    ]);
    expect(days.map((d) => d.value)).toEqual([0, 0, 0, 0, 1, 0, 2]);
  });

  it('marks days not fully covered by loaded orders as unknown instead of undercounting', () => {
    const orders = [
      { placedAt: '2026-11-14T09:00:00Z' },
      { placedAt: '2026-11-13T09:00:00Z' },
      { placedAt: '2026-11-12T09:00:00Z' },
    ];
    const days = ordersPerDay(orders, now, tz, false);
    expect(days.map((d) => d.value)).toEqual([null, null, null, null, null, 1, 1]);
  });
});
