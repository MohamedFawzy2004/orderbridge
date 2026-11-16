import { describe, expect, it } from 'vitest';
import { processInboxItem } from '../../src/modules/integrations/index.js';
import { claimJobs } from '../../src/modules/jobs/index.js';
import { addMember, makeApp, signedInUser, testDb, workspaceWithRoles } from './harness.js';
import { makeWorker } from './m3-harness.js';
import {
  backfillContext,
  base,
  connectStore,
  deliver,
  fakeStore,
  key,
  publicIdOf,
  wooOrder,
} from './m6-harness.js';

/**
 * M6 failed-job console on real PostgreSQL (FR-048, US-044, T-030): poison jobs are quarantined
 * while others continue, a worker crash after commit is a no-op on re-run, and repeated or racing
 * operator retries have no double effect. Fictional store behind the network seam.
 */

let nextId = 70_000;
const freshId = () => (nextId += 1);

async function setup() {
  const store = fakeStore();
  const t = makeApp({}, { integrationNet: store.net });
  const { workspaceId, owner, members } = await workspaceWithRoles(t);
  const connected = await connectStore(owner, workspaceId, store);
  expect(connected.res.status, connected.res.text).toBe(201);
  const w = makeWorker(0, { integrations: backfillContext(t, store) });
  const db = testDb();
  await w.settle(workspaceId); // the first backfill (empty store)
  const integrationId = connected.integration.id;
  const jobs = `${base(workspaceId)}/jobs`;
  return {
    t,
    store,
    owner,
    members,
    workspaceId,
    integrationId,
    webhookSecret: connected.webhookSecret,
    publicId: publicIdOf(connected.integration.webhookUrl),
    w,
    db,
    jobs,
    backfillJob: () =>
      db.job.findFirstOrThrow({ where: { idempotencyKey: `backfill:${integrationId}` } }),
    poison: (type = 'test.poison') =>
      db.job.create({
        data: { workspaceId, type, payloadJson: { note: 'fictional' }, runAt: w.now() },
      }),
    audits: (action: string, targetId: string) =>
      db.auditEvent.findMany({ where: { workspaceId, action, targetId } }),
  };
}

/** A backfill that fails twice with 503 and has only two attempts: it ends DEAD. */
async function deadBackfill(s: Awaited<ReturnType<typeof setup>>) {
  const down = {
    status: 503,
    headers: { 'content-type': 'text/plain' },
    body: Buffer.from('down'),
  };
  s.store.queued.push(down, down);
  const sync = await s.owner.post(
    `${base(s.workspaceId)}/integrations/${s.integrationId}/sync`,
    {},
    key(),
  );
  expect(sync.status).toBe(202);
  await s.db.job.update({ where: { id: sync.body.data.jobId }, data: { maxAttempts: 2 } });
  await s.w.settle(s.workspaceId);
  s.w.advance(6_000);
  await s.w.settle(s.workspaceId);
  const job = await s.backfillJob();
  expect(job).toMatchObject({ status: 'DEAD', attempts: 2 });
  return job;
}

