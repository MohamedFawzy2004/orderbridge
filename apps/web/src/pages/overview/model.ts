import type {
  ExceptionCategory,
  ExceptionCounts,
  ExceptionListItem,
  ExceptionSeverity,
  OrderListItem,
  Shipment,
  ShipmentStatus,
} from '@orderbridge/contracts';

/**
 * Operations overview aggregation (SCR-04 operational snapshot, DESIGN_SYSTEM §9.5). Pure functions
 * over the records the existing list endpoints return. Every result says whether it is exact (all
 * records counted) or drawn from a sample (first page only), so the page never presents a sample
 * as a total.
 */

/* ---------- SLA state of open issues ---------- */

export type SlaSummary =
  | { exact: true; total: number; breached: number; dueSoon: number; onTrack: number }
  | {
      exact: false;
      total: number;
      breached: number;
      notBreached: number;
      /** Due-soon issues seen in the sample: a lower bound, never an estimate. */
      dueSoonAtLeast: number;
      sampleSize: number;
    };

/**
 * `counts` are the server's exact tab counts; `sample` is the first page of the default tab (ordered
 * breached → severity → due time, docs/02 §6.3.3); `complete` is `!page.hasMore`.
 */
export function summarizeSla(
  counts: ExceptionCounts,
  sample: readonly ExceptionListItem[],
  complete: boolean,
): SlaSummary {
  const breached = counts.breached;
  if (complete) {
    const sampleBreached = sample.filter((i) => i.breachedAt !== null).length;
    const dueSoon = sample.filter((i) => i.breachedAt === null && i.dueSoon).length;
    const total = sample.length;
    return {
      exact: true,
      total,
      breached: sampleBreached,
      dueSoon,
      onTrack: total - sampleBreached - dueSoon,
    };
  }
  return {
    exact: false,
    total: counts.all,
    breached,
    notBreached: Math.max(counts.all - breached, 0),
    dueSoonAtLeast: sample.filter((i) => i.breachedAt === null && i.dueSoon).length,
    sampleSize: sample.length,
  };
}

/** Share of open issues not past their deadline, rounded down (never rounds a breach away). */
export function withinSlaPercent(total: number, breached: number): number | null {
  if (total <= 0) return null;
  return Math.floor(((total - breached) / total) * 100);
}

/* ---------- Exception mix ---------- */

export function countBy<T, K extends string>(
  items: readonly T[],
  keyOf: (item: T) => K,
  order: readonly K[],
): { key: K; value: number }[] {
  const counts = new Map<K, number>();
  for (const item of items) counts.set(keyOf(item), (counts.get(keyOf(item)) ?? 0) + 1);
  return order.map((key) => ({ key, value: counts.get(key) ?? 0 }));
}

export const SEVERITY_ORDER: readonly ExceptionSeverity[] = ['S1', 'S2', 'S3', 'S4'];
export const CATEGORY_ORDER: readonly ExceptionCategory[] = [
  'LOGISTICS',
  'DATA',
  'COMMERCIAL',
  'RETURNS',
  'COD',
  'INTEGRATION',
];

/* ---------- Shipment network (Operations map) ---------- */

export const MAIN_STAGES = ['prep', 'picked', 'transit', 'out', 'delivered'] as const;
export const BRANCH_STAGES = ['failed', 'returning', 'stopped'] as const;
export type MapStage = (typeof MAIN_STAGES)[number] | (typeof BRANCH_STAGES)[number];

/** Where a normalized shipment status sits on the map. Each status maps to exactly one stage. */
export const STAGE_OF: Record<ShipmentStatus, MapStage> = {
  CREATED: 'prep',
  READY_FOR_PICKUP: 'prep',
  PICKED_UP: 'picked',
  IN_TRANSIT: 'transit',
  OUT_FOR_DELIVERY: 'out',
  DELIVERED: 'delivered',
  DELIVERY_FAILED: 'failed',
  RETURN_INITIATED: 'returning',
  RETURN_IN_TRANSIT: 'returning',
  RETURNED: 'returning',
  LOST: 'stopped',
  CANCELLED: 'stopped',
  UNKNOWN: 'stopped',
};

export interface StageCell {
  count: number;
  /** Shipments in this cell with at least one open issue. */
  withIssues: number;
}

export interface CarrierRow {
  /** Carrier account id, or `other` for the folded remainder. */
  key: string;
  name: string;
  total: number;
  cells: Record<MapStage, StageCell>;
  openIssues: number;
}

function emptyCells(): Record<MapStage, StageCell> {
  const cells = {} as Record<MapStage, StageCell>;
  for (const stage of [...MAIN_STAGES, ...BRANCH_STAGES])
    cells[stage] = { count: 0, withIssues: 0 };
  return cells;
}

/**
 * A number of shipments of one carrier in one status: one shipment from the list, or one cell of
 * the server's aggregate. `openIssues` counts issues (list) or shipments with issues (aggregate).
 */
