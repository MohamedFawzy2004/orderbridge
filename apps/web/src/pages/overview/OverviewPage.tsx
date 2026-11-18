import '../../i18n/operations';
import { useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, RefreshCw } from 'lucide-react';
import { useId, useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';
import {
  SHIPMENT_STATUSES,
  type ExceptionListItem,
  type ReturnView,
  type ShipmentStatus,
} from '@orderbridge/contracts';
import { ApiError } from '../../api/client';
import {
  BarList,
  ColumnChart,
  Donut,
  MetricTile,
  StackedBar,
  Swatch,
  type Segment,
  type VizTone,
} from '../../components/viz';
import { Button, PageHeader, Panel, SkeletonRows, StatusBadge } from '../../components/ui';
import { formatDateTime, formatRelative, t, zoneLabel, type MessageKey } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import {
  SEVERITY_MEANING,
  categoryLabel,
  priorityOf,
  severityLabel,
  typeLabel,
} from '../exceptions/api';
import { shipmentStatusLabel } from '../shipments/api';
import { useOpenIssues, useRecentOrders, useRecentShipments, useReturnCounts } from './api';
import { KpiPanel } from './KpiPanel';
import {
  BRANCH_STAGES,
  CATEGORY_ORDER,
  MAIN_STAGES,
  SEVERITY_ORDER,
  STAGE_OF,
  buildNetwork,
  countBy,
  deliveredPercent,
  ordersPerDay,
  summarizeSla,
  withinSlaPercent,
  type CarrierRow,
  type MapStage,
} from './model';

/**
 * SCR-04 Operations overview (DESIGN_SYSTEM §9.5). The pilot KPIs (KPI-01…08, FR-051) come first,
 * computed on the server (M7 D-1; Overview and Analytics merged, F-33). Below them, an operational
 * snapshot from the list endpoints; every module states what it counts and whether it is a sample.
 */
export function OverviewPage() {
  useTitle(t('ov.title'));
  const { id: workspaceId, timezone } = useWorkspace();
  const queryClient = useQueryClient();
  const issues = useOpenIssues(workspaceId);
  const shipments = useRecentShipments(workspaceId);
  const returns = useReturnCounts(workspaceId);
  const orders = useRecentOrders(workspaceId, timezone);
  const all = [issues, shipments, returns, orders] as const;
  const fetching = all.some((q) => q.isFetching);
  const updatedAt = Math.max(...all.map((q) => q.dataUpdatedAt));
  const base = `/w/${workspaceId}`;

  const refresh = () => {
    for (const key of ['exceptions', 'shipments', 'returns', 'orders']) {
      void queryClient.invalidateQueries({ queryKey: [key, workspaceId, 'overview'] });
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={t('ov.eyebrow')}
        title={t('ov.title')}
        description={
          <>
            <p>{t('ov.intro', { zone: zoneLabel(timezone) })}</p>
            {updatedAt > 0 ? (
              <p className="mt-0.5 text-helper text-text-subtle">
                {t('ov.asOf', {
                  time: formatDateTime(new Date(updatedAt).toISOString(), timezone),
                })}
              </p>
            ) : null}
          </>
        }
        actions={
          <Button
            variant="secondary"
            onClick={refresh}
            pending={fetching}
            pendingLabel={t('ov.refreshing')}
          >
            <RefreshCw aria-hidden="true" className="size-4" />
            {t('ov.refresh')}
          </Button>
        }
      />

      <KpiPanel workspaceId={workspaceId} timezone={timezone} />

      <section aria-label={t('ov.kpi.label')} className="mb-5">
        <h2 className="sr-only">{t('ov.kpi.label')}</h2>
        <KpiRow issues={issues} returns={returns} orders={orders} base={base} />
      </section>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-8">
          <OperationsMap query={shipments} base={base} />
        </div>
        <div className="flex min-w-0 flex-col gap-5 xl:col-span-4">
          <SlaPanel query={issues} base={base} />
          <UrgentQueue query={issues} base={base} timezone={timezone} />
        </div>
        <div className="min-w-0 lg:grid lg:grid-cols-3 lg:gap-5 xl:col-span-12">
          <div className="min-w-0">
            <ExceptionMix query={issues} />
          </div>
          <div className="mt-5 min-w-0 lg:mt-0">
            <CarrierPerformance query={shipments} />
          </div>
          <div className="mt-5 min-w-0 lg:mt-0">
            <ReturnsOverview query={returns} base={base} />
          </div>
        </div>
        <div className="min-w-0 xl:col-span-8">
          <OrderIntake query={orders} timezone={timezone} base={base} />
        </div>
        <div className="min-w-0 xl:col-span-4">
          <ShipmentStatusPanel query={shipments} />
        </div>
      </div>
      <p className="mt-6 flex items-start gap-2 text-helper text-text-muted">
        <Swatch tone="ops" shape="dot" />
        {t('ov.scopeNote')}
      </p>
    </>
  );
}

/* ---------- Module states ---------- */

/** Loading, refused-for-role and failed states for one card; the rest of the page keeps working. */
function ModuleBody<T>({
  query,
  rows = 4,
  children,
}: {
  query: UseQueryResult<T>;
  rows?: number;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <SkeletonRows rows={rows} />;
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 403) {
      return <p className="py-4 text-text-muted">{t('ov.unavailable')}</p>;
    }
    return (
      <div className="flex flex-col items-start gap-2 py-2">
        <p className="flex items-center gap-2 text-danger">
          <AlertTriangle aria-hidden="true" className="size-4" />
          {t('ov.failed')}
        </p>
        <Button variant="secondary" onClick={() => void query.refetch()}>
          {t('ov.retry')}
        </Button>
      </div>
    );
  }
  return <>{children(query.data)}</>;
}

function DrillLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="inline-flex min-h-9 items-center gap-1 rounded-control px-1 text-label font-medium text-action underline-offset-2 hover:underline pointer-coarse:min-h-11"
    >
      {children}
      <ArrowRight aria-hidden="true" className="size-3.5 rtl:rotate-180" />
    </Link>
  );
}

