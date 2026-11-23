import { AlertTriangle, Info } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { KpiId, KpiPeriod, KpiResult } from '@orderbridge/contracts';
import { ApiError } from '../../api/client';
import { Button, SkeletonRows, StatusBadge } from '../../components/ui';
import { DeltaPill, RingGauge, toneVar, type VizTone } from '../../components/viz';
import { t, zoneLabel } from '../../i18n';
import { compareKpi, tileContent, usePilotKpis, windowText, type KpiComparison } from './kpis';

const TONE: Record<KpiId, VizTone | 'insight'> = {
  'KPI-01': 'ops',
  'KPI-02': 'insight',
  'KPI-03': 'warning',
  'KPI-04': 'action',
  'KPI-05': 'danger',
  'KPI-06': 'info',
  'KPI-07': 'insight',
  'KPI-08': 'ops',
};

/** Up to five KPIs get the large cards, in this order of importance; the rest a compact row. */
const PROMINENCE: KpiId[] = [
  'KPI-01',
  'KPI-02',
  'KPI-03',
  'KPI-04',
  'KPI-05',
  'KPI-06',
  'KPI-07',
  'KPI-08',
];
const PROMINENT = 5;

/**
 * KPI-01 … KPI-08 at the top of the Control Tower (FR-051, M7 D-1; DESIGN_SYSTEM §10.2). Values are
 * the server's exact results. Each card says its window; its definition sits behind an
 * accessible "what it counts" button. The change against the previous period comes from the
 * server's `period=previous` answer, never from a page of records, and is omitted for a live
 * snapshot or a period without a value. The server decides which KPIs a role sees; a 403 hides it.
 */
