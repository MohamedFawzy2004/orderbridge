import { useEffect, useId, useState, type ReactNode } from 'react';

const NARROW = '(max-width: 767px)';

/** True below the `md` breakpoint (768 px). Follows the window as it resizes or zooms. */
export function useNarrowScreen(): boolean {
  const [narrow, setNarrow] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(NARROW).matches
      : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(NARROW);
    const onChange = () => setNarrow(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return narrow;
}

export interface DataColumn<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  align?: 'start' | 'end';
  nowrap?: boolean;
}

/**
 * Table on wider screens, row-detail list on phones (CLAUDE.md §9: no desktop grid pushed
 * off-screen on mobile). Every column appears in both, so phone users miss nothing (M1 UI audit
 * P2-2). The first column is the row header in the table and the title of each phone row.
 */
export function DataTable<T>({
  rows,
  rowKey,
  columns,
  label,
  minWidth = '48rem',
  card = false,
}: {
  rows: readonly T[];
  rowKey: (row: T) => string;
  columns: readonly DataColumn<T>[];
  label: string;
  minWidth?: string;
  /** Page-level table: its own surface card (DESIGN_SYSTEM §9.3). Inside a Panel, leave false. */
  card?: boolean;
}) {
  const narrow = useNarrowScreen();
  const labelId = useId();
  const [first, ...rest] = columns;
  if (!first) return null;

  if (narrow) {
    return (
      <ul aria-label={label} className="flex flex-col gap-3">
        {rows.map((row) => (
          <li
            key={rowKey(row)}
            className="rounded-panel border border-border-divider bg-surface p-3 shadow-panel"
          >
            <p className="font-medium">{first.cell(row)}</p>
            {/* Labels take at most 45 % so a value (a status badge does not wrap) keeps room at
                400 % zoom; long labels wrap instead (WCAG 1.4.10). */}
            <dl className="mt-1 grid grid-cols-[fit-content(45%)_1fr] gap-x-3 gap-y-1 text-label">
              {rest.map((column) => (
                <div key={column.key} className="contents">
                  <dt className="text-text-muted">{column.header}</dt>
                  <dd className="min-w-0 break-words text-end">{column.cell(row)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    );
  }

  const align = (column: DataColumn<T>) => (column.align === 'end' ? 'text-end' : 'text-start');
  return (
    <>
      <p id={labelId} className="sr-only">
        {label}
      </p>
      <div
        role="region"
        aria-labelledby={labelId}
        tabIndex={0}
        className={
          card
            ? 'relative overflow-x-auto rounded-panel border border-border-divider bg-surface shadow-panel'
            : 'relative -mx-5 overflow-x-auto px-5'
        }
      >
        <table
          className={`w-full ${card ? '[&_tr>*:first-child]:ps-4 [&_tr>*:last-child]:pe-4' : ''}`}
          style={{ minWidth }}
        >
          <thead className="text-[0.71875rem] uppercase tracking-[0.06em] text-text-muted">
            <tr className={`border-b border-border-divider ${card ? 'bg-surface-subtle/80' : ''}`}>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={`py-2.5 pe-3 font-semibold ${align(column)}`}
                >
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={rowKey(row)}
                className={`border-b border-border-divider/80 transition-colors duration-150 last:border-0 hover:bg-action-bg/50 ${card ? 'h-12' : 'h-10'}`}
              >
                <th
                  scope="row"
                  className={`pe-3 font-normal ${align(first)} ${first.nowrap ? 'whitespace-nowrap' : ''}`}
                >
                  {first.cell(row)}
                </th>
                {rest.map((column) => (
                  <td
                    key={column.key}
                    className={`pe-3 ${align(column)} ${column.nowrap ? 'whitespace-nowrap' : ''}`}
                  >
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
