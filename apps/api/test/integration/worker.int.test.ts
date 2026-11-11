import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { RULES_CONSUMER } from '../../src/modules/exceptions/index.js';
import {
  backoffMs,
  claimJobs,
  completeJob,
  enqueueJobInTx,
  failJob,
} from '../../src/modules/jobs/index.js';
import { DELIVER_JOB } from '../../src/worker/runtime.js';
import { makeApp, signedInUser, testDb } from './harness.js';
import { makeWorker } from './m3-harness.js';

/**
 * Durable jobs and the outbox relay (ADR-0002, DR-039). Other test files run workers on the same
 * database, so these jobs use their own type and a clock a year ahead: workers on real time never
 * see them as due, and never treat their leases as expired.
 */
const YEAR = 365 * 24 * 60 * 60 * 1000;
const future = () => new Date(Date.now() + YEAR);

async function enqueue(type: string, runAt: Date, idempotencyKey?: string) {
  return testDb().$transaction((tx) =>
    enqueueJobInTx(tx, {
      workspaceId: null,
      type,
      payload: { probe: true },
      runAt,
      now: runAt,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    }),
  );
}

describe('job queue', () => {
  it('reclaims a job whose lease expired, and only the current owner can finish it', async () => {
    const type = `test.lease.${randomUUID()}`;
    const t0 = future();
    const { id } = await enqueue(type, t0);
    const at = (ms: number) => new Date(t0.getTime() + ms);

    const [first] = await claimJobs(testDb(), {
      workerId: 'A',
      limit: 5,
      leaseMs: 1_000,
      now: at(0),
      types: [type],
    });
    expect(first).toMatchObject({ id, attempts: 1 });
    // Lease still valid: nobody else may take it.
    expect(
      await claimJobs(testDb(), {
        workerId: 'B',
        limit: 5,
        leaseMs: 1_000,
        now: at(500),
        types: [type],
      }),
    ).toEqual([]);
    // A "crashes"; after the lease, B reclaims it.
    const [second] = await claimJobs(testDb(), {
      workerId: 'B',
      limit: 5,
      leaseMs: 1_000,
      now: at(2_000),
      types: [type],
    });
    expect(second).toMatchObject({ id, attempts: 2 });
    // A comes back late: its completion is refused, B's is accepted, exactly once.
    expect(await completeJob(testDb(), { id }, 'A', at(2_100))).toBe(false);
    expect(await completeJob(testDb(), { id }, 'B', at(2_200))).toBe(true);
    expect(await completeJob(testDb(), { id }, 'B', at(2_300))).toBe(false);
    const row = await testDb().job.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ status: 'SUCCEEDED', lockedBy: 'B', attempts: 2 });
  });

  it('backs off exponentially, stores a sanitized error and ends DEAD after the last attempt', async () => {
    const type = `test.retry.${randomUUID()}`;
    let now = future();
    const { id } = await enqueue(type, now);
    const { maxAttempts } = await testDb().job.findUniqueOrThrow({ where: { id } });
    expect(maxAttempts).toBeGreaterThan(1);
    const outcomes: string[] = [];
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const [job] = await claimJobs(testDb(), {
        workerId: 'W',
        limit: 1,
        leaseMs: 60_000,
        now,
        types: [type],
      });
      expect(job?.attempts).toBe(attempt);
      // Not due before its backoff ends.
      const outcome = await failJob(
        testDb(),
        job!,
        'W',
        new Error('connect failed postgresql://ob_app:secret@localhost:55432/orderbridge_test'), // secret-scan: allow (fictional; the test checks it is redacted)
        now,
      );
      outcomes.push(outcome);
      const row = await testDb().job.findUniqueOrThrow({ where: { id } });
      expect(row.lastError).toContain('[connection string]');
      expect(row.lastError).not.toContain('secret');
      if (outcome === 'RETRY') {
        expect(row.runAt.getTime() - now.getTime()).toBe(backoffMs(attempt));
        const early = new Date(row.runAt.getTime() - 1);
        expect(
          await claimJobs(testDb(), {
            workerId: 'W',
            limit: 1,
            leaseMs: 60_000,
            now: early,
            types: [type],
          }),
        ).toEqual([]);
        now = row.runAt;
      }
    }
    expect(outcomes).toEqual([...Array(maxAttempts - 1).fill('RETRY'), 'DEAD']);
    const dead = await testDb().job.findUniqueOrThrow({ where: { id } });
    expect(dead).toMatchObject({ status: 'DEAD', attempts: maxAttempts });
    expect(dead.finishedAt).not.toBeNull();
    // A dead job is kept for inspection and never claimed again.
    expect(
      await claimJobs(testDb(), {
        workerId: 'W',
        limit: 1,
        leaseMs: 60_000,
        now: new Date(now.getTime() + YEAR),
        types: [type],
      }),
    ).toEqual([]);
    expect(backoffMs(1)).toBe(5_000);
    expect(backoffMs(30)).toBe(15 * 60_000);
  });

  it('deduplicates by idempotency key while queued, and requeues a finished job with the same key', async () => {
    const type = `test.idem.${randomUUID()}`;
    const t0 = future();
    const a = await enqueue(type, t0, 'same-key');
    const b = await enqueue(type, t0, 'same-key');
    expect(b).toEqual({ id: a.id, created: false });
    const [job] = await claimJobs(testDb(), {
      workerId: 'W',
      limit: 5,
      leaseMs: 1_000,
      now: t0,
      types: [type],
    });
    await completeJob(testDb(), job!, 'W', t0);
    const again = await enqueue(type, t0, 'same-key');
    expect(again).toEqual({ id: a.id, created: true });
    expect(await testDb().job.count({ where: { type } })).toBe(1);
    expect(await testDb().job.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({
      status: 'QUEUED',
      attempts: 0,
    });
  });
});

describe('outbox relay (DR-039)', () => {
  it('relays each event once per consumer and a repeated delivery has no second effect', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'worker-relay-owner');
    const ws = await owner.createWorkspace();
    // A subscribed event whose consumer re-reads state and finds nothing to do.
    const event = await testDb().outboxEvent.create({
      data: {
        workspaceId: ws,
        aggregateType: 'membership',
        aggregateId: randomUUID(),
        eventType: 'member.removed',
        payloadJson: { userId: randomUUID(), role: 'SUPPORT_AGENT' },
      },
    });
    const { worker, settle } = makeWorker();
    await worker.relay();
    await worker.relay();
    await settle(ws);
    const key = `${RULES_CONSUMER}:${event.id}`;
    const jobs = await testDb().job.findMany({ where: { type: DELIVER_JOB, idempotencyKey: key } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.status).toBe('SUCCEEDED');
    expect(
      (await testDb().outboxEvent.findUniqueOrThrow({ where: { id: event.id } })).publishedAt,
    ).not.toBeNull();

    // Force a second delivery of the same event: the processed marker makes it a no-op.
    const requeued = await testDb().$transaction((tx) =>
      enqueueJobInTx(tx, {
        workspaceId: ws,
        type: DELIVER_JOB,
        payload: { consumer: RULES_CONSUMER, eventId: event.id },
        idempotencyKey: key,
        now: new Date(),
      }),
    );
    expect(requeued.created).toBe(true);
    await settle(ws);
    expect(await testDb().job.findUniqueOrThrow({ where: { id: requeued.id } })).toMatchObject({
      status: 'SUCCEEDED',
    });
    expect(
      await testDb().processedEvent.count({
        where: { consumer: RULES_CONSUMER, eventId: event.id },
      }),
    ).toBe(1);
  });
});
