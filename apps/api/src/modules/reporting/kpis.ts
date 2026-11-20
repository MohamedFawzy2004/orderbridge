import {
  KPI_AMOUNTS,
  KPI_IDS,
  KPI_VISIBILITY,
  type KpiId,
  type KpiInsufficientReason,
  type KpiOverview,
  type KpiPeriod,
  type KpiResult,
  type KpiValue,
  type KpiWindow,
} from '@orderbridge/contracts';
import type { Deps, MembershipContext } from '../../http/context.js';
import { problems } from '../../http/problem.js';
import { Prisma, type Tx } from '../../infra/db.js';
import { loadWorkspaceSla, subtractBusinessMinutes } from '../exceptions/index.js';
import { monthWindow, weekWindow, type Window } from './windows.js';

/**
 * KPI-01 … KPI-08 exactly as defined in PRD §9 (FR-051, M7 D-1). Every number is computed here, in
 * SQL, over the whole workspace for one window; nothing is sampled. All eight queries read one
 * REPEATABLE READ snapshot, so the tiles agree with each other. Deviations from PRD §9, recorded in
 * docs/milestones/M7_REPORT.md: KPI-03 is a live snapshot (no 18:00 snapshot history exists yet),
 * and the "discarded batch" exclusions of KPI-04 … KPI-06 are empty because statements have no
 * discard state (a wrong statement is corrected by adjustment, FR-043).
 */

/** KPI-03: an OPEN exception counts as unowned once it is older than this much business time. */
export const UNOWNED_AFTER_BUSINESS_MINUTES = 4 * 60;
/** KPI-05: a NEEDS_REVIEW line counts as unexplained once it is older than this. */
export const UNEXPLAINED_AFTER_MS = 14 * 24 * 60 * 60 * 1000;
/**
 * KPI-08: audited actions that read or download rather than change anything. Sign-in and other
 * `auth.*` events are not workspace operations either.
 */
export const NON_MUTATING_AUDIT_ACTIONS = [
  'customer.pii.revealed',
  'import.error_report.downloaded',
  'import.previewed',
  'cod_statement.exported',
] as const;

const OPEN_STATES = Prisma.sql`('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_EXTERNAL')`;
const FINAL_STATEMENT = Prisma.sql`('FINALIZED', 'CORRECTED_BY_ADJUSTMENT')`;

type Outcome = { value: KpiValue } | { reason: KpiInsufficientReason };

const ratio = (numerator: number, denominator: number): Outcome =>
  denominator > 0 ? { value: { kind: 'RATIO', numerator, denominator } } : { reason: 'NO_DATA' };

const median = (row: { n: number; median: bigint | null } | undefined): Outcome =>
  row && row.n > 0 && row.median !== null
    ? { value: { kind: 'MEDIAN_DURATION', medianSeconds: Number(row.median), sampleSize: row.n } }
    : { reason: 'NO_DATA' };

