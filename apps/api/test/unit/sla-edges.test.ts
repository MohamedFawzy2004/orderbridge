import { describe, expect, it } from 'vitest';
import { DEFAULT_BUSINESS_HOURS } from '@orderbridge/contracts';
import {
  addBusinessDays,
  addBusinessMinutes,
  businessMinutesBetween,
  calendarFrom,
  subtractBusinessMinutes,
} from '../../src/modules/exceptions/sla.js';

/**
 * Edges of business-time arithmetic not covered by the T-071 scenarios (NFR-020): zero durations,
 * starting after closing time, ending before opening time, and a calendar with no open day.
 * Africa/Cairo is UTC+2 in November 2026; default hours are 10:00–18:00, Friday closed.
 */

const cairo = calendarFrom('Africa/Cairo', DEFAULT_BUSINESS_HOURS, []);
const closed = calendarFrom(
  'Africa/Cairo',
  { SAT: null, SUN: null, MON: null, TUE: null, WED: null, THU: null, FRI: null },
  [],
);
const at = (iso: string) => new Date(iso);

describe('business time edges (FR-027, NFR-020)', () => {
  it('a zero or negative duration changes nothing, in both directions', () => {
    const t = at('2026-11-08T12:00:00Z');
    expect(addBusinessMinutes(t, 0, cairo)).toEqual(t);
    expect(addBusinessMinutes(t, -30, cairo)).toEqual(t);
    expect(subtractBusinessMinutes(t, 0, cairo)).toEqual(t);
    expect(subtractBusinessMinutes(t, -30, cairo)).toEqual(t);
  });

  it('an issue raised after closing time starts counting at the next opening', () => {
    // Sunday 8 Nov 20:00 local (closed since 18:00) + 60 min → Monday 11:00 local (09:00Z).
    expect(addBusinessMinutes(at('2026-11-08T18:00:00Z'), 60, cairo).toISOString()).toBe(
      '2026-11-09T09:00:00.000Z',
    );
  });

  it('counting back from before opening time starts at the previous closing', () => {
    // Monday 9 Nov 08:00 local, before the 10:00 opening − 60 min → Sunday 17:00 local (15:00Z).
    expect(subtractBusinessMinutes(at('2026-11-09T06:00:00Z'), 60, cairo).toISOString()).toBe(
      '2026-11-08T15:00:00.000Z',
    );
  });

  it('with no open day every function falls back to plain elapsed time', () => {
    const from = at('2026-11-04T10:00:00Z');
    expect(subtractBusinessMinutes(from, 90, closed).toISOString()).toBe(
      '2026-11-04T08:30:00.000Z',
    );
    expect(businessMinutesBetween(from, at('2026-11-04T12:30:00Z'), closed)).toBe(150);
    // A "business day" is then a whole calendar day.
    expect(addBusinessDays(from, 2, closed).toISOString()).toBe('2026-11-06T10:00:00.000Z');
  });
});
