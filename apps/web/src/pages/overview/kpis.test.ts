import { describe, expect, it } from 'vitest';
import type { KpiResult } from '@orderbridge/contracts';
import { t } from '../../i18n';
import { compareKpi, durationText, percentText, tileContent, windowText } from './kpis';

describe('KPI display formatting (exact server numbers, display rounding only)', () => {
  it('rounds percentages half up to a tenth with integer arithmetic', () => {
    expect(percentText(1n, 3n)).toBe('33.3%');
    expect(percentText(2n, 3n)).toBe('66.7%');
    expect(percentText(1n, 8n)).toBe('12.5%');
    expect(percentText(1n, 2000n)).toBe('0.1%'); // 0.05 % rounds up
    expect(percentText(1n, 2001n)).toBe('0.0%');
    expect(percentText(5n, 5n)).toBe('100.0%');
    expect(percentText(0n, 7n)).toBe('0.0%');
  });

  it('shows durations in minutes, hours or days, rounding minutes down', () => {
    expect(durationText(0)).toBe('0 min');
    expect(durationText(2_700)).toBe('45 min');
    expect(durationText(3_599)).toBe('59 min');
    expect(durationText(3_600)).toBe('1 h 0 min');
    expect(durationText(12_000)).toBe('3 h 20 min');
    expect(durationText(47 * 3_600 + 59 * 60)).toBe('47 h 59 min');
    expect(durationText(172_800)).toBe('2 d 0 h');
    expect(durationText(712_800)).toBe('8 d 6 h');
  });

  it('names windows in the workspace zone with an exclusive end', () => {
    const week = {
      kind: 'WEEK' as const,
      start: '2026-11-13T22:00:00.000Z',
      end: '2026-11-20T22:00:00.000Z',
    };
    expect(windowText(week, 'Africa/Cairo')).toMatch(/Sat.*14.*Fri.*20/);
    // In UTC the same instants fall on Fri 13 – Fri 20: the zone decides the label.
    expect(windowText(week, 'UTC')).toMatch(/Fri.*13.*Fri.*20/);
    const month = {
      kind: 'MONTH' as const,
      start: '2026-10-31T22:00:00.000Z',
      end: '2026-11-30T22:00:00.000Z',
    };
    expect(windowText(month, 'Africa/Cairo')).toBe('November 2026');
  });

  it('never shows a number for restricted or insufficient results', () => {
    const window = {
      kind: 'MONTH' as const,
      start: '2026-10-31T22:00:00.000Z',
      end: '2026-11-30T22:00:00.000Z',
    };
    expect(
      tileContent({ id: 'KPI-05', status: 'RESTRICTED', reason: null, window, value: null }).main,
    ).toBe('—');
    expect(
      tileContent({
        id: 'KPI-05',
        status: 'INSUFFICIENT_DATA',
        reason: 'MISSING_EXPECTED_AMOUNT',
        window,
        value: null,
      }),
    ).toEqual({
      main: 'Insufficient data',
      hint: 'Some lines have no expected amount (no fee agreement applied), so the variance is unknown.',
    });
  });

  it('shows the variance without a share when the month expects nothing', () => {
    const window = {
      kind: 'MONTH' as const,
      start: '2026-10-31T22:00:00.000Z',
      end: '2026-11-30T22:00:00.000Z',
    };
    expect(
      tileContent({
        id: 'KPI-05',
        status: 'OK',
        reason: null,
        window,
        value: {
          kind: 'AMOUNT',
          currency: 'EGP',
          amountMinor: '123456789',
          lineCount: 3,
          monthExpectedMinor: '0',
        },
      }),
    ).toEqual({ main: '1,234,567.89 EGP', hint: '3 lines' });
  });
});

describe('KPI comparison against the previous period (server values only)', () => {
  const week = {
    kind: 'WEEK' as const,
    start: '2026-11-13T22:00:00.000Z',
    end: '2026-11-20T22:00:00.000Z',
  };
  const lastWeek = {
    kind: 'WEEK' as const,
    start: '2026-11-06T22:00:00.000Z',
    end: '2026-11-13T22:00:00.000Z',
  };
  const ratio = (
    id: KpiResult['id'],
    numerator: number,
    denominator: number,
    window = week,
  ): KpiResult => ({
    id,
    status: 'OK',
    reason: null,
    window,
    value: { kind: 'RATIO', numerator, denominator },
  });

  it('gives the change in percentage points from rounded tenths, and whether it is good', () => {
    const up = compareKpi(ratio('KPI-01', 4, 6), ratio('KPI-01', 1, 2, lastWeek));
    expect(up).toMatchObject({
      text: t('px.kpi.points', { value: '+16.7' }),
      direction: 'up',
      good: true,
      against: t('px.kpi.vsWeek'),
      current: '66.7%',
      previous: '50.0%',
    });
    // KPI-02 (failed first attempts): lower is better.
    const down = compareKpi(ratio('KPI-02', 1, 4), ratio('KPI-02', 1, 2, lastWeek));
    expect(down).toMatchObject({
      text: t('px.kpi.points', { value: '−25.0' }),
      direction: 'down',
      good: true,
    });
    const flat = compareKpi(ratio('KPI-01', 1, 2), ratio('KPI-01', 2, 4, lastWeek));
    expect(flat).toMatchObject({ text: t('px.kpi.same'), direction: 'flat', good: null });
  });

  it('compares durations and amounts exactly', () => {
    const median = (s: number): KpiResult =>
      ({
        id: 'KPI-06',
        status: 'OK',
        reason: null,
        window: week,
        value: { kind: 'MEDIAN_DURATION', medianSeconds: s, sampleSize: 3 },
      }) as KpiResult;
    expect(compareKpi(median(3_600), median(7_200))).toMatchObject({
      text: t('px.kpi.faster', { value: '1 h 0 min' }),
      good: true,
    });
    const amount = (minor: string): KpiResult => ({
      id: 'KPI-05',
      status: 'OK',
      reason: null,
      window: week,
      value: {
        kind: 'AMOUNT',
        currency: 'EGP',
        amountMinor: minor,
        lineCount: 1,
        monthExpectedMinor: '0',
      },
    });
    expect(compareKpi(amount('3500'), amount('1000'))).toMatchObject({
      text: t('px.kpi.higher', { value: '25.00 EGP' }),
      direction: 'up',
      good: false,
    });
  });

  it('says nothing for a live snapshot, a missing period or a period without a value', () => {
    const live: KpiResult = {
      ...ratio('KPI-03', 1, 2),
      window: { kind: 'LIVE', start: '2026-11-14T08:00:00.000Z', end: '2026-11-14T08:00:00.000Z' },
    } as KpiResult;
    expect(compareKpi(live, undefined)).toBe('live');
    expect(compareKpi(ratio('KPI-01', 1, 2), undefined)).toBeNull();
    const insufficient: KpiResult = {
      id: 'KPI-01',
      status: 'INSUFFICIENT_DATA',
      reason: 'NO_DATA',
      window: lastWeek,
      value: null,
    } as KpiResult;
    expect(compareKpi(ratio('KPI-01', 1, 2), insufficient)).toBeNull();
  });
});
