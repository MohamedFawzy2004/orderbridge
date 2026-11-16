import {
  JOB_ACTIONABLE_STATUSES,
  type DiscardJobRequest,
  type JobDetail,
  type JobListQuery,
  type JobSummary,
} from '@orderbridge/contracts';
import type { AuthContext, Deps, MembershipContext } from '../../http/context.js';
import { AppError, problems } from '../../http/problem.js';
import { hmacBase64Url, safeEqual } from '../../infra/crypto.js';
import type { Prisma, Tx } from '../../infra/db.js';
import { recordAudit } from '../audit/index.js';
import { confirmActorInTx, type InTx, type Meta } from '../workspaces/index.js';

/**
 * Failed-job console (FR-048, US-044, T-030). Lists the workspace's jobs that need a person, shows
 * a sanitized error and the ids a job refers to, and lets OWNER / OPERATIONS_MANAGER retry or
 * discard a job that has stopped for good (`DEAD` or `QUARANTINED`). Both actions are guarded by
 * the job's status in the same UPDATE, so a second retry or a retry racing a discard changes
 * nothing; both are audited. Retrying is safe because every job handler is idempotent (the inbox
 * processor skips handled rows, deliveries are marked in `processed_events`, a backfill only adds
 * inbox rows by key).
 */

const ACTIONABLE = [...JOB_ACTIONABLE_STATUSES];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SUMMARY_SELECT = {
  id: true,
  type: true,
  status: true,
  attempts: true,
  maxAttempts: true,
  lastError: true,
  runAt: true,
  createdAt: true,
  updatedAt: true,
  finishedAt: true,
} as const;

type SummaryRow = Prisma.JobGetPayload<{ select: typeof SUMMARY_SELECT }>;

