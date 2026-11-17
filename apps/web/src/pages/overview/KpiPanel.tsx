import { AlertTriangle } from 'lucide-react';
import { useId, useState } from 'react';
import type { KpiId, KpiPeriod } from '@orderbridge/contracts';
import { ApiError } from '../../api/client';
import { Button, Panel, SkeletonRows, StatusBadge } from '../../components/ui';
import { MetricTile, type VizTone } from '../../components/viz';
import { t, zoneLabel } from '../../i18n';
import { tileContent, usePilotKpis, windowText } from './kpis';

const TONE: Record<KpiId, VizTone> = {
  'KPI-01': 'success',
  'KPI-02': 'action',
  'KPI-03': 'warning',
  'KPI-04': 'info',
  'KPI-05': 'danger',
  'KPI-06': 'info',
  'KPI-07': 'ops',
  'KPI-08': 'neutral',
};

/**
 * KPI-01 … KPI-08 tiles at the top of the Overview (FR-051, M7 D-1). Every tile shows its
 * definition, its window in the workspace zone, and "Insufficient data" with the reason when the
 * server cannot report a number. The server decides which KPIs a role sees; a 403 hides the panel.
 */
export function KpiPanel({ workspaceId, timezone }: { workspaceId: string; timezone: string }) {
  const titleId = useId();
  const [period, setPeriod] = useState<KpiPeriod>('current');
  const query = usePilotKpis(workspaceId, period);
  if (query.isError && query.error instanceof ApiError && query.error.status === 403) return null;

  return (
    <div className="mb-5">
      <Panel
        title={t('kpi.title')}
        titleId={titleId}
        subtitle={t('kpi.subtitle', { zone: zoneLabel(timezone) })}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {query.data?.demoData ? <StatusBadge meaning="inactive" label={t('kpi.demo')} /> : null}
            <div
              role="group"
              aria-label={t('kpi.period')}
              className="inline-flex rounded-control border border-border-control"
            >
              {(['current', 'previous'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={period === option}
                  onClick={() => setPeriod(option)}
                  className="inline-flex min-h-9 items-center px-3 text-sm aria-pressed:bg-surface-subtle aria-pressed:font-semibold pointer-coarse:min-h-11"
                >
                  {t(`kpi.period.${option}`)}
                </button>
              ))}
            </div>
          </div>
        }
      >
        {query.isPending ? (
          <SkeletonRows rows={2} />
        ) : query.isError ? (
          <div className="flex flex-col items-start gap-2 py-2">
            <p className="flex items-center gap-2 text-danger">
              <AlertTriangle aria-hidden="true" className="size-4" />
              {t('kpi.failed')}
            </p>
            <Button variant="secondary" onClick={() => void query.refetch()}>
              {t('kpi.retry')}
            </Button>
          </div>
        ) : (
          <ul
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
            aria-busy={query.isFetching}
          >
            {query.data.kpis.map((result) => {
              const { main, hint } = tileContent(result);
              const insufficient = result.status !== 'OK';
              return (
                <li key={result.id} className="min-w-0">
                  <MetricTile
                    label={t(`kpi.${result.id}`)}
                    definition={t(`kpi.${result.id}.def`)}
                    tone={TONE[result.id]}
                    value={
                      insufficient ? (
                        <span className="text-base font-medium text-text-muted">{main}</span>
                      ) : (
                        main
                      )
                    }
                    hint={
                      <>
                        <span className="block font-normal text-text-muted">
                          {windowText(result.window, query.data.timezone)}
                        </span>
                        <span className="block">{hint}</span>
                      </>
                    }
                  />
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </div>
  );
}
