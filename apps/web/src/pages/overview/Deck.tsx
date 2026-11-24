import { AlertTriangle, Map as MapIcon, Workflow } from 'lucide-react';
import { lazy, Suspense, useId, useMemo, useState } from 'react';
import {
  governorateLabel,
  type GeoRegion,
  type GovernorateCode,
  type ShipmentGeography,
} from '@orderbridge/contracts';
import { SkeletonRows } from '../../components/ui';
import { t } from '../../i18n';
import {
  isGovernorate,
  regionTotals,
  stepOf,
  stepRanges,
  unitsOf,
  type DeckFilter,
  type RegionTotal,
  type WindowDays,
  type useShipmentGeography,
} from './aggregates';
import { buildNetworkFromUnits } from './model';
import { OperationsNetwork } from './OperationsNetwork';
import { DrillLink, ModuleBody } from './parts';

const EgyptMap = lazy(() => import('./map/EgyptMap'));

type View = 'map' | 'network';

const regionName = (region: GeoRegion) =>
  isGovernorate(region)
    ? governorateLabel(region)
    : region === 'UNRECOGNIZED'
      ? t('sg.map.unrecognized')
      : t('sg.map.notGiven');

/**
 * The deck (DESIGN_SYSTEM §11): the Overview's one dark surface. Shipments created in the selected
 * window, counted by the server per governorate × carrier × status. Two views of the same numbers:
 * governorates on a map of Egypt, and delivery stages. The carrier, open-issue and governorate
 * filters apply to both views.
 */