function summaryOf(row: SummaryRow): JobSummary {
  return {
    ...row,
    runAt: row.runAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

/** The payload's id fields only; anything else in a payload stays server-side. */
function referencesOf(payload: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return out;
  for (const [name, value] of Object.entries(payload)) {
    if (/^[a-zA-Z]{1,40}$/.test(name) && typeof value === 'string' && UUID.test(value)) {
      out[name] = value.toLowerCase();
    }
  }
  return out;
}

interface Cursor {
  c: string;
  i: string;
  f: string;
}

/** Work a job type's owner does when one of its jobs is discarded, in the discard's transaction. */
export type DiscardHook = (
  tx: Tx,
  job: { workspaceId: string; payload: unknown; now: Date },
) => Promise<void>;

export class JobConsoleService {
  constructor(
    private readonly deps: Deps,
    private readonly onDiscard: Readonly<Record<string, DiscardHook>> = {},
  ) {}

  private signCursor(payload: Cursor): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${hmacBase64Url(this.deps.config.sessionSecret, `jobs-cursor:${body}`)}`;
  }

  private readCursor(cursor: string, filterKey: string): Cursor {
    const [body, signature, extra] = cursor.split('.');
    if (
      !body ||
      !signature ||
      extra !== undefined ||
      !safeEqual(signature, hmacBase64Url(this.deps.config.sessionSecret, `jobs-cursor:${body}`))
    ) {
      throw problems.malformed('The cursor is not valid.');
    }
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Cursor;
    if (typeof parsed.c !== 'string' || typeof parsed.i !== 'string' || !UUID.test(parsed.i)) {
      throw problems.malformed('The cursor is not valid.');
    }
    if (parsed.f !== filterKey) {
      throw new AppError(
        400,
        'CURSOR_FILTER_MISMATCH',
        'Cursor does not match filters',
        'Start again from the first page.',
      );
    }
    return parsed;
  }

  async list(
    membership: MembershipContext,
    query: JobListQuery,
  ): Promise<{
    data: JobSummary[];
    page: { nextCursor: string | null; hasMore: boolean; limit: number };
  }> {
    const filterKey = JSON.stringify([query.status, query.type, query.from, query.to, query.q]);
    const and: Prisma.JobWhereInput[] = [{ workspaceId: membership.workspaceId }];
    switch (query.status) {
      case undefined:
        and.push({
          OR: [
            { status: { in: ACTIONABLE } },
            { status: 'QUEUED', attempts: { gt: 0 }, lastError: { not: null } },
          ],
        });
        break;
      case 'RETRYING':
        and.push({ status: 'QUEUED', attempts: { gt: 0 }, lastError: { not: null } });
        break;
      default:
        and.push({ status: query.status });
    }
    if (query.type) and.push({ type: query.type });
    if (query.from) and.push({ createdAt: { gte: new Date(query.from) } });
    if (query.to) and.push({ createdAt: { lt: new Date(query.to) } });
    if (query.q) {
      and.push(
        UUID.test(query.q)
          ? { id: query.q.toLowerCase() }
          : { lastError: { contains: query.q, mode: 'insensitive' } },
      );
    }
    if (query.cursor) {
      const cursor = this.readCursor(query.cursor, filterKey);
      const at = new Date(cursor.c);
      and.push({ OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: cursor.i } }] });
    }
    const rows = await this.deps.db.job.findMany({
      where: { AND: and },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      select: SUMMARY_SELECT,
    });
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    return {
      data: page.map(summaryOf),
      page: {
        nextCursor:
          hasMore && last
            ? this.signCursor({ c: last.createdAt.toISOString(), i: last.id, f: filterKey })
            : null,
        hasMore,
        limit: query.limit,
      },
    };
  }

  async get(membership: MembershipContext, jobId: string): Promise<JobDetail> {
    return this.detail(this.deps.db, membership.workspaceId, jobId);
  }

  private async detail(db: Tx | Deps['db'], workspaceId: string, jobId: string) {
    if (!UUID.test(jobId)) throw problems.notFound();
    const row = await db.job.findFirst({
      where: { id: jobId, workspaceId },
      select: {
        ...SUMMARY_SELECT,
        payloadJson: true,
        discardedAt: true,
        discardedByUserId: true,
        discardReason: true,
      },
    });
    if (!row) throw problems.notFound();
    const { payloadJson, discardedAt, ...summary } = row;
    const actionable = (ACTIONABLE as string[]).includes(row.status);
    return {
      ...summaryOf(summary),
      references: referencesOf(payloadJson),
      discardedAt: discardedAt?.toISOString() ?? null,
      discardedByUserId: row.discardedByUserId,
      discardReason: row.discardReason,
      canRetry: actionable,
      canDiscard: actionable,
    };
  }

  /** `DEAD` / `QUARANTINED` → `QUEUED`, attempts reset, due now; the last error is kept as context. */
  async retry(
    membership: MembershipContext,
    auth: AuthContext,
    jobId: string,
    meta: Meta,
    inTx?: InTx<JobDetail>,
  ): Promise<JobDetail> {
    const workspaceId = membership.workspaceId;
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'jobs.retry');
      const before = await this.detail(tx, workspaceId, jobId);
      const now = this.deps.now();
      const updated = await tx.job.updateMany({
        where: { id: jobId, workspaceId, status: { in: ACTIONABLE } },
        data: {
          status: 'QUEUED',
          attempts: 0,
          runAt: now,
          finishedAt: null,
          lockedBy: null,
          leaseUntil: null,
          updatedAt: now,
        },
      });
      if (updated.count !== 1) throw await this.notActionable(tx, jobId, before.status);
      await recordAudit(tx, {
        workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'job.retried',
        target: { type: 'job', id: jobId },
        summary: { type: before.type, previousStatus: before.status, attempts: before.attempts },
        ...meta,
      });
      const result = await this.detail(tx, workspaceId, jobId);
      await inTx?.(tx, result);
      return result;
    });
  }

  /** `DEAD` / `QUARANTINED` → `DISCARDED` with who, when and why; never run again under this row. */
  async discard(
    membership: MembershipContext,
    auth: AuthContext,
    jobId: string,
    input: DiscardJobRequest,
    meta: Meta,
    inTx?: InTx<JobDetail>,
  ): Promise<JobDetail> {
    const workspaceId = membership.workspaceId;
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'jobs.discard');
      const before = await this.detail(tx, workspaceId, jobId);
      const now = this.deps.now();
      const updated = await tx.job.updateMany({
        where: { id: jobId, workspaceId, status: { in: ACTIONABLE } },
        data: {
          status: 'DISCARDED',
          discardedAt: now,
          discardedByUserId: auth.user.id,
          discardReason: input.reason,
          updatedAt: now,
        },
      });
      if (updated.count !== 1) throw await this.notActionable(tx, jobId, before.status);
      const hook = Object.hasOwn(this.onDiscard, before.type) ? this.onDiscard[before.type] : null;
      if (hook) {
        const { payloadJson } = await tx.job.findUniqueOrThrow({
          where: { id: jobId },
          select: { payloadJson: true },
        });
        await hook(tx, { workspaceId, payload: payloadJson, now });
      }
      await recordAudit(tx, {
        workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'job.discarded',
        target: { type: 'job', id: jobId },
        summary: { type: before.type, previousStatus: before.status, reason: input.reason },
        ...meta,
      });
      const result = await this.detail(tx, workspaceId, jobId);
      await inTx?.(tx, result);
      return result;
    });
  }

  /** The status now (a concurrent retry or discard may have changed it since it was read). */
  private async notActionable(tx: Tx, jobId: string, readStatus: string): Promise<AppError> {
    const current = await tx.job.findUnique({ where: { id: jobId }, select: { status: true } });
    const status = current?.status ?? readStatus;
    return problems.illegalTransition(
      status === 'QUEUED' || status === 'RUNNING'
        ? 'This job is already queued or running.'
        : 'Only a job that has stopped (dead or quarantined) can be retried or discarded.',
      status,
      [],
    );
  }
}
