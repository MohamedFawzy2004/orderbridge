import { Map as MapIcon, Table2, Workflow, X } from 'lucide-react';
import { lazy, Suspense, useId, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  governorateLabel,
  type GeoRegion,
  type GovernorateCode,
  type ShipmentGeography,
} from '@orderbridge/contracts';
import { SkeletonRows } from '../../components/ui';
import { t, type MessageKey } from '../../i18n';
import {
  AREA_KEYS,
  MAP_MODES,
  MIN_OUTCOMES,
  areaOf,
  deliveredShare,
  drillPath,
  isGovernorate,
  metricOf,
  modeFill,
  modeStep,
  regionStats,
  stepRanges,
  unitsOf,
  type AreaKey,
  type MapMode,
  type RegionStats,
  type WindowDays,
  type useShipmentGeography,
} from './aggregates';
import type { MapCell } from './map/EgyptMap';
import { BRANCH_STAGES, MAIN_STAGES, buildNetworkFromUnits, type MapStage } from './model';
import { OperationsNetwork } from './OperationsNetwork';
import { DrillLink, ModuleBody } from './parts';

const EgyptMap = lazy(() => import('./map/EgyptMap'));

type View = 'map' | 'network' | 'table';

const STAGES: readonly MapStage[] = [...MAIN_STAGES, ...BRANCH_STAGES];
const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 0 });

const stageLabel = (stage: MapStage) =>
  (MAIN_STAGES as readonly string[]).includes(stage)
    ? t(`ov.map.stage.${stage}` as MessageKey)
    : t(`ov.map.branch.${stage}` as MessageKey);

const regionName = (region: GeoRegion) =>
  isGovernorate(region)
    ? governorateLabel(region)
    : region === 'UNRECOGNIZED'
      ? t('sg.map.unrecognized')
      : t('sg.map.notGiven');

const areaLabel = (area: AreaKey) => t(`sg.area.${area}` as MessageKey);

