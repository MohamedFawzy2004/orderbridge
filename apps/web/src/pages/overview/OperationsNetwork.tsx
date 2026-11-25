import '../../i18n/operations';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import { StackedBar, Swatch, toneVar, type VizTone } from '../../components/viz';
import { t, type MessageKey } from '../../i18n';
import { BRANCH_STAGES, MAIN_STAGES, type CarrierRow, type MapStage } from './model';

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

/** §11: three meanings (on the path, delivered, off the path) plus gray, validated for CVD. */
export const STAGE_TONE: Record<MapStage, VizTone> = {
  prep: 'neutral',
  picked: 'action',
  transit: 'action',
  out: 'action',
  delivered: 'success',
  failed: 'warning',
  returning: 'warning',
  stopped: 'neutral',
};

/* Abstract network layout (viewBox 1000 × 480). Positions are a diagram, not geography. */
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
 * Delivery stages (DESIGN_SYSTEM §10.3, §11). An abstract diagram of where the counted shipments
 * stand: fixed stage slots along the delivery path, node size by count. Not a map and not live: the
 * deck around it says what is counted. Every node is a button whose name carries its numbers; the
 * stacked bar under it repeats every number as text and is the only form on phones.
 */
export function OperationsNetwork({
  rows,
  totals,
  base,
}: {
  rows: CarrierRow[];
  totals: CarrierRow;
  base: string;
}) {
  const [active, setActive] = useState<MapStage | null>(null);
  const detailsId = useId();
  const max = Math.max(1, ...ALL_STAGES.map((s) => totals.cells[s].count));
  const focus = active;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1fr)_15rem]">
        <div className="relative hidden sm:block">
          <div className="relative mx-auto w-full" style={{ aspectRatio: `${W} / ${H}` }}>
            <svg
              aria-hidden="true"
              viewBox={`0 0 ${W} ${H}`}
              className="absolute inset-0 size-full rtl:-scale-x-100"
            >
              {BRANCHES.map(([from, to]) => (
                <path
                  key={`${from}-${to}`}
                  d={branchPath(from, to)}
                  fill="none"
                  stroke={toneVar(STAGE_TONE[to])}
                  strokeOpacity={focus === null || focus === to || focus === from ? 0.9 : 0.35}
                  strokeWidth="2.5"
                  strokeDasharray="6 7"
                  strokeLinecap="round"
                />
              ))}
              <path
                d={mainPath()}
                fill="none"
                stroke="var(--color-surface-subtle)"
                strokeWidth="12"
                strokeLinecap="round"
              />
              <path
                d={mainPath()}
                fill="none"
                stroke="var(--color-bar-action)"
                strokeWidth="3"
                strokeLinecap="round"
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
                    className={`relative flex items-center justify-center rounded-full bg-surface-subtle font-semibold text-text ${
                      cell.count === 0 ? 'opacity-60' : ''
                    }`}
                    style={{
                      width: size,
                      height: size,
                      boxShadow: `inset 0 0 0 ${pressed ? 4 : 3}px ${toneVar(tone)}`,
                    }}
                  >
                    <span aria-hidden="true" className="tabular text-lg leading-none">
                      {cell.count}
                    </span>
                    {cell.withIssues > 0 ? (
                      <span
                        aria-hidden="true"
                        className="absolute -end-1 -top-1 flex size-5 items-center justify-center rounded-full bg-bar-warning text-[0.6875rem] font-bold text-surface ring-2 ring-surface"
                      >
                        {cell.withIssues}
                      </span>
                    ) : null}
                  </span>
                  <span
                    className={`mt-1.5 max-w-28 rounded-[6px] bg-surface/85 px-1.5 py-0.5 text-center text-helper leading-tight ${pressed ? 'font-semibold text-text' : 'text-text-muted'}`}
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
            className="flex flex-wrap gap-x-4 gap-y-1 pt-2 text-helper text-text-muted"
          >
            <li className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-1 w-6 rounded-full bg-bar-action" />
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
              <span aria-hidden="true" className="size-3 rounded-full bg-bar-warning" />
              {t('px.net.legend.issues')}
            </li>
            <li>{t('px.net.legend.size')}</li>
          </ul>
        </div>

        <StageDetails id={detailsId} stage={focus} rows={rows} totals={totals} base={base} />
      </div>

      <div>
        <h3 className="mb-2 text-label font-semibold text-text-muted">{t('px.net.breakdown')}</h3>
        {totals.total === 0 ? (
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
      className="hidden flex-col gap-3 rounded-control border border-border-divider bg-surface-subtle p-4 sm:flex"
    >
      <h3 className="text-helper font-semibold text-text-muted">{t('px.net.details')}</h3>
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
        className="mt-auto inline-flex min-h-9 items-center gap-1 text-label font-medium text-action-text underline-offset-2 hover:underline pointer-coarse:min-h-11"
      >
        {t('px.net.openList')}
        <ArrowRight aria-hidden="true" className="size-3.5 rtl:rotate-180" />
      </Link>
    </aside>
  );
}
