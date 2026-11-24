import '../../i18n/operations';
import { useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useId, useMemo, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  SHIPMENT_STATUSES,
  type CodMatchingStatus,
  type CodStatement,
  type ExceptionListItem,
  type ReturnView,
  type ShipmentStatus,
} from '@orderbridge/contracts';
import {
  AreaTrend,
  BarList,
  CompareBars,
  Donut,
  RingGauge,
  Sparkline,
  StackedBar,
  Swatch,
  type Segment,
  type VizTone,
} from '../../components/viz';
import { Button, Panel, SkeletonRows, StatusBadge } from '../../components/ui';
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
import { matchingLabel } from '../cod/api';
import { formatMoney } from '../orders/money';
import { useOpenIssues, useRecentOrders, useRecentStatements, useReturnCounts } from './api';
import {
  WINDOW_DAYS,
  useShipmentGeography,
  useShipmentTransitions,
  type WindowDays,
} from './aggregates';
import { CarrierHeatmap } from './CarrierHeatmap';
import { Deck } from './Deck';
import { KpiPanel } from './KpiPanel';
import { DrillLink, ModuleBody } from './parts';
import { percentText, usePilotKpis } from './kpis';
import {
  CATEGORY_ORDER,
  SEVERITY_ORDER,
  countBy,
  ordersPerDay,
  summarizeSla,
  withinSlaPercent,
} from './model';
import { StatusFlow } from './StatusFlow';

const isWindow = (value: string | null): value is WindowDays =>
  (WINDOW_DAYS as readonly (string | null)[]).includes(value);

/**
 * SCR-04 Operations Control Tower (DESIGN_SYSTEM §10–11). Three levels: the pilot KPIs computed on
 * the server; the deck (shipments across Egypt) beside what needs attention now; then performance.
 * The shipment window (7/30/90 days, kept in the URL) applies to the deck, the status flow, the
 * carrier heatmap and the shipment-status bars, which all read server aggregates. Every module says
 * what it counts and whether it is a sample; a module the role cannot read says so, and nothing is
 * drawn as a trend unless per-period values exist.
 */