/**
 * The deck (DESIGN_SYSTEM §11–12): the Overview's map instrument. Shipments created in the selected
 * window, counted by the server per governorate × carrier × status. Three views of the same numbers:
 * governorates on a map of Egypt, delivery stages, and a table. The map colours one metric at a
 * time (shipments, delivered share of finished shipments, shipments with open issues); carrier,
 * stage and area filters apply to every view, and a selected governorate opens its breakdown and a
 * drill-down to exactly those shipments.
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
      className="deck-theme h-full min-w-0 overflow-hidden rounded-panel border border-deck-line @container"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-deck-line px-5 py-3.5">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id={titleId} className="text-section-title font-semibold text-text">
            {t('sg.deck.title')}
          </h2>
          <p className="mt-0.5 max-w-md text-helper text-text-muted">
            {t('sg.deck.sub', { days })}
          </p>
        </div>
        <div
          role="group"
          aria-label={t('sg.deck.views')}
          className="inline-flex shrink-0 rounded-control border border-deck-line bg-deck-sunken p-0.5"
        >
          {(
            [
              ['map', t('sg.deck.map'), MapIcon],
              ['network', t('sg.deck.network'), Workflow],
              ['table', t('sg.deck.table'), Table2],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              onClick={() => setView(key)}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-[6px] px-3 text-label font-medium pointer-coarse:min-h-11 ${
                view === key
                  ? 'bg-deck-raised text-text shadow-[inset_0_0_0_1px_var(--color-deck-line)]'
                  : 'text-text-muted hover:text-text'
              }`}
            >
              <Icon aria-hidden="true" className="size-4" />
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="p-5 pt-4">
        <ModuleBody query={query} rows={8}>
          {(geo) => <DeckBody geo={geo} view={view} base={base} />}
        </ModuleBody>
      </div>
    </section>
  );
}

function Segmented<K extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: K;
  options: readonly { key: K; label: string }[];
  onChange: (key: K) => void;
}) {
  const labelId = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span id={labelId} className="text-helper text-text-muted">
        {label}
      </span>
      <div
        role="group"
        aria-labelledby={labelId}
        className="inline-flex max-w-full flex-wrap self-start rounded-control border border-deck-line bg-deck-sunken p-0.5"
      >
        {options.map((o) => (
          <button
            key={o.key}
            type="button"
            aria-pressed={value === o.key}
            onClick={() => onChange(o.key)}
            className={`min-h-9 rounded-[6px] px-3 text-label font-medium pointer-coarse:min-h-11 ${
              value === o.key ? 'bg-action text-white' : 'text-text-muted hover:text-text'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Picker({
  label,
  value,
  onChange,
  options,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-helper text-text-muted">
        {label}
      </label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-10 max-w-full rounded-control border border-border-control bg-deck-sunken px-2 text-label text-text disabled:opacity-60 pointer-coarse:min-h-11"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function DeckBody({ geo, view, base }: { geo: ShipmentGeography; view: View; base: string }) {
  const [mode, setMode] = useState<MapMode>('shipments');
  const [carrier, setCarrier] = useState<string>('all');
  const [stage, setStage] = useState<MapStage | 'all'>('all');
  const [area, setArea] = useState<AreaKey | 'all'>('all');
  const [region, setRegion] = useState<GeoRegion | 'all'>('all');

  // Delivery performance is about finished shipments: the stage filter does not apply to it.
  const effectiveStage = mode === 'performance' ? 'all' : stage;
  const stats = useMemo(
    () => regionStats(geo, { carrier, stage: effectiveStage }),
    [geo, carrier, effectiveStage],
  );
  const network = useMemo(
    () =>
      buildNetworkFromUnits(
        unitsOf(geo, {
          carrier,
          issuesOnly: mode === 'exceptions',
          region,
          stage: effectiveStage,
          area,
        }),
        4,
        t('ov.map.otherCarriers'),
      ),
    [geo, carrier, mode, region, effectiveStage, area],
  );

  if (geo.cells.length === 0) {
    return <p className="py-6 text-text-muted">{t('sg.map.empty')}</p>;
  }

  const inArea = (r: GeoRegion) => area === 'all' || areaOf(r) === area;
  const all = [...stats.values()].filter((s) => inArea(s.region));
  const governorates = all.filter((s) => isGovernorate(s.region));
  const others = all.filter((s) => !isGovernorate(s.region));
  const max = Math.max(0, ...governorates.map((s) => metricOf(s, mode) ?? 0));
  const ranked = governorates
    .map((s) => ({ stats: s, value: metricOf(s, mode) }))
    .filter((r): r is { stats: RegionStats; value: number } =>
      mode === 'performance' ? r.value !== null : (r.value ?? 0) > 0,
    )
    .sort(
      (a, b) =>
        b.value - a.value ||
        b.stats.shipments - a.stats.shipments ||
        a.stats.region.localeCompare(b.stats.region),
    );

  const pick = (next: GeoRegion) => setRegion((current) => (current === next ? 'all' : next));
  const changeArea = (next: AreaKey | 'all') => {
    setArea(next);
    if (region !== 'all' && next !== 'all' && areaOf(region) !== next) setRegion('all');
  };

  const cellOf = (code: GovernorateCode): MapCell => {
    const value = metricOf(stats.get(code), mode);
    const step = modeStep(value, mode, max);
    return {
      fill: modeFill(step, mode),
      label:
        value === null || (mode !== 'performance' && value === 0)
          ? null
          : mode === 'performance'
            ? percent.format(value)
            : String(value),
      light: step >= 4,
      dimmed: !inArea(code),
    };
  };
  const tipOf = (code: GovernorateCode): string[] => {
    const s = stats.get(code);
    const share = s ? deliveredShare(s) : null;
    return [
      t('sg.tip.shipments', { count: s?.shipments ?? 0 }),
      t('sg.tip.issues', { count: s?.withIssues ?? 0 }),
      share === null
        ? t('sg.tip.notRated')
        : t('sg.tip.share', { share: percent.format(share), outcomes: s?.outcomes ?? 0 }),
    ];
  };

  const selected = region !== 'all' ? stats.get(region) : undefined;
  const scope = region !== 'all' ? (selected ? [selected] : []) : all;
  const drill = (r: GeoRegion | 'all') =>
    drillPath(base, { region: r, carrier, stage: effectiveStage, windowStart: geo.window.start });

  const detail = selected ? (
    <RegionDetail
      stats={selected}
      geo={geo}
      onClear={() => setRegion('all')}
      to={drill(selected.region)}
    />
  ) : null;
  const beside = (
    <Ranking
      mode={mode}
      ranked={ranked}
      others={mode === 'performance' ? [] : others}
      max={max}
      selected={region}
      onPick={pick}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      <div
        role="group"
        aria-label={t('sg.deck.filters')}
        className="grid grid-cols-1 items-end gap-x-4 gap-y-3 @xl:grid-cols-3 @5xl:grid-cols-[auto_repeat(3,minmax(0,11rem))_minmax(0,1fr)]"
      >
        {/* Mode and headline share the first row from @xl; DOM order stays mode, filters, total. */}
        <div className="@xl:order-first @xl:col-span-2 @5xl:order-none @5xl:col-span-1">
          <Segmented<MapMode>
            label={t('sg.mode.label')}
            value={mode}
            onChange={setMode}
            options={MAP_MODES.map((m) => ({ key: m, label: t(`sg.mode.${m}` as MessageKey) }))}
          />
        </div>
        <Picker
          label={t('sg.deck.carrier')}
          value={carrier}
          onChange={setCarrier}
          options={[
            { value: 'all', label: t('sg.deck.allCarriers') },
            ...geo.carriers.map((c) => ({ value: c.id, label: c.displayName })),
          ]}
        />
        <Picker
          label={t('sg.deck.stage')}
          value={effectiveStage}
          disabled={mode === 'performance'}
          onChange={(v) => setStage(v as MapStage | 'all')}
          options={[
            { value: 'all', label: t('sg.deck.allStages') },
            ...STAGES.map((s) => ({ value: s, label: stageLabel(s) })),
          ]}
        />
        <Picker
          label={t('sg.deck.area')}
          value={area}
          onChange={(v) => changeArea(v as AreaKey | 'all')}
          options={[
            { value: 'all', label: t('sg.deck.allAreas') },
            ...AREA_KEYS.map((a) => ({ value: a, label: areaLabel(a) })),
          ]}
        />
        <div className="@xl:-order-1 @xl:col-span-1 @5xl:order-none">
          <Headline
            mode={mode}
            scope={scope}
            regionLabel={region !== 'all' ? regionName(region) : null}
          />
        </div>
      </div>
      {mode === 'performance' ? (
        <p className="-mt-2 text-helper text-text-muted">
          {t('sg.mode.performance.note', { min: MIN_OUTCOMES })}
          {stage !== 'all' ? ` ${t('sg.mode.performance.noStage')}` : null}
        </p>
      ) : null}

      {view === 'map' ? (
        // The ranking sits under the Nile Delta inset and a chosen governorate's breakdown under the
        // national map, so the two columns stay level and the deck about as tall as the highlights.
        <Suspense
          fallback={
            <div className="flex flex-col gap-4">
              <SkeletonRows rows={6} label={t('sg.map.loading')} />
              {detail}
              {beside}
            </div>
          }
        >
          <EgyptMap
            cellOf={cellOf}
            tipOf={tipOf}
            selected={region}
            onSelect={(code: GovernorateCode) => pick(code)}
            below={
              <>
                <MapLegend mode={mode} max={max} />
                <p className="text-helper text-text-muted">{t('sg.map.attribution')}</p>
                {detail}
              </>
            }
            beside={beside}
          />
        </Suspense>
      ) : view === 'network' ? (
        <>
          <p className="text-helper text-text-muted">
            {t('sg.deck.networkScope', {
              scope:
                region !== 'all'
                  ? regionName(region)
                  : area !== 'all'
                    ? areaLabel(area)
                    : t('sg.deck.scopeAll'),
            })}
          </p>
          <OperationsNetwork rows={network.rows} totals={network.totals} base={base} />
        </>
      ) : (
        <RegionTable rows={[...governorates, ...others]} drill={drill} />
      )}
      {/* On the map, a chosen governorate's breakdown already carries this link. */}
      {view === 'map' && selected ? null : (
        <div className="flex justify-end">
          <DrillLink to={drill(region)}>
            {region !== 'all' ? t('sg.detail.open') : t('sg.detail.openWindow')}
          </DrillLink>
        </div>
      )}
    </div>
  );
}

