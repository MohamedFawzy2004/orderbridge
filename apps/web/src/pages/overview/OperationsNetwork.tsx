import '../../i18n/operations';
import { AlertTriangle, ArrowRight, Radio } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router';
import type { Shipment } from '@orderbridge/contracts';
import { StackedBar, Swatch, toneVar, type VizTone } from '../../components/viz';
import { t, type MessageKey } from '../../i18n';
import { BRANCH_STAGES, MAIN_STAGES, buildNetwork, type CarrierRow, type MapStage } from './model';

export const STAGE_LABEL: Record<MapStage, MessageKey> = {
  prep: 'ov.map.stage.prep',
  picked: 'ov.map.stage.picked',
  transit: 'ov.map.stage.transit',
  out: 'ov.map.stage.out',
  delivered: 'ov.map.stage.delivered',
  failed: 'ov.map.branch.failed',
  returning: 'ov.map.branch.returning',
  stopped: 'ov.map.branch.stopped',
};

export const STAGE_TONE: Record<MapStage, VizTone> = {
  prep: 'neutral',
  picked: 'action',
  transit: 'action',
  out: 'ops',
  delivered: 'success',
  failed: 'warning',
  returning: 'info',
  stopped: 'neutral',
};

/* Abstract network layout (viewBox 1000 × 440). Positions are a diagram, not geography. */
const W = 1000;
const H = 480;
const POS: Record<MapStage, [number, number]> = {
  prep: [80, 215],
  picked: [275, 105],
  transit: [480, 185],
  out: [690, 105],
  delivered: [905, 185],
  stopped: [380, 350],
  failed: [640, 335],
  returning: [880, 350],
};
/** Branch edges: where an off-path state leaves the delivery path. */
const BRANCHES: [MapStage, MapStage][] = [
  ['transit', 'stopped'],
  ['out', 'failed'],
  ['out', 'returning'],
];

function mainPath(): string {
  const pts = MAIN_STAGES.map((s) => POS[s]);
  let d = `M${pts[0]![0]},${pts[0]![1]}`;
  for (let i = 1; i < pts.length; i += 1) {
    const [x0, y0] = pts[i - 1]!;
    const [x1, y1] = pts[i]!;
    const mid = (x0 + x1) / 2;
    d += ` C${mid},${y0} ${mid},${y1} ${x1},${y1}`;
  }
  return d;
}

function branchPath(from: MapStage, to: MapStage): string {
  const [x0, y0] = POS[from];
  const [x1, y1] = POS[to];
  return `M${x0},${y0} C${x0},${(y0 + y1) / 2 + 30} ${x1},${(y0 + y1) / 2 - 10} ${x1},${y1}`;
}

const ALL_STAGES: MapStage[] = [...MAIN_STAGES, ...BRANCH_STAGES];

/**
 * Operations network (DESIGN_SYSTEM §10.3). An abstract delivery-flow diagram of the most recent
 * shipments, placed by their latest stored carrier status. There are no coordinates in the data, so
 * nothing here is a location or a live position; the canvas says "Not live tracking". Every node is
 * a button with its count in its name; the stage list under the map repeats every number as text.
 */
