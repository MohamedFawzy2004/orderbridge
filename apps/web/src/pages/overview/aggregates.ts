import { useQuery } from '@tanstack/react-query';
import {
  SHIPMENT_STATUSES,
  type GeoRegion,
  type GovernorateCode,
  type ShipmentGeography,
  type ShipmentStatus,
  type ShipmentTransitions,
} from '@orderbridge/contracts';
import { api } from '../../api/client';
import { BRANCH_STAGES, MAIN_STAGES, STAGE_OF, type MapStage, type NetUnit } from './model';

/**
 * Server aggregates behind the Overview deck, status flow and carrier heatmap (signature redesign).
 * Every number here is counted by the server for the selected window; the client only filters and
 * groups the returned cells, never extrapolates.
 */
export const WINDOW_DAYS = ['7', '30', '90'] as const;
export type WindowDays = (typeof WINDOW_DAYS)[number];

const STALE = 30_000;

export function useShipmentGeography(workspaceId: string, days: WindowDays) {
  return useQuery({
    // Starts with ['shipments', ws] so shipment mutations refresh it.
    queryKey: ['shipments', workspaceId, 'geography', days],
    queryFn: ({ signal }) =>
      api<{ data: ShipmentGeography }>(
        'GET',
        `/workspaces/${workspaceId}/reports/shipments-by-governorate?days=${days}`,
        { signal },
      ).then((r) => r.data),
    staleTime: STALE,
    retry: false,
  });
}

export function useShipmentTransitions(workspaceId: string, days: WindowDays) {
  return useQuery({
    queryKey: ['shipments', workspaceId, 'transitions', days],
    queryFn: ({ signal }) =>
      api<{ data: ShipmentTransitions }>(
        'GET',
        `/workspaces/${workspaceId}/reports/shipment-transitions?days=${days}`,
        { signal },
      ).then((r) => r.data),
    staleTime: STALE,
    retry: false,
  });
}

export interface DeckFilter {
  carrier: string | 'all';
  issuesOnly: boolean;
  region: GeoRegion | 'all';
  /** One delivery stage only (default: every stage). */
  stage?: MapStage | 'all';
  /** One area of Egypt only (default: the whole country). */
  area?: AreaKey | 'all';
}

const carrierName = (geo: ShipmentGeography, id: string) =>
  geo.carriers.find((c) => c.id === id)?.displayName ?? id;

/** The geography cells a filter keeps; with `issuesOnly`, only shipments with an open issue. */
export function unitsOf(geo: ShipmentGeography, filter: DeckFilter): NetUnit[] {
  const units: NetUnit[] = [];
  for (const cell of geo.cells) {
    if (filter.carrier !== 'all' && cell.carrierAccountId !== filter.carrier) continue;
    if (filter.region !== 'all' && cell.region !== filter.region) continue;
    if (filter.stage && filter.stage !== 'all' && STAGE_OF[cell.status] !== filter.stage) continue;
    if (filter.area && filter.area !== 'all' && areaOf(cell.region) !== filter.area) continue;
    const count = filter.issuesOnly ? cell.withOpenIssues : cell.shipments;
    if (count === 0) continue;
    units.push({
      carrierId: cell.carrierAccountId,
      carrierName: carrierName(geo, cell.carrierAccountId),
      status: cell.status,
      count,
      withIssues: cell.withOpenIssues,
      openIssues: cell.withOpenIssues,
    });
  }
  return units;
}

export interface RegionTotal {
  region: GeoRegion;
  shipments: number;
  withIssues: number;
}

/** Shipments per region for a carrier / issues filter (the region filter is ignored here). */
export function regionTotals(
  geo: ShipmentGeography,
  filter: Omit<DeckFilter, 'region'>,
): Map<GeoRegion, RegionTotal> {
  const totals = new Map<GeoRegion, RegionTotal>();
  for (const cell of geo.cells) {
    if (filter.carrier !== 'all' && cell.carrierAccountId !== filter.carrier) continue;
    const count = filter.issuesOnly ? cell.withOpenIssues : cell.shipments;
    if (count === 0) continue;
    const total = totals.get(cell.region) ?? { region: cell.region, shipments: 0, withIssues: 0 };
    total.shipments += count;
    total.withIssues += cell.withOpenIssues;
    totals.set(cell.region, total);
  }
  return totals;
}

export const isGovernorate = (region: GeoRegion): region is GovernorateCode =>
  region.startsWith('EG-');

/**
 * Colour step 1–5 of a count against the largest count shown (0 = no shipments). Steps are equal
 * fifths of the maximum, so the legend can state each step's range exactly.
 */
export function stepOf(value: number, max: number): 0 | 1 | 2 | 3 | 4 | 5 {
  if (value <= 0 || max <= 0) return 0;
  return Math.min(5, Math.max(1, Math.ceil((value / max) * 5))) as 1 | 2 | 3 | 4 | 5;
}