function Headline({
  mode,
  scope,
  regionLabel,
}: {
  mode: MapMode;
  scope: RegionStats[];
  regionLabel: string | null;
}) {
  const sum = (pick: (s: RegionStats) => number) => scope.reduce((n, s) => n + pick(s), 0);
  const delivered = sum((s) => s.delivered);
  const outcomes = sum((s) => s.outcomes);
  const share = deliveredShare({ delivered, outcomes });
  let big: string;
  let unit: string;
  if (mode === 'performance') {
    big = share === null ? '—' : percent.format(share);
    unit =
      share === null
        ? t('sg.head.notRated', { outcomes, min: MIN_OUTCOMES })
        : t('sg.head.performance', { outcomes });
  } else if (mode === 'exceptions') {
    big = String(sum((s) => s.withIssues));
    unit = t('sg.head.exceptions');
  } else {
    const n = sum((s) => s.shipments);
    big = String(n);
    unit = n === 1 ? t('sg.head.shipmentsOne') : t('sg.head.shipments');
  }
  return (
    <p className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1 @xl:justify-end">
      <span className="tabular text-[2rem] leading-none font-semibold tracking-[-0.03em] text-text">
        {big}
      </span>
      <span className="text-label text-text-muted">
        {unit}
        {regionLabel ? ` · ${regionLabel}` : null}
      </span>
    </p>
  );
}

