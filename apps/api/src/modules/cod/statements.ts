import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  COD_MATCHING_STATUSES,
  UNALLOCATABLE_REASONS,
  csvSafeCell,
  minorToDecimalString,
  type CodLine,
  type CodLineDecisionRequest,
  type CodMatchingStatus,
  type CodReasonCode,
  type CodReviewRequest,
  type CodStatement,
} from '@orderbridge/contracts';
import type { AuthContext, Deps, MembershipContext } from '../../http/context.js';
import { problems } from '../../http/problem.js';
import { hmacBase64Url, safeEqual } from '../../infra/crypto.js';
import { isDbError, type Db, type Prisma, type Tx } from '../../infra/db.js';
import { zonedToUtc } from '../../infra/time.js';
import { recordAudit } from '../audit/index.js';
import { confirmActorInTx, type Meta } from '../workspaces/index.js';
import {
  dateOnly,
  emitCodEventInTx,
  loadShipmentFacts,
  localDate,
  minorOrNull,
  overAllocation,
  peopleById,
  requireFinanceScope,
  separationOfDuties,
  workspaceTimeZone,
} from './common.js';
import { lockShipmentsInTx, lockStatementInTx, runMatchingInTx } from './matching.js';

/**
 * Statements, lines, decisions and review (FR-039, FR-041, FR-043, FR-044, docs/02 §6.5.4).
 * Lines and allocations change only while the statement is DRAFT (the database refuses otherwise);
 * approval needs a member other than the importer (DR-006); finalization stores a snapshot hash.
 */

const uuid = z.uuid();
type StatementRow = Prisma.CodStatementGetPayload<object>;
type LineRow = Prisma.CodStatementLineGetPayload<object>;

const REVIEW_TRANSITIONS: Record<
  CodReviewRequest['action'],
  { from: StatementRow['reviewStatus']; to: StatementRow['reviewStatus'] }
> = {
  SUBMIT: { from: 'DRAFT', to: 'IN_REVIEW' },
  RETURN: { from: 'IN_REVIEW', to: 'DRAFT' },
  APPROVE: { from: 'IN_REVIEW', to: 'APPROVED' },
  FINALIZE: { from: 'APPROVED', to: 'FINALIZED' },
};
const REVIEW_PERMISSION = {
  SUBMIT: 'cod.batch.submit',
  RETURN: 'cod.batch.submit',
  APPROVE: 'cod.batch.approve',
  FINALIZE: 'cod.batch.finalize',
} as const;
const ALLOWED_FROM: Record<StatementRow['reviewStatus'], string[]> = {
  DRAFT: ['SUBMIT'],
  IN_REVIEW: ['RETURN', 'APPROVE'],
  APPROVED: ['FINALIZE'],
  FINALIZED: [],
  CORRECTED_BY_ADJUSTMENT: [],
};