export function OperationsNetwork({
  shipments,
  hasMore,
  base,
}: {
  shipments: Shipment[];
  hasMore: boolean;
  base: string;
}) {
  const [carrier, setCarrier] = useState<string>('all');
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [active, setActive] = useState<MapStage | null>(null);
  const detailsId = useId();

  const carriers = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of shipments)
      counts.set(s.carrierDisplayName, (counts.get(s.carrierDisplayName) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [shipments]);

  const shown = useMemo(
    () =>
      shipments.filter(
        (s) =>
          (carrier === 'all' || s.carrierDisplayName === carrier) &&
          (!issuesOnly || s.openExceptionCount > 0),
      ),
    [shipments, carrier, issuesOnly],
  );
  const { rows, totals } = buildNetwork(shown, 4, t('ov.map.otherCarriers'));
  const max = Math.max(1, ...ALL_STAGES.map((s) => totals.cells[s].count));
  const focus = active ?? null;

  const chip = (pressed: boolean) =>
    `inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-label font-medium transition-colors duration-150 pointer-coarse:min-h-11 ${
      pressed
        ? 'border-nav bg-nav text-nav-strong'
        : 'border-border-control bg-surface text-text hover:bg-surface-subtle'
    }`;

  return (
    <div className="flex flex-col gap-4">
      <div
        role="group"
        aria-label={t('px.net.filters')}
        className="flex flex-wrap items-center gap-2"
      >
        <span className="text-label font-medium text-text-muted">{t('px.net.carrier')}</span>
        {['all', ...carriers].map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={carrier === name}
            onClick={() => setCarrier(name)}
            className={chip(carrier === name)}
          >
            {name === 'all' ? t('px.net.allCarriers') : <bdi>{name}</bdi>}
          </button>
        ))}
        <span aria-hidden="true" className="mx-1 hidden h-5 w-px bg-border-divider sm:block" />
        <button
          type="button"
          aria-pressed={issuesOnly}
          onClick={() => setIssuesOnly((v) => !v)}
          className={chip(issuesOnly)}
        >
          <AlertTriangle aria-hidden="true" className="size-3.5" />
          {t('px.net.issuesOnly')}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1fr)_15rem]">
        {/* Canvas (sm and up): dark control-tower surface, curved routes, nodes as buttons */}
        <div className="on-nav nav-surface relative hidden overflow-hidden rounded-panel ring-1 ring-nav-border sm:block">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-60 [background-image:radial-gradient(rgb(154_166_203/0.16)_1px,transparent_1px)] [background-size:22px_22px]"
          />
          <div className="relative flex items-center justify-between gap-3 px-4 pt-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-nav-raised px-2.5 py-1 text-helper font-semibold text-nav-strong ring-1 ring-inset ring-nav-border">
              <Radio aria-hidden="true" className="size-3.5 text-nav-line" />
              {t('px.net.notLive')}
            </span>
            <span className="tabular text-helper text-nav-muted">
              {t('px.net.shown', { shown: shown.length, total: shipments.length })}
            </span>
          </div>
          <div className="relative mx-auto w-full" style={{ aspectRatio: `${W} / ${H}` }}>
            <svg
              aria-hidden="true"
              viewBox={`0 0 ${W} ${H}`}
              className="absolute inset-0 size-full rtl:-scale-x-100"
            >
              <defs>
                <linearGradient id="ob-route" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0" stopColor="var(--color-bar-neutral)" />
                  <stop offset="0.35" stopColor="var(--color-bar-action)" />
                  <stop offset="0.75" stopColor="var(--color-bar-ops)" />
                  <stop offset="1" stopColor="var(--color-bar-success)" />
                </linearGradient>
              </defs>
              {BRANCHES.map(([from, to]) => (
                <path
                  key={`${from}-${to}`}
                  d={branchPath(from, to)}
                  fill="none"
                  stroke={toneVar(STAGE_TONE[to])}
                  strokeOpacity={focus === null || focus === to || focus === from ? 0.85 : 0.3}
                  strokeWidth="2.5"
                  strokeDasharray="6 7"
                  strokeLinecap="round"
                />
              ))}
              <path
                d={mainPath()}
                fill="none"
                stroke="var(--color-nav-raised)"
                strokeWidth="14"
                strokeLinecap="round"
              />
              <path
                d={mainPath()}
                fill="none"
                stroke="url(#ob-route)"
                strokeWidth="4"
                strokeLinecap="round"
              />
              <path
                d={mainPath()}
                fill="none"
                stroke="white"
                strokeOpacity="0.55"
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray="2 16"
                className="motion-safe:animate-[ob-flow_2.4s_linear_infinite]"
              />
            </svg>
            {ALL_STAGES.map((stage) => {
              const cell = totals.cells[stage];
              const size = 46 + 30 * Math.sqrt(cell.count / max);
              const [x, y] = POS[stage];
              const tone = STAGE_TONE[stage];
              const name = t(STAGE_LABEL[stage]);
              const pressed = focus === stage;
              return (
                <button
                  key={stage}
                  type="button"
                  aria-pressed={pressed}
                  aria-describedby={detailsId}
                  onClick={() => setActive(pressed ? null : stage)}
                  onMouseEnter={() => setActive(stage)}
                  onFocus={() => setActive(stage)}
                  className="group absolute flex w-28 flex-col items-center rounded-full"
                  // The circle's centre sits on the route point; the label hangs below it.
                  style={{
                    insetInlineStart: `${(x / W) * 100}%`,
                    top: `${(y / H) * 100}%`,
                    marginInlineStart: '-3.5rem',
                    marginTop: -size / 2,
                  }}
                >
                  <span
                    className={`relative flex items-center justify-center rounded-full bg-nav-raised font-semibold text-nav-strong transition-transform duration-200 group-hover:scale-105 ${
                      cell.count === 0 ? 'opacity-60' : ''
                    }`}
                    style={{
                      width: size,
                      height: size,
                      boxShadow: `inset 0 0 0 3px ${toneVar(tone)}, 0 0 0 ${pressed ? 7 : 5}px color-mix(in srgb, ${toneVar(tone)} ${pressed ? 32 : 18}%, transparent), 0 10px 24px -8px rgb(0 0 0 / 0.6)`,
                    }}
                  >
                    <span aria-hidden="true" className="tabular text-lg leading-none">
                      {cell.count}
                    </span>
                    {cell.withIssues > 0 ? (
                      <span
                        aria-hidden="true"
                        className="absolute -end-1 -top-1 flex size-5 items-center justify-center rounded-full bg-bar-warning text-[0.6875rem] font-bold text-nav ring-2 ring-nav"
                      >
                        {cell.withIssues}
                      </span>
                    ) : null}
                  </span>
                  <span
                    className={`mt-1.5 max-w-28 rounded-[6px] bg-nav/85 px-1.5 py-0.5 text-center text-helper leading-tight ${pressed ? 'font-semibold text-nav-strong' : 'text-nav-text'}`}
                  >
                    {name}
                  </span>
                  {/* The name comes from this content (stage, then the counts), not aria-label:
                      the visible "3 Picked up" would not appear in an aria-label in that order
                      (axe label-content-name-mismatch, WCAG 2.5.3). */}
                  <span className="sr-only">
                    {cell.count === 1
                      ? cell.withIssues > 0
                        ? t('px.net.nodeIssuesOne', { issues: cell.withIssues })
                        : t('px.net.nodeOne')
                      : cell.withIssues > 0
                        ? t('px.net.nodeIssues', { count: cell.count, issues: cell.withIssues })
                        : t('px.net.node', { count: cell.count })}
                  </span>
                </button>
              );
            })}
          </div>
          <ul
            aria-label={t('px.net.legend')}
            className="relative flex flex-wrap gap-x-4 gap-y-1 px-4 pb-3 text-helper text-nav-text"
          >
            <li className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="h-1 w-6 rounded-full bg-[linear-gradient(90deg,var(--color-bar-action),var(--color-bar-success))]"
              />
              {t('px.net.legend.main')}
            </li>
            <li className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="w-6 border-t-2 border-dashed border-bar-warning"
              />
              {t('px.net.legend.branch')}
            </li>
            <li className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="size-3 rounded-full bg-bar-warning ring-2 ring-nav"
              />
              {t('px.net.legend.issues')}
            </li>
            <li className="text-nav-muted">{t('px.net.legend.size')}</li>
          </ul>
        </div>

        <StageDetails id={detailsId} stage={focus} rows={rows} totals={totals} base={base} />
      </div>

      {/* Every stage as text (and the only form of the map on phones) */}
      <div>
        <h3 className="mb-2 text-label font-semibold text-text-muted">{t('px.net.breakdown')}</h3>
        {shown.length === 0 ? (
          <p className="text-text-muted">{t('px.net.empty')}</p>
        ) : (
          <StackedBar
            label={t('px.net.breakdown')}
            segments={ALL_STAGES.map((stage) => ({
              key: stage,
              label: t(STAGE_LABEL[stage]),
              value: totals.cells[stage].count,
              tone: STAGE_TONE[stage],
            }))}
          />
        )}
      </div>

      <details className="group rounded-panel border border-border-divider">
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-4 text-label font-semibold text-text">
          {t('px.net.matrix')}
          <ArrowRight
            aria-hidden="true"
            className="size-4 text-text-muted transition-transform duration-150 group-open:rotate-90 rtl:rotate-180"
          />
        </summary>
        <div className="border-t border-border-divider p-3">
          <CarrierMatrix rows={rows} totals={totals} />
        </div>
      </details>

      <p className="text-helper text-text-muted">
        {hasMore
          ? t('ov.map.sample', { count: shipments.length })
          : t('ov.map.sampleAll', { count: shipments.length })}{' '}
        {t('ov.map.legend')}
      </p>
    </div>
  );
}

