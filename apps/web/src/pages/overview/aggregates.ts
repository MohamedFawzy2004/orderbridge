import { useQuery } from '@tanstack/react-query';
import type {
  GeoRegion,
  GovernorateCode,
  ShipmentGeography,
  ShipmentTransitions,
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
}

const carrierName = (geo: ShipmentGeography, id: string) =>
  geo.carriers.find((c) => c.id === id)?.displayName ?? id;

/** The geography cells a filter keeps; with `issuesOnly`, only shipments with an open issue. */
export function unitsOf(geo: ShipmentGeography, filter: DeckFilter): NetUnit[] {
  const units: NetUnit[] = [];
  for (const cell of geo.cells) {
    if (filter.carrier !== 'all' && cell.carrierAccountId !== filter.carrier) continue;
    if (filter.region !== 'all' && cell.region !== filter.region) continue;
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
