import { normalizeDigits, type ImportDateFormat } from '@orderbridge/contracts';

/** Time-zone helpers shared by imports and the SLA calendar (docs/02 §7.5). No fixed offsets. */

/** UTC offset (ms) of an IANA zone at an instant, from the runtime tz database (docs/02 §7.5). */
export function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0');
  const wall = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return wall - Math.floor(utcMs / 1000) * 1000;
}

export function zonedToUtc(
  fields: [number, number, number, number, number, number],
  timeZone: string,
): number {
  const guess = Date.UTC(fields[0], fields[1] - 1, fields[2], fields[3], fields[4], fields[5]);
  const first = zoneOffsetMs(guess, timeZone);
  const second = zoneOffsetMs(guess - first, timeZone);
  return guess - (second === first ? first : second);
}

function validCalendar(y: number, m: number, d: number, h: number, mi: number, s: number): boolean {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || h > 23 || mi > 59 || s > 59) return false;
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

const ISO_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/;
const DMY_DATE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

/**
 * Parses an import date (orders, carrier events). Values without an offset are read in the
 * workspace time zone (default Africa/Cairo); the preview says so once for the whole file.
 */
export function parseImportDate(
  value: string,
  format: ImportDateFormat,
  timeZone: string,
): Date | null {
  const text = normalizeDigits(value.trim()).text;
  let y: number, m: number, d: number, h: number, mi: number, s: number;
  let offset: string | undefined;
  if (format === 'ISO') {
    const match = ISO_DATE.exec(text);
    if (!match) return null;
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
    h = Number(match[4] ?? 0);
    mi = Number(match[5] ?? 0);
    s = Number(match[6] ?? 0);
    offset = match[7];
  } else {
    const match = DMY_DATE.exec(text);
    if (!match) return null;
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    h = Number(match[4] ?? 0);
    mi = Number(match[5] ?? 0);
    s = Number(match[6] ?? 0);
  }
  if (!validCalendar(y, m, d, h, mi, s)) return null;
  if (offset) {
    const base = Date.UTC(y, m - 1, d, h, mi, s);
    if (offset === 'Z') return new Date(base);
    const sign = offset.startsWith('-') ? -1 : 1;
    const digits = offset.slice(1).replace(':', '');
    const minutes = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4));
    if (minutes > 14 * 60) return null;
    return new Date(base - sign * minutes * 60_000);
  }
  return new Date(zonedToUtc([y, m, d, h, mi, s], timeZone));
}