describe('poison jobs and crash recovery (T-030)', () => {
  it('quarantines a poison job at once while other jobs continue', async () => {
    const s = await setup();
    const poison = await s.poison();
    const order = wooOrder({ id: freshId() });
    const delivered = await deliver(s.t, s.publicId, JSON.stringify(order), {
      secret: s.webhookSecret,
    });
    expect(delivered.body.data.status).toBe('ACCEPTED');
    await s.w.settle(s.workspaceId);

    const after = await s.db.job.findUniqueOrThrow({ where: { id: poison.id } });
    expect(after).toMatchObject({ status: 'QUARANTINED', attempts: 1 });
    expect(after.lastError).toBe('PermanentJobError: unknown job type test.poison');
    expect(after.finishedAt).not.toBeNull();
    expect(
      await s.db.order.count({
        where: { workspaceId: s.workspaceId, externalId: String(order.id) },
      }),
    ).toBe(1);
    // Quarantined jobs are never claimed again.
    await s.w.settle(s.workspaceId);
    expect((await s.db.job.findUniqueOrThrow({ where: { id: poison.id } })).attempts).toBe(1);
  });

  it('a worker that crashes after the effect commits: the reclaimed job is a no-op', async () => {
    const s = await setup();
    const order = wooOrder({ id: freshId() });
    await deliver(s.t, s.publicId, JSON.stringify(order), { secret: s.webhookSecret });
    const inbox = await s.db.webhookInbox.findFirstOrThrow({
      where: { workspaceId: s.workspaceId, resourceId: String(order.id) },
    });

    // Worker A claims the job and commits the effect, then dies before marking the job done.
    const [claimed] = await claimJobs(s.db, {
      workerId: 'crashed-worker',
      limit: 1,
      leaseMs: 30_000,
      now: s.w.now(),
      types: ['integration.process_inbox'],
    });
    expect(claimed?.payload).toEqual({ inboxId: inbox.id });
    expect(await processInboxItem(s.db, inbox.id, s.w.now())).toBe('PROCESSED');

    // Worker B reclaims the expired lease and runs it again.
    s.w.advance(31_000);
    await s.w.settle(s.workspaceId);
    const job = await s.db.job.findUniqueOrThrow({ where: { id: claimed!.id } });
    expect(job).toMatchObject({ status: 'SUCCEEDED', attempts: 2, leaseUntil: null });
    // Completed by the worker that reclaimed it, not by the one that crashed.
    expect(job.lockedBy).not.toBe('crashed-worker');
    expect(
      await s.db.order.count({
        where: { workspaceId: s.workspaceId, externalId: String(order.id) },
      }),
    ).toBe(1);
    const orderRow = await s.db.order.findFirstOrThrow({
      where: { workspaceId: s.workspaceId, externalId: String(order.id) },
    });
    expect(
      await s.db.auditEvent.count({ where: { action: 'order.created', targetId: orderRow.id } }),
    ).toBe(1);
    expect(await s.db.order.findUniqueOrThrow({ where: { id: orderRow.id } })).toMatchObject({
      version: orderRow.version,
    });
  });
});

