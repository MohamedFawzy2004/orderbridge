import { createHash } from 'node:crypto';
import type { Db, Prisma } from '../../infra/db.js';
import { recordAudit } from '../audit/index.js';
import { enqueueJobInTx, sanitizeError } from '../jobs/index.js';
import type { IntegrationKeys } from '../../infra/secret-box.js';
import {
  BACKFILL_JOB,
  INITIAL_BACKFILL_DAYS,
  PROCESS_INBOX_JOB,
  currentSecret,
  type IntegrationNet,
} from './service.js';
import { UnsafeUrlError, checkStoreTarget } from './ssrf.js';
import { withoutNul } from './webhook.js';
import { WooClient, WooHttpError } from './woo-client.js';
import { wooResourceFacts } from './woo-order.js';

/**
 * Backfill (FR-047, docs/08 §3 step 9; T-028, T-029). Lists orders modified since the cursor minus
 * the overlap window, oldest first, and puts every order through the same inbox and processor as a
 * webhook.
 *
 * Paging is keyset, not offset (R-040, M7): after each page the next request asks again for page 1
 * of the orders modified after the newest one just read (minus one second, because the store
 * compares whole seconds and several orders can share one). With a fixed `modified_after` and
 * `page=2,3,…`, an order edited during the run moves to the end of the list and every order after
 * it shifts one place forward, so the first order of the next page was never read. Orders read
 * twice are absorbed by the inbox key. Only when a whole page shares that one second does the run
 * fall back to the next page number, so it always progresses. Network calls happen outside transactions; each page is stored, its processing jobs
 * queued and the cursor advanced in one transaction, so a crash between pages loses nothing and
 * repeats only the overlap (which the inbox key and the revision hash absorb).
 *
 * Failures:
 * - Transient (429, 5xx, timeout, network): recorded on the connection, then retried by the job
 *   runner with backoff, never sooner than the store's Retry-After; bounded by the job's attempts.
 *   SYNC_FAILURE opens after SYNC_FAILURE_AFTER consecutive failures (well before the job would be
 *   dead-lettered). It is not auto-resolvable (docs/02 §6.3): a success only resets the counter.
 * - Credentials refused: the connection goes to CREDENTIAL_ERROR, is audited, SYNC_FAILURE opens,
 *   and nothing retries until the owner replaces the keys.
 * - Anything else (address no longer safe, not WooCommerce, bad response): SYNC_FAILURE, no retry.
 */

export interface BackfillContext {
  keys: IntegrationKeys | null;
  devAllowedOrigins: readonly string[];
  net: IntegrationNet;
}

/** Default cadence of the scheduled sync (docs/08 §3 step 9). */
export const BACKFILL_EVERY_MS = 30 * 60_000;
/** Pages per run (50 orders each); a longer backlog continues on the next scheduled run. */
export const BACKFILL_MAX_PAGES = 20;
/**
 * Wall-clock budget per run. A run stops starting new pages after this, records PARTIAL and the
 * scheduler continues it, so one run (plus one last page of at most 30 s and the DNS check) stays
 * well inside the 5-minute job lease and is never reclaimed and run twice (M6 review).
 */
export const BACKFILL_TIME_BUDGET_MS = 2 * 60_000;
/** Consecutive transient failures before a person is told (SYNC_FAILURE). */
export const SYNC_FAILURE_AFTER = 3;
const DAY_MS = 86_400_000;

/** Thrown for a transient failure so the job runner retries; carries the store's Retry-After. */
export class BackfillRetryError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'BackfillRetryError';
  }
}

export type BackfillResult =
  | { result: 'SKIPPED'; reason: string }
  | { result: 'OK' | 'PARTIAL'; pages: number; stored: number }
  | { result: 'FAILED'; kind: string };

type Failure = { kind: string; message: string; transient: boolean; retryAfterMs?: number };

function failureOf(error: unknown): Failure {
  if (error instanceof WooHttpError) {
    return {
      kind: error.kind,
      message: error.message,
      transient: error.transient,
      retryAfterMs: error.retryAfterMs,
    };
  }
  if (error instanceof UnsafeUrlError) {
    return { kind: 'UNSAFE_ADDRESS', message: error.message, transient: false };
  }
  throw error;
}