export function KpiPanel({ workspaceId, timezone }: { workspaceId: string; timezone: string }) {
  const titleId = useId();
  const [period, setPeriod] = useState<KpiPeriod>('current');
  const query = usePilotKpis(workspaceId, period);
  // The previous period only for the comparison, once the current one has loaded.
  const previous = usePilotKpis(workspaceId, 'previous', period === 'current' && query.isSuccess);
  if (query.isError && query.error instanceof ApiError && query.error.status === 403) return null;

  const prevById = new Map((previous.data?.kpis ?? []).map((k) => [k.id, k]));
  const ordered = [...(query.data?.kpis ?? [])].sort(
    (a, b) => PROMINENCE.indexOf(a.id) - PROMINENCE.indexOf(b.id),
  );
  const big = ordered.slice(0, PROMINENT);
  const small = ordered.slice(PROMINENT);
  const card = (result: KpiResult, compact: boolean, span = '') => (
    <li key={result.id} className={`min-w-0 ${span}`}>
      <KpiCard
        result={result}
        compact={compact}
        timezone={query.data?.timezone ?? timezone}
        comparison={period === 'current' ? compareKpi(result, prevById.get(result.id)) : null}
      />
    </li>
  );

  return (
    <section aria-labelledby={titleId} className="mb-6">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id={titleId} className="text-[0.975rem] font-semibold tracking-[-0.01em]">
            {t('kpi.title')}
          </h2>
          <p className="max-w-3xl text-helper text-text-muted">
            {t('kpi.subtitle', { zone: zoneLabel(timezone) })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {query.data?.demoData ? <StatusBadge meaning="inactive" label={t('kpi.demo')} /> : null}
          <div
            role="group"
            aria-label={t('kpi.period')}
            className="inline-flex rounded-full border border-border-control bg-surface p-0.5 shadow-[0_1px_2px_rgb(15_23_52/0.05)]"
          >
            {(['current', 'previous'] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={period === option}
                onClick={() => setPeriod(option)}
                className="inline-flex min-h-8 items-center rounded-full px-3 text-sm text-text-muted transition-colors duration-150 aria-pressed:bg-nav aria-pressed:font-semibold aria-pressed:text-nav-strong pointer-coarse:min-h-11"
              >
                {t(`kpi.period.${option}`)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {query.isPending ? (
        <div className="rounded-panel border border-border-divider bg-surface p-5">
          <SkeletonRows rows={3} />
        </div>
      ) : query.isError ? (
        <div className="flex flex-col items-start gap-2 rounded-panel border border-border-divider bg-surface p-5">
          <p className="flex items-center gap-2 text-danger">
            <AlertTriangle aria-hidden="true" className="size-4" />
            {t('kpi.failed')}
          </p>
          <Button variant="secondary" onClick={() => void query.refetch()}>
            {t('kpi.retry')}
          </Button>
        </div>
      ) : (
        <div aria-busy={query.isFetching} className="flex flex-col gap-3">
          {/* 2 + 3 on laptops, one row of five on wide screens: no empty cell. */}
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6 2xl:grid-cols-5">
            {big.map((r, i) =>
              card(
                r,
                false,
                i < 2 ? 'lg:col-span-3 2xl:col-span-1' : 'lg:col-span-2 2xl:col-span-1',
              ),
            )}
          </ul>
          {small.length > 0 ? (
            <div>
              <h3 className="sr-only">{t('px.kpi.secondary')}</h3>
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {small.map((r) => card(r, true))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

/** The definition behind a small info button: closed by default, Esc or a second press closes it. */
function Definition({ name, text }: { name: string; text: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (
        event instanceof KeyboardEvent
          ? event.key === 'Escape'
          : !ref.current?.contains(event.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="flex size-8 items-center justify-center rounded-full text-text-subtle transition-colors duration-150 hover:bg-surface-subtle hover:text-text aria-expanded:bg-insight-bg aria-expanded:text-insight pointer-coarse:size-11"
      >
        <Info aria-hidden="true" className="size-4" />
        <span className="sr-only">{t('px.kpi.about', { name })}</span>
      </button>
      <div
        id={id}
        hidden={!open}
        className="absolute end-0 top-9 z-30 w-72 max-w-[80vw] rounded-panel border border-border-divider bg-surface p-3 text-helper leading-relaxed text-text-muted shadow-raised"
      >
        {text}
      </div>
    </div>
  );
}

function KpiCard({
  result,
  compact,
  timezone,
  comparison,
}: {
  result: KpiResult;
  compact: boolean;
  timezone: string;
  comparison: KpiComparison | 'live' | null;
}) {
  const name = t(`kpi.${result.id}`);
  const { main, hint } = tileContent(result);
  const insufficient = result.status !== 'OK';
  const tone = TONE[result.id];
  const ratio = result.status === 'OK' && result.value?.kind === 'RATIO' ? result.value : null;
  const delta = comparison && comparison !== 'live' ? comparison : null;
  return (
    <section
      aria-label={name}
      className="card-lift relative flex h-full min-w-0 flex-col overflow-hidden rounded-panel border border-border-divider bg-surface p-4 shadow-panel"
    >
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-[3px]"
        style={{ background: `linear-gradient(90deg, ${toneVar(tone)}, transparent 85%)` }}
      />
      <div className="flex items-start justify-between gap-2">
        <h3 className="pt-1 text-label font-semibold text-text-muted">{name}</h3>
        <Definition name={name} text={t(`kpi.${result.id}.def`)} />
      </div>
      <div className={`flex items-end justify-between gap-3 ${compact ? 'mt-1' : 'mt-2'}`}>
        <div className="min-w-0">
          <p
            className={`tabular font-semibold leading-none tracking-[-0.02em] ${
              insufficient
                ? 'text-base font-medium text-text-muted'
                : compact
                  ? 'text-[1.5rem] text-text'
                  : 'text-[2rem] text-text'
            }`}
          >
            {main}
          </p>
          <p className="mt-1.5 text-helper font-medium text-text">{hint}</p>
        </div>
        {ratio && !compact ? (
          <RingGauge
            value={ratio.numerator}
            total={ratio.denominator}
            tone={tone}
            size={56}
            stroke={11}
            center={null}
          />
        ) : null}
      </div>
      <div className="mt-auto flex flex-col gap-1.5 pt-3">
        {delta ? (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <DeltaPill text={delta.text} direction={delta.direction} good={delta.good} />
            <span className="text-helper text-text-muted">{delta.against}</span>
            <span className="sr-only">
              {t('px.kpi.compare', { current: delta.current, previous: delta.previous })}
            </span>
          </p>
        ) : comparison === 'live' && !compact ? (
          <p className="text-helper text-text-subtle">{t('px.kpi.live')}</p>
        ) : null}
        {delta && !compact ? (
          <div aria-hidden="true" className="flex flex-col gap-1">
            {[
              {
                key: 'p',
                label: t('px.kpi.last'),
                value: delta.previousValue,
                text: delta.previous,
              },
              { key: 'c', label: t('px.kpi.this'), value: delta.currentValue, text: delta.current },
            ].map((row, index) => (
              <div
                key={row.key}
                className="grid grid-cols-[2.25rem_1fr_auto] items-center gap-2 text-[0.6875rem]"
              >
                <span className="text-text-subtle">{row.label}</span>
                <span className="h-1.5 rounded-full bg-surface-sunken">
                  <span
                    className="block h-full rounded-full"
                    style={{
                      width: `${Math.max((row.value / Math.max(delta.currentValue, delta.previousValue, 1)) * 100, row.value > 0 ? 4 : 0)}%`,
                      background: index === 1 ? toneVar(tone) : 'var(--color-bar-neutral)',
                      opacity: index === 1 ? 1 : 0.55,
                    }}
                  />
                </span>
                <span className="tabular text-text-muted">{row.text}</span>
              </div>
            ))}
          </div>
        ) : null}
        <p className="text-helper text-text-subtle">{windowText(result.window, timezone)}</p>
      </div>
    </section>
  );
}
