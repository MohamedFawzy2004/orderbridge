import type { ReactNode } from 'react';
import { Link } from 'react-router';

/**
 * Control Tower chart kit (DESIGN_SYSTEM §9.4). Plain HTML/SVG, no chart library (bundle budget,
 * R-031). Rules: every mark has its number in text next to it; colour is never the only signal;
 * shapes are decorative (`aria-hidden`) and the text carries the meaning for screen readers.
 */

export type VizTone = 'danger' | 'warning' | 'success' | 'info' | 'ops' | 'action' | 'neutral';

export const TONE_BG: Record<VizTone, string> = {
  danger: 'bg-bar-danger',
  warning: 'bg-bar-warning',
  success: 'bg-bar-success',
  info: 'bg-bar-info',
  ops: 'bg-bar-ops',
  action: 'bg-bar-action',
  neutral: 'bg-bar-neutral',
};

const TONE_VAR: Record<VizTone, string> = {
  danger: 'var(--color-bar-danger)',
  warning: 'var(--color-bar-warning)',
  success: 'var(--color-bar-success)',
  info: 'var(--color-bar-info)',
  ops: 'var(--color-bar-ops)',
  action: 'var(--color-bar-action)',
  neutral: 'var(--color-bar-neutral)',
};

export interface Segment {
  key: string;
  label: string;
  value: number;
  tone: VizTone;
  /** Optional text after the value, for example "at least". */
  note?: string | undefined;
  href?: string | undefined;
}

const percent = (value: number, total: number) => (total > 0 ? (value / total) * 100 : 0);