/* ---------- KPI row ---------- */

function KpiRow({
  issues,
  returns,
  orders,
  base,
}: {
  issues: ReturnType<typeof useOpenIssues>;
  returns: ReturnType<typeof useReturnCounts>;
  orders: ReturnType<typeof useRecentOrders>;
  base: string;
}) {
  const value = (query: UseQueryResult<unknown>, read: () => number): ReactNode => {
    if (query.isPending) return <span className="skeleton inline-block h-7 w-12 align-middle" />;
    if (query.isError) return '—';
    return read();
  };
  const counts = issues.data?.counts;
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      <MetricTile
        label={t('ov.kpi.openIssues')}
        definition={t('ov.kpi.openIssues.def')}
        tone="action"
        value={value(issues, () => counts?.all ?? 0)}
        href={`${base}/action-center?view=all`}
      />
      <MetricTile
        label={t('ov.kpi.breached')}
        definition={t('ov.kpi.breached.def')}
        tone="danger"
        value={value(issues, () => counts?.breached ?? 0)}
        href={`${base}/action-center?view=breached`}
      />
      <MetricTile
        label={t('ov.kpi.unassigned')}
        definition={t('ov.kpi.unassigned.def')}
        tone="warning"
        value={value(issues, () => counts?.unassigned ?? 0)}
        href={`${base}/action-center?view=unassigned`}
      />
      <MetricTile
        label={t('ov.kpi.returns')}
        definition={t('ov.kpi.returns.def')}
        tone="info"
        value={value(returns, () => returns.data?.counts.needs_review ?? 0)}
        href={`${base}/returns?view=needs_review`}
      />
      <MetricTile
        label={t('ov.kpi.orders')}
        definition={t('ov.kpi.orders.def')}
        tone="ops"
        value={value(orders, () => orders.data?.totalCount ?? 0)}
        href={`${base}/orders`}
      />
    </div>
  );
}

/* ---------- SLA compliance ---------- */

