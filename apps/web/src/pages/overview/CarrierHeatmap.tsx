import { useId, useMemo } from 'react';
import type { ShipmentGeography } from '@orderbridge/contracts';
import { Panel } from '../../components/ui';
import { t } from '../../i18n';
import {
  stepOf,
  stepRanges,
  unitsOf,
  type useShipmentGeography,
  type WindowDays,
} from './aggregates';
import { BRANCH_STAGES, MAIN_STAGES, buildNetworkFromUnits, type MapStage } from './model';
import { STAGE_LABEL } from './OperationsNetwork';
import { ModuleBody } from './parts';

/**
 * Carriers by stage (DESIGN_SYSTEM §11): a heatmap table of exact counts from the server aggregate
 * (shipments created in the window, by carrier and current stage). Colour is a sequential indigo
 * ramp against the largest cell; the number is always printed in the cell.
 */
const STAGES: MapStage[] = [...MAIN_STAGES, ...BRANCH_STAGES];
// §12 dark ramp: white ink on the three darker steps, canvas ink on the two lightest (contrast.test.ts).
const INK = ['', 'text-white', 'text-white', 'text-white', 'text-canvas', 'text-canvas'] as const;

export function CarrierHeatmap({
  query,
  days,
}: {
  query: ReturnType<typeof useShipmentGeography>;
  days: WindowDays;
}) {
  const titleId = useId();
  return (
    <Panel title={t('sg.heat.title')} titleId={titleId} subtitle={t('sg.heat.sub', { days })}>
      <ModuleBody query={query} rows={5}>
        {(geo) => <Heat geo={geo} />}
      </ModuleBody>
    </Panel>
  );
}

function Heat({ geo }: { geo: ShipmentGeography }) {
  const captionId = useId();
  const { rows } = useMemo(
    () =>
      buildNetworkFromUnits(
        unitsOf(geo, { carrier: 'all', issuesOnly: false, region: 'all' }),
        6,
        t('ov.map.otherCarriers'),
      ),
    [geo],
  );
  if (rows.length === 0) return <p className="py-4 text-text-muted">{t('sg.heat.empty')}</p>;
  const max = Math.max(0, ...rows.flatMap((r) => STAGES.map((s) => r.cells[s].count)));
  return (
    <div className="flex flex-col gap-3">
      <p className="text-helper text-text-muted sm:hidden">{t('sg.heat.scroll')}</p>
      <div role="region" aria-labelledby={captionId} tabIndex={0} className="overflow-x-auto">
        <table className="w-full min-w-[36rem] border-separate border-spacing-0.5 text-label">
          <caption id={captionId} className="sr-only">
            {t('sg.heat.title')}
          </caption>
          <thead>
            <tr className="text-text-muted">
              <th scope="col" className="px-2 py-1.5 text-start font-medium">
                {t('sg.heat.carrier')}
              </th>
              {STAGES.map((s) => (
                <th
                  key={s}
                  scope="col"
                  className="px-1 py-1.5 text-center align-bottom text-helper font-medium"
                >
                  {t(STAGE_LABEL[s])}
                </th>
              ))}
              <th scope="col" className="px-2 py-1.5 text-end font-medium">
                {t('sg.heat.total')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <th
                  scope="row"
                  className="max-w-40 truncate px-2 py-1.5 text-start font-medium text-text"
                >
                  <bdi>{row.name}</bdi>
                </th>
                {STAGES.map((s) => {
                  const count = row.cells[s].count;
                  const step = stepOf(count, max);
                  return (
                    <td
                      key={s}
                      className={`tabular h-10 min-w-12 rounded-[4px] text-center font-semibold ${
                        step === 0 ? 'bg-surface-subtle text-text-subtle' : INK[step]
                      }`}
                      style={step === 0 ? undefined : { background: `var(--color-heat-${step})` }}
                    >
                      {count}
                    </td>
                  );
                })}
                <td className="tabular px-2 text-end font-semibold text-text">{row.total}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul
        aria-label={t('sg.heat.legend')}
        className="flex flex-wrap items-center gap-x-3 gap-y-1 text-helper text-text-muted"
      >
        <li className="me-1 font-medium text-text">{t('sg.heat.legend')}</li>
        {stepRanges(max).map(({ step, from, to }) => (
          <li key={step} className="tabular flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-3 rounded-[3px]"
              style={{ background: `var(--color-heat-${step})` }}
            />
            {from === to ? from : t('sg.map.legendRange', { from, to })}
          </li>
        ))}
      </ul>
    </div>
  );
}