/** A small square swatch; decorative, always next to a text label. */
export function Swatch({ tone, shape = 'square' }: { tone: VizTone; shape?: 'square' | 'dot' }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block size-2.5 shrink-0 ${shape === 'dot' ? 'rounded-full' : 'rounded-[3px]'} ${TONE_BG[tone]}`}
    />
  );
}

/** One horizontal bar split into parts, with the parts listed underneath (label, value). */
export function StackedBar({
  segments,
  label,
  size = 'md',
  legend = true,
}: {
  segments: Segment[];
  /** Accessible name of the legend list. */
  label: string;
  size?: 'sm' | 'md';
  legend?: boolean;
}) {
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  return (
    <div className="flex flex-col gap-2.5">
      <div
        aria-hidden="true"
        className={`flex w-full gap-0.5 overflow-hidden rounded-full bg-surface-subtle ${size === 'sm' ? 'h-2' : 'h-3'}`}
      >
        {segments
          .filter((s) => s.value > 0)
          .map((s) => (
            <span
              key={s.key}
              className={`${TONE_BG[s.tone]} h-full first:rounded-s-full last:rounded-e-full`}
              style={{ width: `${percent(s.value, total)}%`, minWidth: '6px' }}
            />
          ))}
      </div>
      {legend ? <Legend segments={segments} label={label} /> : null}
    </div>
  );
}

export function Legend({ segments, label }: { segments: Segment[]; label: string }) {
  return (
    <ul aria-label={label} className="flex flex-wrap gap-x-4 gap-y-1.5">
      {segments.map((s) => {
        const body = (
          <>
            <Swatch tone={s.tone} />
            <span className="text-text-muted">{s.label}</span>
            <span className="tabular font-semibold text-text">
              {s.note ? `${s.note} ` : ''}
              {s.value}
            </span>
          </>
        );
        return (
          <li key={s.key} className="flex items-center gap-1.5 text-label">
            {s.href ? (
              <Link
                to={s.href}
                className="flex items-center gap-1.5 rounded-control underline-offset-2 hover:underline"
              >
                {body}
              </Link>
            ) : (
              body
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Ring chart for a part-of-whole with ≤ 6 parts; the centre shows the total. */
export function Donut({
  segments,
  centerValue,
  centerLabel,
  label,
  size = 132,
}: {
  segments: Segment[];
  centerValue: ReactNode;
  centerLabel: string;
  label: string;
  size?: number;
}) {
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const gap = total > 0 && segments.filter((s) => s.value > 0).length > 1 ? 2.5 : 0;
  let offset = 0;
  return (
    <div className="flex flex-wrap items-center gap-5">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg aria-hidden="true" viewBox="0 0 100 100" className="size-full -rotate-90">
          <circle
            cx="50"
            cy="50"
            r={radius}
            fill="none"
            stroke="var(--color-surface-subtle)"
            strokeWidth="11"
          />
          {total > 0
            ? segments
                .filter((s) => s.value > 0)
                .map((s) => {
                  const length = (s.value / total) * circumference;
                  const dash = Math.max(length - gap, 0.5);
                  const circle = (
                    <circle
                      key={s.key}
                      cx="50"
                      cy="50"
                      r={radius}
                      fill="none"
                      stroke={TONE_VAR[s.tone]}
                      strokeWidth="11"
                      strokeDasharray={`${dash} ${circumference - dash}`}
                      strokeDashoffset={-offset}
                    />
                  );
                  offset += length;
                  return circle;
                })
            : null}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="tabular text-2xl font-semibold leading-none text-text">
            {centerValue}
          </span>
          <span className="mt-1 max-w-[70%] text-helper leading-tight text-text-muted">
            {centerLabel}
          </span>
        </div>
      </div>
      <ul aria-label={label} className="flex min-w-36 flex-1 flex-col gap-1.5">
        {segments.map((s) => (
          <li key={s.key} className="flex items-center gap-2 text-label">
            <Swatch tone={s.tone} />
            <span className="flex-1 text-text-muted">{s.label}</span>
            <span className="tabular font-semibold text-text">{s.value}</span>
            <span className="tabular w-10 text-end text-helper text-text-subtle">
              {total > 0 ? `${Math.round(percent(s.value, total))}%` : '—'}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Ranked horizontal bars (distribution). Bars share one scale: the largest row. */
export function BarList({ rows, label }: { rows: Segment[]; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul aria-label={label} className="flex flex-col gap-2.5">
      {rows.map((r) => {
        const name = r.href ? (
          <Link to={r.href} className="truncate underline-offset-2 hover:underline">
            {r.label}
          </Link>
        ) : (
          <span className="truncate">{r.label}</span>
        );
        return (
          <li key={r.key} className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-3 text-label">
              <span className="flex min-w-0 items-center gap-1.5 text-text-muted">
                <Swatch tone={r.tone} />
                {name}
              </span>
              <span className="tabular font-semibold text-text">{r.value}</span>
            </div>
            <div aria-hidden="true" className="h-1.5 w-full rounded-full bg-surface-subtle">
              <div
                className={`h-full rounded-full ${TONE_BG[r.tone]}`}
                style={{ width: `${percent(r.value, max)}%`, minWidth: r.value > 0 ? '4px' : 0 }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export interface ColumnPoint {
  key: string;
  label: string;
  /** null = not loaded (drawn empty, read as "not loaded"). */
  value: number | null;
  /** Full text for screen readers and the tooltip, for example "Tue 11 Nov: 14". */
  description: string;
}

/** Daily columns with the value printed above each column (trend at a glance, numbers exact). */
export function ColumnChart({
  points,
  label,
  emptyLabel,
}: {
  points: ColumnPoint[];
  label: string;
  emptyLabel: string;
}) {
  const max = Math.max(1, ...points.map((p) => p.value ?? 0));
  return (
    <ol aria-label={label} className="grid h-40 grid-flow-col auto-cols-fr items-end gap-2">
      {points.map((p) => (
        <li key={p.key} className="flex h-full flex-col items-center justify-end gap-1">
          <span className="sr-only">
            {p.value === null ? `${p.label}: ${emptyLabel}` : p.description}
          </span>
          <span aria-hidden="true" className="tabular text-helper font-semibold text-text">
            {p.value === null ? '—' : p.value}
          </span>
          <span
            aria-hidden="true"
            title={p.description}
            className={`w-full max-w-10 rounded-t-[5px] ${
              p.value === null
                ? 'border border-dashed border-border-control bg-transparent'
                : 'bg-bar-action'
            }`}
            style={{
              height:
                p.value === null
                  ? '18%'
                  : `${Math.max(percent(p.value, max), p.value > 0 ? 4 : 1.5)}%`,
            }}
          />
          <span aria-hidden="true" className="text-helper text-text-muted">
            {p.label}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** A headline number with its definition. Optional drill-down link and tone accent. */
export function MetricTile({
  label,
  value,
  definition,
  tone = 'neutral',
  href,
  hint,
}: {
  label: string;
  value: ReactNode;
  definition: string;
  tone?: VizTone;
  href?: string | undefined;
  hint?: ReactNode;
}) {
  const body = (
    <>
      <span className="flex items-center gap-2 text-label font-medium text-text-muted">
        <Swatch tone={tone} shape="dot" />
        {label}
      </span>
      <span className="tabular mt-2 block text-[1.75rem] font-semibold leading-none tracking-tight text-text">
        {value}
      </span>
      <span className="mt-2 block text-helper text-text-muted">{definition}</span>
      {hint ? <span className="mt-1 block text-helper font-medium text-text">{hint}</span> : null}
    </>
  );
  const box =
    'block h-full rounded-panel border border-border-divider bg-surface p-4 shadow-panel transition-colors duration-150';
  return (
    <section aria-label={label} className="min-w-0">
      {href ? (
        <Link to={href} className={`${box} hover:border-action hover:bg-action-bg/40`}>
          {body}
        </Link>
      ) : (
        <div className={box}>{body}</div>
      )}
    </section>
  );
}
