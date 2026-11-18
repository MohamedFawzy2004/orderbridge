import type { Db, Tx } from '../infra/db.js';
import type { Logger } from '../infra/logger.js';
import {
  RULES_CONSUMER,
  RULE_EVENT_TYPES,
  handleRuleEvent,
  sweepAutoClose,
  sweepBreaches,
  sweepCodNotRemitted,
  sweepFollowUps,
  sweepReturnOverdue,
  sweepStuck,
  type OutboxMessage,
} from '../modules/exceptions/index.js';
import { COD_CONSUMER, COD_EVENT_TYPES, handleRefundDecision } from '../modules/cod/index.js';
import {
  BACKFILL_JOB,
  PROCESS_INBOX_JOB,
  processInboxItem,
  runBackfill,
  scheduleBackfills,
  type BackfillContext,
} from '../modules/integrations/index.js';
import {
  PermanentJobError,
  claimJobs,
  completeJob,
  failJob,
  type ClaimedJob,
} from '../modules/jobs/index.js';
import {
  RETURNS_CONSUMER,
  RETURNS_EVENT_TYPES,
  handleReturnShipmentEvent,
} from '../modules/returns/index.js';
import { REEVALUATE_JOB, runReevaluation } from '../modules/shipments/index.js';
import { sweepRetention } from '../modules/retention/index.js';
import { recordAudit } from '../modules/audit/index.js';

/**
 * The worker (ADR-0002, DR-039): relays the transactional outbox into durable jobs, runs jobs with
 * leases and retries, and runs the scheduled sweeps. It holds no state a crash could lose: every
 * step is a database transaction, and a job whose worker died is reclaimed when its lease expires.
 *
 * It lives outside the modules because it composes several of them (jobs, shipments, exceptions)
 * and the modules must not import each other in a cycle.
 */

export const DELIVER_JOB = 'outbox.deliver';

type Consumer = (tx: Tx, event: OutboxMessage, now: Date) => Promise<void>;

/** Outbox consumers by name, and the event types each one subscribes to. */
const CONSUMERS: Record<string, { types: readonly string[]; handle: Consumer }> = {
  [RULES_CONSUMER]: { types: RULE_EVENT_TYPES, handle: handleRuleEvent },
  [RETURNS_CONSUMER]: { types: RETURNS_EVENT_TYPES, handle: handleReturnShipmentEvent },
  [COD_CONSUMER]: { types: COD_EVENT_TYPES, handle: handleRefundDecision },
};

/** Matches the worker statement timeout (DR-042) instead of Prisma's 5 s interactive default. */
const RELAY_TX = { maxWait: 10_000, timeout: 60_000 } as const;

/** Names a replay may target (the CLI refuses anything else). */
export const CONSUMER_NAMES: readonly string[] = Object.keys(CONSUMERS);

/**
 * R-033 (M7): queues the normal delivery job for every outbox event of this consumer's types that
 * was published but never handled by it, typically because the event was relayed before the
 * consumer existed (the relay fans out only unpublished rows). The worker then runs the real
 * consumer, exactly as for a new event; `processed_events` and the job key make it idempotent, so
 * running the replay twice queues nothing the second time. Unpublished rows are left to the relay.
 * One SYSTEM audit row records the consumer and the count.
 */
export async function replayMissedDeliveries(db: Db, consumer: string, now: Date): Promise<number> {
  const target = CONSUMERS[consumer];
  if (!target) throw new Error(`unknown consumer ${consumer.slice(0, 64)}`);
  const types = [...target.types];
  return db.$transaction(async (tx) => {
    const queued = await tx.$executeRaw`
      INSERT INTO "jobs" ("id", "workspace_id", "type", "payload_json", "idempotency_key",
                          "run_at", "created_at", "updated_at")
      SELECT gen_random_uuid(), e."workspace_id", ${DELIVER_JOB},
             jsonb_build_object('consumer', ${consumer}::text, 'eventId', e."id"::text),
             ${consumer}::text || ':' || e."id"::text,
             ${now}::timestamptz, ${now}::timestamptz, ${now}::timestamptz
        FROM "outbox_events" e
       WHERE e."published_at" IS NOT NULL
         AND e."event_type" = ANY(${types}::text[])
         AND NOT EXISTS (SELECT 1 FROM "processed_events" p
                          WHERE p."consumer" = ${consumer} AND p."event_id" = e."id")
       ORDER BY e."created_at", e."id"
      ON CONFLICT ("type", "idempotency_key") WHERE "idempotency_key" IS NOT NULL DO NOTHING`;
    await recordAudit(tx, {
      actor: { type: 'SYSTEM' },
      action: 'outbox.replayed',
      target: { type: 'consumer', id: consumer },
      summary: { consumer, queued },
    });
    return queued;
  }, RELAY_TX);
}

