import { describe, expect, it } from 'vitest';
import { DEFAULT_BUSINESS_HOURS, KPI_IDS, KPI_VISIBILITY } from '@orderbridge/contracts';
import {
  addBusinessMinutes,
  calendarFrom,
  subtractBusinessMinutes,
} from '../../src/modules/exceptions/sla.js';
import { monthWindow, weekWindow } from '../../src/modules/reporting/windows.js';

const TZ = 'Africa/Cairo';
const at = (iso: string) => new Date(iso);
const span = (w: { start: Date; end: Date }) => [w.start.toISOString(), w.end.toISOString()];
const HOUR = 3_600_000;

describe('KPI reporting weeks: Saturday to Friday in Africa/Cairo (DR-023, T-071)', () => {
  it('a Monday belongs to the week that started on the Saturday before', () => {
    // Monday 16 Nov 2026 14:00 EET. Saturday 14 Nov 00:00 EET = 13 Nov 22:00Z.
    expect(span(weekWindow(at('2026-11-16T12:00:00Z'), TZ, 'current'))).toEqual([
      '2026-11-13T22:00:00.000Z',
      '2026-11-20T22:00:00.000Z',
    ]);
    expect(span(weekWindow(at('2026-11-16T12:00:00Z'), TZ, 'previous'))).toEqual([
      '2026-11-06T22:00:00.000Z',
      '2026-11-13T22:00:00.000Z',
    ]);
  });

  it('Friday 23:59:59 local closes the week; Saturday 00:00 local opens the next', () => {
    expect(weekWindow(at('2026-11-13T21:59:59Z'), TZ, 'current').start.toISOString()).toBe(
      '2026-11-06T22:00:00.000Z',
    );
    expect(weekWindow(at('2026-11-13T22:00:00Z'), TZ, 'current').start.toISOString()).toBe(
      '2026-11-13T22:00:00.000Z',
    );
  });

  it('the week of the spring DST change (Friday 24 April 2026) is 7 days minus an hour', () => {
    // Friday 23:59:59 EEST is still in the week that began Saturday 18 April 00:00 EET.
    const week = weekWindow(at('2026-04-24T20:59:59Z'), TZ, 'current');
    expect(span(week)).toEqual(['2026-04-17T22:00:00.000Z', '2026-04-24T21:00:00.000Z']);
    expect(week.end.getTime() - week.start.getTime()).toBe(7 * 24 * HOUR - HOUR);
  });

  it('the week of the autumn DST change (end of 29 October 2026) is 7 days plus an hour', () => {
    const week = weekWindow(at('2026-10-30T12:00:00Z'), TZ, 'current');
    expect(span(week)).toEqual(['2026-10-23T21:00:00.000Z', '2026-10-30T22:00:00.000Z']);
    expect(week.end.getTime() - week.start.getTime()).toBe(7 * 24 * HOUR + HOUR);
  });
});

describe('KPI reporting months in Africa/Cairo', () => {
  it('runs from the 1st 00:00 local to the next 1st, across a DST change', () => {
    expect(span(monthWindow(at('2026-11-16T12:00:00Z'), TZ, 'current'))).toEqual([
      '2026-10-31T22:00:00.000Z',
      '2026-11-30T22:00:00.000Z',
    ]);
    // October 2026 starts in summer time (EEST) and ends in winter time (EET).
    expect(span(monthWindow(at('2026-11-16T12:00:00Z'), TZ, 'previous'))).toEqual([
      '2026-09-30T21:00:00.000Z',
      '2026-10-31T22:00:00.000Z',
    ]);
  });

  it('the last second of a month is in it; local midnight starts the next one', () => {
    expect(monthWindow(at('2026-10-31T21:59:59Z'), TZ, 'current').start.toISOString()).toBe(
      '2026-09-30T21:00:00.000Z',
    );
    expect(monthWindow(at('2026-10-31T22:00:00Z'), TZ, 'current').start.toISOString()).toBe(
      '2026-10-31T22:00:00.000Z',
    );
  });

  it('the previous month of January is December of the year before', () => {
    expect(span(monthWindow(at('2027-01-10T10:00:00Z'), TZ, 'previous'))).toEqual([
      '2026-11-30T22:00:00.000Z',
      '2026-12-31T22:00:00.000Z',
    ]);
  });
});

describe('subtractBusinessMinutes (KPI-03 "older than 4 business hours")', () => {
  const cairo = calendarFrom(TZ, DEFAULT_BUSINESS_HOURS, []);

  it('counts back within one business day', () => {
    // Sunday 8 Nov 2026 14:30 EET − 4 h = 10:30 EET.
    expect(subtractBusinessMinutes(at('2026-11-08T12:30:00Z'), 240, cairo).toISOString()).toBe(
      '2026-11-08T08:30:00.000Z',
    );
  });

  it('skips the Friday closure backwards', () => {
    // Saturday 7 Nov 11:00 EET: 1 h on Saturday, Friday closed, 1 h back from Thursday 18:00.
    expect(subtractBusinessMinutes(at('2026-11-07T09:00:00Z'), 120, cairo).toISOString()).toBe(
      '2026-11-05T15:00:00.000Z',
    );
  });

  it('is the inverse of addBusinessMinutes across both DST changes', () => {
    expect(subtractBusinessMinutes(at('2026-04-25T10:00:00Z'), 240, cairo).toISOString()).toBe(
      '2026-04-23T15:00:00.000Z',
    );
    expect(subtractBusinessMinutes(at('2026-10-31T11:00:00Z'), 240, cairo).toISOString()).toBe(
      '2026-10-29T14:00:00.000Z',
    );
    for (const iso of ['2026-11-08T08:00:01Z', '2026-11-12T15:59:00Z', '2026-04-26T12:00:00Z']) {
      const back = subtractBusinessMinutes(at(iso), 240, cairo);
      expect(addBusinessMinutes(back, 240, cairo).toISOString()).toBe(at(iso).toISOString());
    }
  });

  it('outside opening hours counts from the last close', () => {
    // Friday 6 Nov 12:00 EET (closed) − 60 min = Thursday 17:00 EET.
    expect(subtractBusinessMinutes(at('2026-11-06T10:00:00Z'), 60, cairo).toISOString()).toBe(
      '2026-11-05T15:00:00.000Z',
    );
  });

  it('a window that closes at 24:00 is counted, and an always-open calendar is plain time', () => {
    const allDay = { open: '00:00', close: '24:00' };
    const always = calendarFrom(
      TZ,
      { SAT: allDay, SUN: allDay, MON: allDay, TUE: allDay, WED: allDay, THU: allDay, FRI: allDay },
      [],
    );
    expect(subtractBusinessMinutes(at('2026-11-08T00:30:00Z'), 240, always).toISOString()).toBe(
      '2026-11-07T20:30:00.000Z',
    );
  });
});

describe('KPI visibility per role (M7 D-1)', () => {
  it('FINANCE sees KPI-04 … KPI-06 only; SUPPORT_AGENT sees none; others see all eight', () => {
    expect(KPI_VISIBILITY.FINANCE).toEqual(['KPI-04', 'KPI-05', 'KPI-06']);
    expect(KPI_VISIBILITY.SUPPORT_AGENT).toEqual([]);
    for (const role of ['OWNER', 'OPERATIONS_MANAGER', 'VIEWER'] as const) {
      expect(KPI_VISIBILITY[role]).toEqual(KPI_IDS);
    }
  });
});