function StageDetails({
  id,
  stage,
  rows,
  totals,
  base,
}: {
  id: string;
  stage: MapStage | null;
  rows: CarrierRow[];
  totals: CarrierRow;
  base: string;
}) {
  const cell = stage ? totals.cells[stage] : null;
  const share =
    stage && totals.total > 0 ? Math.round((totals.cells[stage].count / totals.total) * 100) : 0;
  return (
    <aside
      id={id}
      aria-live="polite"
      className="hidden flex-col gap-3 rounded-panel border border-border-divider bg-surface-subtle/60 p-4 sm:flex"
    >
      <h3 className="text-helper font-semibold uppercase tracking-[0.1em] text-text-muted">
        {t('px.net.details')}
      </h3>
      {stage && cell ? (
        <>
          <div className="flex items-center gap-2">
            <Swatch tone={STAGE_TONE[stage]} shape="dot" />
            <p className="font-semibold text-text">{t(STAGE_LABEL[stage])}</p>
          </div>
          <p className="tabular text-[2rem] font-semibold leading-none tracking-[-0.02em]">
            {cell.count}
          </p>
          <p className="text-helper text-text-muted">{t('px.net.share', { percent: share })}</p>
          {cell.withIssues > 0 ? (
            <p className="inline-flex items-center gap-1.5 text-label font-medium text-warning">
              <AlertTriangle aria-hidden="true" className="size-3.5 text-warning-icon" />
              {t('px.net.withIssues', { count: cell.withIssues })}
            </p>
          ) : null}
          <div>
            <h4 className="mb-1.5 text-helper font-semibold text-text-muted">
              {t('px.net.byCarrier')}
            </h4>
            <ul className="flex flex-col gap-1.5">
              {rows.map((row) => {
                const count = row.cells[stage].count;
                return (
                  <li key={row.key} className="grid grid-cols-[1fr_auto] gap-x-2 text-helper">
                    <bdi className="truncate text-text">{row.name}</bdi>
                    <span className="tabular font-semibold">{count}</span>
                    <span
                      aria-hidden="true"
                      className="col-span-2 h-1.5 rounded-full bg-surface-sunken"
                    >
                      <span
                        className="block h-full rounded-full"
                        style={{
                          width: `${cell.count > 0 ? (count / cell.count) * 100 : 0}%`,
                          background: toneVar(STAGE_TONE[stage]),
                        }}
                      />
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      ) : (
        <p className="text-helper text-text-muted">{t('px.net.pick')}</p>
      )}
      <Link
        to={`${base}/shipments`}
        className="mt-auto inline-flex min-h-9 items-center gap-1 text-label font-medium text-action underline-offset-2 hover:underline pointer-coarse:min-h-11"
      >
        {t('px.net.openList')}
        <ArrowRight aria-hidden="true" className="size-3.5 rtl:rotate-180" />
      </Link>
    </aside>
  );
}

/** Tint steps for the carrier × stage matrix (heat by share of the row). */
function heat(stage: MapStage, count: number, rowTotal: number): string {
  if (count === 0) return 'bg-surface text-text-subtle';
  const share = count / Math.max(rowTotal, 1);
  const family =
    stage === 'failed'
      ? 'warning'
      : stage === 'returning'
        ? 'info'
        : stage === 'stopped'
          ? 'neutral'
          : 'ops';
  const step = share >= 0.4 ? 3 : share >= 0.2 ? 2 : 1;
  const classes: Record<string, [string, string, string]> = {
    ops: [
      'bg-ops-bg',
      'bg-ops-bg ring-1 ring-inset ring-bar-ops/40',
      'bg-[color-mix(in_srgb,var(--color-bar-ops)_22%,white)]',
    ],
    warning: [
      'bg-warning-bg',
      'bg-warning-bg ring-1 ring-inset ring-bar-warning/40',
      'bg-[color-mix(in_srgb,var(--color-bar-warning)_22%,white)]',
    ],
    info: [
      'bg-info-bg',
      'bg-info-bg ring-1 ring-inset ring-bar-info/40',
      'bg-[color-mix(in_srgb,var(--color-bar-info)_20%,white)]',
    ],
    neutral: [
      'bg-surface-subtle',
      'bg-surface-subtle ring-1 ring-inset ring-bar-neutral/40',
      'bg-[color-mix(in_srgb,var(--color-bar-neutral)_24%,white)]',
    ],
  };
  return `${classes[family]![step - 1]} text-text font-semibold`;
}

export function CarrierMatrix({ rows, totals }: { rows: CarrierRow[]; totals: CarrierRow }) {
  const captionId = useId();
  return (
    <div
      role="region"
      aria-labelledby={captionId}
      tabIndex={0}
      className="relative overflow-x-auto"
    >
      <table className="w-full min-w-[600px] border-collapse text-label">
        <caption id={captionId} className="sr-only">
          {t('ov.map.sub')}
        </caption>
        <thead>
          <tr className="text-start text-text-muted">
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('ov.map.carrier')}
            </th>
            {ALL_STAGES.map((stage) => (
              <th
                key={stage}
                scope="col"
                className="px-1 py-2 text-center align-bottom text-helper font-medium leading-tight"
              >
                <span className="flex flex-col items-center gap-1">
                  <Swatch tone={STAGE_TONE[stage]} shape="dot" />
                  {t(stage === 'stopped' ? 'ov.map.branch.stoppedShort' : STAGE_LABEL[stage])}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...rows, totals].map((row) => {
            const isTotal = row.key === 'all';
            return (
              <tr
                key={row.key}
                className={`border-t border-border-divider ${isTotal ? 'bg-surface-subtle font-semibold' : ''}`}
              >
                <th scope="row" className="max-w-40 truncate px-3 py-2 text-start font-medium">
                  <bdi>{isTotal ? t('ov.map.allCarriers') : row.name}</bdi>
                </th>
                {ALL_STAGES.map((stage) => (
                  <td key={stage} className="p-1 text-center">
                    <span
                      className={`tabular flex min-h-8 items-center justify-center rounded-[6px] ${
                        isTotal
                          ? 'font-semibold text-text'
                          : heat(stage, row.cells[stage].count, row.total)
                      }`}
                    >
                      {row.cells[stage].count}
                    </span>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