/** Inclusive count range of each step for a maximum (steps with no whole number are omitted). */
export function stepRanges(max: number): { step: 1 | 2 | 3 | 4 | 5; from: number; to: number }[] {
  const ranges: { step: 1 | 2 | 3 | 4 | 5; from: number; to: number }[] = [];
  let from = 1;
  for (const step of [1, 2, 3, 4, 5] as const) {
    const to = Math.floor((max * step) / 5);
    if (to >= from) {
      ranges.push({ step, from, to });
      from = to + 1;
    }
  }
  return ranges;
}

/* ---------- Map modes (final signature) ---------- */

/**
 * Areas of Egypt used to narrow the map: a display grouping of the 27 governorates along the
 * usual statistical regions, not an administrative unit (docs/design/signature/FINAL.md).
 */
export const AREAS = {
  cairo: ['EG-C', 'EG-GZ', 'EG-KB'],
  delta: ['EG-DK', 'EG-GH', 'EG-MNF', 'EG-BH', 'EG-KFS', 'EG-DT', 'EG-SHR'],
  north: ['EG-ALX', 'EG-MT'],
  canal: ['EG-IS', 'EG-PTS', 'EG-SUZ', 'EG-SIN', 'EG-JS'],
  upper: ['EG-FYM', 'EG-BNS', 'EG-MN', 'EG-AST', 'EG-SHG', 'EG-KN', 'EG-LX', 'EG-ASN'],
  frontier: ['EG-BA', 'EG-WAD'],
} as const satisfies Record<string, readonly GovernorateCode[]>;
export type AreaKey = keyof typeof AREAS;
export const AREA_KEYS = Object.keys(AREAS) as AreaKey[];

/** The area of a governorate; unrecognized and missing governorates belong to none. */
export function areaOf(region: GeoRegion): AreaKey | null {
  for (const key of AREA_KEYS) {
    if ((AREAS[key] as readonly string[]).includes(region)) return key;
  }
  return null;
}

/** What the map colours: shipments counted, delivered share of finished shipments, or issues. */
export type MapMode = 'shipments' | 'performance' | 'exceptions';
export const MAP_MODES: readonly MapMode[] = ['shipments', 'performance', 'exceptions'];

/**
 * Statuses that end a delivery attempt one way or the other: the denominator of the delivered
 * share. Cancelled (never attempted) and unknown (unmapped) shipments are left out, as are the
 * ones still moving.
 */
export const OUTCOME_STATUSES: readonly ShipmentStatus[] = [
  'DELIVERED',
  'DELIVERY_FAILED',
  'RETURN_INITIATED',
  'RETURN_IN_TRANSIT',
  'RETURNED',
  'LOST',
];
/** Below this many finished shipments a governorate gets no share (too few to compare). */
export const MIN_OUTCOMES = 3;

export interface RegionStats {
  region: GeoRegion;
  /** Shipments counted under the carrier and stage filters. */
  shipments: number;
  /** Of those, shipments with at least one open issue. */
  withIssues: number;
  /** Carrier filter only (the stage filter does not apply): delivered, and finished. */
  delivered: number;
  outcomes: number;
  stages: Record<MapStage, number>;
  carriers: Record<string, number>;
}

const emptyStages = (): Record<MapStage, number> => ({
  prep: 0,
  picked: 0,
  transit: 0,
  out: 0,
  delivered: 0,
  failed: 0,
  returning: 0,
  stopped: 0,
});

/** Per-region numbers for the map, ranking, detail panel and table, from the server cells. */
export function regionStats(
  geo: ShipmentGeography,
  filter: { carrier: string | 'all'; stage: MapStage | 'all' },
): Map<GeoRegion, RegionStats> {
  const out = new Map<GeoRegion, RegionStats>();
  for (const cell of geo.cells) {
    if (filter.carrier !== 'all' && cell.carrierAccountId !== filter.carrier) continue;
    const stats = out.get(cell.region) ?? {
      region: cell.region,
      shipments: 0,
      withIssues: 0,
      delivered: 0,
      outcomes: 0,
      stages: emptyStages(),
      carriers: {},
    };
    if (cell.status === 'DELIVERED') stats.delivered += cell.shipments;
    if (OUTCOME_STATUSES.includes(cell.status)) stats.outcomes += cell.shipments;
    const stage = STAGE_OF[cell.status];
    if (filter.stage === 'all' || filter.stage === stage) {
      stats.shipments += cell.shipments;
      stats.withIssues += cell.withOpenIssues;
      stats.stages[stage] += cell.shipments;
      stats.carriers[cell.carrierAccountId] =
        (stats.carriers[cell.carrierAccountId] ?? 0) + cell.shipments;
    }
    out.set(cell.region, stats);
  }
  return out;
}

