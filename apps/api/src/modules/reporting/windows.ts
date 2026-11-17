import type { KpiPeriod } from '@orderbridge/contracts';
import { zonedToUtc } from '../../infra/time.js';

/**
 * KPI reporting windows (PRD §9, DR-023): computed in the workspace IANA zone with the runtime
 * time-zone database, never a fixed offset (docs/02 §7.5). A window starts at local midnight and
 * ends at the next one, so a week that contains a DST change is 7 days ± 1 hour of real time
 * (T-071). `end` is exclusive.
 */
export interface Window {
  start: Date;
  end: Date;
}

function localYmd(instant: Date, timeZone: string): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0');
  return { y: get('year'), m: get('month'), d: get('day') };
}

/** Local midnight of a calendar date (overflowing days and months roll over, as in Date.UTC). */
function localMidnight(y: number, m: number, d: number, timeZone: string): Date {
  const date = new Date(Date.UTC(y, m - 1, d));
  return new Date(
    zonedToUtc(
      [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), 0, 0, 0],
      timeZone,
    ),
  );
}

/** Saturday-to-Saturday week containing `now` (`previous`: the week before). */
export function weekWindow(now: Date, timeZone: string, period: KpiPeriod): Window {
  const { y, m, d } = localYmd(now, timeZone);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday … 6 = Saturday
  const sinceSaturday = (weekday + 1) % 7;
  const first = d - sinceSaturday - (period === 'previous' ? 7 : 0);
  return {
    start: localMidnight(y, m, first, timeZone),
    end: localMidnight(y, m, first + 7, timeZone),
  };
}

/** Calendar month containing `now` (`previous`: the month before). */
export function monthWindow(now: Date, timeZone: string, period: KpiPeriod): Window {
  const { y, m } = localYmd(now, timeZone);
  const month = m - (period === 'previous' ? 1 : 0);
  return {
    start: localMidnight(y, month, 1, timeZone),
    end: localMidnight(y, month + 1, 1, timeZone),
  };
}
