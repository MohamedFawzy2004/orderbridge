import { en, type MessageKey } from './en';

export type { MessageKey };

/** Translate a key with `{name}` interpolation. Missing variables stay visible so they get noticed. */
export function t(key: MessageKey, vars: Record<string, string | number> = {}): string {
  return en[key].replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole,
  );
}

export const locale = 'en';

/** Formats an ISO timestamp in the workspace time zone (DESIGN_SYSTEM §3.2). */
export function formatDateTime(iso: string, timeZone = 'Africa/Cairo'): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(iso));
}

/** Short zone label for column headers, e.g. "Cairo" for Africa/Cairo. */
export function zoneLabel(timeZone: string): string {
  return timeZone.split('/').pop()?.replace(/_/g, ' ') ?? timeZone;
}

const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
export function formatRelative(iso: string, now = Date.now()): string {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 60) return relative.format(seconds, 'second');
  if (abs < 3600) return relative.format(Math.round(seconds / 60), 'minute');
  if (abs < 86400) return relative.format(Math.round(seconds / 3600), 'hour');
  return relative.format(Math.round(seconds / 86400), 'day');
}