function consumersFor(eventType: string): string[] {
  return Object.entries(CONSUMERS)
    .filter(([, consumer]) => consumer.types.includes(eventType))
    .map(([name]) => name);
}

interface SweepState {
  name: string;
  everyMs: number;
  lastRun: number;
  run: (db: Db, now: Date) => Promise<number>;
}

export interface WorkerOptions {
  db: Db;
  logger: Logger;
  now: () => Date;
  workerId: string;
  /** Pause between ticks when idle. */
  pollMs?: number;
  leaseMs?: number;
  jobsPerTick?: number;
  relayBatch?: number;
  /** Store connections (M6): keys, SSRF exceptions and network. Absent: no backfill runs here. */
  integrations?: BackfillContext;
}

export interface TickReport {
  relayed: number;
  jobs: number;
  failed: number;
  sweeps: Record<string, number>;
}

export interface WorkerHealth {
  running: boolean;
  lastTickAt: string | null;
  lastTickOk: boolean;
  consecutiveFailures: number;
}

export class Worker {
  private readonly db: Db;
  private readonly logger: Logger;
  private readonly now: () => Date;
  private readonly workerId: string;
  private readonly pollMs: number;
  private readonly leaseMs: number;
  private readonly jobsPerTick: number;
  private readonly relayBatch: number;
  private readonly sweeps: SweepState[];
  private readonly integrations: BackfillContext | null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private current: Promise<unknown> | null = null;
  private lastTickAt: Date | null = null;
  private lastTickOk = true;
  private consecutiveFailures = 0;

  constructor(options: WorkerOptions) {
    this.db = options.db;
    this.logger = options.logger;
    this.now = options.now;
    this.workerId = options.workerId;
    this.pollMs = options.pollMs ?? 1_000;
    this.leaseMs = options.leaseMs ?? 5 * 60_000;
    this.jobsPerTick = options.jobsPerTick ?? 50;
    this.relayBatch = options.relayBatch ?? 500;
    this.sweeps = [
      { name: 'sla_breach', everyMs: 60_000, lastRun: 0, run: sweepBreaches },
      { name: 'follow_up', everyMs: 60_000, lastRun: 0, run: sweepFollowUps },
      { name: 'stuck', everyMs: 5 * 60_000, lastRun: 0, run: sweepStuck },
      { name: 'auto_close', everyMs: 5 * 60_000, lastRun: 0, run: sweepAutoClose },
      { name: 'return_overdue', everyMs: 15 * 60_000, lastRun: 0, run: sweepReturnOverdue },
      { name: 'cod_not_remitted', everyMs: 15 * 60_000, lastRun: 0, run: sweepCodNotRemitted },
      // NFR-011: daily; the first run is at worker start.
      { name: 'retention', everyMs: 24 * 60 * 60_000, lastRun: 0, run: sweepRetention },
    ];
    this.integrations = options.integrations ?? null;
    if (this.integrations) {
      this.sweeps.push({
        name: 'backfill_schedule',
        everyMs: 60_000,
        lastRun: 0,
        run: scheduleBackfills,
      });
    }
  }

