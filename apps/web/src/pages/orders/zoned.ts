/**
 * Wall-clock time in the workspace time zone ↔ ISO instant (docs/02 §7.5). A `datetime-local` input
 * has no zone; the order form reads it in the workspace zone, not the browser's.
 */

function offsetMs(utcMs: number, timeZone: string): number {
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
  const get = (type: string) => parseInt(parts.find((p) => p.type === type)?.value ?? '0', 10);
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

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** `"2026-11-01T10:00"` in Africa/Cairo → `"2026-11-01T10:00:00+02:00"`. Null when malformed. */
export function zonedLocalToIso(local: string, timeZone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!match) return null;
  const [y, m, d, h, mi] = match.slice(1).map((v) => parseInt(v, 10)) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const first = offsetMs(guess, timeZone);
  const second = offsetMs(guess - first, timeZone);
  const offset = second === first ? first : second;
  const minutes = Math.round(offset / 60000);
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  return `${local}:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** An ISO instant as a `datetime-local` value in the workspace zone. */
export function isoToZonedLocal(iso: string, timeZone: string): string {
  const utc = new Date(iso).getTime();
  const local = new Date(utc + offsetMs(utc, timeZone));
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
}