export async function runBackfill(
  db: Db,
  ctx: BackfillContext,
  integrationId: string,
  now: () => Date,
): Promise<BackfillResult> {
  const row = await db.integration.findUnique({
    where: { id: integrationId },
    select: {
      id: true,
      workspaceId: true,
      status: true,
      storeUrl: true,
      consecutiveFailures: true,
    },
  });
  if (!row) return { result: 'SKIPPED', reason: 'NOT_FOUND' };
  if (row.status !== 'ACTIVE') return { result: 'SKIPPED', reason: row.status };
  if (!ctx.keys) {
    await recordFailure(db, row, now(), {
      kind: 'NOT_CONFIGURED',
      message: 'This server has no integration encryption key.',
      transient: false,
    });
    return { result: 'FAILED', kind: 'NOT_CONFIGURED' };
  }
  const ids = { workspaceId: row.workspaceId, integrationId: row.id };
  const [consumerKey, consumerSecret] = await Promise.all([
    currentSecret(db, ctx.keys, ids, 'CONSUMER_KEY'),
    currentSecret(db, ctx.keys, ids, 'CONSUMER_SECRET'),
  ]);
  if (!consumerKey || !consumerSecret) {
    await recordFailure(db, row, now(), {
      kind: 'CREDENTIAL',
      message: 'No REST API key is stored for this connection.',
      transient: false,
    });
    return { result: 'FAILED', kind: 'CREDENTIAL' };
  }

  const cursor = await db.syncCursor.findUnique({
    where: { integrationId_resource: { integrationId: row.id, resource: 'orders' } },
    select: { cursorValue: true, overlapSeconds: true },
  });
  const since = cursor?.cursorValue
    ? new Date(cursor.cursorValue.getTime() - cursor.overlapSeconds * 1000)
    : new Date(now().getTime() - INITIAL_BACKFILL_DAYS * DAY_MS);

  let pages = 0;
  let stored = 0;
  let more: boolean;
  const startedAt = now().getTime();
  try {
    // The address is re-checked on every run: DNS may have changed since the store was connected.
    const target = await checkStoreTarget(row.storeUrl, ctx.devAllowedOrigins, ctx.net.resolve);
    const client = new WooClient(target, { consumerKey, consumerSecret }, ctx.net.transport, now);
    let after = wholeSecond(since);
    let page = 1;
    for (;;) {
      const result = await client.ordersPage(after, page);
      const { inserted, latest } = await storePage(db, row, result.orders, now());
      stored += inserted;
      pages += 1;
      more = result.orders.length > 0 && result.totalPages > page;
      if (!more || pages >= BACKFILL_MAX_PAGES) break;
      if (now().getTime() - startedAt >= BACKFILL_TIME_BUDGET_MS) break;
      const next = latest ? new Date(wholeSecond(latest).getTime() - 1000) : null;
      if (next && next > after) {
        after = next;
        page = 1;
      } else {
        page += 1;
      }
    }
  } catch (error) {
    const failure = failureOf(error);
    await recordFailure(db, row, now(), failure);
    if (failure.transient) throw new BackfillRetryError(failure.message, failure.retryAfterMs);
    return { result: 'FAILED', kind: failure.kind };
  }

  const partial = more;
  const at = now();
  await db.$transaction(async (tx) => {
    await tx.integration.update({
      where: { id: row.id },
      data: { lastSyncAt: at, lastSyncError: null, consecutiveFailures: 0 },
    });
    await tx.syncCursor.update({
      where: { integrationId_resource: { integrationId: row.id, resource: 'orders' } },
      data: { lastRunAt: at, lastResult: `${partial ? 'PARTIAL' : 'OK'}:${stored}` },
    });
  });
  return { result: partial ? 'PARTIAL' : 'OK', pages, stored };
}

/** The store compares `modified_after` in whole seconds (the client sends no fraction). */
function wholeSecond(date: Date): Date {
  return new Date(Math.floor(date.getTime() / 1000) * 1000);
}

/**
 * One page into the inbox (channel BACKFILL), its jobs queued and the cursor advanced, atomically.
 * Returns the rows inserted and the newest modification time on the page (the next keyset).
 */