export interface NetUnit {
  carrierId: string;
  carrierName: string;
  status: ShipmentStatus;
  count: number;
  withIssues: number;
  openIssues: number;
}

function addTo(row: CarrierRow, unit: NetUnit) {
  const cell = row.cells[STAGE_OF[unit.status]];
  cell.count += unit.count;
  cell.withIssues += unit.withIssues;
  row.total += unit.count;
  row.openIssues += unit.openIssues;
}

export const unitOfShipment = (shipment: Shipment): NetUnit => ({
  carrierId: shipment.carrierAccountId,
  carrierName: shipment.carrierDisplayName,
  status: shipment.status,
  count: 1,
  withIssues: shipment.openExceptionCount > 0 ? 1 : 0,
  openIssues: shipment.openExceptionCount,
});

/**
 * Shipments by carrier and stage. The `maxCarriers` busiest carriers get their own row; the rest are
 * folded into one `other` row so the map stays readable. `totals` sums every shipment.
 */
export function buildNetwork(
  shipments: readonly Shipment[],
  maxCarriers = 4,
  otherName = 'Other',
): { rows: CarrierRow[]; totals: CarrierRow } {
  return buildNetworkFromUnits(shipments.map(unitOfShipment), maxCarriers, otherName);
}

export function buildNetworkFromUnits(
  units: readonly NetUnit[],
  maxCarriers = 4,
  otherName = 'Other',
): { rows: CarrierRow[]; totals: CarrierRow } {
  const byCarrier = new Map<string, CarrierRow>();
  const totals: CarrierRow = {
    key: 'all',
    name: 'all',
    total: 0,
    cells: emptyCells(),
    openIssues: 0,
  };
  for (const unit of units) {
    let row = byCarrier.get(unit.carrierId);
    if (!row) {
      row = {
        key: unit.carrierId,
        name: unit.carrierName,
        total: 0,
        cells: emptyCells(),
        openIssues: 0,
      };
      byCarrier.set(unit.carrierId, row);
    }
    addTo(row, unit);
    addTo(totals, unit);
  }
  const ranked = [...byCarrier.values()].sort(
    (a, b) => b.total - a.total || a.name.localeCompare(b.name),
  );
  if (ranked.length <= maxCarriers) return { rows: ranked, totals };
  const kept = ranked.slice(0, maxCarriers - 1);
  const other: CarrierRow = {
    key: 'other',
    name: otherName,
    total: 0,
    cells: emptyCells(),
    openIssues: 0,
  };
  for (const row of ranked.slice(maxCarriers - 1)) {
    other.total += row.total;
    other.openIssues += row.openIssues;
    for (const stage of [...MAIN_STAGES, ...BRANCH_STAGES]) {
      other.cells[stage].count += row.cells[stage].count;
      other.cells[stage].withIssues += row.cells[stage].withIssues;
    }
  }
  return { rows: [...kept, other], totals };
}

/** Delivered share of a carrier's shipments in the sample, rounded down; null when it has none. */
export function deliveredPercent(row: CarrierRow): number | null {
  if (row.total === 0) return null;
  return Math.floor((row.cells.delivered.count / row.total) * 100);
}

/* ---------- Orders per day ---------- */

/** `YYYY-MM-DD` of an instant in an IANA time zone. */
export function dayKey(iso: string | Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(typeof iso === 'string' ? new Date(iso) : iso);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** UTC instant of local midnight, `daysAgo` days before `now`'s local date, in `timeZone`. */
export function startOfLocalDay(now: Date, timeZone: string, daysAgo = 0): Date {
  const [y, m, d] = dayKey(now, timeZone).split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d - daysAgo);
  // Offset of the zone at that wall-clock midnight: format the guess back and compare.
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(guess));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asIfUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return new Date(guess - (asIfUtc - guess));
}

export interface DayBucket {
  key: string;
  /** Orders placed that local day, or null when that day is not fully covered by loaded rows. */
  value: number | null;
}

/**
 * Orders per local day for the `days` days ending today. When `complete` is false (more orders exist
 * than were loaded, newest first), days on or before the oldest loaded order's day are not fully
 * covered and come back as null instead of an undercount.
 */
export function ordersPerDay(
  orders: readonly Pick<OrderListItem, 'placedAt'>[],
  now: Date,
  timeZone: string,
  complete: boolean,
  days = 7,
): DayBucket[] {
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1)
    keys.push(dayKey(startOfLocalDay(now, timeZone, i), timeZone));
  const counts = new Map<string, number>();
  for (const order of orders) {
    const key = dayKey(order.placedAt, timeZone);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const oldestLoaded =
    orders.length > 0 ? dayKey(orders[orders.length - 1]!.placedAt, timeZone) : null;
  return keys.map((key) => ({
    key,
    value:
      !complete && oldestLoaded !== null && key <= oldestLoaded ? null : (counts.get(key) ?? 0),
  }));
}
