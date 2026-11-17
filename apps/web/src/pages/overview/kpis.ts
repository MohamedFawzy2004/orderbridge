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

registerMessages(enKpi);

/**
 * Pilot KPIs (FR-051, M7 D-1): one server request; the browser only formats. Percentages and
 * durations are display rounding of exact server numbers; money stays in bigint minor units.
 */
export function usePilotKpis(workspaceId: string, period: KpiPeriod) {
  return useQuery({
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
