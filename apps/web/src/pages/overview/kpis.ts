import { useQuery } from '@tanstack/react-query';
import {
  formatMinor,
  type KpiOverview,
  type KpiPeriod,
  type KpiResult,
  type KpiValue,
  type KpiWindow,
} from '@orderbridge/contracts';
import { api } from '../../api/client';
import { registerMessages, t } from '../../i18n';
import { enKpi } from '../../i18n/en-kpi';
import { enPremium } from '../../i18n/en-premium';

registerMessages(enKpi);
registerMessages(enPremium);

/**
 * Pilot KPIs (FR-051, M7 D-1): one server request; the browser only formats. Percentages and
 * durations are display rounding of exact server numbers; money stays in bigint minor units.
 */
export function usePilotKpis(workspaceId: string, period: KpiPeriod, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['kpis', workspaceId, period],
    queryFn: ({ signal }) =>
      api<{ data: KpiOverview }>(
        'GET',
        `/workspaces/${workspaceId}/overview/kpis?period=${period}`,
        { signal },
      ).then((res) => res.data),
    staleTime: 60_000,
    retry: false,
  });
}

const percentFormat = new Intl.NumberFormat('en', {
  style: 'percent',
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** numerator / denominator as a percentage, rounded half up to 0.1 % with integer arithmetic. */
export function percentText(numerator: bigint, denominator: bigint): string {
  const tenths = (numerator * 1000n * 2n + denominator) / (denominator * 2n);
  return percentFormat.format(Number(tenths) / 1000);
}

/** Whole seconds as "45 min", "3 h 20 min" or "4 d 6 h" (minutes rounded down). */
export function durationText(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t('kpi.duration.minutes', { m: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return t('kpi.duration.hours', { h: hours, m: minutes % 60 });
  return t('kpi.duration.days', { d: Math.floor(hours / 24), h: hours % 24 });
}

/** The tile's main value and its supporting line. */
export function valueText(value: KpiValue): { main: string; hint: string } {
  switch (value.kind) {
    case 'RATIO':
      return {
        main: percentText(BigInt(value.numerator), BigInt(value.denominator)),
        hint: t('kpi.ratio.hint', {
          numerator: value.numerator,
          denominator: value.denominator,
        }),
      };
    case 'MEDIAN_DURATION':
      return {
        main: durationText(value.medianSeconds),
        hint: t('kpi.median.hint', { count: value.sampleSize }),
      };
    case 'AMOUNT': {
      const amount = BigInt(value.amountMinor);
      const expected = BigInt(value.monthExpectedMinor);
      return {
        main: `${formatMinor(amount)} ${value.currency}`,
        hint:
          expected > 0n
            ? t('kpi.amount.hint', {
                count: value.lineCount,
                percent: percentText(amount, expected),
              })
            : t('kpi.amount.hintNoPercent', { count: value.lineCount }),
      };
    }
  }
}

const dayFormat = (timeZone: string) =>
  new Intl.DateTimeFormat('en', { weekday: 'short', day: 'numeric', month: 'short', timeZone });

/** "Week Sat 14 Nov – Fri 20 Nov", "November 2026" or "Now, live", in the workspace zone. */
export function windowText(window: KpiWindow, timeZone: string): string {
  // `end` is exclusive: the last instant of the window is one millisecond before it.
  const last = new Date(Date.parse(window.end) - 1);
  if (window.kind === 'WEEK') {
    const format = dayFormat(timeZone);
    return t('kpi.window.week', {
      from: format.format(new Date(window.start)),
      to: format.format(last),
    });
  }
  if (window.kind === 'MONTH') {
    return t('kpi.window.month', {
      month: new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone }).format(
        new Date(window.start),
      ),
    });
  }
  return t('kpi.window.live');
}

/** What a tile shows for one KPI result. */
export function tileContent(result: KpiResult): { main: string; hint: string } {
  if (result.status === 'RESTRICTED') return { main: '—', hint: t('kpi.restricted') };
  if (result.status === 'INSUFFICIENT_DATA' || !result.value) {
    return {
      main: t('kpi.insufficient'),
      hint: t(`kpi.reason.${result.reason ?? 'NO_DATA'}`),
    };
  }
  return valueText(result.value);
}

/** Whether a higher value is better for a KPI (colours the change; the text always states it). */
export const HIGHER_IS_BETTER: Record<KpiResult['id'], boolean> = {
  'KPI-01': true,
  'KPI-02': false,
  'KPI-03': false,
  'KPI-04': true,
  'KPI-05': false,
  'KPI-06': false,
  'KPI-07': false,
  'KPI-08': true,
};

/** A ratio in tenths of a percent, rounded half up with integers (same rounding as `percentText`). */
function tenths(numerator: number, denominator: number): bigint {
  const n = BigInt(numerator);
  const d = BigInt(denominator);
  return (n * 1000n * 2n + d) / (d * 2n);
}

export interface KpiComparison {
  kind: 'delta';
  text: string;
  direction: 'up' | 'down' | 'flat';
  good: boolean | null;
  /** "vs last week" or "vs last month". */
  against: string;
  /** Both values as display text, for the screen-reader sentence and the bars. */
  current: string;
  previous: string;
  /** Plain numbers on one scale for the two decorative bars. */
  currentValue: number;
  previousValue: number;
}

/**
 * Change from the previous period to this one, from two exact server results. No comparison for a
 * live snapshot (KPI-03 keeps no history) or when either period has no value: never a guess.
 */
export function compareKpi(
  current: KpiResult,
  previous: KpiResult | undefined,
): KpiComparison | 'live' | null {
  if (current.window.kind === 'LIVE') return 'live';
  if (!previous || current.status !== 'OK' || previous.status !== 'OK') return null;
  const a = current.value;
  const b = previous.value;
  if (!a || !b || a.kind !== b.kind) return null;
  const against = t(current.window.kind === 'WEEK' ? 'px.kpi.vsWeek' : 'px.kpi.vsMonth');
  const higherBetter = HIGHER_IS_BETTER[current.id];
  const result = (
    diff: bigint,
    text: string,
    cur: string,
    prev: string,
    curN: number,
    prevN: number,
  ): KpiComparison => {
    const direction = diff > 0n ? 'up' : diff < 0n ? 'down' : 'flat';
    return {
      kind: 'delta',
      text: direction === 'flat' ? t('px.kpi.same') : text,
      direction,
      good: direction === 'flat' ? null : direction === 'up' ? higherBetter : !higherBetter,
      against,
      current: cur,
      previous: prev,
      currentValue: curN,
      previousValue: prevN,
    };
  };
  if (a.kind === 'RATIO' && b.kind === 'RATIO') {
    const ta = tenths(a.numerator, a.denominator);
    const tb = tenths(b.numerator, b.denominator);
    const diff = ta - tb;
    const abs = diff < 0n ? -diff : diff;
    const value = `${diff > 0n ? '+' : diff < 0n ? '−' : ''}${(Number(abs) / 10).toFixed(1)}`;
    return result(
      diff,
      t('px.kpi.points', { value }),
      percentText(BigInt(a.numerator), BigInt(a.denominator)),
      percentText(BigInt(b.numerator), BigInt(b.denominator)),
      Number(ta),
      Number(tb),
    );
  }
  if (a.kind === 'MEDIAN_DURATION' && b.kind === 'MEDIAN_DURATION') {
    const diff = BigInt(a.medianSeconds - b.medianSeconds);
    const abs = Math.abs(a.medianSeconds - b.medianSeconds);
    return result(
      diff,
      t(diff < 0n ? 'px.kpi.faster' : 'px.kpi.slower', { value: durationText(abs) }),
      durationText(a.medianSeconds),
      durationText(b.medianSeconds),
      a.medianSeconds,
      b.medianSeconds,
    );
  }
  if (a.kind === 'AMOUNT' && b.kind === 'AMOUNT') {
    // Never a cross-currency difference (CLAUDE.md §7).
    if (a.currency !== b.currency) return null;
    const ca = BigInt(a.amountMinor);
    const cb = BigInt(b.amountMinor);
    const diff = ca - cb;
    const abs = diff < 0n ? -diff : diff;
    return result(
      diff,
      t(diff < 0n ? 'px.kpi.lower' : 'px.kpi.higher', {
        value: `${formatMinor(abs)} ${a.currency}`,
      }),
      `${formatMinor(ca)} ${a.currency}`,
      `${formatMinor(cb)} ${b.currency}`,
      Number(ca),
      Number(cb),
    );
  }
  return null;
}