async function storePage(
  db: Db,
  row: { id: string; workspaceId: string },
  orders: unknown[],
  now: Date,
): Promise<{ inserted: number; latest: Date | null }> {
  return db.$transaction(
    async (tx) => {
      let latest: Date | null = null;
      const data: Prisma.WebhookInboxCreateManyInput[] = [];
      for (const raw of orders) {
        const { resourceId, modified } = wooResourceFacts(raw);
        if (modified && (!latest || modified > latest)) latest = modified;
        const payload = withoutNul(raw) as Prisma.InputJsonValue;
        const sha = createHash('sha256').update(JSON.stringify(raw)).digest('hex');
        data.push({
          workspaceId: row.workspaceId,
          integrationId: row.id,
          channel: 'BACKFILL',
          topic: 'order.updated',
          resourceId,
          dedupKey: `backfill:${resourceId ?? '-'}:${sha}`,
          payloadSha256: sha,
          payloadJson: payload,
          resourceModifiedAt: modified,
          receivedAt: now,
          status: resourceId ? 'RECEIVED' : 'IGNORED',
          reason: resourceId ? null : 'NO_RESOURCE_ID',
          processedAt: resourceId ? null : now,
        });
      }
      const inserted =
        data.length === 0
          ? []
          : await tx.webhookInbox.createManyAndReturn({
              data,
              skipDuplicates: true,
              select: { id: true, status: true },
            });
      for (const item of inserted) {
        if (item.status !== 'RECEIVED') continue;
        await enqueueJobInTx(tx, {
          workspaceId: row.workspaceId,
          type: PROCESS_INBOX_JOB,
          payload: { inboxId: item.id },
          idempotencyKey: `inbox:${item.id}`,
          now,
        });
      }
      // Monotonic: a concurrent or repeated run never moves the cursor back.
      if (latest) {
        await tx.$executeRaw`
          UPDATE "sync_cursors"
             SET "cursor_value" = GREATEST(COALESCE("cursor_value", ${latest}::timestamptz), ${latest}::timestamptz),
                 "updated_at" = ${now}::timestamptz
           WHERE "integration_id" = ${row.id}::uuid AND "resource" = 'orders'`;
      }
      return { inserted: inserted.length, latest };
    },
    { maxWait: 10_000, timeout: 60_000 },
  );
}

async function recordFailure(
  db: Db,
  row: { id: string; workspaceId: string; consecutiveFailures: number; status: string },
  now: Date,
  failure: Failure,
): Promise<void> {
  const failures = row.consecutiveFailures + 1;
  const message = sanitizeError(failure.message).slice(0, 300);
  const credential = failure.kind === 'CREDENTIAL';
  await db.$transaction(async (tx) => {
    await tx.integration.update({
      where: { id: row.id },
      data: {
        consecutiveFailures: failures,
        lastSyncError: message,
        ...(credential && row.status === 'ACTIVE'
          ? { status: 'CREDENTIAL_ERROR', version: { increment: 1 } }
          : {}),
      },
    });
    await tx.syncCursor.updateMany({
      where: { integrationId: row.id, resource: 'orders' },
      data: { lastRunAt: now, lastResult: `FAILED:${failure.kind}` },
    });
    if (credential) {
      await recordAudit(tx, {
        workspaceId: row.workspaceId,
        actor: { type: 'SYSTEM' },
        action: 'integration.credential_error',
        target: { type: 'integration', id: row.id },
        summary: { httpKind: failure.kind },
      });
    }
    if (!failure.transient || failures >= SYNC_FAILURE_AFTER) {
      await tx.outboxEvent.create({
        data: {
          workspaceId: row.workspaceId,
          aggregateType: 'integration',
          aggregateId: row.id,
          eventType: 'integration.sync_failed',
          payloadJson: { kind: failure.kind, message, consecutiveFailures: failures },
        },
      });
    }
  });
}

/**
 * Scheduled sweep: queues a backfill for every active connection whose last run (successful or
 * not) is older than the cadence, or whose last run stopped at the page limit. Keyed on the last
 * run, not the last success, so a connection that keeps failing is retried every 30 minutes, not on
 * every sweep. The job key keeps one queued run per connection.
 */
export async function scheduleBackfills(db: Db, now: Date): Promise<number> {
  const due = await db.integration.findMany({
    where: {
      status: 'ACTIVE',
      cursors: {
        some: {
          resource: 'orders',
          OR: [
            { lastRunAt: null },
            { lastRunAt: { lt: new Date(now.getTime() - BACKFILL_EVERY_MS) } },
            { lastResult: { startsWith: 'PARTIAL' } },
          ],
        },
      },
    },
    select: { id: true, workspaceId: true },
    take: 200,
  });
  let queued = 0;
  for (const integration of due) {
    const job = await db.$transaction((tx) =>
      enqueueJobInTx(tx, {
        workspaceId: integration.workspaceId,
        type: BACKFILL_JOB,
        payload: { integrationId: integration.id },
        idempotencyKey: `backfill:${integration.id}`,
        now,
      }),
    );
    if (job.created) queued += 1;
  }
  return queued;
}
