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

/* ---------- §10 Operations Intelligence kit ---------- */

/** Chart stroke colour for a tone (CSS variable), for SVG marks. */
export function toneVar(tone: VizTone | 'insight'): string {
  return tone === 'insight' ? 'var(--color-bar-insight)' : TONE_VAR[tone];
}

/** Smooth path through points already in SVG coordinates (horizontal-midpoint cubic, no overshoot). */
function smoothPath(points: [number, number][]): string {
  if (points.length === 0) return '';
  const [first, ...rest] = points;
  let d = `M${first![0]},${first![1]}`;
  let prev = first!;
  for (const point of rest) {
    const mid = (prev[0] + point[0]) / 2;
    d += ` C${mid},${prev[1]} ${mid},${point[1]} ${point[0]},${point[1]}`;
    prev = point;
  }
  return d;
}

/**
 * Tiny trend line for a card. Decorative (`aria-hidden`): the caller prints the values. Drawn only
 * from real per-period values; a `null` (not loaded) point is skipped, never invented.
 */
export function Sparkline({
  values,
  tone = 'action',
  width = 120,
  height = 36,
}: {
  values: (number | null)[];
  tone?: VizTone | 'insight';
  width?: number;
  height?: number;
}) {
  const known: [number, number][] = [];
  values.forEach((v, i) => {
    if (v !== null) known.push([i, v]);
  });
  if (known.length < 2) return null;
  const max = Math.max(1, ...known.map((p) => p[1]));
  const step = width / Math.max(values.length - 1, 1);
  const pts = known.map(
    ([i, v]) => [i * step, height - 3 - (v / max) * (height - 8)] as [number, number],
  );
  const line = smoothPath(pts);
  const last = pts[pts.length - 1]!;
  const id = `spark-${tone}`;
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="h-9 w-full overflow-visible"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={toneVar(tone)} stopOpacity="0.28" />
          <stop offset="1" stopColor={toneVar(tone)} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${last[0]},${height} L${pts[0]![0]},${height} Z`} fill={`url(#${id})`} />
      <path
        d={line}
        fill="none"
        stroke={toneVar(tone)}
        strokeWidth="2"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/**
 * Area trend with a point per period and the value printed at each point. The values are also an
 * ordered list for assistive tech.
 */
export function AreaTrend({
  points,
  label,
  emptyLabel,
  tone = 'insight',
}: {
  points: ColumnPoint[];
  label: string;
  emptyLabel: string;
  tone?: VizTone | 'insight';
}) {
  const width = 640;
  const height = 200;
  const padX = 28;
  const top = 28;
  const bottom = 30;
  const plot = height - top - bottom;
  const max = Math.max(1, ...points.map((p) => p.value ?? 0));
  const step = (width - padX * 2) / Math.max(points.length - 1, 1);
  const xy = points.map((p, i) => ({
    x: padX + i * step,
    y: p.value === null ? null : top + (1 - p.value / max) * plot,
  }));
  const known = xy.filter((p) => p.y !== null).map((p) => [p.x, p.y!] as [number, number]);
  const line = smoothPath(known);
  const gid = `area-${tone}`;
  return (
    <div>
      <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`} className="h-auto w-full">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={toneVar(tone)} stopOpacity="0.26" />
            <stop offset="1" stopColor={toneVar(tone)} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((f) => (
          <line
            key={f}
            x1={padX}
            x2={width - padX}
            y1={top + f * plot}
            y2={top + f * plot}
            stroke="var(--color-border-divider)"
            strokeDasharray={f === 1 ? undefined : '3 5'}
          />
        ))}
        {known.length > 1 ? (
          <>
            <path
              d={`${line} L${known[known.length - 1]![0]},${top + plot} L${known[0]![0]},${top + plot} Z`}
              fill={`url(#${gid})`}
            />
            <path
              d={line}
              fill="none"
              stroke={toneVar(tone)}
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          </>
        ) : null}
        {points.map((p, i) => {
          const { x, y } = xy[i]!;
          return (
            <g key={p.key}>
              {y === null ? (
                <text
                  x={x}
                  y={top + plot - 6}
                  textAnchor="middle"
                  fontSize="12"
                  fill="var(--color-text-subtle)"
                >
                  —
                </text>
              ) : (
                <>
                  <circle
                    cx={x}
                    cy={y}
                    r="4.5"
                    fill="var(--color-surface)"
                    stroke={toneVar(tone)}
                    strokeWidth="2.5"
                  />
                  <text
                    x={x}
                    y={y - 11}
                    textAnchor="middle"
                    fontSize="12.5"
                    fontWeight="600"
                    fill="var(--color-text)"
                  >
                    {p.value}
                  </text>
                </>
              )}
              <text
                x={x}
                y={height - 8}
                textAnchor="middle"
                fontSize="12"
                fill="var(--color-text-muted)"
              >
                {p.label}
              </text>
            </g>
          );
        })}
      </svg>
      <ol aria-label={label} className="sr-only">
        {points.map((p) => (
          <li key={p.key}>{p.value === null ? `${p.label}: ${emptyLabel}` : p.description}</li>
        ))}
      </ol>
    </div>
  );
}

/** One exact share as a ring with the number in the middle. The ring is decorative. */
export function RingGauge({
  value,
  total,
  tone = 'ops',
  size = 88,
  center,
  stroke = 9,
}: {
  value: number;
  total: number;
  tone?: VizTone | 'insight';
  size?: number;
  center: ReactNode;
  stroke?: number;
}) {
  const r = 50 - stroke / 2 - 1;
  const c = 2 * Math.PI * r;
  const share = total > 0 ? Math.min(value / total, 1) : 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg aria-hidden="true" viewBox="0 0 100 100" className="size-full -rotate-90">
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          stroke="var(--color-surface-sunken)"
          strokeWidth={stroke}
        />
        {share > 0 ? (
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke={toneVar(tone)}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${Math.max(share * c, 1)} ${c}`}
          />
        ) : null}
      </svg>
      <div className="absolute inset-0 flex items-center justify-center text-center">{center}</div>
    </div>
  );
}

/** Two periods side by side: one bar each on one scale with the value printed (not a trend). */
export function CompareBars({
  rows,
  tone = 'insight',
}: {
  rows: { key: string; label: string; value: number; text: string; current?: boolean }[];
  tone?: VizTone | 'insight';
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="flex flex-col gap-1.5">
      {rows.map((r) => (
        <li
          key={r.key}
          className="grid grid-cols-[minmax(3.5rem,auto)_1fr_auto] items-center gap-2 text-helper"
        >
          <span className="truncate text-text-muted">{r.label}</span>
          <span aria-hidden="true" className="h-2 rounded-full bg-surface-sunken">
            <span
              className="block h-full rounded-full"
              style={{
                width: `${Math.max(percent(r.value, max), r.value > 0 ? 4 : 0)}%`,
                background: r.current ? toneVar(tone) : 'var(--color-bar-neutral)',
                opacity: r.current ? 1 : 0.6,
              }}
            />
          </span>
          <span
            className={`tabular whitespace-nowrap ${r.current ? 'font-semibold text-text' : 'text-text-muted'}`}
          >
            {r.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Change against the previous period. `good` sets the colour; the text always states the change. */
export function DeltaPill({
  text,
  direction,
  good,
}: {
  text: string;
  direction: 'up' | 'down' | 'flat';
  good: boolean | null;
}) {
  const cls =
    good === null || direction === 'flat'
      ? 'bg-surface-subtle text-text-muted ring-border-control/25'
      : good
        ? 'bg-success-bg text-success ring-success-icon/25'
        : 'bg-danger-bg text-danger ring-danger/20';
  const arrow = direction === 'up' ? '↑' : direction === 'down' ? '↓' : '→';
  return (
    <span
      className={`tabular inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-helper font-semibold ring-1 ring-inset ${cls}`}
    >
      <span aria-hidden="true">{arrow}</span>
      {text}
    </span>
  );
}
