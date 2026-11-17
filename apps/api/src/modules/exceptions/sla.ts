import type { BusinessHours, Weekday } from '@orderbridge/contracts';
import { zonedToUtc } from '../../infra/time.js';

/**
 * Business-hours arithmetic for SLA due times (FR-027, DR-020, docs/02 §6.3.2). Windows are local
 * wall-clock times in the workspace IANA zone; each day's window is converted to UTC instants with
 * the runtime time-zone database, so DST changes are handled by real elapsed time (T-071).
 */

export interface Calendar {
  timeZone: string;
  /** Open and close minute of the local day; null = closed. */
  windows: Readonly<Record<Weekday, readonly [number, number] | null>>;
  /** Local dates `YYYY-MM-DD` that are closed all day. */
  holidays: ReadonlySet<string>;
}

const BY_UTC_DAY: readonly Weekday[] = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MAX_DAYS = 3 * 366;

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function calendarFrom(
  timeZone: string,
  hours: BusinessHours,
  holidays: Iterable<string>,
): Calendar {
  const windows = {} as Record<Weekday, readonly [number, number] | null>;
  for (const day of BY_UTC_DAY) {
    const value = hours[day];
    windows[day] = value ? [minutesOf(value.open), minutesOf(value.close)] : null;
  }
  return { timeZone, windows, holidays: new Set(holidays) };
}

/** Local calendar date of an instant in a zone. */
export function localDate(instant: Date, timeZone: string): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0');
  return { y: get('year'), m: get('month'), d: get('day') };
}

function isoDate(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

interface DayWindow {
  start: number;
  end: number;
}

/**
 * The business window of each local day from the day containing `from`, in UTC milliseconds:
 * forward in time by default, backward (that day, then earlier days) with `step` -1.
 */
function* windowsFrom(from: Date, cal: Calendar, step: 1 | -1 = 1): Generator<DayWindow> {
  const first = localDate(from, cal.timeZone);
  for (let offset = 0; offset < MAX_DAYS; offset += 1) {
    const probe = new Date(Date.UTC(first.y, first.m - 1, first.d + offset * step));
    const y = probe.getUTCFullYear();
    const m = probe.getUTCMonth() + 1;
    const d = probe.getUTCDate();
    const window = cal.windows[BY_UTC_DAY[probe.getUTCDay()] as Weekday];
    if (!window || cal.holidays.has(isoDate(y, m, d))) continue;
    const at = (minute: number) =>
      zonedToUtc([y, m, d, Math.floor(minute / 60), minute % 60, 0], cal.timeZone);
    // 24:00 is the next local midnight.
    const end =
      window[1] >= 1440
        ? zonedToUtc(
            [y, m, d + 1, 0, 0, 0] as [number, number, number, number, number, number],
            cal.timeZone,
          )
        : at(window[1]);
    yield { start: at(window[0]), end };
  }
}

function hasOpenDay(cal: Calendar): boolean {
  return Object.values(cal.windows).some((window) => window !== null);
}

/** `start` plus `minutes` of business time. With no open day at all, plain time is used. */
export function addBusinessMinutes(start: Date, minutes: number, cal: Calendar): Date {
  if (minutes <= 0) return new Date(start);
  if (!hasOpenDay(cal)) return new Date(start.getTime() + minutes * 60_000);
  let remaining = minutes * 60_000;
  const from = start.getTime();
  for (const window of windowsFrom(start, cal)) {
    if (window.end <= from) continue;
    const effective = Math.max(window.start, from);
    const available = window.end - effective;
    if (remaining <= available) return new Date(effective + remaining);
    remaining -= available;
  }
  return new Date(start.getTime() + minutes * 60_000);
}

/**
 * `end` minus `minutes` of business time: the latest instant from which `minutes` business minutes
 * have passed by `end` (KPI-03 "older than 4 business hours"). With no open day, plain time.
 */
export function subtractBusinessMinutes(end: Date, minutes: number, cal: Calendar): Date {
  if (minutes <= 0) return new Date(end);
  if (!hasOpenDay(cal)) return new Date(end.getTime() - minutes * 60_000);
  let remaining = minutes * 60_000;
  const to = end.getTime();
  // From the local day containing `end` backwards; a window that opens after `end` is skipped.
  for (const window of windowsFrom(end, cal, -1)) {
    if (window.start >= to) continue;
    const effective = Math.min(window.end, to);
    const available = effective - window.start;
    if (remaining <= available) return new Date(effective - remaining);
    remaining -= available;
  }
  return new Date(to - minutes * 60_000);
}

/** Business minutes between two instants (0 when `to` is not after `from`). */
export function businessMinutesBetween(from: Date, to: Date, cal: Calendar): number {
  if (to.getTime() <= from.getTime()) return 0;
  if (!hasOpenDay(cal)) return (to.getTime() - from.getTime()) / 60_000;
  let total = 0;
  for (const window of windowsFrom(from, cal)) {
    if (window.start >= to.getTime()) break;
    const a = Math.max(window.start, from.getTime());
    const b = Math.min(window.end, to.getTime());
    if (b > a) total += b - a;
  }
  return total / 60_000;
}

/** `start` plus whole business days: the same local business time that many open days later. */
export function addBusinessDays(start: Date, days: number, cal: Calendar): Date {
  let total = 0;
  for (const window of Object.values(cal.windows)) {
    if (window) total = Math.max(total, window[1] - window[0]);
  }
  // A business day is one day's opening length; days of unequal length are counted by minutes.
  return addBusinessMinutes(start, days * (total || 1440), cal);
}