export function Deck({
  query,
  days,
  base,
}: {
  query: ReturnType<typeof useShipmentGeography>;
  days: WindowDays;
  base: string;
}) {
  const titleId = useId();
  const [view, setView] = useState<View>('map');
  return (
    <section
      aria-labelledby={titleId}
      className="deck-theme min-w-0 rounded-panel border border-deck-line @container"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-deck-line px-5 py-4">
        <div className="min-w-0">
          <h2 id={titleId} className="text-section-title font-semibold text-text">
            {t('sg.deck.title')}
          </h2>
          <p className="mt-0.5 max-w-2xl text-helper text-text-muted">
            {t('sg.deck.sub', { days })}
          </p>
        </div>
        <div
          role="group"
          aria-label={t('sg.deck.views')}
          className="inline-flex rounded-control border border-deck-line bg-deck-sunken p-0.5"
        >
          {(
            [
              ['map', t('sg.deck.map'), MapIcon],
              ['network', t('sg.deck.network'), Workflow],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              onClick={() => setView(key)}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-[6px] px-3 text-label font-medium pointer-coarse:min-h-11 ${
                view === key ? 'bg-deck-raised text-text' : 'text-text-muted hover:text-text'
              }`}
            >
              <Icon aria-hidden="true" className="size-4" />
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="p-5">
        <ModuleBody query={query} rows={8}>
          {(geo) => <DeckBody geo={geo} view={view} base={base} />}
        </ModuleBody>
      </div>
    </section>
  );
}

function DeckBody({ geo, view, base }: { geo: ShipmentGeography; view: View; base: string }) {
  const [carrier, setCarrier] = useState<string>('all');
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [region, setRegion] = useState<GeoRegion | 'all'>('all');
  const carrierId = useId();

  const filter: DeckFilter = useMemo(
    () => ({ carrier, issuesOnly, region }),
    [carrier, issuesOnly, region],
  );
  const totals = useMemo(
    () => regionTotals(geo, { carrier, issuesOnly }),
    [geo, carrier, issuesOnly],
  );
  const ranked = useMemo(
    () =>
      [...totals.values()].sort(
        (a, b) => b.shipments - a.shipments || a.region.localeCompare(b.region),
      ),
    [totals],
  );
  const governorates = ranked.filter((r) => isGovernorate(r.region));
  const others = ranked.filter((r) => !isGovernorate(r.region));
  const max = Math.max(0, ...governorates.map((r) => r.shipments));
  const shown =
    region === 'all'
      ? ranked.reduce((sum, r) => sum + r.shipments, 0)
      : (totals.get(region)?.shipments ?? 0);
  const network = useMemo(
    () => buildNetworkFromUnits(unitsOf(geo, filter), 4, t('ov.map.otherCarriers')),
    [geo, filter],
  );

  const pick = (next: GeoRegion) => setRegion((current) => (current === next ? 'all' : next));

  if (geo.cells.length === 0) {
    return <p className="py-6 text-text-muted">{t('sg.map.empty')}</p>;
  }

  return (
    <div className="flex flex-col gap-4">
      <div
        role="group"
        aria-label={t('sg.deck.filters')}
        className="flex flex-wrap items-center gap-x-4 gap-y-2"
      >
        <label htmlFor={carrierId} className="flex items-center gap-2 text-label text-text-muted">
          {t('sg.deck.carrier')}
          <select
            id={carrierId}
            value={carrier}
            onChange={(e) => setCarrier(e.target.value)}
            className="min-h-9 rounded-control border border-border-control bg-deck-sunken px-2 text-label text-text pointer-coarse:min-h-11"
          >
            <option value="all">{t('sg.deck.allCarriers')}</option>
            {geo.carriers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.displayName}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          aria-pressed={issuesOnly}
          onClick={() => setIssuesOnly((v) => !v)}
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-control border px-3 text-label font-medium pointer-coarse:min-h-11 ${
            issuesOnly
              ? 'border-deck-accent bg-deck-raised text-text'
              : 'border-border-control text-text-muted hover:text-text'
          }`}
        >
          <AlertTriangle aria-hidden="true" className="size-3.5" />
          {t('sg.deck.issuesOnly')}
        </button>
        <p className="ms-auto flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="tabular text-[1.75rem] leading-none font-semibold tracking-[-0.02em] text-text">
            {shown}
          </span>
          <span className="text-label text-text-muted">
            {shown === 1 ? t('sg.deck.unitOne') : t('sg.deck.unit')}
            {region !== 'all' ? ` ${t('sg.deck.inRegion', { name: regionName(region) })}` : null}
          </span>
          {region !== 'all' ? (
            <button
              type="button"
              onClick={() => setRegion('all')}
              className="min-h-9 text-label font-medium text-action underline-offset-2 hover:underline pointer-coarse:min-h-11"
            >
              {t('sg.deck.clearRegion')}
            </button>
          ) : null}
        </p>
      </div>

      {view === 'map' ? (
        <div className="grid grid-cols-1 gap-5 @4xl:grid-cols-[minmax(0,1fr)_17rem]">
          <div className="flex min-w-0 flex-col gap-3">
            <Suspense fallback={<SkeletonRows rows={6} label={t('sg.map.loading')} />}>
              <EgyptMap
                totals={totals}
                max={max}
                selected={region}
                onSelect={(code: GovernorateCode) => pick(code)}
              />
            </Suspense>
            <MapLegend max={max} />
            <p className="text-helper text-text-muted">{t('sg.map.attribution')}</p>
          </div>
          <RankedRegions
            governorates={governorates}
            others={others}
            max={max}
            selected={region}
            onPick={pick}
          />
        </div>
      ) : (
        <>
          <p className="text-helper text-text-muted">
            {t('sg.deck.networkScope', {
              scope: region === 'all' ? t('sg.deck.scopeAll') : regionName(region),
            })}
          </p>
          <OperationsNetwork rows={network.rows} totals={network.totals} base={base} />
        </>
      )}
      <div className="flex justify-end">
        <DrillLink to={`${base}/shipments`}>{t('nav.shipments')}</DrillLink>
      </div>
    </div>
  );
}

function MapLegend({ max }: { max: number }) {
  if (max === 0) return null;
  return (
    <ul
      aria-label={t('sg.map.legend')}
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-helper text-text-muted"
    >
      <li className="me-1 font-medium text-text">{t('sg.map.legend')}</li>
      <li className="flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="size-3 rounded-[3px] bg-deck-empty ring-1 ring-inset ring-deck-line"
        />
        {t('sg.map.legendNone')}
      </li>
      {stepRanges(max).map(({ step, from, to }) => (
        <li key={step} className="tabular flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-3 rounded-[3px]"
            style={{ background: `var(--color-geo-${step})` }}
          />
          {from === to ? from : t('sg.map.legendRange', { from, to })}
        </li>
      ))}
    </ul>
  );
}

function RankedRegions({
  governorates,
  others,
  max,
  selected,
  onPick,
}: {
  governorates: RegionTotal[];
  others: RegionTotal[];
  max: number;
  selected: GeoRegion | 'all';
  onPick: (region: GeoRegion) => void;
}) {
  const headingId = useId();
  const row = (r: RegionTotal) => {
    const step = isGovernorate(r.region) ? stepOf(r.shipments, max) : 0;
    const pressed = selected === r.region;
    return (
      <li key={r.region}>
        <button
          type="button"
          aria-pressed={pressed}
          onClick={() => onPick(r.region)}
          className={`grid min-h-10 w-full grid-cols-[0.75rem_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-control px-2 text-start text-label pointer-coarse:min-h-11 ${
            pressed ? 'bg-deck-raised ring-1 ring-inset ring-deck-accent' : 'hover:bg-deck-raised'
          }`}
        >
          <span
            aria-hidden="true"
            className="size-3 rounded-[3px] ring-1 ring-inset ring-deck-line"
            style={{
              background: step === 0 ? 'var(--color-deck-empty)' : `var(--color-geo-${step})`,
            }}
          />
          <span className="min-w-0 truncate text-text">{regionName(r.region)}</span>
          <span className="tabular font-semibold text-text">{r.shipments}</span>
          {r.withIssues > 0 ? (
            <span className="col-start-2 col-end-4 text-helper text-text-muted">
              {t('sg.map.withIssues', { count: r.withIssues })}
            </span>
          ) : null}
        </button>
      </li>
    );
  };
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 id={headingId} className="text-label font-semibold text-text">
        {t('sg.map.ranked')}
      </h3>
      <p className="text-helper text-text-muted">{t('sg.map.rankedHint')}</p>
      <ul aria-labelledby={headingId} className="flex flex-col gap-0.5">
        {governorates.map(row)}
      </ul>
      {others.length > 0 ? (
        <ul className="mt-1 flex flex-col gap-0.5 border-t border-deck-line pt-2">
          {others.map(row)}
        </ul>
      ) : null}
    </div>
  );
}