const swatch = (fill: string) => (
  <span
    aria-hidden="true"
    className="size-3 rounded-[3px] ring-1 ring-inset ring-deck-line"
    style={{ background: fill }}
  />
);

function MapLegend({ mode, max }: { mode: MapMode; max: number }) {
  const title = t(`sg.legend.${mode}` as MessageKey);
  const list = 'flex flex-wrap items-center gap-x-3 gap-y-1 text-helper text-text-muted';
  if (mode === 'performance') {
    return (
      <ul aria-label={title} className={list}>
        <li className="me-1 font-medium text-text">{title}</li>
        <li className="flex items-center gap-1.5">
          {swatch(modeFill(0, mode))}
          {t('sg.legend.notRated')}
        </li>
        {[1, 2, 3, 4, 5].map((step) => (
          <li key={step} className="tabular flex items-center gap-1.5">
            {swatch(modeFill(step, mode))}
            {step === 5 ? '80–100%' : `${(step - 1) * 20}–${step * 20 - 1}%`}
          </li>
        ))}
      </ul>
    );
  }
  if (max === 0) return null;
  return (
    <ul aria-label={title} className={list}>
      <li className="me-1 font-medium text-text">{title}</li>
      <li className="flex items-center gap-1.5">
        {swatch(modeFill(0, mode))}
        {t('sg.map.legendNone')}
      </li>
      {stepRanges(max).map(({ step, from, to }) => (
        <li key={step} className="tabular flex items-center gap-1.5">
          {swatch(modeFill(step, mode))}
          {from === to ? from : t('sg.map.legendRange', { from, to })}
        </li>
      ))}
    </ul>
  );
}

const valueText = (mode: MapMode, value: number) =>
  mode === 'performance' ? percent.format(value) : String(value);

