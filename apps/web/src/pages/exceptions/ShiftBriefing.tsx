import '../../i18n/operations';
import type { ExceptionView } from '@orderbridge/contracts';
import { useId } from 'react';
import { BarList, StackedBar, Swatch, type Segment, type VizTone } from '../../components/viz';
import { t, type MessageKey } from '../../i18n';
import { useOpenIssues } from '../overview/api';
import { SEVERITY_ORDER, countBy, summarizeSla, withinSlaPercent } from '../overview/model';
import { severityLabel } from './api';

const SEVERITY_TONE: Record<string, VizTone> = {
  S1: 'danger',
  S2: 'warning',
  S3: 'info',
  S4: 'neutral',
};

/**
 * Action Center shift briefing (DESIGN_SYSTEM §9.7): the default queue's SLA state, ownership and
 * severity mix above the tabs. Numbers only — the queue below is the list. Counts per tab are the
 * server's; due-soon/on-track and severity come from the first page (≤ 100) and say so when the queue
 * is longer. Shares its query with the Operations overview.
 */
export function ShiftBriefing({
  workspaceId,
  onView,
}: {
  workspaceId: string;
  onView: (view: Extract<ExceptionView, 'mine' | 'unassigned' | 'breached' | 'snoozed'>) => void;
}) {
  const headingId = useId();
  const query = useOpenIssues(workspaceId);
  if (query.isPending || query.isError) return null; // the queue below shows loading and errors
  const { counts, data, page } = query.data;
  const sla = summarizeSla(counts, data, !page.hasMore);
  const share = withinSlaPercent(sla.total, sla.breached);
  const segments: Segment[] = sla.exact
    ? [
        { key: 'b', label: t('ov.sla.breached'), value: sla.breached, tone: 'danger' },
        { key: 's', label: t('ov.sla.dueSoon'), value: sla.dueSoon, tone: 'warning' },
        { key: 'o', label: t('ov.sla.onTrack'), value: sla.onTrack, tone: 'ops' },
      ]
    : [
        { key: 'b', label: t('ov.sla.breached'), value: sla.breached, tone: 'danger' },
        { key: 'o', label: t('ov.sla.onTrack'), value: sla.notBreached, tone: 'ops' },
      ];
  const owners: {
    view: 'unassigned' | 'mine' | 'breached' | 'snoozed';
    label: MessageKey;
    value: number;
    tone: VizTone;
  }[] = [
    { view: 'breached', label: 'ov.kpi.breached', value: counts.breached, tone: 'danger' },
    { view: 'unassigned', label: 'ov.kpi.unassigned', value: counts.unassigned, tone: 'warning' },
    { view: 'mine', label: 'exc.tab.mine', value: counts.mine, tone: 'action' },
    { view: 'snoozed', label: 'exc.tab.snoozed', value: counts.snoozed, tone: 'neutral' },
  ];

  return (
    <section
      aria-labelledby={headingId}
      className="mb-5 overflow-hidden rounded-panel border border-border-divider bg-surface shadow-panel"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border-divider bg-[linear-gradient(90deg,var(--color-nav),var(--color-nav-raised))] px-4 py-2.5">
        <h2
          id={headingId}
          className="text-label font-semibold uppercase tracking-[0.08em] text-nav-strong"
        >
          {t('brief.title')}
        </h2>
        <span className="tabular text-label text-nav-text">
          {t('shell.openIssues', { count: counts.all })}
        </span>
      </div>
      {counts.all === 0 ? (
        <p className="px-4 py-3 text-text-muted">{t('brief.none')}</p>
      ) : (
        <div className="grid grid-cols-1 divide-y divide-border-divider lg:grid-cols-[1.4fr_1fr_1fr] lg:divide-x lg:divide-y-0 rtl:lg:divide-x-reverse">
          <div className="flex flex-col gap-3 p-4">
            <div className="flex items-baseline gap-2">
              <span className="tabular text-[1.75rem] font-semibold leading-none tracking-tight">
                {share ?? '—'}
                <span className="text-lg text-text-muted">%</span>
              </span>
              <span className="text-label text-text-muted">
                {t('ov.sla.share', { percent: share ?? 0 })}
              </span>
            </div>
            <StackedBar segments={segments} label={t('brief.slaLabel')} />
            {!sla.exact ? (
              <p className="text-helper text-text-muted">
                {t('brief.sample', { count: sla.sampleSize })}
              </p>
            ) : null}
          </div>
          <ul className="grid grid-cols-2 gap-2 p-4">
            {owners.map((o) => (
              <li key={o.view}>
                <button
                  type="button"
                  onClick={() => onView(o.view)}
                  className="flex min-h-11 w-full flex-col items-start rounded-control border border-border-divider px-3 py-2 text-start transition-colors duration-150 hover:border-action hover:bg-action-bg"
                >
                  <span className="flex items-center gap-1.5 text-helper text-text-muted">
                    <Swatch tone={o.tone} shape="dot" />
                    {t(o.label)}
                  </span>
                  <span className="tabular text-xl font-semibold leading-tight text-text">
                    {o.value}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="p-4">
            <BarList
              label={t('ov.exc.bySeverity')}
              rows={countBy(data, (i) => i.severity, SEVERITY_ORDER).map((s) => ({
                key: s.key,
                label: severityLabel(s.key),
                value: s.value,
                tone: SEVERITY_TONE[s.key] ?? 'neutral',
              }))}
            />
          </div>
        </div>
      )}
    </section>
  );
}