export function OverviewPage() {
  useTitle(t('ov.title'));
  const { id: workspaceId, timezone, role, membership } = useWorkspace();
  const name = membership.workspaceName;
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const requested = params.get('window');
  const days: WindowDays = isWindow(requested) ? requested : '30';
  const setDays = (next: WindowDays) =>
    setParams(
      (current) => {
        const out = new URLSearchParams(current);
        if (next === '30') out.delete('window');
        else out.set('window', next);
        return out;
      },
      { replace: true },
    );
  const issues = useOpenIssues(workspaceId);
  const geography = useShipmentGeography(workspaceId, days);
  const transitions = useShipmentTransitions(workspaceId, days);
  const returns = useReturnCounts(workspaceId);
  const orders = useRecentOrders(workspaceId, timezone);
  const codRole = role === 'OWNER' || role === 'FINANCE';
  const statements = useRecentStatements(workspaceId, codRole);
  const all = [issues, geography, transitions, returns, orders] as const;
  const fetching = all.some((q) => q.isFetching);
  const updatedAt = Math.max(...all.map((q) => q.dataUpdatedAt));
  const base = `/w/${workspaceId}`;

  const refresh = () => {
    for (const key of ['exceptions', 'shipments', 'returns', 'orders', 'cod', 'kpis']) {
      void queryClient.invalidateQueries({ queryKey: [key, workspaceId] });
    }
  };

  return (
    <>
      <header className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-[1.5rem] leading-8 font-semibold tracking-[-0.02em] text-text">
            {t('ov.title')}
          </h1>
          <p className="mt-0.5 max-w-2xl text-sm text-text-muted">
            {t('ov.intro', { zone: zoneLabel(timezone) })}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-helper text-text-subtle">
            {name ? (
              <span>
                <span className="sr-only">{t('px.ov.workspace')}: </span>
                <bdi className="font-medium text-text-muted">{name}</bdi>
              </span>
            ) : null}
            {updatedAt > 0 ? (
              <span>
                {t('ov.asOf', {
                  time: formatDateTime(new Date(updatedAt).toISOString(), timezone),
                })}
              </span>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <WindowPicker value={days} onChange={setDays} />
          <Button
            variant="secondary"
            onClick={refresh}
            pending={fetching}
            pendingLabel={t('ov.refreshing')}
          >
            <RefreshCw aria-hidden="true" className="size-4" />
            {t('ov.refresh')}
          </Button>
        </div>
      </header>

      <KpiPanel workspaceId={workspaceId} timezone={timezone} />

      <div className="@container">
        <div className="grid grid-cols-1 gap-5 @min-[59rem]:grid-cols-12">
          <div className="min-w-0 @min-[59rem]:col-span-8">
            <Deck query={geography} days={days} base={base} />
          </div>
          <div className="flex min-w-0 flex-col gap-5 @min-[59rem]:col-span-4">
            <Highlights
              issues={issues}
              returns={returns}
              orders={orders}
              base={base}
              timezone={timezone}
            />
            <UrgentQueue query={issues} base={base} timezone={timezone} />
          </div>
        </div>
      </div>

      <section aria-labelledby="ob-intel" className="mt-8">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
          <h2 id="ob-intel" className="text-[1.25rem] leading-7 font-semibold tracking-[-0.015em]">
            {t('px.intel.title')}
          </h2>
          <p className="max-w-xl text-helper text-text-muted">{t('px.intel.sub')}</p>
        </div>
        <div className="@container">
          <div className="grid grid-cols-1 gap-5 @min-[59rem]:grid-cols-12">
            <div className="min-w-0 @min-[59rem]:col-span-8">
              <StatusFlow query={transitions} days={days} />
            </div>
            <div className="min-w-0 @min-[59rem]:col-span-4">
              <SlaPerformance issues={issues} workspaceId={workspaceId} base={base} />
            </div>
            <div className="min-w-0 @min-[59rem]:col-span-8">
              <CarrierHeatmap query={geography} days={days} />
            </div>
            <div className="min-w-0 @min-[59rem]:col-span-4">
              <ExceptionMix query={issues} />
            </div>
            <div className="min-w-0 @min-[59rem]:col-span-8">
              <HealthPanel
                orders={orders}
                geography={geography}
                days={days}
                timezone={timezone}
                base={base}
              />
            </div>
            <div className="min-w-0 @min-[59rem]:col-span-4">
              <ReturnsOverview query={returns} base={base} />
            </div>
            <div className="min-w-0 @min-[59rem]:col-span-8">
              <RecentIssues query={issues} base={base} timezone={timezone} />
            </div>
            <div className="min-w-0 @min-[59rem]:col-span-4">
              <CodInsights query={statements} enabled={codRole} base={base} />
            </div>
          </div>
        </div>
      </section>
      <p className="mt-6 flex items-start gap-2 text-helper text-text-muted">
        <Swatch tone="ops" shape="dot" />
        {t('ov.scopeNote')}
      </p>
    </>
  );
}

/* ---------- Shipment window ---------- */

/** One window for every shipment aggregate on the page; the server only accepts 7, 30 or 90. */
function WindowPicker({
  value,
  onChange,
}: {
  value: WindowDays;
  onChange: (days: WindowDays) => void;
}) {
  const labelId = useId();
  return (
    <div className="flex items-center gap-2">
      <span id={labelId} className="text-label text-text-muted">
        {t('sg.window')}
      </span>
      <div
        role="group"
        aria-labelledby={labelId}
        className="inline-flex rounded-control border border-border-control bg-surface p-0.5"
      >
        {WINDOW_DAYS.map((d) => (
          <button
            key={d}
            type="button"
            aria-pressed={value === d}
            onClick={() => onChange(d)}
            className={`min-h-9 rounded-[6px] px-3 text-label font-medium pointer-coarse:min-h-11 ${
              value === d ? 'bg-action text-white' : 'text-text-muted hover:text-text'
            }`}
          >
            {t(`sg.window.${d}`)}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------- Highlights (exact counts) ---------- */

function Highlights({
  issues,
  returns,
  orders,
  base,
  timezone,
}: {
  issues: ReturnType<typeof useOpenIssues>;
  returns: ReturnType<typeof useReturnCounts>;
  orders: ReturnType<typeof useRecentOrders>;
  base: string;
  timezone: string;
}) {
  const titleId = useId();
  const value = (query: UseQueryResult<unknown>, read: () => number): ReactNode => {
    if (query.isPending) return <span className="skeleton inline-block h-6 w-10 align-middle" />;
    if (query.isError) return '—';
    return read();
  };
  const counts = issues.data?.counts;
  const summary = issues.data
    ? summarizeSla(issues.data.counts, issues.data.data, !issues.data.page.hasMore)
    : null;
  const share = summary ? withinSlaPercent(summary.total, summary.breached) : null;
  const days = orders.data
    ? ordersPerDay(orders.data.orders, new Date(), timezone, orders.data.complete)
    : [];
  const items: {
    key: string;
    label: MessageKey;
    def: MessageKey;
    tone: VizTone;
    href: string;
    value: ReactNode;
    extra?: ReactNode;
  }[] = [
    {
      key: 'open',
      label: 'ov.kpi.openIssues',
      def: 'ov.kpi.openIssues.def',
      tone: 'action',
      href: `${base}/action-center?view=all`,
      value: value(issues, () => counts?.all ?? 0),
    },
    {
      key: 'breached',
      label: 'ov.kpi.breached',
      def: 'ov.kpi.breached.def',
      tone: 'danger',
      href: `${base}/action-center?view=breached`,
      value: value(issues, () => counts?.breached ?? 0),
    },
    {
      key: 'owner',
      label: 'ov.kpi.unassigned',
      def: 'ov.kpi.unassigned.def',
      tone: 'warning',
      href: `${base}/action-center?view=unassigned`,
      value: value(issues, () => counts?.unassigned ?? 0),
    },
    {
      key: 'returns',
      label: 'ov.kpi.returns',
      def: 'ov.kpi.returns.def',
      tone: 'info',
      href: `${base}/returns?view=needs_review`,
      value: value(returns, () => returns.data?.counts.needs_review ?? 0),
    },
    {
      key: 'orders',
      label: 'ov.kpi.orders',
      def: 'ov.kpi.orders.def',
      tone: 'ops',
      href: `${base}/orders`,
      value: value(orders, () => orders.data?.totalCount ?? 0),
      extra:
        orders.data && orders.data.complete ? (
          <span className="w-20 shrink-0">
            <Sparkline tone="ops" values={days.map((d) => d.value)} />
            <span className="sr-only">
              {t('px.hl.ordersTrend', { values: days.map((d) => d.value ?? '—').join(', ') })}
            </span>
          </span>
        ) : null,
    },
  ];
  return (
    <Panel title={t('px.hl.title')} titleId={titleId} subtitle={t('px.hl.sub')}>
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-4 rounded-panel bg-surface-subtle/70 p-3 ring-1 ring-inset ring-border-divider">
          <RingGauge
            value={summary ? summary.total - summary.breached : 0}
            total={summary?.total ?? 0}
            tone="ops"
            size={76}
            stroke={10}
            center={
              <span className="tabular text-base font-semibold">
                {share === null ? '—' : `${share}%`}
              </span>
            }
          />
          <div className="min-w-0">
            <p className="text-label font-semibold text-text">{t('ov.sla.title')}</p>
            {issues.isPending ? (
              <span className="skeleton mt-1 inline-block h-4 w-32" />
            ) : summary && summary.total > 0 ? (
              <p className="text-helper text-text-muted">
                {t('ov.sla.share', { percent: share ?? 0 })}
              </p>
            ) : (
              <p className="text-helper text-text-muted">{t('px.hl.noOpen')}</p>
            )}
          </div>
        </div>
        <section aria-label={t('ov.kpi.label')}>
          <ul className="flex flex-col divide-y divide-border-divider">
            {items.map((item) => (
              <li key={item.key}>
                <Link
                  to={item.href}
                  title={t(item.def)}
                  className="group flex min-h-12 items-center gap-3 rounded-control px-1 py-1.5 transition-colors duration-150 hover:bg-action-bg/50"
                >
                  <Swatch tone={item.tone} shape="dot" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-label font-medium text-text">{t(item.label)}</span>
                    <span className="block truncate text-helper text-text-muted">
                      {t(item.def)}
                    </span>
                  </span>
                  {item.extra}
                  <span className="tabular min-w-8 text-end text-xl font-semibold tracking-[-0.01em] text-text">
                    {item.value}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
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
            <ol className="flex flex-col gap-2">
              {data.data.slice(0, 4).map((item) => (
                <UrgentItem key={item.id} item={item} base={base} timezone={timezone} />
              ))}
            </ol>
          )
        }
      </ModuleBody>
    </Panel>
  );
}

function entityOf(item: ExceptionListItem): string | null {
  return item.order
    ? `#${item.order.orderNumber}`
    : item.shipment
      ? item.shipment.trackingNumber
      : item.return
        ? `RT-${item.return.returnNumber}`
        : null;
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
  const entity = entityOf(item);
  const edge =
    priority.meaning === 'critical'
      ? 'before:bg-bar-danger'
      : priority.meaning === 'attention'
        ? 'before:bg-bar-warning'
        : 'before:bg-bar-ops';
  return (
    <li
      className={`relative flex flex-col gap-1 rounded-control border border-border-divider bg-surface py-2.5 ps-4 pe-3 before:absolute before:inset-y-2 before:start-1.5 before:w-[3px] before:rounded-full ${edge}`}
    >
      <Link
        to={`${base}/action-center/${item.id}`}
        className="font-medium text-text underline-offset-2 hover:text-action-text hover:underline"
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

/* ---------- Order and shipment health ---------- */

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

function HealthPanel({
  orders,
  geography,
  days,
  timezone,
  base,
}: {
  orders: ReturnType<typeof useRecentOrders>;
  geography: ReturnType<typeof useShipmentGeography>;
  days: WindowDays;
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
      title={t('px.health.title')}
      titleId={titleId}
      subtitle={t('px.health.sub', { zone: zoneLabel(timezone), days })}
      actions={<DrillLink to={`${base}/orders`}>{t('nav.orders')}</DrillLink>}
    >
      <div className="grid grid-cols-1 gap-6 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div>
          <h3 className="mb-2 text-label font-semibold text-text-muted">{t('px.health.orders')}</h3>
          <ModuleBody query={orders}>
            {(data) => {
              const buckets = ordersPerDay(data.orders, new Date(), timezone, data.complete);
              const points = buckets.map((b) => {
                const [y, m, d] = b.key.split('-').map(Number) as [number, number, number];
                const label = dayLabel.format(new Date(Date.UTC(y, m - 1, d)));
                return {
                  key: b.key,
                  label,
                  value: b.value,
                  description: t('ov.orders.dayValue', { day: label, count: b.value ?? 0 }),
                };
              });
              const peak = points.reduce<(typeof points)[number] | null>(
                (best, p) =>
                  p.value !== null && (best === null || (best.value ?? 0) < p.value) ? p : best,
                null,
              );
              return (
                <div className="flex flex-col gap-2">
                  <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="tabular text-[1.75rem] font-semibold leading-none tracking-[-0.02em]">
                      {data.totalCount}
                    </span>
                    <span className="text-label text-text-muted">{t('ov.orders.totalLabel')}</span>
                    {peak && peak.value ? (
                      <span className="text-helper text-text-subtle">
                        {t('px.health.peak', { day: peak.label, count: peak.value })}
                      </span>
                    ) : null}
                  </p>
                  <AreaTrend
                    points={points}
                    label={t('ov.orders.sub')}
                    emptyLabel={t('ov.unavailable')}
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
        </div>
        <div>
          <h3 className="mb-2 text-label font-semibold text-text-muted">
            {t('px.health.shipments')}
          </h3>
          <ModuleBody query={geography}>
            {(geo) => {
              const byStatus = new Map<ShipmentStatus, number>();
              for (const cell of geo.cells) {
                byStatus.set(cell.status, (byStatus.get(cell.status) ?? 0) + cell.shipments);
              }
              const statuses = SHIPMENT_STATUSES.filter((s) => (byStatus.get(s) ?? 0) > 0);
              if (statuses.length === 0)
                return <p className="py-4 text-text-muted">{t('sg.map.empty')}</p>;
              return (
                <BarList
                  label={t('px.health.shipments')}
                  rows={statuses.map((s) => ({
                    key: s,
                    label: shipmentStatusLabel(s),
                    value: byStatus.get(s) ?? 0,
                    tone: SHIPMENT_TONE[s],
                  }))}
                />
              );
            }}
          </ModuleBody>
        </div>
      </div>
    </Panel>
  );
}

/* ---------- SLA performance ---------- */

function SlaPerformance({
  issues,
  workspaceId,
  base,
}: {
  issues: ReturnType<typeof useOpenIssues>;
  workspaceId: string;
  base: string;
}) {
  const titleId = useId();
  // Same query keys as the KPI cards: served from the cache, no extra request.
  const current = usePilotKpis(workspaceId, 'current');
  const previous = usePilotKpis(workspaceId, 'previous', current.isSuccess);
  const pick = (q: typeof current) => q.data?.kpis.find((k) => k.id === 'KPI-01');
  const cur = pick(current);
  const prev = pick(previous);
  const ratioOf = (r: typeof cur) =>
    r && r.status === 'OK' && r.value?.kind === 'RATIO' ? r.value : null;
  const a = ratioOf(cur);
  const b = ratioOf(prev);
  return (
    <Panel title={t('px.sla.title')} titleId={titleId} subtitle={t('px.sla.sub')}>
      <div className="flex flex-col gap-5">
        <div>
          <h3 className="mb-2 text-label font-semibold text-text-muted">
            {t('px.sla.attainment')}
          </h3>
          {current.isPending ? (
            <SkeletonRows rows={2} />
          ) : !cur ? (
            <p className="text-text-muted">{t('px.sla.unavailable')}</p>
          ) : (
            <div className="flex items-center gap-4">
              <RingGauge
                value={a?.numerator ?? 0}
                total={a?.denominator ?? 0}
                tone="ops"
                size={84}
                stroke={10}
                center={
                  <span className="tabular text-sm font-semibold">
                    {a ? percentText(BigInt(a.numerator), BigInt(a.denominator)) : '—'}
                  </span>
                }
              />
              <div className="min-w-0 flex-1">
                <CompareBars
                  tone="ops"
                  rows={[
                    {
                      key: 'last',
                      label: t('px.sla.lastWeek'),
                      value: b ? (b.numerator * 1000) / b.denominator : 0,
                      text: b
                        ? `${percentText(BigInt(b.numerator), BigInt(b.denominator))} · ${t('kpi.ratio.hint', { numerator: b.numerator, denominator: b.denominator })}`
                        : t('kpi.insufficient'),
                    },
                    {
                      key: 'this',
                      label: t('px.sla.thisWeek'),
                      value: a ? (a.numerator * 1000) / a.denominator : 0,
                      text: a
                        ? `${percentText(BigInt(a.numerator), BigInt(a.denominator))} · ${t('kpi.ratio.hint', { numerator: a.numerator, denominator: a.denominator })}`
                        : t('kpi.insufficient'),
                      current: true,
                    },
                  ]}
                />
                <p className="mt-2 text-helper text-text-subtle">{t('px.sla.noHistory')}</p>
              </div>
            </div>
          )}
        </div>
        <div>
          <h3 className="mb-2 text-label font-semibold text-text-muted">{t('px.sla.open')}</h3>
          <ModuleBody query={issues} rows={2}>
            {(data) => {
              const summary = summarizeSla(data.counts, data.data, !data.page.hasMore);
              if (summary.total === 0) return <p className="text-text-muted">{t('ov.sla.none')}</p>;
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
                <div className="flex flex-col gap-2">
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
        </div>
      </div>
    </Panel>
  );
}

/* ---------- COD reconciliation insights ---------- */

const MATCH_TONE: Record<CodMatchingStatus, VizTone> = {
  MATCHED: 'success',
  NEEDS_REVIEW: 'warning',
  CANDIDATE: 'info',
  UNMATCHED: 'danger',
  REJECTED: 'neutral',
};
const MATCH_ORDER: CodMatchingStatus[] = [
  'MATCHED',
  'NEEDS_REVIEW',
  'CANDIDATE',
  'UNMATCHED',
  'REJECTED',
];

function CodInsights({
  query,
  enabled,
  base,
}: {
  query: ReturnType<typeof useRecentStatements>;
  enabled: boolean;
  base: string;
}) {
  const titleId = useId();
  const count = query.data?.data.length ?? 0;
  return (
    <Panel
      title={t('px.cod.title')}
      titleId={titleId}
      subtitle={count > 0 ? t('px.cod.sub', { count }) : t('px.cod.subNone')}
      actions={enabled ? <DrillLink to={`${base}/cod`}>{t('nav.cod')}</DrillLink> : undefined}
    >
      {!enabled ? (
        <p className="py-4 text-text-muted">{t('ov.unavailable')}</p>
      ) : (
        <ModuleBody query={query}>
          {(data) => {
            if (data.data.length === 0)
              return <p className="py-4 text-text-muted">{t('px.cod.none')}</p>;
            const mix = MATCH_ORDER.map((status) => ({
              key: status,
              label: matchingLabel(status),
              value: data.data.reduce((sum, s) => sum + s.totals[status].count, 0),
              tone: MATCH_TONE[status],
            }));
            const reviewLines = data.data.reduce((sum, s) => sum + s.totals.NEEDS_REVIEW.count, 0);
            const reviewAmount = data.data.reduce(
              (sum, s) => sum + BigInt(s.totals.NEEDS_REVIEW.amountMinor),
              0n,
            );
            return (
              <div className="flex flex-col gap-4">
                <div>
                  <h3 className="mb-2 text-label font-semibold text-text-muted">
                    {t('px.cod.mix')}
                  </h3>
                  <StackedBar segments={mix} label={t('px.cod.mix')} />
                </div>
                <CodAmounts statements={data.data} />
                <p
                  className={`rounded-control px-3 py-2 text-label font-medium ${reviewLines > 0 ? 'bg-warning-bg text-warning' : 'bg-success-bg text-success'}`}
                >
                  {reviewLines > 0
                    ? t('px.cod.reviewAmount', {
                        amount: formatMoney(reviewAmount.toString()),
                        count: reviewLines,
                      })
                    : t('px.cod.allMatched')}
                </p>
                <ul className="flex flex-col gap-3">
                  {data.data.map((s) => (
                    <li key={s.id} className="flex flex-col gap-1">
                      <div className="flex items-baseline justify-between gap-2 text-label">
                        <Link
                          to={`${base}/cod/statements/${s.id}`}
                          className="truncate font-medium text-text underline-offset-2 hover:text-action-text hover:underline"
                        >
                          {t('px.cod.statement', { number: s.statementNumber })}{' '}
                          <bdi className="text-text-muted">{s.carrierDisplayName}</bdi>
                        </Link>
                        <span className="tabular shrink-0 text-helper text-text-muted">
                          {s.lineCount === 1
                            ? t('px.cod.linesOne')
                            : t('px.cod.lines', { count: s.lineCount })}
                        </span>
                      </div>
                      <StackedBar
                        size="sm"
                        legend={false}
                        label={t('px.cod.statement', { number: s.statementNumber })}
                        segments={MATCH_ORDER.map((status) => ({
                          key: status,
                          label: matchingLabel(status),
                          value: s.totals[status].count,
                          tone: MATCH_TONE[status],
                        }))}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            );
          }}
        </ModuleBody>
      )}
    </Panel>
  );
}

/**
 * Where the money in these statements stands: the server's net-remitted sum per matching status,
 * added up exactly (bigint) across statements and shown with the shared money formatter. The bar is
 * drawn only when no part is negative (a reversal can make one negative); the list is always shown.
 * The lines total counts EGP lines only, so the parts are not claimed to add up to it.
 */
function CodAmounts({ statements }: { statements: CodStatement[] }) {
  const headingId = useId();
  const parts = MATCH_ORDER.map((status) => ({
    status,
    minor: statements.reduce((sum, s) => sum + BigInt(s.totals[status].amountMinor), 0n),
  }));
  const linesTotal = statements.reduce((sum, s) => sum + BigInt(s.linesTotalMinor), 0n);
  const partsTotal = parts.reduce((sum, p) => sum + p.minor, 0n);
  const drawable = parts.every((p) => p.minor >= 0n) && partsTotal > 0n;
  return (
    <div>
      <h3 id={headingId} className="mb-2 text-label font-semibold text-text-muted">
        {t('px.cod.amounts')}
      </h3>
      {drawable ? (
        <StackedBar
          size="sm"
          legend={false}
          label={t('px.cod.amounts')}
          segments={parts.map((p) => ({
            key: p.status,
            label: matchingLabel(p.status),
            // Width only; every amount shown is formatted from the exact bigint below.
            value: Number(p.minor),
            tone: MATCH_TONE[p.status],
          }))}
        />
      ) : null}
      <dl aria-labelledby={headingId} className="mt-2 flex flex-col gap-1 text-label">
        {parts
          .filter((p) => p.minor !== 0n)
          .map((p) => (
            <div key={p.status} className="flex items-center gap-2">
              <Swatch tone={MATCH_TONE[p.status]} />
              <dt className="min-w-0 flex-1 text-text-muted">{matchingLabel(p.status)}</dt>
              <dd className="tabular font-semibold text-text">{formatMoney(p.minor.toString())}</dd>
            </div>
          ))}
        <div className="mt-1 flex items-center gap-2 border-t border-border-divider pt-1.5">
          <dt className="min-w-0 flex-1 text-text-muted">{t('px.cod.linesTotal')}</dt>
          <dd className="tabular font-semibold text-text">{formatMoney(linesTotal.toString())}</dd>
        </div>
      </dl>
      {partsTotal !== linesTotal ? (
        <p className="mt-1.5 text-helper text-text-muted">{t('px.cod.amountsDiffer')}</p>
      ) : null}
    </div>
  );
}

/* ---------- Exception mix ---------- */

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
          return (
            <div className="flex flex-col gap-5">
              <SeverityTable items={data.data} />
              <div>
                <h3 className="mb-2 text-label font-semibold text-text-muted">
                  {t('ov.exc.byCategory')}
                </h3>
                <BarList
                  label={t('ov.exc.byCategory')}
                  rows={[...byCategory]
                    .sort((a, b) => b.value - a.value)
                    .map((c) => ({
                      key: c.key,
                      label: categoryLabel(c.key),
                      value: c.value,
                      tone: CATEGORY_TONE[c.key] ?? 'neutral',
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

/**
 * Open issues by severity (from the Action Center list): how many are open, past their SLA deadline
 * and without an owner. Every number is text; the short bar only repeats the open count.
 */
function SeverityTable({ items }: { items: ExceptionListItem[] }) {
  const rows = SEVERITY_ORDER.map((severity) => {
    const of = items.filter((i) => i.severity === severity);
    return {
      severity,
      open: of.length,
      breached: of.filter((i) => i.breachedAt !== null).length,
      noOwner: of.filter((i) => i.assignee === null).length,
    };
  });
  const max = Math.max(1, ...rows.map((r) => r.open));
  const num = (value: number, strong: string) =>
    `tabular py-2 text-end ${value > 0 ? strong : 'text-text-subtle'}`;
  return (
    <table className="w-full border-collapse text-label">
      <caption className="mb-2 text-start font-semibold text-text-muted">
        {t('ov.exc.bySeverity')}
      </caption>
      <thead>
        <tr className="border-b border-border-divider text-helper text-text-muted">
          <th scope="col" className="py-1.5 pe-2 text-start font-medium">
            {t('ov.exc.col.severity')}
          </th>
          <th scope="col" className="py-1.5 pe-3 text-end font-medium">
            {t('ov.exc.col.open')}
          </th>
          <th scope="col" className="py-1.5 pe-3 text-end font-medium">
            {t('ov.exc.col.breached')}
          </th>
          <th scope="col" className="py-1.5 text-end font-medium">
            {t('ov.exc.col.noOwner')}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.severity} className="border-b border-border-divider/70 last:border-0">
            <th scope="row" className="py-2 pe-2 text-start font-normal">
              <StatusBadge
                meaning={SEVERITY_MEANING[r.severity]}
                label={severityLabel(r.severity)}
              />
            </th>
            <td className="py-2 pe-3">
              <span className="flex items-center justify-end gap-2">
                <span
                  aria-hidden="true"
                  className="h-1.5 rounded-full bg-bar-neutral"
                  style={{ width: `${(r.open / max) * 3}rem` }}
                />
                <span
                  className={`tabular ${r.open > 0 ? 'font-semibold text-text' : 'text-text-subtle'}`}
                >
                  {r.open}
                </span>
              </span>
            </td>
            <td className={`${num(r.breached, 'font-semibold text-danger')} pe-3`}>{r.breached}</td>
            <td className={num(r.noOwner, 'font-semibold text-text')}>{r.noOwner}</td>
          </tr>
        ))}
      </tbody>
    </table>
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
            <div className="flex flex-col gap-4">
              <Donut
                size={120}
                label={t('ov.ret.sub')}
                centerValue={data.counts.all ?? 0}
                centerLabel={t('nav.returns')}
                segments={segments}
              />
              <StackedBar size="sm" legend={false} segments={segments} label={t('ov.ret.sub')} />
            </div>
          );
        }}
      </ModuleBody>
    </Panel>
  );
}

/* ---------- Recent operational issues ---------- */

function RecentIssues({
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
      title={t('px.recent.title')}
      titleId={titleId}
      subtitle={t('px.recent.sub')}
      flush
      actions={<DrillLink to={`${base}/action-center`}>{t('nav.actionCenter')}</DrillLink>}
    >
      <ModuleBody query={query}>
        {(data) =>
          data.data.length === 0 ? (
            <p className="p-5 text-text-muted">{t('ov.queue.none')}</p>
          ) : (
            <div role="region" aria-labelledby={titleId} tabIndex={0} className="overflow-x-auto">
              <table className="w-full min-w-[44rem] text-sm">
                <caption className="sr-only">{t('px.recent.table')}</caption>
                <thead className="text-label font-medium text-text-muted">
                  <tr className="border-b border-border-divider bg-surface-subtle/80">
                    {(
                      [
                        'px.recent.col.issue',
                        'px.recent.col.deadline',
                        'px.recent.col.severity',
                        'px.recent.col.linked',
                        'px.recent.col.owner',
                        'px.recent.col.due',
                      ] as const
                    ).map((key) => (
                      <th
                        key={key}
                        scope="col"
                        className="py-2.5 pe-3 text-start font-semibold first:ps-5 last:pe-5"
                      >
                        {t(key)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.data.slice(0, 8).map((item) => {
                    const priority = priorityOf(item);
                    const entity = entityOf(item);
                    return (
                      <tr
                        key={item.id}
                        className="h-12 border-b border-border-divider/80 transition-colors duration-150 last:border-0 hover:bg-action-bg/50"
                      >
                        <th scope="row" className="max-w-72 ps-5 pe-3 text-start font-medium">
                          <Link
                            to={`${base}/action-center/${item.id}`}
                            className="line-clamp-2 underline-offset-2 hover:text-action-text hover:underline"
                          >
                            <bdi>{item.title}</bdi>
                          </Link>
                        </th>
                        <td className="pe-3">
                          <StatusBadge meaning={priority.meaning} label={priority.label} />
                        </td>
                        <td className="pe-3">
                          <StatusBadge
                            meaning={SEVERITY_MEANING[item.severity]}
                            label={severityLabel(item.severity)}
                          />
                        </td>
                        <td className="pe-3 font-mono text-[0.8125rem] text-text-muted">
                          {entity ? <bdi>{entity}</bdi> : '—'}
                        </td>
                        <td className="pe-3 text-text-muted">
                          {item.assignee ? (
                            <bdi>{item.assignee.displayName}</bdi>
                          ) : (
                            t('px.recent.unassigned')
                          )}
                        </td>
                        <td className="whitespace-nowrap pe-5 text-text-muted">
                          <time
                            dateTime={item.slaDueAt}
                            title={formatDateTime(item.slaDueAt, timezone)}
                          >
                            {formatRelative(item.slaDueAt)}
                          </time>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        }
      </ModuleBody>
    </Panel>
  );
}