/** Delivered share 0–1 of finished shipments, or null when fewer than MIN_OUTCOMES finished. */
export function deliveredShare(stats: Pick<RegionStats, 'delivered' | 'outcomes'>): number | null {
  return stats.outcomes >= MIN_OUTCOMES ? stats.delivered / stats.outcomes : null;
}

/** The number a mode ranks and colours by (null: nothing to rate for this region). */
export function metricOf(stats: RegionStats | undefined, mode: MapMode): number | null {
  if (mode === 'performance') return stats ? deliveredShare(stats) : null;
  if (!stats) return 0;
  return mode === 'exceptions' ? stats.withIssues : stats.shipments;
}

/**
 * Colour step 1–5 for a mode. Counts are fifths of the largest count shown (stepOf); a delivered
 * share is fifths of 100 % (0–19 % is step 1, 80–100 % is step 5), so it does not depend on the
 * other governorates. 0 means no colour (no shipments, or too few finished to rate).
 */
export function modeStep(value: number | null, mode: MapMode, max: number): 0 | 1 | 2 | 3 | 4 | 5 {
  if (value === null) return 0;
  if (mode === 'performance') return Math.min(5, Math.floor(value * 5) + 1) as 1 | 2 | 3 | 4 | 5;
  return stepOf(value, max);
}

/** CSS variable of a step's fill for a mode; step 0 is the empty fill. */
export function modeFill(step: number, mode: MapMode): string {
  if (step === 0) return 'var(--color-deck-empty)';
  const ramp = mode === 'performance' ? 'perf' : mode === 'exceptions' ? 'risk' : 'geo';
  return `var(--color-${ramp}-${step})`;
}

/** Normalized statuses of one stage, in contract order (for the shipment list filter). */
export function statusesOf(stage: MapStage): ShipmentStatus[] {
  return SHIPMENT_STATUSES.filter((status) => STAGE_OF[status] === stage);
}

/**
 * The shipment list filtered to what a map selection counted: governorate, carrier, stage and the
 * window start (shipments are counted by creation time). Unrecognized or missing governorates
 * cannot be filtered on, so they link to the window only.
 */
export function drillPath(
  base: string,
  selection: {
    region: GeoRegion | 'all';
    carrier: string | 'all';
    stage: MapStage | 'all';
    windowStart: string;
  },
): string {
  const q = new URLSearchParams();
  if (selection.region !== 'all' && isGovernorate(selection.region)) {
    q.set('governorate', selection.region);
  }
  if (selection.carrier !== 'all') q.set('carrierAccountId', selection.carrier);
  if (selection.stage !== 'all') q.set('status', statusesOf(selection.stage).join(','));
  q.set('from', selection.windowStart);
  return `${base}/shipments?${q.toString()}`;
}

/* ---------- Status flow (stage-level Sankey) ---------- */

export const FLOW_COLUMNS: Record<MapStage, { col: number; row: 0 | 1 }> = {
  prep: { col: 0, row: 0 },
  picked: { col: 1, row: 0 },
  transit: { col: 2, row: 0 },
  stopped: { col: 2, row: 1 },
  out: { col: 3, row: 0 },
  delivered: { col: 4, row: 0 },
  failed: { col: 4, row: 1 },
  returning: { col: 5, row: 0 },
};

export interface FlowLink {
  from: MapStage;
  to: MapStage;
  count: number;
  /** Goes back along the journey (a re-attempt after a failure, for example). */
  backward: boolean;
}

export interface Flow {
  links: FlowLink[];
  /** Status changes inside one stage (e.g. return initiated → return in transit). */
  withinStage: number;
  total: number;
}

/** Applied status changes grouped by stage, for one carrier or all. */
export function flowOf(transitions: ShipmentTransitions, carrier: string | 'all'): Flow {
  const links = new Map<string, FlowLink>();
  let withinStage = 0;
  let total = 0;
  for (const row of transitions.transitions) {
    if (carrier !== 'all' && row.carrierAccountId !== carrier) continue;
    total += row.count;
    const from = STAGE_OF[row.from];
    const to = STAGE_OF[row.to];
    if (from === to) {
      withinStage += row.count;
      continue;
    }
    const key = `${from}>${to}`;
    const link = links.get(key) ?? {
      from,
      to,
      count: 0,
      backward: FLOW_COLUMNS[to].col < FLOW_COLUMNS[from].col,
    };
    link.count += row.count;
    links.set(key, link);
  }
  const order = [...MAIN_STAGES, ...BRANCH_STAGES] as MapStage[];
  const rank = (s: MapStage) => order.indexOf(s);
  return {
    links: [...links.values()].sort(
      (a, b) => rank(a.from) - rank(b.from) || rank(a.to) - rank(b.to),
    ),
    withinStage,
    total,
  };
}
