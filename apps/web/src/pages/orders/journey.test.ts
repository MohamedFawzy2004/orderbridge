import type { TimelineEntry } from '@orderbridge/contracts';
import { describe, expect, it } from 'vitest';
import { highestSeverity, issueLane, orderLane, returnLane, shipmentLane } from './journey';

const status = (to: string, from: string | null, at: string) =>
  ({ kind: 'STATUS', toStatus: to, fromStatus: from, occurredAt: at }) as unknown as TimelineEntry;

const shipEvent = (to: string, at: string, applied = true, shipmentId = 'sh1') =>
  ({
    kind: 'SHIPMENT',
    occurredAt: at,
    shipmentEvent: { shipmentId, toStatus: to, fromStatus: 'X', applied },
  }) as unknown as TimelineEntry;

const states = (lane: { steps: { key: string; state: string }[] }) =>
  lane.steps.map((s) => `${s.key}:${s.state}`);

describe('order lane', () => {
  it('marks steps before the current status done and times them from history', () => {
    const entries = [
      status('PROCESSING', 'CONFIRMED', '2026-11-12T10:00:00Z'),
      status('CONFIRMED', null, '2026-11-11T10:00:00Z'),
    ];
    const lane = orderLane('PROCESSING', null, entries);
    expect(states(lane)).toEqual([
      'CONFIRMED:done',
      'PROCESSING:current',
      'FULFILLED:todo',
      'CLOSED:todo',
    ]);
    expect(lane.steps[0]!.at).toBe('2026-11-11T10:00:00Z');
    expect(lane.offPath).toBeUndefined();
  });

  it('places ON_HOLD after the status it was held from', () => {
    const lane = orderLane('ON_HOLD', 'PROCESSING', []);
    expect(states(lane)).toEqual([
      'CONFIRMED:done',
      'PROCESSING:done',
      'FULFILLED:todo',
      'CLOSED:todo',
    ]);
    expect(lane.offPath?.status).toBe('ON_HOLD');
  });

  it('places CANCELLED after the status the history says it came from', () => {
    const lane = orderLane('CANCELLED', null, [
      status('CANCELLED', 'CONFIRMED', '2026-11-12T10:00:00Z'),
    ]);
    expect(states(lane)).toEqual([
      'CONFIRMED:done',
      'PROCESSING:todo',
      'FULFILLED:todo',
      'CLOSED:todo',
    ]);
    expect(lane.offPath).toEqual({ status: 'CANCELLED', at: '2026-11-12T10:00:00Z' });
  });

  it('shows DRAFT as a step only while the order is a draft', () => {
    expect(orderLane('DRAFT', null, []).steps[0]).toMatchObject({ key: 'DRAFT', state: 'current' });
    expect(orderLane('CONFIRMED', null, []).steps[0]!.key).toBe('CONFIRMED');
  });
});

describe('shipment lane', () => {
  const base = { id: 'sh1', createdAt: '2026-11-11T08:00:00Z', deliveryAttempts: 0 };

  it('uses only applied events of this shipment for times', () => {
    const lane = shipmentLane({ ...base, status: 'IN_TRANSIT' }, [
      shipEvent('IN_TRANSIT', '2026-11-12T08:00:00Z'),
      shipEvent('PICKED_UP', '2026-11-11T12:00:00Z', false), // not applied
      shipEvent('PICKED_UP', '2026-11-11T13:00:00Z', true, 'other'), // another shipment
    ]);
    expect(states(lane)).toEqual([
      'CREATED:done',
      'PICKED_UP:done',
      'IN_TRANSIT:current',
      'OUT_FOR_DELIVERY:todo',
      'DELIVERED:todo',
    ]);
    expect(lane.steps[0]!.at).toBe(base.createdAt);
    expect(lane.steps[1]!.at).toBeUndefined();
    expect(lane.steps[2]!.at).toBe('2026-11-12T08:00:00Z');
  });

  it('a failed delivery shows a problem at the delivery attempt, off the main path', () => {
    const lane = shipmentLane({ ...base, status: 'DELIVERY_FAILED', deliveryAttempts: 1 }, []);
    expect(states(lane)).toEqual([
      'CREATED:done',
      'PICKED_UP:done',
      'IN_TRANSIT:done',
      'OUT_FOR_DELIVERY:problem',
      'DELIVERED:todo',
    ]);
    expect(lane.offPath?.status).toBe('DELIVERY_FAILED');
  });

  it('a lost parcel is a problem at the furthest step the history shows', () => {
    const lane = shipmentLane({ ...base, status: 'LOST' }, [
      shipEvent('IN_TRANSIT', '2026-11-12T08:00:00Z'),
    ]);
    expect(states(lane)).toEqual([
      'CREATED:done',
      'PICKED_UP:done',
      'IN_TRANSIT:problem',
      'OUT_FOR_DELIVERY:todo',
      'DELIVERED:todo',
    ]);
  });
});

describe('return lane', () => {
  it('treats eligibility review as the request step', () => {
    const lane = returnLane({
      status: 'ELIGIBILITY_REVIEW',
      createdAt: '2026-11-10T08:00:00Z',
      updatedAt: '2026-11-11T08:00:00Z',
    });
    expect(lane.steps[0]).toMatchObject({ key: 'REQUESTED', state: 'current' });
  });

  it('a rejected return keeps only the request as done', () => {
    const lane = returnLane({
      status: 'REJECTED',
      createdAt: '2026-11-10T08:00:00Z',
      updatedAt: '2026-11-11T08:00:00Z',
    });
    expect(lane.steps.filter((s) => s.state === 'done').map((s) => s.key)).toEqual(['REQUESTED']);
    expect(lane.offPath).toEqual({ status: 'REJECTED', at: '2026-11-11T08:00:00Z' });
  });
});

describe('issue lane', () => {
  it('WAITING_EXTERNAL is an off-path pause after work started', () => {
    const lane = issueLane({
      status: 'WAITING_EXTERNAL',
      createdAt: '2026-11-10T08:00:00Z',
      updatedAt: '2026-11-11T08:00:00Z',
    });
    expect(states(lane)).toEqual([
      'OPEN:done',
      'ASSIGNED:done',
      'IN_PROGRESS:done',
      'RESOLVED:todo',
    ]);
    expect(lane.offPath?.status).toBe('WAITING_EXTERNAL');
  });

  it('highest severity is S1 first, null when there are none', () => {
    expect(highestSeverity([{ severity: 'S3' }, { severity: 'S1' }, { severity: 'S2' }])).toBe(
      'S1',
    );
    expect(highestSeverity([])).toBeNull();
  });
});