function SlaPanel({ query, base }: { query: ReturnType<typeof useOpenIssues>; base: string }) {
  const titleId = useId();
  return (
    <Panel title={t('ov.sla.title')} titleId={titleId} subtitle={t('ov.sla.sub')}>
      <ModuleBody query={query}>
        {(data) => {
          const summary = summarizeSla(data.counts, data.data, !data.page.hasMore);
          if (summary.total === 0)
            return <p className="py-4 text-text-muted">{t('ov.sla.none')}</p>;
          const share = withinSlaPercent(summary.total, summary.breached);
          const segments: Segment[] = summary.exact
            ? [
                {
                  key: 'breached',
                  label: t('ov.sla.breached'),
                  value: summary.breached,
                  tone: 'danger',
                  href: `${base}/action-center?view=breached`,
                },
                {
                  key: 'soon',
                  label: t('ov.sla.dueSoon'),
                  value: summary.dueSoon,
                  tone: 'warning',
                },
                { key: 'ok', label: t('ov.sla.onTrack'), value: summary.onTrack, tone: 'ops' },
              ]
            : [
                {
                  key: 'breached',
                  label: t('ov.sla.breached'),
                  value: summary.breached,
                  tone: 'danger',
                  href: `${base}/action-center?view=breached`,
                },
                {
                  key: 'ok',
                  label: t('ov.sla.onTrack'),
                  value: summary.notBreached,
                  tone: 'ops',
                },
              ];
          return (
            <div className="flex flex-col gap-4">
              <div>
                <p className="tabular text-[2rem] font-semibold leading-none tracking-tight">
                  {share ?? '—'}
                  <span className="text-xl text-text-muted">%</span>
                </p>
                <p className="mt-1 text-label text-text-muted">
                  {t('ov.sla.share', { percent: share ?? 0 })}
                </p>
              </div>
              <StackedBar segments={segments} label={t('ov.sla.sub')} />
              {!summary.exact ? (
                <p className="text-helper text-text-muted">
                  {t('ov.sla.sample', { count: summary.sampleSize })}{' '}
                  {summary.dueSoonAtLeast > 0
                    ? `${t('ov.sla.dueSoon')}: ≥ ${summary.dueSoonAtLeast}.`
                    : null}
                </p>
              ) : null}
            </div>
          );
        }}
      </ModuleBody>
    </Panel>
  );
}

/* ---------- Operations map ---------- */

const STAGE_LABEL: Record<MapStage, MessageKey> = {
  prep: 'ov.map.stage.prep',
  picked: 'ov.map.stage.picked',
  transit: 'ov.map.stage.transit',
  out: 'ov.map.stage.out',
  delivered: 'ov.map.stage.delivered',
  failed: 'ov.map.branch.failed',
  returning: 'ov.map.branch.returning',
  stopped: 'ov.map.branch.stopped',
};

const STAGE_TONE: Record<MapStage, VizTone> = {
  prep: 'neutral',
  picked: 'action',
  transit: 'action',
  out: 'ops',
  delivered: 'success',
  failed: 'warning',
  returning: 'info',
  stopped: 'neutral',
};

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

function OperationsMap({
  query,
  base,
}: {
  query: ReturnType<typeof useRecentShipments>;
  base: string;
}) {
  const titleId = useId();
  return (
    <Panel
      title={t('ov.map.title')}
      titleId={titleId}
      subtitle={t('ov.map.sub')}
      actions={<DrillLink to={`${base}/shipments`}>{t('nav.shipments')}</DrillLink>}
    >
      <ModuleBody query={query} rows={6}>
        {(data) => {
          if (data.data.length === 0)
            return <p className="py-4 text-text-muted">{t('ov.map.none')}</p>;
          const { rows, totals } = buildNetwork(data.data, 4, t('ov.map.otherCarriers'));
          return (
            <div className="flex flex-col gap-5">
              <NetworkRoute totals={totals} />
              <CarrierMatrix rows={rows} totals={totals} />
              <p className="text-helper text-text-muted">
                {data.page.hasMore
                  ? t('ov.map.sample', { count: data.data.length })
                  : t('ov.map.sampleAll', { count: data.data.length })}{' '}
                {t('ov.map.legend')}
              </p>
            </div>
          );
        }}
      </ModuleBody>
    </Panel>
  );
}

