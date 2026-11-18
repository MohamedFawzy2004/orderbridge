import { z } from 'zod';
import type { Role } from './roles.js';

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
