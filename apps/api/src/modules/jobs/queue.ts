import type { Db, Prisma, Tx } from '../../infra/db.js';
import { errorForLog } from '../../infra/logger.js';

/**
 * PostgreSQL-backed durable jobs (ADR-0002). Claimed with `FOR UPDATE SKIP LOCKED` and a lease;
 * a worker that dies leaves an expired lease that another worker reclaims. Failures retry with
 * exponential backoff up to `max_attempts`, then the job is `DEAD` (kept, inspectable). A job that
 * can never succeed (unknown type, malformed payload) is `QUARANTINED` at once instead of retried.
 * Both stay until a person retries or discards them in the console (FR-048).
 */

/** A failure no retry can fix: the job is quarantined at once (T-030 poison job). */
export class PermanentJobError extends Error {
  readonly permanent = true;
  constructor(message: string) {
    super(message);
    this.name = 'PermanentJobError';
  }
}

export interface ClaimedJob {
  id: string;
  workspaceId: string | null;
  type: string;
  payload: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
}

/** Backoff after failure n (1-based): 5 s, 10 s, 20 s … capped at 15 minutes. */
export function backoffMs(attempt: number): number {
  return Math.min(15 * 60_000, 5_000 * 2 ** Math.max(0, attempt - 1));
}

/**
 * Queues a job in the caller's transaction. With an idempotency key, a second request for the same
 * (type, key) while the first is not finished returns the existing job.
 */
export async function enqueueJobInTx(
  tx: Tx,
  input: {
    workspaceId: string | null;
    type: string;
    payload: Prisma.InputJsonValue;
    idempotencyKey?: string;
    runAt?: Date;
    now: Date;
  },
): Promise<{ id: string; created: boolean }> {
  if (input.idempotencyKey) {
    const existing = await tx.job.findFirst({
      where: { type: input.type, idempotencyKey: input.idempotencyKey },
      select: { id: true, status: true },
    });
    if (existing && (existing.status === 'QUEUED' || existing.status === 'RUNNING')) {
      return { id: existing.id, created: false };
    }
    if (existing) {
      // A finished job with the same key: requeue it rather than collide with the unique key.
      await tx.job.update({
        where: { id: existing.id },
        data: {
          status: 'QUEUED',
          payloadJson: input.payload,
          runAt: input.runAt ?? input.now,
          attempts: 0,
          lastError: null,
          finishedAt: null,
          lockedBy: null,
          leaseUntil: null,
          // A discarded job requeued by its key is a new run; the discard stays in the audit log.
          discardedAt: null,
          discardedByUserId: null,
          discardReason: null,
          updatedAt: input.now,
        },
      });
      return { id: existing.id, created: true };
    }
  }
  const job = await tx.job.create({
    data: {
      workspaceId: input.workspaceId,
      type: input.type,
      payloadJson: input.payload,
      idempotencyKey: input.idempotencyKey ?? null,
      runAt: input.runAt ?? input.now,
      createdAt: input.now,
      updatedAt: input.now,
    },
    select: { id: true },
  });
  return { id: job.id, created: true };
}

/** Claims up to `limit` due jobs, including ones whose lease expired (crash recovery). */
export async function claimJobs(
  db: Db,
  input: { workerId: string; limit: number; leaseMs: number; now: Date; types?: string[] },
): Promise<ClaimedJob[]> {
  const leaseUntil = new Date(input.now.getTime() + input.leaseMs);
  const types = input.types ?? null;
  const rows = await db.$queryRaw<
    {
      id: string;
      workspace_id: string | null;
      type: string;
      payload_json: unknown;
      attempts: number;
      max_attempts: number;
    }[]
  >`
    UPDATE "jobs" j
       SET "status" = 'RUNNING', "locked_by" = ${input.workerId},
           "lease_until" = ${leaseUntil}::timestamptz, "attempts" = j."attempts" + 1,
           "updated_at" = ${input.now}::timestamptz
     WHERE j."id" IN (
       SELECT "id" FROM "jobs"
        WHERE (("status" = 'QUEUED' AND "run_at" <= ${input.now}::timestamptz)
               OR ("status" = 'RUNNING' AND "lease_until" < ${input.now}::timestamptz))
          AND (${types}::text[] IS NULL OR "type" = ANY(${types}::text[]))
        ORDER BY "run_at", "id"
        LIMIT ${input.limit}
        FOR UPDATE SKIP LOCKED)
    RETURNING j."id", j."workspace_id", j."type", j."payload_json", j."attempts", j."max_attempts"`;
  return rows.map((row) => ({
    id: row.id,
    workspaceId: row.workspace_id,
    type: row.type,
    payload: (row.payload_json ?? {}) as Record<string, unknown>,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
  }));
}

/** Marks a claimed job done. The lease owner check keeps a reclaimed job from being finished twice. */
export async function completeJob(
  db: Db | Tx,
  job: { id: string },
  workerId: string,
  now: Date,
): Promise<boolean> {
  const updated = await db.job.updateMany({
    where: { id: job.id, status: 'RUNNING', lockedBy: workerId },
    data: { status: 'SUCCEEDED', finishedAt: now, leaseUntil: null, updatedAt: now },
  });
  return updated.count === 1;
}

/**
 * Records a failure: back off and retry, `DEAD` after the last attempt, or `QUARANTINED` at once for
 * a permanent error. Errors are sanitized.
 */
export async function failJob(
  db: Db,
  job: ClaimedJob,
  workerId: string,
  error: unknown,
  now: Date,
): Promise<'RETRY' | 'DEAD' | 'QUARANTINED'> {
  const message = sanitizeError(error);
  const outcome =
    error instanceof PermanentJobError
      ? 'QUARANTINED'
      : job.attempts >= job.maxAttempts
        ? 'DEAD'
        : 'RETRY';
  await db.job.updateMany({
    where: { id: job.id, status: 'RUNNING', lockedBy: workerId },
    data:
      outcome !== 'RETRY'
        ? { status: outcome, lastError: message, finishedAt: now, leaseUntil: null, updatedAt: now }
        : {
            status: 'QUEUED',
            lastError: message,
            runAt: new Date(now.getTime() + Math.max(backoffMs(job.attempts), retryAfterOf(error))),
            leaseUntil: null,
            lockedBy: null,
            updatedAt: now,
          },
  });
  return outcome;
}

/** A provider's Retry-After carried by the error (T-029): the retry is never sooner than that. */
function retryAfterOf(error: unknown): number {
  const value = (error as { retryAfterMs?: unknown } | null)?.retryAfterMs;
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(value, 60 * 60_000)
    : 0;
}

/**
 * Error text stored on a job, shown in the failed-jobs console and searchable there: the message
 * only, no stack, no connection strings, with the same customer-data rules as logs (`errorForLog`:
 * database client errors keep their first line; emails and long digit runs are masked). M7
 * security review.
 */
export function sanitizeError(error: unknown): string {
  const text =
    error instanceof Error
      ? `${String(errorForLog(error).name)}: ${String(errorForLog(error).message)}`
      : String(errorForLog({ name: 'Error', message: String(error) }).message);
  return text
    .replace(/postgres(ql)?:\/\/\S+/gi, '[connection string]')
    .replace(/\s+/g, ' ')
    .slice(0, 500);
}