/** The delivery path as a route: five stations on a line, three branches off it. */
function NetworkRoute({ totals }: { totals: CarrierRow }) {
  const station = (stage: MapStage, branch = false) => {
    const cell = totals.cells[stage];
    const tone = STAGE_TONE[stage];
    return (
      <li key={stage} className="relative z-10 flex min-w-0 flex-col items-center text-center">
        <span
          className={`flex size-14 items-center justify-center rounded-full border-2 bg-surface shadow-panel ${
            cell.count > 0 ? '' : 'opacity-70'
          } ${branch ? 'border-dashed' : ''}`}
          style={{ borderColor: `var(--color-bar-${tone})` }}
        >
          <span className="tabular text-lg font-semibold text-text">{cell.count}</span>
        </span>
        <span className="mt-1.5 text-label font-medium text-text">{t(STAGE_LABEL[stage])}</span>
        {cell.withIssues > 0 ? (
          <span className="mt-0.5 inline-flex items-center gap-1 text-helper text-warning">
            <AlertTriangle aria-hidden="true" className="size-3 text-warning-icon" />
            {t('ov.map.withIssues', { count: cell.withIssues })}
          </span>
        ) : null}
      </li>
    );
  };
  return (
    <div className="rounded-panel border border-border-divider bg-[linear-gradient(180deg,var(--color-surface-subtle),var(--color-surface))] p-4">
      <div className="relative">
        {/* the route line behind the stations (decorative) */}
        <span
          aria-hidden="true"
          className="absolute inset-x-[10%] top-7 hidden h-[3px] rounded-full bg-[linear-gradient(90deg,var(--color-bar-neutral),var(--color-bar-action)_35%,var(--color-bar-ops)_75%,var(--color-bar-success))] sm:block"
        />
        <ol
          aria-label={t('ov.map.sub')}
          className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-5"
        >
          {MAIN_STAGES.map((stage) => station(stage))}
        </ol>
      </div>
      <div className="relative mt-5 border-t border-dashed border-border-control pt-4">
        <ol aria-label={t('oj.offPath')} className="grid grid-cols-3 gap-3 sm:ms-[20%] sm:w-[80%]">
          {BRANCH_STAGES.map((stage) => station(stage, true))}
        </ol>
      </div>
    </div>
  );
}

