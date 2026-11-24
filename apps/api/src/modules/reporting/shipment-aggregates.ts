import {
  matchGovernorate,
  type AggregateWindowQuery,
  type GeoRegion,
  type ShipmentGeography,
  type ShipmentStatus,
  type ShipmentTransitions,
} from '@orderbridge/contracts';
import type { Deps, MembershipContext } from '../../http/context.js';
import { problems } from '../../http/problem.js';
import { Prisma, type Tx } from '../../infra/db.js';

/**
 * Read-only shipment aggregates for the Overview map and status-flow chart. Counts only: the
 * governorate text of an address is grouped in SQL and matched here, and only the matched
 * governorate code (or UNRECOGNIZED / NOT_GIVEN) leaves the server. Both queries read one
 * REPEATABLE READ snapshot with the carrier list, so the totals agree with the carrier names.
 */

const OPEN_ISSUE_STATES = Prisma.sql`('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_EXTERNAL')`;
const DAY_MS = 24 * 60 * 60 * 1000;

type Header = Omit<ShipmentGeography, 'cells'>;

export class ShipmentAggregateService {
  constructor(private readonly deps: Pick<Deps, 'db' | 'now'>) {}

  geography(
    membership: MembershipContext,
    query: AggregateWindowQuery,
  ): Promise<ShipmentGeography> {
    return this.inSnapshot(membership, query, async (tx, header) => {
      const rows = await tx.$queryRaw<
        {
          governorate: string | null;
          carrier: string;
          status: ShipmentStatus;
          shipments: number;
          issues: number;
        }[]
      >`
        SELECT nullif(btrim(o."shipping_address_json"->>'governorate'), '') AS "governorate",
               s."carrier_account_id"::text AS "carrier",
               s."status"::text AS "status",
               count(*)::int AS "shipments",
               count(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM "exceptions" e
                  WHERE e."workspace_id" = s."workspace_id" AND e."shipment_id" = s."id"
                    AND e."status" IN ${OPEN_ISSUE_STATES}))::int AS "issues"
          FROM "shipments" s
          JOIN "orders" o ON o."workspace_id" = s."workspace_id" AND o."id" = s."order_id"
         WHERE s."workspace_id" = ${membership.workspaceId}::uuid
           AND s."created_at" >= ${header.window.start}::timestamptz
           AND s."created_at" < ${header.window.end}::timestamptz
         GROUP BY 1, 2, 3`;

      // Different spellings of one governorate fold into one cell.
      const cells = new Map<string, ShipmentGeography['cells'][number]>();
      for (const row of rows) {
        const region: GeoRegion =
          row.governorate === null
            ? 'NOT_GIVEN'
            : (matchGovernorate(row.governorate) ?? 'UNRECOGNIZED');
        const key = `${region}|${row.carrier}|${row.status}`;
        const cell = cells.get(key);
        if (cell) {
          cell.shipments += row.shipments;
          cell.withOpenIssues += row.issues;
        } else {
          cells.set(key, {
            region,
            carrierAccountId: row.carrier,
            status: row.status,
            shipments: row.shipments,
            withOpenIssues: row.issues,
          });
        }
      }
      const ordered = [...cells.values()].sort(
        (a, b) =>
          a.region.localeCompare(b.region) ||
          a.carrierAccountId.localeCompare(b.carrierAccountId) ||
          a.status.localeCompare(b.status),
      );
      return { ...header, cells: ordered };
    });
  }

  transitions(
    membership: MembershipContext,
    query: AggregateWindowQuery,
  ): Promise<ShipmentTransitions> {
    return this.inSnapshot(membership, query, async (tx, header) => {
      const rows = await tx.$queryRaw<
        { from: ShipmentStatus; to: ShipmentStatus; carrier: string; count: number }[]
      >`
        SELECT "from_status"::text AS "from", "to_status"::text AS "to",
               "carrier_account_id"::text AS "carrier", count(*)::int AS "count"
          FROM "shipment_events"
         WHERE "workspace_id" = ${membership.workspaceId}::uuid
           AND "applied" AND "from_status" <> "to_status"
           AND "provider_occurred_at" >= ${header.window.start}::timestamptz
           AND "provider_occurred_at" < ${header.window.end}::timestamptz
         GROUP BY 1, 2, 3
         ORDER BY 1, 2, 3`;
      return {
        ...header,
        transitions: rows.map((r) => ({
          from: r.from,
          to: r.to,
          carrierAccountId: r.carrier,
          count: r.count,
        })),
      };
    });
  }

  private inSnapshot<T>(
    membership: MembershipContext,
    query: AggregateWindowQuery,
    run: (tx: Tx, header: Header) => Promise<T>,
  ): Promise<T> {
    const now = this.deps.now();
    const days = Number(query.days) as 7 | 30 | 90;
    const start = new Date(now.getTime() - days * DAY_MS);
    return this.deps.db.$transaction(
      async (tx) => {
        const workspace = await tx.workspace.findUnique({
          where: { id: membership.workspaceId },
          select: { isDemo: true },
        });
        if (!workspace) throw problems.notFound();
        const carriers = await tx.carrierAccount.findMany({
          where: { workspaceId: membership.workspaceId },
          select: { id: true, displayName: true },
          orderBy: { displayName: 'asc' },
        });
        return run(tx, {
          days,
          window: { start: start.toISOString(), end: now.toISOString() },
          asOf: now.toISOString(),
          demoData: workspace.isDemo,
          carriers,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
