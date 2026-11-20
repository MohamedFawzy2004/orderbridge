import type { Db } from '../../infra/db.js';
import { recordAudit } from '../audit/index.js';

/**
 * Retention (NFR-011, DR-021, M7 slice 5). Defaults: raw webhook payloads 30 days, import files
 * 90 days, sessions 30 days after expiry or revocation, audit events 24 months. The worker runs it
 * once a day; nothing else removes data.
 *
 * - Inbox rows are redacted, never deleted: the payload becomes `{"redacted": true}` and the hash,
 *   dedup key, status, timing and order link stay (the database guard allows only that change, only
 *   once, and never on a row still waiting to be processed).
 * - An import preview left open for 90 days is discarded (audited as the system), then every finished
 *   import older than 90 days loses its file bytes; order imports also lose the raw cells of each
 *   row (contact details). Names, sizes, hashes, counts and row diagnostics stay.
 * - Sessions and audit events are deleted by owner-rights database functions whose cut-offs are
 *   fixed inside them, because the worker role cannot touch `sessions` or delete audit rows itself.
 */
export const RETENTION_DAYS = { inboxPayload: 30, importFile: 90 } as const;

const DAY_MS = 86_400_000;
const BATCH = 500;
/** Bounds one run; anything left over is picked up the next day. */
const MAX_BATCHES = 40;

export interface RetentionCounts {
  inboxRedacted: number;
  importsDiscarded: number;
  importFilesPurged: number;
  sessionsDeleted: number;
  auditEventsDeleted: number;
  throttleRowsDeleted: number;
}

async function inBatches(step: () => Promise<number>): Promise<number> {
  let total = 0;
  for (let i = 0; i < MAX_BATCHES; i += 1) {
    const done = await step();
    total += done;
    if (done < BATCH) break;
  }
  return total;
}

function redactInbox(db: Db, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - RETENTION_DAYS.inboxPayload * DAY_MS);
  return inBatches(
    () => db.$executeRaw`
      WITH picked AS (
        SELECT "id" FROM "webhook_inbox"
         WHERE "payload_redacted_at" IS NULL AND "status" <> 'RECEIVED' AND "received_at" < ${cutoff}
         ORDER BY "received_at"
         LIMIT ${BATCH}
           FOR UPDATE SKIP LOCKED)
      UPDATE "webhook_inbox" w
         SET "payload_json" = '{"redacted": true}'::jsonb, "payload_redacted_at" = ${now}
        FROM picked
       WHERE w."id" = picked."id"`,
  );
}

/** Previews nobody committed or discarded within the window: discarded as the system, audited. */
async function discardStaleImports(db: Db, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - RETENTION_DAYS.importFile * DAY_MS);
  let discarded = 0;
  for (let i = 0; i < MAX_BATCHES; i += 1) {
    const stale = await db.importBatch.findMany({
      where: { status: { in: ['UPLOADED', 'PARSED'] }, createdAt: { lt: cutoff } },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
      select: { id: true, workspaceId: true },
    });
    for (const batch of stale) {
      await db.$transaction(async (tx) => {
        // Conditional on the status, so a commit that won the race is left alone.
        const { count } = await tx.importBatch.updateMany({
          where: { id: batch.id, status: { in: ['UPLOADED', 'PARSED'] } },
          data: { status: 'DISCARDED', version: { increment: 1 }, updatedAt: now },
        });
        if (count === 0) return;
        await recordAudit(tx, {
          workspaceId: batch.workspaceId,
          actor: { type: 'SYSTEM' },
          action: 'import.discarded',
          target: { type: 'import_batch', id: batch.id },
          summary: { reason: 'retention', days: RETENTION_DAYS.importFile },
        });
        discarded += 1;
      });
    }
    if (stale.length < BATCH) break;
  }
  return discarded;
}

function purgeImportFiles(db: Db, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - RETENTION_DAYS.importFile * DAY_MS);
  // The row update is a data-modifying CTE: PostgreSQL runs it once whether or not it is read.
  return inBatches(
    () => db.$executeRaw`
      WITH picked AS (
        SELECT "id", "kind" FROM "import_batches"
         WHERE "file_purged_at" IS NULL AND "status" IN ('COMMITTED', 'DISCARDED')
           AND "created_at" < ${cutoff}
         ORDER BY "created_at"
         LIMIT ${BATCH}
           FOR UPDATE SKIP LOCKED),
      cleared AS (
        UPDATE "import_rows" r SET "raw_json" = '{}'::jsonb
          FROM picked
         WHERE r."batch_id" = picked."id" AND picked."kind" = 'ORDERS' AND r."raw_json" <> '{}'::jsonb
        RETURNING 1)
      UPDATE "import_batches" b
         SET "file_bytes" = decode('', 'hex'), "file_purged_at" = ${now}
        FROM picked
       WHERE b."id" = picked."id"`,
  );
}

async function callPurge(db: Db, fn: 'sessions' | 'audit' | 'throttle'): Promise<number> {
  const rows =
    fn === 'sessions'
      ? await db.$queryRaw<{ n: number }[]>`SELECT "ob_purge_expired_sessions"() AS n`
      : fn === 'audit'
        ? await db.$queryRaw<{ n: number }[]>`SELECT "ob_purge_old_audit_events"() AS n`
        : await db.$queryRaw<{ n: number }[]>`SELECT "ob_purge_idle_throttle"() AS n`;
  return Number(rows[0]?.n ?? 0);
}

export async function runRetention(db: Db, now: Date): Promise<RetentionCounts> {
  const inboxRedacted = await redactInbox(db, now);
  const importsDiscarded = await discardStaleImports(db, now);
  const importFilesPurged = await purgeImportFiles(db, now);
  const sessionsDeleted = await callPurge(db, 'sessions');
  const auditEventsDeleted = await callPurge(db, 'audit');
  // Idle throttle rows and expired rate-limit windows (R-023 tables).
  const throttleRowsDeleted = await callPurge(db, 'throttle');
  return {
    inboxRedacted,
    importsDiscarded,
    importFilesPurged,
    sessionsDeleted,
    auditEventsDeleted,
    throttleRowsDeleted,
  };
}

/** The worker sweep: runs the schedule and leaves one system audit row when anything changed. */
export async function sweepRetention(db: Db, now: Date): Promise<number> {
  const counts = await runRetention(db, now);
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  if (total > 0) {
    await recordAudit(db, {
      actor: { type: 'SYSTEM' },
      action: 'retention.purged',
      summary: { ...counts },
    });
  }
  return total;
}