function CarrierMatrix({ rows, totals }: { rows: CarrierRow[]; totals: CarrierRow }) {
  const captionId = useId();
  const stages: MapStage[] = [...MAIN_STAGES, ...BRANCH_STAGES];
  return (
    <div
      role="region"
      aria-labelledby={captionId}
      tabIndex={0}
      className="relative overflow-x-auto rounded-panel border border-border-divider"
    >
      <table className="w-full min-w-[600px] border-collapse text-label">
        <caption id={captionId} className="sr-only">
          {t('ov.map.sub')}
        </caption>
        <thead>
          <tr className="bg-surface-subtle text-start text-text-muted">
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('ov.map.carrier')}
            </th>
            {stages.map((stage) => (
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
                {stages.map((stage) => {
                  const cell = row.cells[stage];
                  return (
                    <td key={stage} className="p-1 text-center">
                      <span
                        className={`tabular flex min-h-8 items-center justify-center rounded-[6px] ${
                          isTotal ? 'font-semibold text-text' : heat(stage, cell.count, row.total)
                        }`}
                      >
                        {cell.count}
                      </span>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- Exception mix ---------- */

const SEVERITY_TONE: Record<string, VizTone> = {
  S1: 'danger',
  S2: 'warning',
  S3: 'info',
  S4: 'neutral',
};
const CATEGORY_TONE: Record<string, VizTone> = {
  LOGISTICS: 'action',
  DATA: 'neutral',
  COMMERCIAL: 'info',
  RETURNS: 'ops',
  COD: 'warning',
  INTEGRATION: 'success',
};

function ExceptionMix({ query }: { query: ReturnType<typeof useOpenIssues> }) {
  const titleId = useId();
  return (
    <Panel title={t('ov.exc.title')} titleId={titleId} subtitle={t('ov.exc.sub')}>
      <ModuleBody query={query}>
        {(data) => {
          if (data.data.length === 0)
            return <p className="py-4 text-text-muted">{t('ov.sla.none')}</p>;
          const byCategory = countBy(data.data, (i) => i.category, CATEGORY_ORDER).filter(
            (c) => c.value > 0,
          );
          const bySeverity = countBy(data.data, (i) => i.severity, SEVERITY_ORDER);
          return (
            <div className="flex flex-col gap-5">
              <div>
                <h3 className="mb-2 text-label font-semibold text-text-muted">
                  {t('ov.exc.byCategory')}
                </h3>
                <Donut
                  label={t('ov.exc.byCategory')}
                  centerValue={data.data.length}
                  centerLabel={t('ov.kpi.openIssues')}
                  segments={byCategory.map((c) => ({
                    key: c.key,
                    label: categoryLabel(c.key),
                    value: c.value,
                    tone: CATEGORY_TONE[c.key] ?? 'neutral',
                  }))}
                />
              </div>
              <div>
                <h3 className="mb-2 text-label font-semibold text-text-muted">
                  {t('ov.exc.bySeverity')}
                </h3>
                <BarList
                  label={t('ov.exc.bySeverity')}
                  rows={bySeverity.map((s) => ({
                    key: s.key,
                    label: severityLabel(s.key),
                    value: s.value,
                    tone: SEVERITY_TONE[s.key] ?? 'neutral',
                  }))}
                />
              </div>
              {data.page.hasMore ? (
                <p className="text-helper text-text-muted">
                  {t('ov.exc.sample', { count: data.data.length })}
                </p>
              ) : null}
            </div>
          );
        }}
      </ModuleBody>
    </Panel>
  );
}

/* ---------- Carrier performance ---------- */

function CarrierPerformance({ query }: { query: ReturnType<typeof useRecentShipments> }) {
  const titleId = useId();
  return (
    <Panel title={t('ov.carrier.title')} titleId={titleId} subtitle={t('ov.carrier.sub')}>
      <ModuleBody query={query}>
        {(data) => {
          if (data.data.length === 0)
            return <p className="py-4 text-text-muted">{t('ov.map.none')}</p>;
          const { rows } = buildNetwork(data.data, 4, t('ov.map.otherCarriers'));
          return (
            <div className="flex flex-col gap-4">
              <ul className="flex flex-col gap-4">
                {rows.map((row) => {
                  const pct = deliveredPercent(row);
                  const moving =
                    row.cells.prep.count +
                    row.cells.picked.count +
                    row.cells.transit.count +
                    row.cells.out.count;
                  return (
                    <li key={row.key} className="flex flex-col gap-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-semibold">
                          <bdi>{row.name}</bdi>
                        </span>
                        <span className="tabular text-label text-text-muted">
                          {t('ov.carrier.deliveredShare', { percent: pct ?? 0 })}
                        </span>
                      </div>
                      <StackedBar
                        size="sm"
                        legend={false}
                        label={row.name}
                        segments={[
                          {
                            key: 'd',
                            label: t('ov.carrier.delivered'),
                            value: row.cells.delivered.count,
                            tone: 'success',
                          },
                          {
                            key: 'm',
                            label: t('ov.map.stage.transit'),
                            value: moving,
                            tone: 'action',
                          },
                          {
                            key: 'f',
                            label: t('ov.carrier.failed'),
                            value: row.cells.failed.count,
                            tone: 'warning',
                          },
                          {
                            key: 'r',
                            label: t('ov.map.branch.returning'),
                            value: row.cells.returning.count,
                            tone: 'info',
                          },
                          {
                            key: 's',
                            label: t('ov.map.branch.stopped'),
                            value: row.cells.stopped.count,
                            tone: 'neutral',
                          },
                        ]}
                      />
                      <dl className="tabular grid grid-cols-4 gap-2 text-helper text-text-muted">
                        <div>
                          <dt>{t('ov.carrier.shipments')}</dt>
                          <dd className="font-semibold text-text">{row.total}</dd>
                        </div>
                        <div>
                          <dt>{t('ov.carrier.delivered')}</dt>
                          <dd className="font-semibold text-text">{row.cells.delivered.count}</dd>
                        </div>
                        <div>
                          <dt>{t('ov.carrier.failed')}</dt>
                          <dd className="font-semibold text-text">{row.cells.failed.count}</dd>
                        </div>
                        <div>
                          <dt>{t('ov.carrier.issues')}</dt>
                          <dd className="font-semibold text-text">{row.openIssues}</dd>
                        </div>
                      </dl>
                    </li>
                  );
                })}
              </ul>
              <p className="text-helper text-text-muted">{t('ov.carrier.note')}</p>
            </div>
          );
        }}
      </ModuleBody>
    </Panel>
  );
}

/* ---------- Most urgent ---------- */

function UrgentQueue({
  query,
  base,
  timezone,
}: {
  query: ReturnType<typeof useOpenIssues>;
  base: string;
  timezone: string;
}) {
  const titleId = useId();
  return (
    <Panel
      title={t('ov.queue.title')}
      titleId={titleId}
      subtitle={t('ov.queue.sub')}
      actions={<DrillLink to={`${base}/action-center`}>{t('nav.actionCenter')}</DrillLink>}
    >
      <ModuleBody query={query}>
        {(data) =>
          data.data.length === 0 ? (
            <p className="py-4 text-text-muted">{t('ov.queue.none')}</p>
          ) : (
            <ol className="flex flex-col divide-y divide-border-divider">
              {data.data.slice(0, 5).map((item) => (
                <UrgentItem key={item.id} item={item} base={base} timezone={timezone} />
              ))}
            </ol>
          )
        }
      </ModuleBody>
    </Panel>
  );
}

function UrgentItem({
  item,
  base,
  timezone,
}: {
  item: ExceptionListItem;
  base: string;
  timezone: string;
}) {
  const priority = priorityOf(item);
  const entity = item.order
    ? `#${item.order.orderNumber}`
    : item.shipment
      ? item.shipment.trackingNumber
      : item.return
        ? `RT-${item.return.returnNumber}`
        : null;
  return (
    <li className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
      <Link
        to={`${base}/action-center/${item.id}`}
        className="font-medium text-text underline-offset-2 hover:text-action hover:underline"
      >
        <bdi>{item.title}</bdi>
      </Link>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-helper text-text-muted">
        <StatusBadge meaning={priority.meaning} label={priority.label} />
        <StatusBadge
          meaning={SEVERITY_MEANING[item.severity]}
          label={severityLabel(item.severity)}
        />
        <span>{typeLabel(item.type)}</span>
        {entity ? <bdi className="font-mono">{entity}</bdi> : null}
        <time dateTime={item.slaDueAt} title={formatDateTime(item.slaDueAt, timezone)}>
          {formatRelative(item.slaDueAt)}
        </time>
      </p>
    </li>
  );
}

/* ---------- Order intake ---------- */

function OrderIntake({
  query,
  timezone,
  base,
}: {
  query: ReturnType<typeof useRecentOrders>;
  timezone: string;
  base: string;
}) {
  const titleId = useId();
  const dayLabel = useMemo(
    () => new Intl.DateTimeFormat('en', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }),
    [],
  );
  return (
    <Panel
      title={t('ov.orders.title')}
      titleId={titleId}
      subtitle={`${t('ov.orders.sub')} · ${zoneLabel(timezone)}`}
      actions={<DrillLink to={`${base}/orders`}>{t('nav.orders')}</DrillLink>}
    >
      <ModuleBody query={query}>
        {(data) => {
          const buckets = ordersPerDay(data.orders, new Date(), timezone, data.complete);
          return (
            <div className="flex flex-col gap-3">
              <p className="tabular flex items-baseline gap-2 text-label text-text-muted">
                <span className="text-xl font-semibold text-text">{data.totalCount}</span>
                {t('ov.orders.totalLabel')}
              </p>
              <ColumnChart
                label={t('ov.orders.sub')}
                emptyLabel={t('ov.unavailable')}
                points={buckets.map((b) => {
                  const [y, m, d] = b.key.split('-').map(Number) as [number, number, number];
                  const label = dayLabel.format(new Date(Date.UTC(y, m - 1, d)));
                  return {
                    key: b.key,
                    label,
                    value: b.value,
                    description: t('ov.orders.dayValue', { day: label, count: b.value ?? 0 }),
                  };
                })}
              />
              {!data.complete ? (
                <p className="text-helper text-text-muted">
                  {t('ov.orders.partial', { count: data.orders.length })}
                </p>
              ) : null}
            </div>
          );
        }}
      </ModuleBody>
    </Panel>
  );
}

/* ---------- Shipment status distribution ---------- */

const SHIPMENT_TONE: Record<ShipmentStatus, VizTone> = {
  CREATED: 'neutral',
  READY_FOR_PICKUP: 'neutral',
  PICKED_UP: 'action',
  IN_TRANSIT: 'action',
  OUT_FOR_DELIVERY: 'ops',
  DELIVERY_FAILED: 'warning',
  DELIVERED: 'success',
  RETURN_INITIATED: 'info',
  RETURN_IN_TRANSIT: 'info',
  RETURNED: 'info',
  LOST: 'danger',
  CANCELLED: 'neutral',
  UNKNOWN: 'neutral',
};

function ShipmentStatusPanel({ query }: { query: ReturnType<typeof useRecentShipments> }) {
  const titleId = useId();
  return (
    <Panel title={t('ov.ship.title')} titleId={titleId} subtitle={t('ov.ship.sub')}>
      <ModuleBody query={query}>
        {(data) => {
          if (data.data.length === 0)
            return <p className="py-4 text-text-muted">{t('ov.map.none')}</p>;
          const rows = countBy(data.data, (s) => s.status, SHIPMENT_STATUSES).filter(
            (r) => r.value > 0,
          );
          return (
            <BarList
              label={t('ov.ship.sub')}
              rows={rows.map((r) => ({
                key: r.key,
                label: shipmentStatusLabel(r.key),
                value: r.value,
                tone: SHIPMENT_TONE[r.key] ?? STAGE_TONE[STAGE_OF[r.key]],
              }))}
            />
          );
        }}
      </ModuleBody>
    </Panel>
  );
}

/* ---------- Returns ---------- */

const RETURN_VIEW_TONE: Record<Exclude<ReturnView, 'all'>, VizTone> = {
  needs_review: 'warning',
  in_progress: 'info',
  received: 'action',
  resolution: 'ops',
  closed: 'neutral',
};

function ReturnsOverview({
  query,
  base,
}: {
  query: ReturnType<typeof useReturnCounts>;
  base: string;
}) {
  const titleId = useId();
  return (
    <Panel
      title={t('ov.ret.title')}
      titleId={titleId}
      subtitle={t('ov.ret.sub')}
      actions={<DrillLink to={`${base}/returns`}>{t('nav.returns')}</DrillLink>}
    >
      <ModuleBody query={query}>
        {(data) => {
          const views = Object.keys(RETURN_VIEW_TONE) as Exclude<ReturnView, 'all'>[];
          const segments: Segment[] = views.map((view) => ({
            key: view,
            label: t(`ret.tab.${view}` as MessageKey),
            value: data.counts[view] ?? 0,
            tone: RETURN_VIEW_TONE[view],
            href: `${base}/returns?view=${view}`,
          }));
          return (
            <Donut
              size={112}
              label={t('ov.ret.sub')}
              centerValue={data.counts.all ?? 0}
              centerLabel={t('nav.returns')}
              segments={segments}
            />
          );
        }}
      </ModuleBody>
    </Panel>
  );
}
