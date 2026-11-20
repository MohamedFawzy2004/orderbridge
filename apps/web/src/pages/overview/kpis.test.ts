import { describe, expect, it } from 'vitest';
import { durationText, percentText, tileContent, windowText } from './kpis';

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
