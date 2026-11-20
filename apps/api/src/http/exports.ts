import type { MembershipContext } from './context.js';
import { AppError, problems } from './problem.js';

/**
 * FR-052 / M7 D-6: synchronous CSV exports of orders, exceptions and returns. Each export walks the
 * screen's own list query page by page, so it carries the same filters and role scope as the screen.
 */
export const EXPORT_ROW_CAP = 5_000;
const PAGE = 500;

/**
 * `export.create` is `S` for FINANCE: COD statement exports only (docs/02 §5). Orders, exceptions
 * and returns exports are refused for that role; the route itself already refuses SUPPORT_AGENT and
 * VIEWER.
 */
export function assertOperationalExport(membership: Pick<MembershipContext, 'role'>): void {
  if (membership.role === 'FINANCE') {
    throw problems.forbidden('Finance exports are on the COD statement screen.');
  }
}

/** Collects every row of a keyset-paged list, or refuses before writing a file above the cap. */
export async function collectForExport<T>(
  page: (
    cursor: string | undefined,
    limit: number,
  ) => Promise<{
    data: T[];
    page: { nextCursor: string | null; hasMore: boolean };
  }>,
  noun: string,
): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | undefined;
  for (;;) {
    const result = await page(cursor, PAGE);
    rows.push(...result.data);
    if (rows.length > EXPORT_ROW_CAP) break;
    if (!result.page.hasMore || !result.page.nextCursor) return rows;
    cursor = result.page.nextCursor;
  }
  throw new AppError(
    422,
    'EXPORT_TOO_LARGE',
    'Too many rows to export',
    `More than ${EXPORT_ROW_CAP.toLocaleString('en')} ${noun} match these filters. Narrow them, for example to a shorter date range, and export again.`,
    { extensions: { limit: EXPORT_ROW_CAP } },
  );
}

/** The names of the filters used, for the audit summary (values can hold names or phone digits). */
export function filterNames(query: Record<string, unknown>, ignore: readonly string[]): string {
  return Object.keys(query)
    .filter((key) => !ignore.includes(key) && query[key] !== undefined)
    .sort()
    .join(',');
}

/** `2026-11-18T09:30:00.000Z` → `2026-11-18T09:30:00Z`; empty for null. */
export function exportTime(value: string | null): string {
  return value ? value.replace(/\.\d{3}Z$/, 'Z') : '';
}

/** `orders-2026-11-18.csv`: the UTC date of the export. */
export function exportFileName(kind: string, now: Date): string {
  return `${kind}-${now.toISOString().slice(0, 10)}.csv`;
}
