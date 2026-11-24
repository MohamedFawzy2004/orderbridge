import { z } from 'zod';
import { EG_GOVERNORATE_CODES } from './geography.js';
import type { Role } from './roles.js';
import { ShipmentStatusSchema } from './shipments.js';

/**
 * KPI-01 … KPI-08 (FR-051, PRD §9, M7 D-1). The server computes every KPI from the database for one
 * reporting window in the workspace time zone; the browser never derives a KPI from a page of
 * records. A KPI whose data-quality precondition fails is `INSUFFICIENT_DATA`, never a guess.
 */
export const KPI_IDS = [
  'KPI-01',
  'KPI-02',
  'KPI-03',
  'KPI-04',
  'KPI-05',
  'KPI-06',
  'KPI-07',
  'KPI-08',
] as const;
export const KpiIdSchema = z.enum(KPI_IDS);
export type KpiId = z.infer<typeof KpiIdSchema>;

/** `current` = the week or month that contains now (to date); `previous` = the one before it. */
export const KpiPeriodSchema = z.enum(['current', 'previous']);
export type KpiPeriod = z.infer<typeof KpiPeriodSchema>;

export const KpiQuerySchema = z.object({ period: KpiPeriodSchema.default('current') }).strict();

/**
 * WEEK: Saturday 00:00 to the next Saturday 00:00 local (DR-023). MONTH: the 1st 00:00 local to
 * the next 1st. LIVE: a snapshot at `asOf` (KPI-03; there is no daily snapshot history yet).
 * `end` is exclusive.
 */
export const KpiWindowSchema = z.object({
  kind: z.enum(['WEEK', 'MONTH', 'LIVE']),
  start: z.iso.datetime(),
  end: z.iso.datetime(),
});
export type KpiWindow = z.infer<typeof KpiWindowSchema>;

export const KPI_INSUFFICIENT_REASONS = [
  /** Nothing in the window to count (an empty denominator or sample). */
  'NO_DATA',
  /** A counted COD line is not in EGP; amounts in different currencies are never added. */
  'NON_EGP_LINES',
  /** A counted COD line has no expected amount (no fee agreement applied to it). */
  'MISSING_EXPECTED_AMOUNT',
] as const;
export const KpiInsufficientReasonSchema = z.enum(KPI_INSUFFICIENT_REASONS);
export type KpiInsufficientReason = z.infer<typeof KpiInsufficientReasonSchema>;

const MinorTextSchema = z.string().regex(/^-?\d+$/);

export const KpiValueSchema = z.discriminatedUnion('kind', [
  /** Shown as a percentage by the client: numerator / denominator. */
  z.object({
    kind: z.literal('RATIO'),
    numerator: z.number().int().min(0),
    denominator: z.number().int().min(1),
  }),
  /** Median in whole seconds (an even sample takes the mean of the two middle values). */
  z.object({
    kind: z.literal('MEDIAN_DURATION'),
    medianSeconds: z.number().int().min(0),
    sampleSize: z.number().int().min(1),
  }),
  /**
   * KPI-05: Σ over shipments of |Σ actual − expected| in piasters (K-1, DR-056), plus Σ expected
   * of the month (once per shipment) for the % view. `lineCount` counts the lines waiting in review.
   */
  z.object({
    kind: z.literal('AMOUNT'),
    currency: z.literal('EGP'),
    amountMinor: MinorTextSchema,
    lineCount: z.number().int().min(0),
    monthExpectedMinor: MinorTextSchema,
  }),
]);
export type KpiValue = z.infer<typeof KpiValueSchema>;

export const KpiResultSchema = z.object({
  id: KpiIdSchema,
  /** RESTRICTED: the caller's role may see this KPI exists but not its amount (VIEWER, KPI-05). */
  status: z.enum(['OK', 'INSUFFICIENT_DATA', 'RESTRICTED']),
  reason: KpiInsufficientReasonSchema.nullable(),
  window: KpiWindowSchema,
  value: KpiValueSchema.nullable(),
});
export type KpiResult = z.infer<typeof KpiResultSchema>;

