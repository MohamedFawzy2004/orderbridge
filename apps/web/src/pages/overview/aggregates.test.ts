import { describe, expect, it } from 'vitest';
import { EG_GOVERNORATE_CODES, type ShipmentGeography } from '@orderbridge/contracts';
import {
  AREAS,
  MIN_OUTCOMES,
  areaOf,
  deliveredShare,
  drillPath,
  metricOf,
  modeFill,
  modeStep,
  regionStats,
  statusesOf,
  unitsOf,
} from './aggregates';

/** Map modes of the final signature deck: answers worked out by hand from the cells below. */
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const geo: ShipmentGeography = {
  days: 30,
  window: { start: '2026-10-25T00:00:00.000Z', end: '2026-11-24T00:00:00.000Z' },
  asOf: '2026-11-24T00:00:00.000Z',
  demoData: true,
  carriers: [
    { id: A, displayName: 'Fictional A' },
    { id: B, displayName: 'Fictional B' },
  ],
  cells: [
    { region: 'EG-C', carrierAccountId: A, status: 'DELIVERED', shipments: 6, withOpenIssues: 0 },
    {
      region: 'EG-C',
      carrierAccountId: A,
      status: 'DELIVERY_FAILED',
      shipments: 2,
      withOpenIssues: 2,
    },
    { region: 'EG-C', carrierAccountId: B, status: 'IN_TRANSIT', shipments: 4, withOpenIssues: 1 },
    { region: 'EG-C', carrierAccountId: B, status: 'CANCELLED', shipments: 3, withOpenIssues: 0 },
    { region: 'EG-ASN', carrierAccountId: B, status: 'DELIVERED', shipments: 1, withOpenIssues: 0 },
    { region: 'EG-ASN', carrierAccountId: B, status: 'RETURNED', shipments: 1, withOpenIssues: 0 },
    {
      region: 'UNRECOGNIZED',
      carrierAccountId: A,
      status: 'CREATED',
      shipments: 2,
      withOpenIssues: 0,
    },
  ],
};

describe('regionStats', () => {
  it('counts shipments, issues and outcomes per region', () => {
    const cairo = regionStats(geo, { carrier: 'all', stage: 'all' }).get('EG-C');
    expect(cairo).toMatchObject({ shipments: 15, withIssues: 3, delivered: 6, outcomes: 8 });
    expect(cairo?.stages).toMatchObject({ delivered: 6, failed: 2, transit: 4, stopped: 3 });
    expect(cairo?.carriers).toEqual({ [A]: 8, [B]: 7 });
  });

  it('applies the stage filter to counts but not to the delivered share', () => {
    const cairo = regionStats(geo, { carrier: 'all', stage: 'transit' }).get('EG-C');
    expect(cairo).toMatchObject({ shipments: 4, withIssues: 1, delivered: 6, outcomes: 8 });
  });

  it('applies the carrier filter to everything', () => {
    const cairo = regionStats(geo, { carrier: B, stage: 'all' }).get('EG-C');
    // Cancelled is not a finished delivery attempt; in transit is not finished yet.
    expect(cairo).toMatchObject({ shipments: 7, withIssues: 1, delivered: 0, outcomes: 0 });
  });
});

describe('delivered share and mode values', () => {
  const stats = regionStats(geo, { carrier: 'all', stage: 'all' });

  it('rates only with enough finished shipments', () => {
    expect(MIN_OUTCOMES).toBe(3);
    expect(deliveredShare({ delivered: 6, outcomes: 8 })).toBe(0.75);
    expect(deliveredShare({ delivered: 1, outcomes: 2 })).toBeNull();
    expect(metricOf(stats.get('EG-ASN'), 'performance')).toBeNull();
    expect(metricOf(undefined, 'performance')).toBeNull();
  });

  it('gives each mode its own number', () => {
    expect(metricOf(stats.get('EG-C'), 'shipments')).toBe(15);
    expect(metricOf(stats.get('EG-C'), 'exceptions')).toBe(3);
    expect(metricOf(stats.get('EG-C'), 'performance')).toBe(0.75);
    expect(metricOf(undefined, 'shipments')).toBe(0);
  });

  it('steps a share by fifths of 100 % and a count by fifths of the maximum', () => {
    expect(modeStep(0, 'performance', 0)).toBe(1);
    expect(modeStep(0.19, 'performance', 0)).toBe(1);
    expect(modeStep(0.2, 'performance', 0)).toBe(2);
    expect(modeStep(0.75, 'performance', 0)).toBe(4);
    expect(modeStep(1, 'performance', 0)).toBe(5);
    expect(modeStep(null, 'performance', 0)).toBe(0);
    expect(modeStep(15, 'shipments', 15)).toBe(5);
    expect(modeStep(3, 'shipments', 15)).toBe(1);
    expect(modeStep(0, 'exceptions', 3)).toBe(0);
  });

  it('uses one ramp per mode and the empty fill for step 0', () => {
    expect(modeFill(0, 'shipments')).toBe('var(--color-deck-empty)');
    expect(modeFill(2, 'shipments')).toBe('var(--color-geo-2)');
    expect(modeFill(5, 'performance')).toBe('var(--color-perf-5)');
    expect(modeFill(3, 'exceptions')).toBe('var(--color-risk-3)');
  });
});

describe('areas', () => {
  it('puts every governorate in exactly one area', () => {
    const listed = Object.values(AREAS).flat();
    expect([...listed].sort()).toEqual([...EG_GOVERNORATE_CODES].sort());
    expect(new Set(listed).size).toBe(listed.length);
    expect(areaOf('EG-ASN')).toBe('upper');
    expect(areaOf('UNRECOGNIZED')).toBeNull();
  });

  it('filters the stage network by area and stage', () => {
    const upper = unitsOf(geo, { carrier: 'all', issuesOnly: false, region: 'all', area: 'upper' });
    expect(upper.reduce((n, u) => n + u.count, 0)).toBe(2);
    const failed = unitsOf(geo, {
      carrier: 'all',
      issuesOnly: false,
      region: 'all',
      stage: 'failed',
    });
    expect(failed.map((u) => u.status)).toEqual(['DELIVERY_FAILED']);
  });
});

describe('drillPath', () => {
  it('links to the shipment list filtered like the selection', () => {
    const path = drillPath('/w/ws', {
      region: 'EG-C',
      carrier: A,
      stage: 'returning',
      windowStart: geo.window.start,
    });
    const url = new URL(path, 'http://x');
    expect(url.pathname).toBe('/w/ws/shipments');
    expect(url.searchParams.get('governorate')).toBe('EG-C');
    expect(url.searchParams.get('carrierAccountId')).toBe(A);
    expect(url.searchParams.get('status')).toBe(statusesOf('returning').join(','));
    expect(statusesOf('returning')).toEqual(['RETURN_INITIATED', 'RETURN_IN_TRANSIT', 'RETURNED']);
    expect(url.searchParams.get('from')).toBe(geo.window.start);
  });

  it('cannot filter an unrecognized governorate, so links to the window only', () => {
    const url = new URL(
      drillPath('/w/ws', {
        region: 'UNRECOGNIZED',
        carrier: 'all',
        stage: 'all',
        windowStart: geo.window.start,
      }),
      'http://x',
    );
    expect([...url.searchParams.keys()]).toEqual(['from']);
  });
});
