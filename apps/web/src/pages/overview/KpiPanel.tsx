import { AlertTriangle, Info } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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

/** Reading order of the strip: service first, then backlog, money and cycle times. */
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
  const card = (result: KpiResult) => (
    <li key={result.id} className="min-w-0">
      <KpiCard
        result={result}
        timezone={query.data?.timezone ?? timezone}
        comparison={period === 'current' ? compareKpi(result, prevById.get(result.id)) : null}
      />
    </li>
  );

  return (
    <section aria-labelledby={titleId} className="mb-5">
      <div className="mb-2.5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id={titleId} className="text-[0.975rem] font-semibold tracking-[-0.01em]">
            {t('kpi.title')}
          </h2>
          <p className="max-w-xl text-helper text-text-muted">
            {t('kpi.subtitle', { zone: zoneLabel(timezone) })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {query.data?.demoData ? <StatusBadge meaning="inactive" label={t('kpi.demo')} /> : null}
          <div
            role="group"
            aria-label={t('kpi.period')}
            className="inline-flex rounded-full border border-border-control bg-surface p-0.5"
          >
            {(['current', 'previous'] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={period === option}
                onClick={() => setPeriod(option)}
                className="inline-flex min-h-8 items-center rounded-full px-3 text-sm text-text-muted transition-colors duration-150 aria-pressed:bg-action aria-pressed:font-semibold aria-pressed:text-white pointer-coarse:min-h-11"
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
        // One divided strip so the map and the queue stay above the fold: 2, 4, then 8 across.
        <div className="@container">
          <ul
            aria-busy={query.isFetching}
            className="grid grid-cols-1 gap-px overflow-hidden rounded-panel border border-border-divider bg-border-divider @[22rem]:grid-cols-2 @3xl:grid-cols-4 @[68rem]:grid-cols-8"
          >
            {ordered.map((r) => card(r))}
          </ul>
        </div>
      )}
    </section>
  );
}

/**
 * The definition behind a small info button: closed by default, Esc, an outside press or a second
 * press closes it. The card strip clips its cells, so the card is portalled to the body and placed
 * under the button (fixed); scrolling or resizing closes it rather than leaving it adrift.
 */
function Definition({ name, text }: { name: string; text: string }) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const open = at !== null;
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return;
        setAt(null);
        button.current?.focus();
        return;
      }
      const target = event.target as Node;
      if (
        event.type === 'mousedown' &&
        (button.current?.contains(target) || card.current?.contains(target))
      )
        return;
      setAt(null);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);
  const toggle = () => {
    if (open || !button.current) return setAt(null);
    const rect = button.current.getBoundingClientRect();
    const width = Math.min(288, window.innerWidth * 0.8);
    const rtl = document.documentElement.dir === 'rtl';
    const left = rtl ? rect.left : rect.right - width;
    setAt({
      top: rect.bottom + 4,
      left: Math.min(Math.max(left, 8), window.innerWidth - width - 8),
    });
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={toggle}
        className="flex size-8 shrink-0 items-center justify-center rounded-full text-text-subtle transition-colors duration-150 hover:bg-surface-subtle hover:text-text aria-expanded:bg-insight-bg aria-expanded:text-insight pointer-coarse:size-11"
      >
        <Info aria-hidden="true" className="size-4" />
        <span className="sr-only">{t('px.kpi.about', { name })}</span>
      </button>
      {createPortal(
        <div
          ref={card}
          id={id}
          role="note"
          aria-label={name}
          hidden={!open}
          style={at ?? undefined}
          className="fixed z-50 w-72 max-w-[80vw] rounded-panel border border-border-divider bg-surface-subtle p-3 text-helper leading-relaxed text-text-muted shadow-raised"
        >
          {text}
        </div>,
        document.body,
      )}
    </>
  );
}

/**
 * A KPI value with its digits large and its units (%, h, min, d, EGP) small and muted, so the
 * number leads and long values such as "23 h 0 min" still fit an eighth of the strip.
 */
export function Figure({ text }: { text: string }) {
  const parts = text.split(/([-\u2212+]?\p{Nd}[\p{Nd}.,\u066b\u066c]*)/u).filter((p) => p !== '');
  return (
    <>
      {parts.map((part, i) =>
        /^[-\u2212+]?\p{Nd}/u.test(part) ? (
          <span key={i} className="text-[1.5rem]">
            {part}
          </span>
        ) : (
          <span key={i} className="text-[0.8125rem] font-medium text-text-muted">
            {part}
          </span>
        ),
      )}
    </>
  );
}

function KpiCard({
  result,
  timezone,
  comparison,
}: {
  result: KpiResult;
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
      className="relative flex h-full min-w-0 flex-col bg-surface px-3 pt-1.5 pb-2.5"
    >
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-0.5 opacity-80"
        style={{ background: toneVar(tone) }}
      />
      <div className="flex items-start justify-between gap-1">
        <h3 className="line-clamp-2 pt-1.5 text-helper leading-snug font-semibold text-text-muted">
          {name}
        </h3>
        <Definition name={name} text={t(`kpi.${result.id}.def`)} />
      </div>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          {insufficient ? (
            <p className="text-sm leading-tight font-medium text-text-muted">
              <bdi>{main}</bdi>
            </p>
          ) : (
            <p className="tabular leading-none font-semibold tracking-[-0.02em] whitespace-nowrap text-text">
              <bdi>
                <Figure text={main} />
              </bdi>
            </p>
          )}
          <p className="mt-1 line-clamp-2 text-helper text-text-muted">
            <bdi>{hint}</bdi>
          </p>
        </div>
        {ratio ? (
          <RingGauge
            value={ratio.numerator}
            total={ratio.denominator}
            tone={tone}
            size={28}
            stroke={5}
            center={null}
          />
        ) : null}
      </div>
      <div className="mt-auto flex flex-col gap-0.5 pt-1.5">
        {delta ? (
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <bdi>
              <DeltaPill text={delta.text} direction={delta.direction} good={delta.good} />
            </bdi>
            <span className="text-helper text-text-muted">{delta.against}</span>
            <span className="sr-only">
              {t('px.kpi.compare', { current: delta.current, previous: delta.previous })}
            </span>
          </p>
        ) : comparison === 'live' ? (
          <p className="text-helper text-text-subtle">
            <span aria-hidden="true">{t('px.kpi.liveShort')}</span>
            <span className="sr-only">{t('px.kpi.live')}</span>
          </p>
        ) : null}
        <p className="text-helper text-text-subtle">{windowText(result.window, timezone)}</p>
      </div>
    </section>
  );
}