/** Hash of the lines and allocations as finalized (C4): any later change would not match it. */
export function snapshotHash(
  lines: readonly LineRow[],
  allocations: readonly { lineId: string; shipmentId: string; amountMinor: bigint }[],
): string {
  const canonical = {
    lines: [...lines]
      .sort((a, b) => a.lineNo - b.lineNo)
      .map((line) => [
        line.id,
        line.lineNo,
        line.netRemittedMinor.toString(),
        line.currency,
        line.matchingStatus,
        line.decision,
        line.shipmentId,
        line.duplicateOfLineId,
      ]),
    allocations: [...allocations]
      .sort((a, b) =>
        a.lineId === b.lineId
          ? a.shipmentId.localeCompare(b.shipmentId)
          : a.lineId.localeCompare(b.lineId),
      )
      .map((row) => [row.lineId, row.shipmentId, row.amountMinor.toString()]),
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export class CodStatementService {
  constructor(private readonly deps: Deps) {}

  private sign(payload: object): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${hmacBase64Url(this.deps.config.sessionSecret, `cod-statements:${body}`)}`;
  }

  private verify(cursor: string): { c: string; i: string; f: string } {
    const [body, signature, extra] = cursor.split('.');
    if (
      !body ||
      !signature ||
      extra !== undefined ||
      !safeEqual(signature, hmacBase64Url(this.deps.config.sessionSecret, `cod-statements:${body}`))
    ) {
      throw problems.malformed('The cursor is not valid.');
    }
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      c: string;
      i: string;
      f: string;
    };
  }

  private async load(db: Db | Tx, membership: MembershipContext, statementId: string) {
    requireFinanceScope(membership);
    if (!uuid.safeParse(statementId).success) throw problems.notFound();
    const row = await db.codStatement.findFirst({
      where: { id: statementId, workspaceId: membership.workspaceId },
    });
    if (!row) throw problems.notFound();
    return row;
  }

  private async toDtos(db: Db | Tx, rows: readonly StatementRow[]): Promise<CodStatement[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const workspaceId = rows[0]?.workspaceId ?? '';
    const grouped = await db.codStatementLine.groupBy({
      by: ['statementId', 'matchingStatus'],
      where: { workspaceId, statementId: { in: ids } },
      _count: { _all: true },
      _sum: { netRemittedMinor: true },
    });
    const flags = await db.$queryRaw<
      {
        statement_id: string;
        duplicates: bigint;
        disputed: bigint;
        undecided: bigint;
        unmatched: bigint;
      }[]
    >`
      SELECT "statement_id",
             count(*) FILTER (WHERE "duplicate_of_line_id" IS NOT NULL) AS "duplicates",
             count(*) FILTER (WHERE "disputed_at" IS NOT NULL) AS "disputed",
             count(*) FILTER (WHERE "matching_status" = 'NEEDS_REVIEW') AS "undecided",
             count(*) FILTER (WHERE "matching_status" IN ('UNMATCHED', 'CANDIDATE')) AS "unmatched"
        FROM "cod_statement_lines"
       WHERE "workspace_id" = ${workspaceId}::uuid AND "statement_id" = ANY(${ids}::uuid[])
       GROUP BY "statement_id"`;
    const allocated = await db.codAllocation.groupBy({
      by: ['statementId'],
      where: { workspaceId, statementId: { in: ids } },
      _sum: { amountMinor: true },
    });
    const runs = await db.reconciliationRun.findMany({
      where: { workspaceId, statementId: { in: ids } },
      orderBy: { startedAt: 'desc' },
      distinct: ['statementId'],
      select: { id: true, statementId: true, algorithmVersion: true, finishedAt: true },
    });
    const carriers = await db.carrierAccount.findMany({
      where: { workspaceId, id: { in: [...new Set(rows.map((row) => row.carrierAccountId))] } },
      select: { id: true, displayName: true },
    });
    const batches = await db.importBatch.findMany({
      where: { workspaceId, id: { in: rows.map((row) => row.importBatchId) } },
      select: { id: true, fileName: true },
    });
    const people = await peopleById(
      db,
      rows.flatMap((row) => [
        row.importedByUserId,
        row.submittedByUserId,
        row.approvedByUserId,
        row.finalizedByUserId,
      ]),
    );
    const person = (id: string | null) => (id ? (people.get(id) ?? null) : null);
    return rows.map((row): CodStatement => {
      const totals = Object.fromEntries(
        COD_MATCHING_STATUSES.map((status) => {
          const group = grouped.find(
            (item) => item.statementId === row.id && item.matchingStatus === status,
          );
          return [
            status,
            {
              count: group?._count._all ?? 0,
              amountMinor: (group?._sum.netRemittedMinor ?? 0n).toString(),
            },
          ];
        }),
      ) as CodStatement['totals'];
      const flag = flags.find((item) => item.statement_id === row.id);
      const blockers: CodStatement['submitBlockers'] = [];
      if (row.lineCount === 0) blockers.push('NO_LINES');
      if (Number(flag?.unmatched ?? 0n) > 0) blockers.push('LINES_UNMATCHED');
      if (Number(flag?.undecided ?? 0n) > 0) blockers.push('LINES_UNDECIDED');
      const run = runs.find((item) => item.statementId === row.id);
      return {
        id: row.id,
        statementNumber: row.statementNumber,
        carrierAccountId: row.carrierAccountId,
        carrierDisplayName:
          carriers.find((carrier) => carrier.id === row.carrierAccountId)?.displayName ?? '',
        importBatchId: row.importBatchId,
        fileName: batches.find((batch) => batch.id === row.importBatchId)?.fileName ?? '',
        statementRef: row.statementRef,
        statementDate: row.statementDate ? dateOnly(row.statementDate) : null,
        headerTotalMinor: minorOrNull(row.headerTotalMinor),
        linesTotalMinor: row.linesTotalMinor.toString(),
        currency: 'EGP',
        correctsStatementId: row.correctsStatementId,
        reviewStatus: row.reviewStatus,
        lineCount: row.lineCount,
        totals,
        allocatedMinor: (
          allocated.find((item) => item.statementId === row.id)?._sum.amountMinor ?? 0n
        ).toString(),
        duplicateLines: Number(flag?.duplicates ?? 0n),
        disputedLines: Number(flag?.disputed ?? 0n),
        submitBlockers: row.reviewStatus === 'DRAFT' ? blockers : [],
        importedBy: person(row.importedByUserId),
        submittedBy: person(row.submittedByUserId),
        approvedBy: person(row.approvedByUserId),
        approvedAt: row.approvedAt?.toISOString() ?? null,
        finalizedBy: person(row.finalizedByUserId),
        finalizedAt: row.finalizedAt?.toISOString() ?? null,
        snapshotSha256: row.snapshotSha256,
        lastRun: run
          ? {
              id: run.id,
              algorithmVersion: run.algorithmVersion,
              finishedAt: run.finishedAt.toISOString(),
            }
          : null,
        createdAt: row.createdAt.toISOString(),
        version: row.version,
      };
    });
  }

  private async dto(db: Db | Tx, row: StatementRow): Promise<CodStatement> {
    const [dto] = await this.toDtos(db, [row]);
    if (!dto) throw problems.internal();
    return dto;
  }

  async get(membership: MembershipContext, statementId: string): Promise<CodStatement> {
    return this.dto(this.deps.db, await this.load(this.deps.db, membership, statementId));
  }

  async list(
    membership: MembershipContext,
    query: {
      reviewStatus?: StatementRow['reviewStatus'] | undefined;
      carrierAccountId?: string | undefined;
      from?: string | undefined;
      to?: string | undefined;
      limit: number;
      cursor?: string | undefined;
    },
  ) {
    requireFinanceScope(membership);
    const filterKey = JSON.stringify([
      query.reviewStatus ?? null,
      query.carrierAccountId ?? null,
      query.from ?? null,
      query.to ?? null,
    ]);
    const after = query.cursor ? this.verify(query.cursor) : null;
    if (after && after.f !== filterKey) {
      throw problems.validation(
        [
          {
            pointer: '/cursor',
            code: 'CURSOR_FILTER_MISMATCH',
            message: 'Start again from page 1.',
          },
        ],
        'CURSOR_FILTER_MISMATCH',
      );
    }
    const timeZone = await workspaceTimeZone(this.deps.db, membership.workspaceId);
    const where: Prisma.CodStatementWhereInput = {
      workspaceId: membership.workspaceId,
      ...(query.reviewStatus ? { reviewStatus: query.reviewStatus } : {}),
      ...(query.carrierAccountId ? { carrierAccountId: query.carrierAccountId } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: zonedStart(query.from, timeZone) } : {}),
              ...(query.to ? { lt: zonedStart(addOneDay(query.to), timeZone) } : {}),
            },
          }
        : {}),
      ...(after
        ? {
            OR: [
              { createdAt: { lt: new Date(after.c) } },
              { createdAt: new Date(after.c), id: { lt: after.i } },
            ],
          }
        : {}),
    };
    const rows = await this.deps.db.codStatement.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      data: await this.toDtos(this.deps.db, page),
      page: {
        nextCursor:
          rows.length > query.limit && last
            ? this.sign({ c: last.createdAt.toISOString(), i: last.id, f: filterKey })
            : null,
        limit: query.limit,
      },
    };
  }

  private async lineDtos(db: Db | Tx, lines: readonly LineRow[]): Promise<CodLine[]> {
    if (lines.length === 0) return [];
    const workspaceId = lines[0]?.workspaceId ?? '';
    const shipmentIds = [
      ...new Set(lines.map((line) => line.shipmentId).filter((id): id is string => !!id)),
    ];
    const shipments = shipmentIds.length
      ? await db.shipment.findMany({
          where: { workspaceId, id: { in: shipmentIds } },
          select: {
            id: true,
            trackingNumber: true,
            status: true,
            orderId: true,
            order: { select: { orderNumber: true } },
          },
        })
      : [];
    const allocations = await db.codAllocation.groupBy({
      by: ['lineId'],
      where: { workspaceId, lineId: { in: lines.map((line) => line.id) } },
      _sum: { amountMinor: true },
    });
    const agreements = await db.feeAgreement.findMany({
      where: {
        workspaceId,
        id: {
          in: lines.map((line) => line.feeAgreementId).filter((id): id is string => !!id),
        },
      },
      select: { id: true, version: true },
    });
    const people = await peopleById(
      db,
      lines.map((line) => line.decidedByUserId),
    );
    return lines.map((line): CodLine => {
      const shipment = shipments.find((item) => item.id === line.shipmentId);
      return {
        id: line.id,
        statementId: line.statementId,
        lineNo: line.lineNo,
        statementLineKey: line.statementLineKey,
        trackingNumber: line.trackingNumber,
        shipment: shipment
          ? {
              id: shipment.id,
              trackingNumber: shipment.trackingNumber,
              status: shipment.status,
              orderId: shipment.orderId,
              orderNumber: shipment.order.orderNumber,
            }
          : null,
        collectedMinor: minorOrNull(line.collectedMinor),
        feeMinor: minorOrNull(line.feeMinor),
        adjustmentMinor: minorOrNull(line.adjustmentMinor),
        unconfiguredDeductionMinor: minorOrNull(line.unconfiguredDeductionMinor),
        netRemittedMinor: line.netRemittedMinor.toString(),
        currency: line.currency,
        carrierFinalFlag: line.carrierFinalFlag,
        matchingStatus: line.matchingStatus,
        reasonCodes: line.reasonCodes as CodReasonCode[],
        expected:
          line.expectedRemittanceMinor !== null &&
          line.expectedCollectMinor !== null &&
          line.expectedFeeMinor !== null
            ? {
                collectMinor: line.expectedCollectMinor.toString(),
                feeMinor: line.expectedFeeMinor.toString(),
                remittanceMinor: line.expectedRemittanceMinor.toString(),
                remainingBeforeMinor: minorOrNull(line.remainingBeforeMinor),
                feeAgreementVersion:
                  agreements.find((agreement) => agreement.id === line.feeAgreementId)?.version ??
                  null,
              }
            : null,
        allocatedMinor: (
          allocations.find((item) => item.lineId === line.id)?._sum.amountMinor ?? 0n
        ).toString(),
        duplicateOfLineId: line.duplicateOfLineId,
        decision: line.decision,
        decisionReason: line.decisionReason,
        decidedBy: line.decidedByUserId ? (people.get(line.decidedByUserId) ?? null) : null,
        decidedAt: line.decidedAt?.toISOString() ?? null,
        disputedAt: line.disputedAt?.toISOString() ?? null,
        version: line.version,
      };
    });
  }

  async lines(
    membership: MembershipContext,
    statementId: string,
    query: {
      matchingStatus?: CodMatchingStatus | undefined;
      reasonCode?: CodReasonCode | undefined;
      limit: number;
      after: number;
    },
  ) {
    const statement = await this.load(this.deps.db, membership, statementId);
    const rows = await this.deps.db.codStatementLine.findMany({
      where: {
        workspaceId: membership.workspaceId,
        statementId: statement.id,
        lineNo: { gt: query.after },
        ...(query.matchingStatus ? { matchingStatus: query.matchingStatus } : {}),
        ...(query.reasonCode ? { reasonCodes: { has: query.reasonCode } } : {}),
      },
      orderBy: { lineNo: 'asc' },
      take: query.limit + 1,
    });
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);
    return {
      data: await this.lineDtos(this.deps.db, page),
      page: {
        nextAfter: hasMore ? (page.at(-1)?.lineNo ?? null) : null,
        hasMore,
        limit: query.limit,
      },
    };
  }

  async rerun(
    membership: MembershipContext,
    auth: AuthContext,
    statementId: string,
    expectedVersion: number,
    meta: Meta,
  ): Promise<CodStatement> {
    await this.load(this.deps.db, membership, statementId);
    return this.deps.db.$transaction(
      async (tx) => {
        await confirmActorInTx(tx, membership, 'cod.match.manage');
        const statement = await lockStatementInTx(tx, membership.workspaceId, statementId);
        if (statement.version !== expectedVersion) throw problems.versionConflict();
        const summary = await runMatchingInTx(tx, {
          workspaceId: membership.workspaceId,
          statementId,
          actorUserId: auth.user.id,
          now: this.deps.now(),
          requestId: meta.requestId,
        });
        const updated = await tx.codStatement.update({
          where: { id: statementId },
          data: { version: { increment: 1 }, updatedAt: this.deps.now() },
        });
        await recordAudit(tx, {
          workspaceId: membership.workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action: 'cod_statement.matching_run',
          target: { type: 'cod_statement', id: statementId },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: {
            runId: summary.runId,
            matched: summary.matched,
            needsReview: summary.needsReview,
            kept: summary.kept,
          },
        });
        return this.dto(tx, updated);
      },
      { maxWait: 10_000, timeout: 180_000 },
    );
  }

  /** FR-041 decisions on one line (DRAFT only, except the dispute flag F-29). */
  async decide(
    membership: MembershipContext,
    auth: AuthContext,
    lineId: string,
    input: CodLineDecisionRequest,
    meta: Meta,
  ): Promise<CodLine> {
    requireFinanceScope(membership);
    if (!uuid.safeParse(lineId).success) throw problems.notFound();
    const workspaceId = membership.workspaceId;
    const now = this.deps.now();
    try {
      return await this.deps.db.$transaction(async (tx) => {
        await confirmActorInTx(tx, membership, 'cod.match.manage');
        const probe = await tx.codStatementLine.findFirst({
          where: { id: lineId, workspaceId },
          select: { statementId: true },
        });
        if (!probe) throw problems.notFound();
        const statement = await lockStatementInTx(tx, workspaceId, probe.statementId);
        const lockedLine = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "cod_statement_lines"
           WHERE "workspace_id" = ${workspaceId}::uuid AND "id" = ${lineId}::uuid FOR UPDATE`;
        if (lockedLine.length === 0) throw problems.notFound();
        const line = await tx.codStatementLine.findFirstOrThrow({ where: { id: lineId } });
        if (line.version !== input.expectedVersion) throw problems.versionConflict();

        if (input.action === 'DISPUTE' || input.action === 'UNDISPUTE') {
          const updated = await tx.codStatementLine.update({
            where: { id: lineId },
            data: {
              disputedAt: input.action === 'DISPUTE' ? now : null,
              version: { increment: 1 },
              updatedAt: now,
            },
          });
          await this.recordDecision(tx, auth, meta, statement, updated, input, null);
          return (await this.lineDtos(tx, [updated]))[0] as CodLine;
        }

        if (statement.reviewStatus !== 'DRAFT') {
          throw problems.illegalTransition(
            'Lines change only while the statement is a draft. Return it to draft first.',
            statement.reviewStatus,
            [],
          );
        }
        const refuse = (code: string, message: string) =>
          problems.validation([{ pointer: '/action', code, message }]);
        const decisionFields = {
          decisionReason: input.reason,
          decidedByUserId: auth.user.id,
          decidedAt: now,
          version: { increment: 1 },
          updatedAt: now,
        };
        let updated: LineRow;
        let allocatedMinor: bigint | null = null;

        if (input.action === 'REJECT' || input.action === 'UNMATCH') {
          await tx.codAllocation.deleteMany({ where: { workspaceId, lineId } });
          updated = await tx.codStatementLine.update({
            where: { id: lineId },
            data:
              input.action === 'REJECT'
                ? { matchingStatus: 'REJECTED', decision: 'REJECT', ...decisionFields }
                : {
                    matchingStatus:
                      line.matchingStatus === 'REJECTED' ? 'NEEDS_REVIEW' : 'UNMATCHED',
                    decision: null,
                    decisionReason: null,
                    decidedByUserId: null,
                    decidedAt: null,
                    version: { increment: 1 },
                    updatedAt: now,
                  },
          });
        } else {
          if (line.duplicateOfLineId) {
            throw refuse('DUPLICATE_LINE', 'A duplicate line is never counted. Reject it.');
          }
          if (line.currency !== 'EGP') {
            throw refuse(
              'CURRENCY_MISMATCH',
              'Only EGP lines can be counted (no conversion). Reject this line.',
            );
          }
          if (line.netRemittedMinor === 0n) {
            throw refuse('ZERO_AMOUNT', 'A zero line has nothing to count. Reject it.');
          }
          const shipmentId =
            input.action === 'MATCH' ? (input.shipmentId ?? null) : line.shipmentId;
          if (!shipmentId) {
            throw problems.validation([
              {
                pointer: input.action === 'MATCH' ? '/shipmentId' : '/action',
                code: input.action === 'MATCH' ? 'REQUIRED' : 'NO_SHIPMENT',
                message:
                  input.action === 'MATCH'
                    ? 'Choose the shipment this money belongs to.'
                    : 'No shipment is identified for this line. Match it to a shipment instead.',
              },
            ]);
          }
          if (input.action !== 'MATCH') {
            const blocking = (line.reasonCodes as CodReasonCode[]).filter((reason) =>
              UNALLOCATABLE_REASONS.includes(reason),
            );
            if (blocking.length > 0 || line.expectedRemittanceMinor === null) {
              throw refuse(
                'EXPECTATION_UNKNOWN',
                'The expected amount for this line is unknown, so it cannot be accepted (F-05). Fix the cause and re-run, match it manually, or reject it.',
              );
            }
          }
          const shipment = await tx.shipment.findFirst({
            where: { id: shipmentId, workspaceId },
            select: { id: true, carrierAccountId: true },
          });
          if (!shipment || shipment.carrierAccountId !== statement.carrierAccountId) {
            throw problems.validation([
              {
                pointer: '/shipmentId',
                code: 'SHIPMENT_NOT_OF_CARRIER',
                message: 'Choose a shipment of the statement’s carrier account.',
              },
            ]);
          }
          await lockShipmentsInTx(tx, workspaceId, [shipmentId]);
          const timeZone = await workspaceTimeZone(tx, workspaceId);
          const facts = (
            await loadShipmentFacts(
              tx,
              workspaceId,
              [shipmentId],
              timeZone,
              statement.statementDate
                ? dateOnly(statement.statementDate)
                : localDate(now, timeZone),
            )
          ).get(shipmentId);
          if (!facts?.expectation || !facts.agreement) {
            throw refuse(
              'EXPECTATION_UNKNOWN',
              `The expected amount for this shipment is unknown (${(facts?.expectationReasons ?? []).join(', ') || 'no facts'}). It cannot be counted until that is fixed (F-05).`,
            );
          }
          const amount =
            input.action === 'MATCH' && input.amountMinor !== undefined
              ? BigInt(input.amountMinor)
              : line.netRemittedMinor;
          const others = await tx.codAllocation.aggregate({
            where: { workspaceId, lineId, NOT: { shipmentId } },
            _sum: { amountMinor: true },
          });
          const total = (others._sum.amountMinor ?? 0n) + amount;
          const sameSign = amount !== 0n && amount > 0n === line.netRemittedMinor > 0n;
          const abs = (value: bigint) => (value < 0n ? -value : value);
          if (!sameSign || abs(total) > abs(line.netRemittedMinor)) {
            throw overAllocation(
              `The line has ${minorToDecimalString(line.netRemittedMinor)} EGP; allocations would total ${minorToDecimalString(total)} EGP.`,
            );
          }
          if (input.action !== 'MATCH') {
            await tx.codAllocation.deleteMany({ where: { workspaceId, lineId } });
          } else {
            await tx.codAllocation.deleteMany({ where: { workspaceId, lineId, shipmentId } });
          }
          await tx.codAllocation.create({
            data: {
              workspaceId,
              statementId: statement.id,
              lineId,
              shipmentId,
              amountMinor: amount,
              kind: 'MANUAL',
              createdByUserId: auth.user.id,
              createdAt: now,
            },
          });
          allocatedMinor = amount;
          updated = await tx.codStatementLine.update({
            where: { id: lineId },
            data: {
              matchingStatus: 'MATCHED',
              decision:
                input.action === 'MATCH'
                  ? 'MANUAL_MATCH'
                  : input.action === 'ACCEPT_DISCREPANCY'
                    ? 'ACCEPT_DISCREPANCY'
                    : 'MARK_FINAL_SETTLEMENT',
              shipmentId,
              feeAgreementId: facts.agreement.id,
              expectedCollectMinor: facts.expectation.collectMinor,
              expectedFeeMinor: facts.expectation.feeMinor,
              expectedRemittanceMinor: facts.expectation.remittanceMinor,
              ...decisionFields,
            },
          });
        }
        await tx.codStatement.update({
          where: { id: statement.id },
          data: { version: { increment: 1 }, updatedAt: now },
        });
        await this.recordDecision(tx, auth, meta, statement, updated, input, allocatedMinor);
        return (await this.lineDtos(tx, [updated]))[0] as CodLine;
      });
    } catch (error) {
      if (isDbError(error, 'allocations exceed the line amount')) {
        throw overAllocation('Allocations would exceed the line amount.');
      }
      throw error;
    }
  }

  private async recordDecision(
    tx: Tx,
    auth: AuthContext,
    meta: Meta,
    statement: StatementRow,
    line: LineRow,
    input: CodLineDecisionRequest,
    allocatedMinor: bigint | null,
  ) {
    await recordAudit(tx, {
      workspaceId: statement.workspaceId,
      actor: { type: 'USER', userId: auth.user.id },
      action: 'cod_line.decided',
      target: { type: 'cod_statement_line', id: line.id },
      requestId: meta.requestId,
      ipHash: meta.ipHash,
      summary: {
        statementNumber: statement.statementNumber,
        lineNo: line.lineNo,
        action: input.action,
        reason: input.reason,
        ...(allocatedMinor === null ? {} : { allocatedMinor: allocatedMinor.toString() }),
      },
    });
    await emitCodEventInTx(tx, {
      workspaceId: statement.workspaceId,
      aggregateType: 'cod_statement',
      aggregateId: statement.id,
      eventType: 'cod.line.decided',
      payload: { lineId: line.id, action: input.action, shipmentId: line.shipmentId },
      requestId: meta.requestId,
    });
  }

  /** C1–C4 (docs/02 §6.5.4). Concurrent approvals: the statement lock and version give one effect. */
  async review(
    membership: MembershipContext,
    auth: AuthContext,
    statementId: string,
    input: CodReviewRequest,
    meta: Meta,
  ): Promise<CodStatement> {
    await this.load(this.deps.db, membership, statementId);
    const workspaceId = membership.workspaceId;
    try {
      return await this.deps.db.$transaction(async (tx) => {
        await confirmActorInTx(tx, membership, REVIEW_PERMISSION[input.action]);
        const statement = await lockStatementInTx(tx, workspaceId, statementId);
        const transition = REVIEW_TRANSITIONS[input.action];
        if (statement.reviewStatus !== transition.from) {
          throw problems.illegalTransition(
            `A ${statement.reviewStatus.toLowerCase().replace(/_/g, ' ')} statement cannot be ${input.action.toLowerCase()}ed.`,
            statement.reviewStatus,
            ALLOWED_FROM[statement.reviewStatus],
          );
        }
        if (statement.version !== input.expectedVersion) throw problems.versionConflict();
        if (input.action === 'RETURN' && !input.comment) {
          throw problems.validation([
            { pointer: '/comment', code: 'REQUIRED', message: 'Say what needs to change.' },
          ]);
        }
        const now = this.deps.now();
        const data: Prisma.CodStatementUpdateInput = {
          reviewStatus: transition.to,
          version: { increment: 1 },
          updatedAt: now,
        };
        let shipmentIds: string[] = [];
        if (input.action === 'SUBMIT') {
          const [dto] = await this.toDtos(tx, [statement]);
          if (dto && dto.submitBlockers.length > 0) {
            throw problems.validation(
              dto.submitBlockers.map((blocker) => ({
                pointer: '/action',
                code: blocker,
                message:
                  blocker === 'LINES_UNMATCHED'
                    ? 'Some lines are not matched yet. Re-run matching or decide them.'
                    : blocker === 'LINES_UNDECIDED'
                      ? 'Every line that needs review needs a decision (accept with a reason, match, or reject).'
                      : 'The statement has no lines.',
              })),
            );
          }
          data.submittedByUserId = auth.user.id;
        }
        if (input.action === 'APPROVE') {
          if (statement.importedByUserId === auth.user.id) {
            throw separationOfDuties(
              'You imported this statement, so another OWNER or FINANCE member must approve it (DR-006).',
            );
          }
          data.approvedByUserId = auth.user.id;
          data.approvedAt = now;
        }
        if (input.action === 'RETURN') {
          data.submittedByUserId = null;
        }
        if (input.action === 'FINALIZE') {
          const lines = await tx.codStatementLine.findMany({
            where: { workspaceId, statementId },
          });
          const allocations = await tx.codAllocation.findMany({
            where: { workspaceId, statementId },
            select: { lineId: true, shipmentId: true, amountMinor: true },
          });
          data.snapshotSha256 = snapshotHash(lines, allocations);
          data.finalizedByUserId = auth.user.id;
          data.finalizedAt = now;
          shipmentIds = [...new Set(allocations.map((row) => row.shipmentId))];
          const agreementIds = [
            ...new Set(lines.map((line) => line.feeAgreementId).filter((id): id is string => !!id)),
          ];
          if (agreementIds.length > 0) {
            await tx.feeAgreement.updateMany({
              where: { workspaceId, id: { in: agreementIds }, lockedAt: null },
              data: { lockedAt: now },
            });
          }
        }
        const updated = await tx.codStatement.update({ where: { id: statementId }, data });
        await tx.codReviewEvent.create({
          data: {
            workspaceId,
            statementId,
            action: input.action,
            fromStatus: statement.reviewStatus,
            toStatus: transition.to,
            actorType: 'USER',
            actorUserId: auth.user.id,
            comment: input.comment ?? null,
            subjectVersion: updated.version,
            payloadJson: updated.snapshotSha256 ? { snapshotSha256: updated.snapshotSha256 } : {},
            requestId: meta.requestId,
            occurredAt: now,
          },
        });
        await recordAudit(tx, {
          workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action: 'cod_statement.reviewed',
          target: { type: 'cod_statement', id: statementId },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: {
            statementNumber: statement.statementNumber,
            action: input.action,
            from: statement.reviewStatus,
            to: transition.to,
          },
        });
        const eventType = {
          SUBMIT: 'cod.batch.submitted',
          RETURN: 'cod.batch.returned',
          APPROVE: 'cod.batch.approved',
          FINALIZE: 'cod.batch.finalized',
        }[input.action];
        await emitCodEventInTx(tx, {
          workspaceId,
          aggregateType: 'cod_statement',
          aggregateId: statementId,
          eventType,
          payload: { statementNumber: statement.statementNumber, shipmentIds },
          requestId: meta.requestId,
        });
        return this.dto(tx, updated);
      });
    } catch (error) {
      if (isDbError(error, 'cod_statements_sod_check')) {
        throw separationOfDuties('The importer cannot approve this statement (DR-006).');
      }
      throw error;
    }
  }

  async reviewEvents(membership: MembershipContext, statementId: string) {
    const statement = await this.load(this.deps.db, membership, statementId);
    const rows = await this.deps.db.codReviewEvent.findMany({
      where: { workspaceId: membership.workspaceId, statementId: statement.id },
      orderBy: { occurredAt: 'asc' },
    });
    const people = await peopleById(
      this.deps.db,
      rows.map((row) => row.actorUserId),
    );
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      fromStatus: row.fromStatus,
      toStatus: row.toStatus,
      actorType: row.actorType === 'USER' ? ('USER' as const) : ('SYSTEM' as const),
      actor: row.actorUserId ? (people.get(row.actorUserId) ?? null) : null,
      comment: row.comment,
      occurredAt: row.occurredAt.toISOString(),
    }));
  }

  /** FR-044 / T-063: formula-safe CSV of the statement, amounts as exact decimal strings. */
  async exportCsv(
    membership: MembershipContext,
    auth: AuthContext,
    statementId: string,
    meta: Meta,
  ): Promise<{ csv: string; fileName: string }> {
    const statement = await this.load(this.deps.db, membership, statementId);
    const lines = await this.deps.db.codStatementLine.findMany({
      where: { workspaceId: membership.workspaceId, statementId: statement.id },
      orderBy: { lineNo: 'asc' },
    });
    const dtos = await this.lineDtos(this.deps.db, lines);
    const amount = (value: string | null) =>
      value === null ? '' : minorToDecimalString(BigInt(value));
    const header = [
      'statement_number',
      'line_no',
      'statement_line_id',
      'tracking_number',
      'order_number',
      'shipment_status',
      'currency',
      'collected',
      'fee',
      'other_deductions',
      'net_remitted',
      'expected_remittance',
      'allocated',
      'matching_status',
      'reason_codes',
      'decision',
      'decision_reason',
      'disputed',
    ];
    const rows = dtos.map((line) => [
      String(statement.statementNumber),
      String(line.lineNo),
      csvSafeCell(line.statementLineKey ?? ''),
      csvSafeCell(line.trackingNumber ?? ''),
      line.shipment ? String(line.shipment.orderNumber) : '',
      line.shipment?.status ?? '',
      csvSafeCell(line.currency),
      amount(line.collectedMinor),
      amount(line.feeMinor),
      amount(line.unconfiguredDeductionMinor),
      amount(line.netRemittedMinor),
      amount(line.expected?.remittanceMinor ?? null),
      amount(line.allocatedMinor),
      line.matchingStatus,
      line.reasonCodes.join(' '),
      line.decision ?? '',
      csvSafeCell(line.decisionReason ?? ''),
      line.disputedAt ? 'yes' : 'no',
    ]);
    const csv = `\uFEFF${[header, ...rows].map((row) => row.join(',')).join('\r\n')}\r\n`;
    await recordAudit(this.deps.db, {
      workspaceId: membership.workspaceId,
      actor: { type: 'USER', userId: auth.user.id },
      action: 'cod_statement.exported',
      target: { type: 'cod_statement', id: statement.id },
      requestId: meta.requestId,
      ipHash: meta.ipHash,
      summary: { statementNumber: statement.statementNumber, lines: lines.length },
    });
    return { csv, fileName: `cod-statement-${statement.statementNumber}.csv` };
  }
}

function addOneDay(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

/** Start of a local day in UTC, using the runtime tz database (docs/02 §7.5). */
function zonedStart(date: string, timeZone: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(zonedToUtc([y, m, d, 0, 0, 0], timeZone));
}