function Ranking({
  mode,
  ranked,
  others,
  max,
  selected,
  onPick,
}: {
  mode: MapMode;
  ranked: { stats: RegionStats; value: number }[];
  others: RegionStats[];
  max: number;
  selected: GeoRegion | 'all';
  onPick: (region: GeoRegion) => void;
}) {
  const headingId = useId();
  const row = (stats: RegionStats, value: number | null) => {
    const step = isGovernorate(stats.region) ? modeStep(value, mode, max) : 0;
    const pressed = selected === stats.region;
    const width = mode === 'performance' ? (value ?? 0) : max > 0 ? (value ?? 0) / max : 0;
    return (
      <li key={stats.region}>
        <button
          type="button"
          aria-pressed={pressed}
          onClick={() => onPick(stats.region)}
          className={`grid min-h-8 w-full grid-cols-[0.75rem_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-0.5 rounded-control px-2 py-1 text-start text-label pointer-coarse:min-h-11 ${
            pressed ? 'bg-deck-raised ring-1 ring-inset ring-deck-accent' : 'hover:bg-deck-raised'
          }`}
        >
          {swatch(modeFill(step, mode))}
          <span className="min-w-0 truncate text-text">{regionName(stats.region)}</span>
          <span className="tabular font-semibold text-text">
            {value === null ? '—' : valueText(mode, value)}
          </span>
          <span
            aria-hidden="true"
            className="col-start-2 col-end-4 h-1 overflow-hidden rounded-full bg-deck-sunken"
          >
            <span
              className="block h-1 rounded-full"
              style={{
                width: `${Math.round(width * 100)}%`,
                background: modeFill(Math.max(step, 3), mode),
              }}
            />
          </span>
        </button>
      </li>
    );
  };
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 id={headingId} className="text-label font-semibold text-text">
        {t(`sg.rank.${mode}` as MessageKey)}
      </h3>
      <p className="text-helper text-text-muted">{t('sg.rank.hint')}</p>
      {ranked.length === 0 ? (
        <p className="py-2 text-helper text-text-muted">{t('sg.rank.none')}</p>
      ) : (
        <ol
          aria-labelledby={headingId}
          className="flex max-h-[19rem] flex-col gap-0.5 overflow-y-auto pe-1 [scrollbar-width:thin]"
        >
          {ranked.map((r) => row(r.stats, r.value))}
        </ol>
      )}
      {others.length > 0 ? (
        <ul className="mt-1 flex flex-col gap-0.5 border-t border-deck-line pt-2">
          {others.map((s) => row(s, metricOf(s, mode)))}
        </ul>
      ) : null}
    </div>
  );
}