describe('failed-job console (FR-048)', () => {
  it('lists what needs a person, shows a sanitized error and ids only, filters and pages', async () => {
    const s = await setup();
    const dead = await deadBackfill(s);
    const quarantined = await s.poison();
    await s.w.settle(s.workspaceId);

    const list = await s.owner.get(s.jobs);
    expect(list.status, list.text).toBe(200);
    expect(list.body.data.map((j: { id: string }) => j.id).sort()).toEqual(
      [dead.id, quarantined.id].sort(),
    );
    const deadOnly = await s.owner.get(`${s.jobs}?status=DEAD`);
    expect(deadOnly.body.data.map((j: { id: string }) => j.id)).toEqual([dead.id]);
    const byType = await s.owner.get(`${s.jobs}?type=test.poison`);
    expect(byType.body.data.map((j: { id: string }) => j.id)).toEqual([quarantined.id]);
    const byText = await s.owner.get(`${s.jobs}?q=${encodeURIComponent('unknown job type')}`);
    expect(byText.body.data.map((j: { id: string }) => j.id)).toEqual([quarantined.id]);
    const byId = await s.owner.get(`${s.jobs}?q=${dead.id}`);
    expect(byId.body.data.map((j: { id: string }) => j.id)).toEqual([dead.id]);

    const first = await s.owner.get(`${s.jobs}?limit=1`);
    expect(first.body.page).toMatchObject({ hasMore: true, limit: 1 });
    const second = await s.owner.get(
      `${s.jobs}?limit=1&cursor=${encodeURIComponent(first.body.page.nextCursor)}`,
    );
    expect(second.body.page.hasMore).toBe(false);
    expect([first.body.data[0].id, second.body.data[0].id].sort()).toEqual(
      [dead.id, quarantined.id].sort(),
    );
    const mismatch = await s.owner.get(
      `${s.jobs}?limit=1&status=DEAD&cursor=${encodeURIComponent(first.body.page.nextCursor)}`,
    );
    expect(mismatch.status).toBe(400);
    const forged = await s.owner.get(`${s.jobs}?cursor=e30.invalid`);
    expect(forged.status).toBe(400);

    const detail = await s.owner.get(`${s.jobs}/${dead.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data).toMatchObject({
      id: dead.id,
      type: 'integration.backfill',
      status: 'DEAD',
      references: { integrationId: s.integrationId },
      canRetry: true,
      canDiscard: true,
    });
    expect(detail.body.data.lastError).toMatch(/^BackfillRetryError: /);
    expect(detail.body.data).not.toHaveProperty('payloadJson');
    expect(detail.body.data).not.toHaveProperty('payload');
    const poisonDetail = await s.owner.get(`${s.jobs}/${quarantined.id}`);
    // A payload field that is not an id is not shown.
    expect(poisonDetail.body.data.references).toEqual({});
  });

  it('retry: runs again once; a second retry, or one racing it, changes nothing', async () => {
    const s = await setup();
    const dead = await deadBackfill(s);

    const ik = key();
    const retried = await s.owner.post(`${s.jobs}/${dead.id}/retry`, {}, ik);
    expect(retried.status, retried.text).toBe(200);
    expect(retried.body.data).toMatchObject({ status: 'QUEUED', attempts: 0, canRetry: false });
    // Same key: the stored response, no second effect.
    const replay = await s.owner.post(`${s.jobs}/${dead.id}/retry`, {}, ik);
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(retried.body);
    // New key while queued: refused.
    const again = await s.members.OPERATIONS_MANAGER.post(`${s.jobs}/${dead.id}/retry`, {}, key());
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'ILLEGAL_TRANSITION', currentState: 'QUEUED' });
    expect(await s.audits('job.retried', dead.id)).toHaveLength(1);

    await s.w.settle(s.workspaceId);
    expect(await s.backfillJob()).toMatchObject({ status: 'SUCCEEDED', attempts: 1 });
    expect(
      await s.db.integration.findUniqueOrThrow({ where: { id: s.integrationId } }),
    ).toMatchObject({ consecutiveFailures: 0 });
  });

  it('two operators retry at the same moment: one wins, the job is queued once', async () => {
    const s = await setup();
    const poison = await s.poison();
    await s.w.settle(s.workspaceId);
    const results = await Promise.all([
      s.owner.post(`${s.jobs}/${poison.id}/retry`, {}, key()),
      s.members.OPERATIONS_MANAGER.post(`${s.jobs}/${poison.id}/retry`, {}, key()),
      s.owner.post(`${s.jobs}/${poison.id}/discard`, { reason: 'Fictional test job' }, key()),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    const audits = await s.db.auditEvent.findMany({
      where: { workspaceId: s.workspaceId, targetId: poison.id },
    });
    expect(audits).toHaveLength(1);
  });

  it('discard: needs a reason, is audited, is final; the job key can run again later', async () => {
    const s = await setup();
    const dead = await deadBackfill(s);

    const noReason = await s.owner.post(`${s.jobs}/${dead.id}/discard`, { reason: ' ' }, key());
    expect(noReason.status).toBe(422);
    const discarded = await s.members.OPERATIONS_MANAGER.post(
      `${s.jobs}/${dead.id}/discard`,
      { reason: 'Store was down for maintenance' },
      key(),
    );
    expect(discarded.status, discarded.text).toBe(200);
    expect(discarded.body.data).toMatchObject({
      status: 'DISCARDED',
      discardReason: 'Store was down for maintenance',
      discardedByUserId: s.members.OPERATIONS_MANAGER.userId,
      canRetry: false,
    });
    const [audit] = await s.audits('job.discarded', dead.id);
    expect(audit).toMatchObject({
      actorUserId: s.members.OPERATIONS_MANAGER.userId,
      summaryJson: {
        type: 'integration.backfill',
        previousStatus: 'DEAD',
        reason: 'Store was down for maintenance',
      },
    });
    expect((await s.owner.post(`${s.jobs}/${dead.id}/retry`, {}, key())).status).toBe(409);
    expect((await s.owner.get(s.jobs)).body.data).toEqual([]);
    expect((await s.owner.get(`${s.jobs}?status=DISCARDED`)).body.data).toHaveLength(1);

    // A later sync reuses the job key: a new run, the discard kept in the audit log.
    const sync = await s.owner.post(
      `${base(s.workspaceId)}/integrations/${s.integrationId}/sync`,
      {},
      key(),
    );
    expect(sync.status, sync.text).toBe(202);
    expect(await s.backfillJob()).toMatchObject({
      status: 'QUEUED',
      discardedAt: null,
      discardReason: null,
    });
    await s.w.settle(s.workspaceId);
    expect((await s.backfillJob()).status).toBe('SUCCEEDED');
  });

  it('discarding a stopped inbox job closes its inbox row (IGNORED, JOB_DISCARDED)', async () => {
    const s = await setup();
    const order = wooOrder({ id: freshId() });
    await deliver(s.t, s.publicId, JSON.stringify(order), { secret: s.webhookSecret });
    const inbox = await s.db.webhookInbox.findFirstOrThrow({
      where: { workspaceId: s.workspaceId, resourceId: String(order.id) },
    });
    // The job ran out of attempts (for example a lock held for too long): DEAD, row still RECEIVED.
    const job = await s.db.job.findFirstOrThrow({ where: { idempotencyKey: `inbox:${inbox.id}` } });
    await s.db.job.update({
      where: { id: job.id },
      data: { status: 'DEAD', attempts: 8, finishedAt: s.w.now(), lastError: 'fictional' },
    });
    expect((await s.db.webhookInbox.findUniqueOrThrow({ where: { id: inbox.id } })).status).toBe(
      'RECEIVED',
    );

    const discarded = await s.owner.post(
      `${s.jobs}/${job.id}/discard`,
      { reason: 'Fictional: order entered by hand' },
      key(),
    );
    expect(discarded.status, discarded.text).toBe(200);
    expect(await s.db.webhookInbox.findUniqueOrThrow({ where: { id: inbox.id } })).toMatchObject({
      status: 'IGNORED',
      reason: 'JOB_DISCARDED',
      orderId: null,
      payloadSha256: inbox.payloadSha256,
    });
    expect(
      (await s.db.webhookInbox.findUniqueOrThrow({ where: { id: inbox.id } })).processedAt,
    ).not.toBeNull();
    // Nothing applies it afterwards.
    expect(await processInboxItem(s.db, inbox.id, s.w.now())).toBe('ALREADY_HANDLED');
    expect(
      await s.db.order.count({
        where: { workspaceId: s.workspaceId, externalId: String(order.id) },
      }),
    ).toBe(0);
  });

  it('roles: only OWNER and OPERATIONS_MANAGER; other workspaces see 404', async () => {
    const s = await setup();
    const poison = await s.poison();
    await s.w.settle(s.workspaceId);
    for (const role of ['SUPPORT_AGENT', 'FINANCE', 'VIEWER'] as const) {
      const member = s.members[role];
      expect((await member.get(s.jobs)).status, role).toBe(403);
      expect((await member.get(`${s.jobs}/${poison.id}`)).status, role).toBe(403);
      expect((await member.post(`${s.jobs}/${poison.id}/retry`, {}, key())).status, role).toBe(403);
      expect(
        (await member.post(`${s.jobs}/${poison.id}/discard`, { reason: 'nope' }, key())).status,
        role,
      ).toBe(403);
    }
    expect((await s.members.OPERATIONS_MANAGER.get(`${s.jobs}/${poison.id}`)).status).toBe(200);

    // Another merchant: the job does not exist for them, and is not listed.
    const other = await signedInUser(s.t, 'other-owner');
    const otherWs = await other.createWorkspace();
    const otherJobs = `${base(otherWs)}/jobs`;
    expect((await other.get(`${otherJobs}/${poison.id}`)).status).toBe(404);
    expect((await other.post(`${otherJobs}/${poison.id}/retry`, {}, key())).status).toBe(404);
    expect(
      (await other.post(`${otherJobs}/${poison.id}/discard`, { reason: 'not mine' }, key())).status,
    ).toBe(404);
    expect((await other.get(otherJobs)).body.data).toEqual([]);
    // A member of both workspaces still cannot reach it through the other workspace's path.
    await addMember(s.t, other, otherWs, s.members.OPERATIONS_MANAGER, 'OPERATIONS_MANAGER');
    expect((await s.members.OPERATIONS_MANAGER.get(`${otherJobs}/${poison.id}`)).status).toBe(404);
    expect((await s.db.job.findUniqueOrThrow({ where: { id: poison.id } })).status).toBe(
      'QUARANTINED',
    );
  });
});