/** Median of an interval in whole seconds over the rows a WHERE clause selects. */
function medianSql(table: string, from: string, to: string, where: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    SELECT count(*)::int AS "n",
           round(percentile_cont(0.5) WITHIN GROUP (
             ORDER BY extract(epoch FROM (${Prisma.raw(`"${to}" - "${from}"`)}))))::bigint AS "median"
      FROM ${Prisma.raw(`"${table}"`)}
     WHERE ${where}`;
}

const iso = (window: Window): Omit<KpiWindow, 'kind'> => ({
  start: window.start.toISOString(),
  end: window.end.toISOString(),
});

export class KpiService {
  constructor(private readonly deps: Pick<Deps, 'db' | 'now'>) {}

  async overview(membership: MembershipContext, period: KpiPeriod): Promise<KpiOverview> {
    const now = this.deps.now();
    const visible = new Set<KpiId>(KPI_VISIBILITY[membership.role]);
    if (visible.size === 0) throw problems.forbidden();
    const amountsHidden = membership.role === 'VIEWER';
    const workspaceId = membership.workspaceId;

    return this.deps.db.$transaction(
      async (tx) => {
        const workspace = await tx.workspace.findUnique({
          where: { id: workspaceId },
          select: { timezone: true, isDemo: true },
        });
        if (!workspace) throw problems.notFound();
        const tz = workspace.timezone;
        const week = weekWindow(now, tz, period);
        const month = monthWindow(now, tz, period);
        const live: Window = { start: now, end: now };
        const windows: Record<KpiId, KpiWindow> = {
          'KPI-01': { kind: 'WEEK', ...iso(week) },
          'KPI-02': { kind: 'WEEK', ...iso(week) },
          'KPI-03': { kind: 'LIVE', ...iso(live) },
          'KPI-04': { kind: 'MONTH', ...iso(month) },
          'KPI-05': { kind: 'MONTH', ...iso(month) },
          'KPI-06': { kind: 'MONTH', ...iso(month) },
          'KPI-07': { kind: 'MONTH', ...iso(month) },
          'KPI-08': { kind: 'WEEK', ...iso(week) },
        };

        const kpis: KpiResult[] = [];
        // Sequential: one transaction is one connection.
        for (const id of KPI_IDS) {
          if (!visible.has(id)) continue;
          const window = windows[id];
          if (amountsHidden && KPI_AMOUNTS.includes(id)) {
            kpis.push({ id, status: 'RESTRICTED', reason: null, window, value: null });
            continue;
          }
          const outcome = await this.compute(tx, id, workspaceId, { week, month, now });
          kpis.push(
            'value' in outcome
              ? { id, status: 'OK', reason: null, window, value: outcome.value }
              : { id, status: 'INSUFFICIENT_DATA', reason: outcome.reason, window, value: null },
          );
        }
        return {
          timezone: tz,
          weekStartsOn: 'SAT' as const,
          period,
          asOf: now.toISOString(),
          demoData: workspace.isDemo,
          kpis,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  private async compute(
    tx: Tx,
    id: KpiId,
    workspaceId: string,
    at: { week: Window; month: Window; now: Date },
  ): Promise<Outcome> {
    const ws = Prisma.sql`"workspace_id" = ${workspaceId}::uuid`;
    const inWindow = (column: string, window: Window) =>
      Prisma.sql`${Prisma.raw(`"${column}"`)} >= ${window.start}::timestamptz
             AND ${Prisma.raw(`"${column}"`)} < ${window.end}::timestamptz`;
    const { week, month, now } = at;

    switch (id) {
      case 'KPI-01': {
        // Exceptions resolved in the week (their latest resolution), false positives excluded.
        const [row] = await tx.$queryRaw<{ num: number; den: number }[]>`
          SELECT count(*) FILTER (WHERE "resolved_at" <= "sla_due_at")::int AS "num",
                 count(*)::int AS "den"
            FROM "exceptions"
           WHERE ${ws} AND ${inWindow('resolved_at', week)}
             AND "resolution_code" IS DISTINCT FROM 'FALSE_POSITIVE'`;
        return ratio(row?.num ?? 0, row?.den ?? 0);
      }
      case 'KPI-02': {
        // first_action_at is stamped by the service on the first action, never edited.
        const [row] = await tx.$queryRaw<{ n: number; median: bigint | null }[]>(
          medianSql(
            'exceptions',
            'created_at',
            'first_action_at',
            Prisma.sql`${ws} AND ${inWindow('first_action_at', week)}`,
          ),
        );
        return median(row);
      }
      case 'KPI-03': {
        const { calendar } = await loadWorkspaceSla(tx, workspaceId);
        const cutoff = subtractBusinessMinutes(now, UNOWNED_AFTER_BUSINESS_MINUTES, calendar);
        const [row] = await tx.$queryRaw<{ num: number; den: number }[]>`
          SELECT count(*) FILTER (WHERE "status" = 'OPEN' AND "assignee_user_id" IS NULL
                                    AND "created_at" < ${cutoff}::timestamptz)::int AS "num",
                 count(*)::int AS "den"
            FROM "exceptions"
           WHERE ${ws} AND "status" IN ${OPEN_STATES}
             AND "created_at" <= ${now}::timestamptz
             AND ("snoozed_until" IS NULL OR "snoozed_until" <= ${now}::timestamptz)`;
        return ratio(row?.num ?? 0, row?.den ?? 0);
      }
      case 'KPI-04': {
        const [row] = await tx.$queryRaw<{ num: number; den: number; nonEgp: number }[]>`
          SELECT count(*) FILTER (WHERE l."matching_status" = 'MATCHED'
                                     OR l."decision" IS NOT NULL)::int AS "num",
                 count(*)::int AS "den",
                 count(*) FILTER (WHERE l."currency" <> 'EGP')::int AS "nonEgp"
            FROM "cod_statement_lines" l
            JOIN "cod_statements" s ON s."workspace_id" = l."workspace_id" AND s."id" = l."statement_id"
           WHERE l."workspace_id" = ${workspaceId}::uuid
             AND s."review_status" IN ${FINAL_STATEMENT}
             AND s."finalized_at" >= ${month.start}::timestamptz
             AND s."finalized_at" < ${month.end}::timestamptz`;
        if ((row?.nonEgp ?? 0) > 0) return { reason: 'NON_EGP_LINES' };
        return ratio(row?.num ?? 0, row?.den ?? 0);
      }
      case 'KPI-05': {
        // Lines imported in the month; "older than 14 days" is measured at the end of the month
        // or now, whichever is earlier. Lines under an open carrier dispute are excluded.
        // Duplicate and REJECTED lines have no statement impact (the M5 line trigger), so they
        // count neither as variance nor in the month's expected total (M7 COD review).
        // K-1 (DR-056): the variance is measured once per shipment, |Σ paid − expected| over the
        // shipment's lines of the month, so a remittance split over two lines is not counted
        // twice. A line without a shipment is its own group. Expected counts once per group.
        const asOf = Math.min(now.getTime(), month.end.getTime());
        const olderThan = new Date(asOf - UNEXPLAINED_AFTER_MS);
        const [row] = await tx.$queryRaw<
          {
            all: number;
            nonEgp: number;
            counted: number;
            missing: number;
            amount: string;
            expected: string;
          }[]
        >`
          WITH x AS (
            SELECT coalesce("shipment_id", "id") AS "grp", "currency", "net_remitted_minor",
                   "expected_remittance_minor",
                   ("matching_status" = 'NEEDS_REVIEW' AND "disputed_at" IS NULL
                     AND "created_at" < ${olderThan}::timestamptz) AS "counted"
              FROM "cod_statement_lines"
             WHERE ${ws} AND ${inWindow('created_at', month)}
               AND "duplicate_of_line_id" IS NULL
               AND "matching_status" <> 'REJECTED'
          ), g AS (
            SELECT count(*) FILTER (WHERE "counted") AS "counted",
                   bool_or("counted" AND "expected_remittance_minor" IS NULL) AS "missing",
                   sum("net_remitted_minor") AS "paid",
                   max("expected_remittance_minor") AS "expected"
              FROM x GROUP BY "grp"
          )
          SELECT (SELECT count(*) FROM x)::int AS "all",
                 (SELECT count(*) FROM x WHERE "currency" <> 'EGP')::int AS "nonEgp",
                 coalesce(sum("counted"), 0)::int AS "counted",
                 count(*) FILTER (WHERE "missing")::int AS "missing",
                 coalesce(sum(abs("paid" - "expected")) FILTER (WHERE "counted" > 0), 0)::text
                   AS "amount",
                 coalesce(sum("expected"), 0)::text AS "expected"
            FROM g`;
        if (!row || row.all === 0) return { reason: 'NO_DATA' };
        if (row.nonEgp > 0) return { reason: 'NON_EGP_LINES' };
        if (row.missing > 0) return { reason: 'MISSING_EXPECTED_AMOUNT' };
        return {
          value: {
            kind: 'AMOUNT',
            currency: 'EGP',
            amountMinor: row.amount,
            lineCount: row.counted,
            monthExpectedMinor: row.expected,
          },
        };
      }
      case 'KPI-06': {
        const [row] = await tx.$queryRaw<{ n: number; median: bigint | null }[]>(
          medianSql(
            'cod_statements',
            'created_at',
            'finalized_at',
            Prisma.sql`${ws} AND "review_status" IN ${FINAL_STATEMENT}
                       AND ${inWindow('finalized_at', month)}`,
          ),
        );
        return median(row);
      }
      case 'KPI-07': {
        const [row] = await tx.$queryRaw<{ n: number; median: bigint | null }[]>(
          medianSql(
            'returns',
            'created_at',
            'closed_at',
            Prisma.sql`${ws} AND ${inWindow('closed_at', month)} AND "status" <> 'CANCELLED'`,
          ),
        );
        return median(row);
      }
      case 'KPI-08': {
        const nonMutating = [...NON_MUTATING_AUDIT_ACTIONS];
        const [row] = await tx.$queryRaw<{ num: number; den: number }[]>`
          SELECT
            (SELECT count(DISTINCT a."actor_user_id")
               FROM "audit_events" a
               JOIN "memberships" m ON m."workspace_id" = a."workspace_id"
                                   AND m."user_id" = a."actor_user_id"
                                   AND m."status" = 'ACTIVE' AND m."role" <> 'VIEWER'
              WHERE a."workspace_id" = ${workspaceId}::uuid AND a."actor_type" = 'USER'
                AND a."occurred_at" >= ${week.start}::timestamptz
                AND a."occurred_at" < ${week.end}::timestamptz
                AND a."action" NOT LIKE 'auth.%'
                AND a."action" <> ALL(${nonMutating}::text[]))::int AS "num",
            (SELECT count(*) FROM "memberships"
              WHERE ${ws} AND "status" = 'ACTIVE' AND "role" <> 'VIEWER')::int AS "den"`;
        return ratio(row?.num ?? 0, row?.den ?? 0);
      }
    }
  }
}