  /**
   * Outbox → jobs: one delivery job per (consumer, event), then the rows are marked published.
   * Set-based: one carrier import can add thousands of outbox rows, and a round trip per job made
   * a 2,000-row batch outlive Prisma's 5 s default transaction (found by the M3 scale fixture).
   */
  async relay(): Promise<number> {
    const now = this.now();
    return this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        {
          id: string;
          workspace_id: string;
          event_type: string;
        }[]
      >`
        SELECT "id", "workspace_id", "event_type" FROM "outbox_events"
         WHERE "published_at" IS NULL
         ORDER BY "created_at", "id"
         LIMIT ${this.relayBatch}
           FOR UPDATE SKIP LOCKED`;
      const jobs = rows.flatMap((row) =>
        consumersFor(row.event_type).map((consumer) => ({ row, consumer })),
      );
      if (jobs.length > 0) {
        // Same rows enqueueJobInTx would create (key `${consumer}:${eventId}`). An existing job for
        // that key is left as it is: an outbox row is relayed once (it is marked published below,
        // in this transaction), and processed_events makes any repeated delivery a no-op.
        await tx.$executeRaw`
          INSERT INTO "jobs" ("id", "workspace_id", "type", "payload_json", "idempotency_key",
                              "run_at", "created_at", "updated_at")
          SELECT gen_random_uuid(), j.workspace_id, ${DELIVER_JOB},
                 jsonb_build_object('consumer', j.consumer, 'eventId', j.event_id::text),
                 j.consumer || ':' || j.event_id::text,
                 ${now}::timestamptz, ${now}::timestamptz, ${now}::timestamptz
            FROM unnest(${jobs.map((j) => j.row.workspace_id)}::uuid[],
                        ${jobs.map((j) => j.consumer)}::text[],
                        ${jobs.map((j) => j.row.id)}::uuid[]) AS j(workspace_id, consumer, event_id)
          ON CONFLICT ("type", "idempotency_key") WHERE "idempotency_key" IS NOT NULL DO NOTHING`;
      }
      if (rows.length > 0) {
        await tx.$executeRaw`
          UPDATE "outbox_events" SET "published_at" = ${now}::timestamptz
           WHERE "id" = ANY(${rows.map((row) => row.id)}::uuid[])`;
      }
      return rows.length;
    }, RELAY_TX);
  }

  /** Delivers one event to one consumer: effect and processed marker commit together. */
  private async deliver(job: ClaimedJob): Promise<void> {
    const consumer = String(job.payload.consumer ?? '');
    const eventId = String(job.payload.eventId ?? '');
    const handler = CONSUMERS[consumer];
    if (!handler) throw new PermanentJobError(`unknown consumer ${consumer.slice(0, 64)}`);
    const now = this.now();
    await this.db.$transaction(
      async (tx) => {
        const marked = await tx.$queryRaw<{ event_id: string }[]>`
          INSERT INTO "processed_events" ("consumer", "event_id", "processed_at")
          VALUES (${consumer}, ${eventId}::uuid, ${now}::timestamptz)
          ON CONFLICT DO NOTHING RETURNING "event_id"`;
        if (marked.length === 0) return; // already handled: a retry or a duplicate job
        const event = await tx.outboxEvent.findUnique({ where: { id: eventId } });
        if (!event) return;
        await handler.handle(
          tx,
          {
            id: event.id,
            workspaceId: event.workspaceId,
            aggregateType: event.aggregateType,
            aggregateId: event.aggregateId,
            eventType: event.eventType,
            payload: (event.payloadJson ?? {}) as Record<string, unknown>,
            createdAt: event.createdAt,
          },
          now,
        );
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
  }

  private async runJob(job: ClaimedJob): Promise<void> {
    if (job.type === DELIVER_JOB) return this.deliver(job);
    if (job.type === REEVALUATE_JOB) {
      const carrierAccountId = String(job.payload.carrierAccountId ?? '');
      if (!job.workspaceId) throw new PermanentJobError('re-evaluation job without a workspace');
      const result = await runReevaluation(this.db, {
        workspaceId: job.workspaceId,
        carrierAccountId,
        now: this.now,
      });
      this.logger.info({ job: job.id, reevaluated: result.reevaluated }, 'reevaluation finished');
      return;
    }
    if (job.type === BACKFILL_JOB) {
      if (!this.integrations) throw new Error('this worker has no store connection settings');
      const integrationId = String(job.payload.integrationId ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(integrationId)) {
        throw new PermanentJobError('backfill job without an id');
      }
      const result = await runBackfill(this.db, this.integrations, integrationId, this.now);
      this.logger.info({ job: job.id, ...result }, 'backfill finished');
      return;
    }
    if (job.type === PROCESS_INBOX_JOB) {
      const inboxId = String(job.payload.inboxId ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(inboxId)) {
        throw new PermanentJobError('inbox job without an inbox id');
      }
      const outcome = await processInboxItem(this.db, inboxId, this.now());
      this.logger.info({ job: job.id, outcome }, 'inbox item processed');
      return;
    }
    throw new PermanentJobError(`unknown job type ${job.type.slice(0, 64)}`);
  }

  async runJobs(): Promise<{ done: number; failed: number }> {
    const jobs = await claimJobs(this.db, {
      workerId: this.workerId,
      limit: this.jobsPerTick,
      leaseMs: this.leaseMs,
      now: this.now(),
    });
    let done = 0;
    let failed = 0;
    for (const job of jobs) {
      try {
        await this.runJob(job);
        await completeJob(this.db, job, this.workerId, this.now());
        done += 1;
      } catch (error) {
        failed += 1;
        const outcome = await failJob(this.db, job, this.workerId, error, this.now());
        this.logger.warn(
          {
            job: job.id,
            type: job.type,
            attempts: job.attempts,
            outcome,
            err: { name: (error as Error)?.name },
          },
          'job failed',
        );
      }
    }
    return { done, failed };
  }

  async runSweeps(force = false): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const sweep of this.sweeps) {
      const nowMs = this.now().getTime();
      if (!force && nowMs - sweep.lastRun < sweep.everyMs) continue;
      sweep.lastRun = nowMs;
      out[sweep.name] = await sweep.run(this.db, this.now());
    }
    return out;
  }

  /** One pass: relay until the outbox is drained (bounded), jobs, due sweeps. */
  async tick(options: { forceSweeps?: boolean } = {}): Promise<TickReport> {
    let relayed = 0;
    for (let i = 0; i < 20; i += 1) {
      const n = await this.relay();
      relayed += n;
      if (n < this.relayBatch) break;
    }
    const jobs = await this.runJobs();
    const sweeps = await this.runSweeps(options.forceSweeps ?? false);
    return { relayed, jobs: jobs.done, failed: jobs.failed, sweeps };
  }

  /**
   * Runs ticks until nothing is left to relay or run (tests and the scale fixture). Jobs that are
   * waiting on backoff are not waited for.
   */
  async drain(maxTicks = 200): Promise<TickReport[]> {
    const reports: TickReport[] = [];
    for (let i = 0; i < maxTicks; i += 1) {
      const report = await this.tick();
      reports.push(report);
      if (report.relayed === 0 && report.jobs === 0 && report.failed === 0) break;
    }
    return reports;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const loop = async () => {
      if (!this.running) return;
      let busy = false;
      try {
        this.current = this.tick();
        const report = (await this.current) as TickReport;
        busy = report.relayed > 0 || report.jobs > 0 || report.failed > 0;
        this.lastTickOk = true;
        this.consecutiveFailures = 0;
      } catch (error) {
        this.lastTickOk = false;
        this.consecutiveFailures += 1;
        this.logger.error(
          {
            err: {
              name: (error as Error)?.name,
              message: (error as Error)?.message?.slice(0, 200),
            },
          },
          'worker tick failed',
        );
      } finally {
        this.current = null;
        this.lastTickAt = this.now();
      }
      if (this.running) {
        // Busy: go again at once; idle: wait; failing: back off up to a minute.
        const delay = busy
          ? 0
          : this.consecutiveFailures > 0
            ? Math.min(60_000, this.pollMs * 2 ** this.consecutiveFailures)
            : this.pollMs;
        this.timer = setTimeout(() => void loop(), delay);
      }
    };
    void loop();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.current?.catch(() => undefined);
  }

  health(): WorkerHealth {
    return {
      running: this.running,
      lastTickAt: this.lastTickAt?.toISOString() ?? null,
      lastTickOk: this.lastTickOk,
      consecutiveFailures: this.consecutiveFailures,
    };
  }

  /** Ready when a tick finished recently and the last one did not fail. */
  isHealthy(maxAgeMs = 60_000): boolean {
    if (!this.running || !this.lastTickAt || !this.lastTickOk) return false;
    return this.now().getTime() - this.lastTickAt.getTime() <= maxAgeMs;
  }
}