export const KpiOverviewSchema = z.object({
  timezone: z.string(),
  weekStartsOn: z.literal('SAT'),
  period: KpiPeriodSchema,
  asOf: z.iso.datetime(),
  /** The workspace holds fictional demo data only; the client labels every tile as such. */
  demoData: z.boolean(),
  /** Only the KPIs the caller's role may see (FINANCE: KPI-04 … KPI-06). */
  kpis: z.array(KpiResultSchema),
});
export type KpiOverview = z.infer<typeof KpiOverviewSchema>;

export const KpiOverviewResponseSchema = z.object({ data: KpiOverviewSchema });

/** Role visibility (M7 D-1 on top of `report.read`). SUPPORT_AGENT has no `report.read`. */
export const KPI_VISIBILITY = {
  OWNER: KPI_IDS,
  OPERATIONS_MANAGER: KPI_IDS,
  FINANCE: ['KPI-04', 'KPI-05', 'KPI-06'],
  VIEWER: KPI_IDS,
  SUPPORT_AGENT: [],
} as const satisfies Record<Role, readonly KpiId[]>;

/** KPIs whose value is an amount of money: a VIEWER sees them as RESTRICTED. */
export const KPI_AMOUNTS: readonly KpiId[] = ['KPI-05'];

/* ---------- Shipment aggregates for the Overview map and flow chart (signature redesign) ---------- */

/**
 * Rolling window ending now: shipments created (geography) or transitions that happened
 * (flow) in the last 7, 30 or 90 days. Counts only; no address, customer or tracking number.
 */
export const AggregateWindowQuerySchema = z
  .object({ days: z.enum(['7', '30', '90']).default('30') })
  .strict();
export type AggregateWindowQuery = z.infer<typeof AggregateWindowQuerySchema>;

const AggregateHeaderSchema = z.object({
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  /** `end` = `asOf`; `start` = `end` minus `days` × 24 h. */
  window: z.object({ start: z.iso.datetime(), end: z.iso.datetime() }),
  asOf: z.iso.datetime(),
  demoData: z.boolean(),
  carriers: z.array(z.object({ id: z.uuid(), displayName: z.string() })),
});

/**
 * A governorate code, `UNRECOGNIZED` (the order's governorate text matches none of the 27) or
 * `NOT_GIVEN` (the order has no shipping governorate).
 */
export const GeoRegionSchema = z.union([
  z.enum(EG_GOVERNORATE_CODES),
  z.literal('UNRECOGNIZED'),
  z.literal('NOT_GIVEN'),
]);
export type GeoRegion = z.infer<typeof GeoRegionSchema>;

export const ShipmentGeographySchema = AggregateHeaderSchema.extend({
  /** One row per region × carrier × current status with at least one shipment. */
  cells: z.array(
    z.object({
      region: GeoRegionSchema,
      carrierAccountId: z.uuid(),
      status: ShipmentStatusSchema,
      shipments: z.number().int().min(1),
      /** Of those, shipments with at least one open issue now. */
      withOpenIssues: z.number().int().min(0),
    }),
  ),
});
export type ShipmentGeography = z.infer<typeof ShipmentGeographySchema>;
export const ShipmentGeographyResponseSchema = z.object({ data: ShipmentGeographySchema });

export const ShipmentTransitionsSchema = AggregateHeaderSchema.extend({
  /**
   * Applied carrier events whose provider time falls in the window and that changed the status
   * (`from` ≠ `to`), counted per carrier. Events that were not applied are not counted.
   */
  transitions: z.array(
    z.object({
      from: ShipmentStatusSchema,
      to: ShipmentStatusSchema,
      carrierAccountId: z.uuid(),
      count: z.number().int().min(1),
    }),
  ),
});
export type ShipmentTransitions = z.infer<typeof ShipmentTransitionsSchema>;
export const ShipmentTransitionsResponseSchema = z.object({ data: ShipmentTransitionsSchema });