function RegionDetail({
  stats,
  geo,
  onClear,
  to,
}: {
  stats: RegionStats;
  geo: ShipmentGeography;
  onClear: () => void;
  to: string;
}) {
  const share = deliveredShare(stats);
  const carriers = Object.entries(stats.carriers)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
  const name = (id: string) => geo.carriers.find((c) => c.id === id)?.displayName ?? id;
  const stages = STAGES.filter((s) => stats.stages[s] > 0);
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="rounded-panel border border-deck-line bg-deck-raised p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-helper text-text-muted">{t('sg.detail.label')}</p>
          <h3 id={titleId} className="truncate text-section-title font-semibold text-text">
            {regionName(stats.region)}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClear}
          aria-label={t('sg.detail.clear')}
          className="flex size-9 shrink-0 items-center justify-center rounded-control text-text-muted hover:bg-deck-sunken hover:text-text pointer-coarse:size-11"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>
      <dl className="tabular mt-3 grid grid-cols-1 gap-1 text-label">
        <div className="flex justify-between gap-3">
          <dt className="text-text-muted">{t('sg.mode.shipments')}</dt>
          <dd className="font-semibold text-text">{stats.shipments}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-text-muted">{t('sg.mode.exceptions')}</dt>
          <dd className="font-semibold text-text">{stats.withIssues}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-text-muted">{t('sg.mode.performance')}</dt>
          <dd className="text-end font-semibold text-text">
            {share === null
              ? t('sg.detail.notRated', { outcomes: stats.outcomes, min: MIN_OUTCOMES })
              : t('sg.detail.share', {
                  share: percent.format(share),
                  delivered: stats.delivered,
                  outcomes: stats.outcomes,
                })}
          </dd>
        </div>
      </dl>
      {stages.length > 0 ? (
        <>
          <h4 className="mt-4 text-helper font-medium text-text-muted">{t('sg.detail.stages')}</h4>
          <ul className="tabular mt-1 flex flex-col gap-0.5 text-label">
            {stages.map((s) => (
              <li key={s} className="flex justify-between gap-3">
                <span className="text-text">{stageLabel(s)}</span>
                <span className="font-semibold text-text">{stats.stages[s]}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {carriers.length > 0 ? (
        <>
          <h4 className="mt-4 text-helper font-medium text-text-muted">
            {t('sg.detail.carriers')}
          </h4>
          <ul className="tabular mt-1 flex flex-col gap-0.5 text-label">
            {carriers.map(([id, n]) => (
              <li key={id} className="flex justify-between gap-3">
                <bdi className="min-w-0 truncate text-text">{name(id)}</bdi>
                <span className="font-semibold text-text">{n}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {!isGovernorate(stats.region) ? (
        <p className="mt-3 text-helper text-text-muted">{t('sg.detail.noFilter')}</p>
      ) : null}
      <div className="mt-3">
        <DrillLink to={to}>{t('sg.detail.open')}</DrillLink>
      </div>
    </section>
  );
}

function RegionTable({
  rows,
  drill,
}: {
  rows: RegionStats[];
  drill: (region: GeoRegion) => string;
}) {
  const sorted = [...rows].sort(
    (a, b) => b.shipments - a.shipments || a.region.localeCompare(b.region),
  );
  const th = 'px-3 py-2 text-start text-helper font-medium text-text-muted';
  const num = 'tabular px-3 py-2 text-end text-text';
  return (
    <div
      className="relative overflow-x-auto rounded-control border border-deck-line"
      tabIndex={0}
      role="region"
      aria-label={t('sg.table.caption')}
    >
      <table className="w-full min-w-[44rem] border-collapse text-label">
        <caption className="sr-only">{t('sg.table.caption')}</caption>
        <thead className="bg-deck-sunken">
          <tr>
            <th scope="col" className={th}>
              {t('sg.table.governorate')}
            </th>
            <th scope="col" className={th}>
              {t('sg.table.area')}
            </th>
            <th scope="col" className={`${th} text-end`}>
              {t('sg.table.shipments')}
            </th>
            <th scope="col" className={`${th} text-end`}>
              {t('sg.table.issues')}
            </th>
            <th scope="col" className={`${th} text-end`}>
              {t('sg.table.delivered')}
            </th>
            <th scope="col" className={`${th} text-end`}>
              {t('sg.table.finished')}
            </th>
            <th scope="col" className={`${th} text-end`}>
              {t('sg.table.share')}
            </th>
            <th scope="col" className={th}>
              {t('sg.table.view')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-deck-line">
          {sorted.map((s) => {
            const share = deliveredShare(s);
            const area = areaOf(s.region);
            return (
              <tr key={s.region} className="hover:bg-deck-raised">
                <th scope="row" className="px-3 py-2 text-start font-medium text-text">
                  {regionName(s.region)}
                </th>
                <td className="px-3 py-2 text-text-muted">
                  {area ? areaLabel(area) : t('sg.table.noArea')}
                </td>
                <td className={num}>{s.shipments}</td>
                <td className={num}>{s.withIssues}</td>
                <td className={num}>{s.delivered}</td>
                <td className={num}>{s.outcomes}</td>
                <td className={num}>{share === null ? '—' : percent.format(share)}</td>
                <td className="px-3 py-2">
                  <Link
                    to={drill(s.region)}
                    className="inline-flex min-h-9 items-center font-medium text-action-text underline-offset-2 hover:underline pointer-coarse:min-h-11"
                  >
                    <span aria-hidden="true">{t('sg.table.view')}</span>
                    <span className="sr-only">
                      {t('sg.table.viewRow', { name: regionName(s.region) })}
                    </span>
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
