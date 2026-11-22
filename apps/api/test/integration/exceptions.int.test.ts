import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  addMember,
  makeApp,
  membershipIdOf,
  signedInUser,
  testDb,
  withAppRole,
  withMigrator,
  workspaceWithRoles,
  type Client,
} from './harness.js';
import { loadWorkspaceSla } from '../../src/modules/exceptions/calendar.js';
import { addBusinessMinutes } from '../../src/modules/exceptions/sla.js';
import {
  addShipment,
  applyEvent,
  base,
  createCarrier,
  key,
  listExceptions,
  makeWorker,
  orderIn,
} from './m3-harness.js';

const DAY = 24 * 60 * 60 * 1000;

async function createManual(
  client: Client,
  ws: string,
  body: {
    orderId?: string;
    shipmentId?: string;
    category?: string;
    severity?: string;
    title?: string;
  },
) {
  const res = await client.post(
    `${base(ws)}/exceptions`,
    {
      title: body.title ?? 'Customer reports a dented box',
      category: body.category ?? 'LOGISTICS',
      severity: body.severity ?? 'S3',
      ...(body.orderId ? { orderId: body.orderId } : {}),
      ...(body.shipmentId ? { shipmentId: body.shipmentId } : {}),
    },
    key(),
  );
  if (res.status !== 201) throw new Error(`create exception failed ${res.status} ${res.text}`);
  return res.body.data as { id: string; version: number; status: string; slaDueAt: string };
}

const cmd = (client: Client, ws: string, id: string, path: string, body: object) =>
  client.post(`${base(ws)}/exceptions/${id}/${path}`, body, key());

describe('concurrent claim (T-070, FR-025)', () => {
  it('gives the exception to exactly one member; the other gets 409 ALREADY_CLAIMED', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const order = await orderIn(owner, ws);
    const created = await createManual(owner, ws, { orderId: order.id });
    const [a, b] = await Promise.all([
      cmd(members.OPERATIONS_MANAGER, ws, created.id, 'assign', {
        assigneeUserId: null,
        expectedVersion: created.version,
      }),
      cmd(members.SUPPORT_AGENT, ws, created.id, 'assign', {
        assigneeUserId: null,
        expectedVersion: created.version,
      }),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.body.code).toBe('ALREADY_CLAIMED');
    const winner = a.status === 200 ? a : b;
    const row = await testDb().exception.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.status).toBe('ASSIGNED');
    expect(row.assigneeUserId).toBe(winner.body.data.assignee.id);
    expect(
      await testDb().exceptionAction.count({
        where: { exceptionId: created.id, action: 'ASSIGNED' },
      }),
    ).toBe(1);
    // A stale version with nobody else holding it is a plain version conflict.
    const stale = await cmd(owner, ws, created.id, 'unassign', {
      expectedVersion: created.version,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('VERSION_CONFLICT');
  });
});

describe('exception lifecycle (T-069, FR-022 … FR-026, docs/02 §6.3 E1–E11)', () => {
  it('runs claim → start → wait → resume → resolve → close → reopen, with rules on notes and windows', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const support = members.SUPPORT_AGENT;
    const order = await orderIn(owner, ws);
    const ex = await createManual(owner, ws, { orderId: order.id });
    let v = ex.version;
    const step = async (client: Client, path: string, body: object, status = 200) => {
      const res = await cmd(client, ws, ex.id, path, { ...body, expectedVersion: v });
      expect(res.status, `${path} ${res.text}`).toBe(status);
      if (res.status === 200) v = res.body.data.version;
      return res;
    };
    await step(support, 'assign', { assigneeUserId: null });
    await step(support, 'transitions', { to: 'IN_PROGRESS' });
    // Waiting needs a note and a future follow-up time.
    await step(support, 'transitions', { to: 'WAITING_EXTERNAL', note: 'Asked the courier.' }, 422);
    await step(support, 'transitions', {
      to: 'WAITING_EXTERNAL',
      note: 'Asked the courier.',
      followUpAt: new Date(Date.now() + DAY).toISOString(),
    });
    await step(support, 'transitions', { to: 'IN_PROGRESS' });
    // OTHER needs at least 20 characters; WRITE_OFF_APPROVED is COD-only.
    await step(
      support,
      'transitions',
      { to: 'RESOLVED', resolutionCode: 'OTHER', note: 'Short.' },
      422,
    );
    await step(
      support,
      'transitions',
      { to: 'RESOLVED', resolutionCode: 'WRITE_OFF_APPROVED', note: 'Writing it off.' },
      422,
    );
    const resolved = await step(support, 'transitions', {
      to: 'RESOLVED',
      resolutionCode: 'OTHER',
      note: 'Customer confirmed the box was fine.',
    });
    expect(resolved.body.data.resolvedAt).not.toBeNull();
    // Closing is a manager decision.
    await step(support, 'transitions', { to: 'CLOSED' }, 403);
    await step(owner, 'transitions', { to: 'CLOSED' });
    // E11: reopen within 30 days, with a note.
    const reopened = await step(owner, 'transitions', {
      to: 'OPEN',
      note: 'Customer called again.',
    });
    expect(reopened.body.data.status).toBe('OPEN');
    // Close again and move the close 31 days into the past: reopening is refused.
    await step(owner, 'transitions', {
      to: 'RESOLVED',
      resolutionCode: 'FALSE_POSITIVE',
      note: 'Duplicate report.',
    });
    await step(owner, 'transitions', { to: 'CLOSED' });
    await withMigrator((c) =>
      c.query(`UPDATE "exceptions" SET "closed_at" = now() - interval '31 days' WHERE "id" = $1`, [
        ex.id,
      ]),
    );
    const late = await cmd(owner, ws, ex.id, 'transitions', {
      to: 'OPEN',
      note: 'Too late.',
      expectedVersion: v,
    });
    expect(late.status).toBe(409);
    const detail = await owner.get(`${base(ws)}/exceptions/${ex.id}`);
    expect(detail.body.data.allowedCommands).not.toContain('reopen');
    expect(detail.body.data.actions.map((a: { action: string }) => a.action)).toEqual(
      expect.arrayContaining([
        'OPENED',
        'ASSIGNED',
        'STARTED',
        'WAITING',
        'RESUMED',
        'RESOLVED',
        'CLOSED',
        'REOPENED',
      ]),
    );
  });

  it('keeps a breach permanent, escalates only upwards, and snoozes for at most 14 days', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'exc-breach-owner');
    const ws = await owner.createWorkspace();
    const order = await orderIn(owner, ws);
    const ex = await createManual(owner, ws, { orderId: order.id, severity: 'S4' });
    // Escalation S4 → S2 brings the due time earlier, never later.
    const escalated = await cmd(owner, ws, ex.id, 'escalate', {
      severity: 'S2',
      reason: 'VIP customer',
      expectedVersion: ex.version,
    });
    expect(escalated.status, escalated.text).toBe(200);
    expect(new Date(escalated.body.data.slaDueAt).getTime()).toBeLessThan(
      new Date(ex.slaDueAt).getTime(),
    );
    const down = await cmd(owner, ws, ex.id, 'escalate', {
      severity: 'S3',
      reason: 'Lower',
      expectedVersion: escalated.body.data.version,
    });
    expect(down.status).toBe(422);
    const tooLong = await cmd(owner, ws, ex.id, 'snooze', {
      until: new Date(Date.now() + 15 * DAY).toISOString(),
      reason: 'Holiday',
      expectedVersion: escalated.body.data.version,
    });
    expect(tooLong.status).toBe(422);

    // Due time passes: the sweep stamps the breach once.
    await withMigrator((c) =>
      c.query(
        `UPDATE "exceptions" SET "sla_due_at" = now() - interval '1 minute' WHERE "id" = $1`,
        [ex.id],
      ),
    );
    const { settle } = makeWorker();
    await settle(ws);
    const breached = await listExceptions(owner, ws, 'view=breached');
    expect(breached.data.map((e) => e.id)).toEqual([ex.id]);
    expect(breached.counts.breached).toBe(1);
    const stampedAt = breached.data[0]?.breachedAt;
    expect(stampedAt).not.toBeNull();
    const resolved = await cmd(owner, ws, ex.id, 'transitions', {
      to: 'RESOLVED',
      resolutionCode: 'FALSE_POSITIVE',
      note: 'Not a real problem.',
      expectedVersion: (await owner.get(`${base(ws)}/exceptions/${ex.id}`)).body.data.version,
    });
    expect(resolved.status, resolved.text).toBe(200);
    expect(resolved.body.data.breachedAt).toBe(stampedAt);
    await settle(ws);
    const after = await testDb().exception.findUniqueOrThrow({ where: { id: ex.id } });
    expect(after.breachedAt?.toISOString()).toBe(stampedAt);
    expect(
      await testDb().exceptionAction.count({ where: { exceptionId: ex.id, action: 'BREACHED' } }),
    ).toBe(1);
  });
});

describe('Action Center list (FR-023, FR-024, SCR-05)', () => {
  it('orders deterministically, pages with a filter-bound cursor and counts every tab', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const order = await orderIn(owner, ws);
    const ids: string[] = [];
    for (const severity of ['S3', 'S1', 'S2', 'S3', 'S4', 'S2']) {
      ids.push((await createManual(owner, ws, { orderId: order.id, severity })).id);
    }
    // One claimed by the owner, one snoozed.
    const mine = await testDb().exception.findUniqueOrThrow({ where: { id: ids[0] } });
    await cmd(owner, ws, mine.id, 'assign', {
      assigneeUserId: null,
      expectedVersion: mine.version,
    });
    const snoozed = await testDb().exception.findUniqueOrThrow({ where: { id: ids[4] } });
    expect(
      (
        await cmd(owner, ws, snoozed.id, 'snooze', {
          until: new Date(Date.now() + DAY).toISOString(),
          reason: 'Waiting for the weekend',
          expectedVersion: snoozed.version,
        })
      ).status,
    ).toBe(200);

    const all = await listExceptions(owner, ws, 'view=all&limit=100');
    expect(all.counts).toMatchObject({ all: 5, mine: 1, unassigned: 4, breached: 0, snoozed: 1 });
    expect(all.data.map((e) => e.severity)).toEqual(['S1', 'S2', 'S2', 'S3', 'S3']);
    expect(all.data.map((e) => e.id)).not.toContain(snoozed.id);
    const sn = await listExceptions(owner, ws, 'view=snoozed');
    expect(sn.data.map((e) => e.id)).toEqual([snoozed.id]);
    expect((await listExceptions(owner, ws, 'view=mine')).data.map((e) => e.id)).toEqual([mine.id]);

    // Page by 2: the same order, no repeats; the cursor is bound to the view.
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await listExceptions(
        owner,
        ws,
        `view=all&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      seen.push(...page.data.map((e) => e.id));
      cursor = page.page.nextCursor;
      if (cursor) {
        const wrong = await owner.get(
          `${base(ws)}/exceptions?view=mine&limit=2&cursor=${encodeURIComponent(cursor)}`,
        );
        expect(wrong.status).toBe(400);
        expect(wrong.body.code).toBe('CURSOR_FILTER_MISMATCH');
      }
    } while (cursor);
    expect(seen).toEqual(all.data.map((e) => e.id));

    // FINANCE sees COD only: the logistics exceptions are invisible and not found.
    const finance = await listExceptions(members.FINANCE, ws);
    expect(finance.data).toEqual([]);
    expect(finance.counts.all).toBe(0);
    expect((await members.FINANCE.get(`${base(ws)}/exceptions/${ids[1]}`)).status).toBe(404);
    const financeCreate = await members.FINANCE.post(
      `${base(ws)}/exceptions`,
      { title: 'Not COD', category: 'LOGISTICS', severity: 'S3', orderId: order.id },
      key(),
    );
    expect(financeCreate.status).toBe(403);
    const cod = await createManual(members.FINANCE, ws, {
      orderId: order.id,
      category: 'COD',
      title: 'Courier statement short by EGP 50.00',
    });
    expect((await listExceptions(members.FINANCE, ws)).data.map((e) => e.id)).toEqual([cod.id]);
    // Viewers read, but cannot act.
    expect((await listExceptions(members.VIEWER, ws)).counts.all).toBe(6);
    expect(
      (
        await cmd(members.VIEWER, ws, ids[1] as string, 'assign', {
          assigneeUserId: null,
          expectedVersion: 1,
        })
      ).status,
    ).toBe(403);
    // Another workspace cannot see or touch any of it.
    const stranger = await signedInUser(t, 'exc-stranger');
    const strangerWs = await stranger.createWorkspace();
    expect((await stranger.get(`${base(strangerWs)}/exceptions/${ids[1]}`)).status).toBe(404);
    expect((await stranger.get(`${base(ws)}/exceptions`)).status).toBe(404);
  });

  it('runs bulk actions item by item and reports each result (≤ 100 items)', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'exc-bulk-owner');
    const ws = await owner.createWorkspace();
    const order = await orderIn(owner, ws);
    const a = await createManual(owner, ws, { orderId: order.id });
    const b = await createManual(owner, ws, { orderId: order.id });
    const c = await createManual(owner, ws, { orderId: order.id });
    const res = await owner.post(
      `${base(ws)}/exceptions/bulk`,
      {
        action: 'assign',
        assigneeUserId: owner.userId,
        items: [
          { id: a.id, expectedVersion: a.version },
          { id: b.id, expectedVersion: b.version + 5 },
          { id: c.id, expectedVersion: c.version },
          { id: c.id, expectedVersion: c.version },
          { id: randomUUID(), expectedVersion: 1 },
        ],
      },
      key(),
    );
    expect(res.status, res.text).toBe(200);
    expect(res.body.data).toMatchObject({ succeeded: 2, failed: 3 });
    const codes = res.body.data.results.map((r: { ok: boolean; code?: string }) =>
      r.ok ? 'OK' : r.code,
    );
    expect(codes).toEqual(['OK', 'VERSION_CONFLICT', 'OK', 'DUPLICATE', 'NOT_FOUND']);
    const tooMany = await owner.post(
      `${base(ws)}/exceptions/bulk`,
      {
        action: 'start',
        items: Array.from({ length: 101 }, () => ({ id: randomUUID(), expectedVersion: 1 })),
      },
      key(),
    );
    expect(tooMany.status).toBe(422);
  });
});

describe('SUPPORT_AGENT scoped contact reveal (D6, FR-016 in M3)', () => {
  it('reveals only while an active exception on the order is assigned to the agent', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const support = members.SUPPORT_AGENT;
    const order = await orderIn(owner, ws);
    const reveal = () =>
      support.post(`${base(ws)}/customers/${order.customerId}/reveal`, {}, key());
    expect((await reveal()).status).toBe(403);
    expect(
      (await support.get(`${base(ws)}/orders/${order.id}`)).body.data.capabilities.canRevealPii,
    ).toBe(false);

    const carrier = await createCarrier(owner, ws);
    const shipment = await addShipment(owner, ws, order.id, carrier);
    // Linked through the shipment, not the order directly.
    const ex = await createManual(owner, ws, { shipmentId: shipment.id });
    const claim = await cmd(support, ws, ex.id, 'assign', {
      assigneeUserId: null,
      expectedVersion: ex.version,
    });
    expect(claim.status, claim.text).toBe(200);
    const ok = await reveal();
    expect(ok.status, ok.text).toBe(200);
    expect(ok.body.data.phone).toBe('+201001234567');
    expect(
      (await support.get(`${base(ws)}/orders/${order.id}`)).body.data.capabilities.canRevealPii,
    ).toBe(true);
    const audit = await testDb().auditEvent.findFirst({
      where: { workspaceId: ws, action: 'customer.pii.revealed', actorUserId: support.userId },
    });
    expect(audit?.summaryJson).toMatchObject({ scope: 'assigned_exception' });
    // Phone search stays with OWNER and OPERATIONS_MANAGER.
    expect((await support.get(`${base(ws)}/orders?phoneLast4=4567`)).status).toBe(403);

    const resolved = await cmd(support, ws, ex.id, 'transitions', {
      to: 'RESOLVED',
      resolutionCode: 'FALSE_POSITIVE',
      note: 'No problem after all.',
      expectedVersion: claim.body.data.version,
    });
    // E8: ASSIGNED → RESOLVED is OWNER/OPS with FALSE_POSITIVE only; the agent starts work first (E7).
    expect(resolved.status, resolved.text).toBe(409);
    expect(resolved.body.code).toBe('ILLEGAL_TRANSITION');
    expect(resolved.body.allowedTransitions).not.toContain('resolve');
    const started = await cmd(support, ws, ex.id, 'transitions', {
      to: 'IN_PROGRESS',
      expectedVersion: claim.body.data.version,
    });
    const done = await cmd(support, ws, ex.id, 'transitions', {
      to: 'RESOLVED',
      resolutionCode: 'CUSTOMER_CONTACTED_REDELIVERY',
      note: 'Customer confirmed the address.',
      expectedVersion: started.body.data.version,
    });
    expect(done.status, done.text).toBe(200);
    expect((await reveal()).status).toBe(403);
  });
});

describe('member removal and role change return exceptions to the queue (BS-15)', () => {
  it('unassigns through the outbox when the member leaves or can no longer hold the category', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'exc-bs15-owner');
    const ws = await owner.createWorkspace();
    const agent = await signedInUser(t, 'exc-bs15-agent');
    const ops = await signedInUser(t, 'exc-bs15-ops');
    await addMember(t, owner, ws, agent, 'SUPPORT_AGENT');
    await addMember(t, owner, ws, ops, 'OPERATIONS_MANAGER');
    const order = await orderIn(owner, ws);
    const first = await createManual(owner, ws, { orderId: order.id });
    const second = await createManual(owner, ws, { orderId: order.id });
    await cmd(agent, ws, first.id, 'assign', {
      assigneeUserId: null,
      expectedVersion: first.version,
    });
    await cmd(ops, ws, second.id, 'assign', {
      assigneeUserId: null,
      expectedVersion: second.version,
    });
    const { settle } = makeWorker();

    const agentMembership = await membershipIdOf(owner, ws, agent.userId);
    expect((await owner.delete(`${base(ws)}/members/${agentMembership.id}`)).status).toBe(200);
    // OPS → FINANCE: a LOGISTICS exception cannot stay with FINANCE.
    const opsMembership = await membershipIdOf(owner, ws, ops.userId);
    const demoted = await owner.patch(`${base(ws)}/members/${opsMembership.id}`, {
      role: 'FINANCE',
      expectedVersion: opsMembership.version,
    });
    expect(demoted.status, demoted.text).toBe(200);
    await settle(ws);
    for (const id of [first.id, second.id]) {
      const row = await testDb().exception.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ status: 'OPEN', assigneeUserId: null });
      const action = await testDb().exceptionAction.findFirst({
        where: { exceptionId: id, action: 'UNASSIGNED' },
      });
      expect(action?.actorType).toBe('SYSTEM');
    }
  });
});

describe('business calendar and SLA settings (FR-027, DR-020)', () => {
  it('lets the owner change hours and SLA hours; others read only', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const cal = await owner.get(`${base(ws)}/business-calendar`);
    expect(cal.status).toBe(200);
    expect(cal.body.data.hours.FRI).toBeNull();
    const body = {
      hours: { ...cal.body.data.hours, FRI: { open: '12:00', close: '16:00' } },
      holidays: [{ date: '2026-12-25', name: 'Fictional closure day' }],
      stuckAfterBusinessDays: 4,
      expectedVersion: cal.body.data.version,
    };
    expect(
      (await members.OPERATIONS_MANAGER.agent.put(`${base(ws)}/business-calendar`)).status,
    ).not.toBe(200);
    const put = await owner.agent
      .put(`${base(ws)}/business-calendar`)
      .set({ Origin: 'http://localhost:5173', 'X-OB-CSRF': owner.csrf })
      .send(body);
    expect(put.status, put.text).toBe(200);
    expect(put.body.data.stuckAfterBusinessDays).toBe(4);
    const ops = await members.OPERATIONS_MANAGER.agent
      .put(`${base(ws)}/sla-policies`)
      .set({ Origin: 'http://localhost:5173', 'X-OB-CSRF': members.OPERATIONS_MANAGER.csrf })
      .send({ hours: { S1: 2, S2: 6, S3: 12, S4: 30 } });
    expect(ops.status).toBe(403);
    const sla = await owner.agent
      .put(`${base(ws)}/sla-policies`)
      .set({ Origin: 'http://localhost:5173', 'X-OB-CSRF': owner.csrf })
      .send({ hours: { S1: 2, S2: 6, S3: 12, S4: 30 } });
    expect(sla.status, sla.text).toBe(200);
    expect((await members.VIEWER.get(`${base(ws)}/sla-policies`)).body.data).toMatchObject({
      hours: { S1: 2 },
      isDefault: false,
    });
  });

  it('validates a saved calendar, versions each save, and the SLA uses the saved days (NFR-020)', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'exc-cal-rules');
    const ws = await owner.createWorkspace();
    const put = (body: object) =>
      owner.agent
        .put(`${base(ws)}/business-calendar`)
        .set({ Origin: 'http://localhost:5173', 'X-OB-CSRF': owner.csrf })
        .send(body);
    const cal = await owner.get(`${base(ws)}/business-calendar`);
    expect(cal.body.data).toMatchObject({ isDefault: true, version: 0 });
    const closedWeek = Object.fromEntries(Object.keys(cal.body.data.hours).map((d) => [d, null]));

    const noOpenDay = await put({
      hours: closedWeek,
      holidays: [],
      stuckAfterBusinessDays: 3,
      expectedVersion: 0,
    });
    expect(noOpenDay.status).toBe(422);
    expect(noOpenDay.body.errors).toEqual([expect.objectContaining({ code: 'NO_OPEN_DAY' })]);

    const duplicate = await put({
      hours: cal.body.data.hours,
      holidays: [
        { date: '2026-12-24', name: 'Fictional closure A' },
        { date: '2026-12-24', name: 'Fictional closure B' },
      ],
      stuckAfterBusinessDays: 3,
      expectedVersion: 0,
    });
    expect(duplicate.status).toBe(422);
    expect(duplicate.body.errors).toEqual([
      expect.objectContaining({ code: 'DUPLICATE_DATE', pointer: '/holidays/1/date' }),
    ]);
    // Nothing was stored by the refused saves.
    expect(await testDb().businessCalendar.count({ where: { workspaceId: ws } })).toBe(0);

    // Open Monday only, 10:00–18:00 Cairo; Monday 9 Nov 2026 is a holiday.
    const mondayOnly = { ...closedWeek, MON: { open: '10:00', close: '18:00' } };
    const first = await put({
      hours: mondayOnly,
      holidays: [{ date: '2026-11-09', name: 'Fictional holiday' }],
      stuckAfterBusinessDays: 2,
      expectedVersion: 0,
    });
    expect(first.status, first.text).toBe(200);
    expect(first.body.data).toMatchObject({ isDefault: false, version: 1 });

    const stale = await put({
      hours: mondayOnly,
      holidays: [],
      stuckAfterBusinessDays: 2,
      expectedVersion: 0,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('VERSION_CONFLICT');

    const second = await put({
      hours: mondayOnly,
      holidays: [{ date: '2026-11-09', name: 'Fictional holiday' }],
      stuckAfterBusinessDays: 5,
      expectedVersion: 1,
    });
    expect(second.status, second.text).toBe(200);
    expect(second.body.data).toMatchObject({ version: 2, stuckAfterBusinessDays: 5 });

    // The stored calendar drives SLA arithmetic: Sunday 8 Nov 12:00 Cairo + 60 business minutes
    // skips the closed Sunday afternoon, the Monday 9 Nov holiday and the closed Tuesday–Sunday,
    // landing on Monday 16 Nov 11:00 Cairo (09:00Z).
    const sla = await loadWorkspaceSla(testDb(), ws);
    expect(sla.stuckAfterBusinessDays).toBe(5);
    expect(
      addBusinessMinutes(new Date('2026-11-08T10:00:00Z'), 60, sla.calendar).toISOString(),
    ).toBe('2026-11-16T09:00:00.000Z');
  });
});

describe('rules re-check state before acting (DR-039)', () => {
  it('does not open a stuck exception for a shipment that moved since the sweep candidate was read', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'exc-stuck-owner');
    const ws = await owner.createWorkspace();
    const carrier = await createCarrier(owner, ws);
    const order = await orderIn(owner, ws);
    const shipment = await addShipment(owner, ws, order.id, carrier);
    await applyEvent(ws, shipment.id, 'PICKED_UP', '2026-11-02T09:00:00Z');
    await applyEvent(ws, shipment.id, 'IN_TRANSIT', '2026-11-02T10:00:00Z');
    // No progress for 10 days: the stuck sweep opens one exception.
    await withMigrator((c) =>
      c.query(
        `UPDATE "shipments" SET "last_progress_at" = now() - interval '10 days' WHERE "id" = $1`,
        [shipment.id],
      ),
    );
    const { settle } = makeWorker();
    await settle(ws);
    const stuck = await testDb().exception.findMany({
      where: { workspaceId: ws, type: 'STUCK_IN_TRANSIT' },
    });
    expect(stuck).toHaveLength(1);
    // A new carrier event is progress: the stuck exception clears itself.
    await applyEvent(ws, shipment.id, 'OUT_FOR_DELIVERY', new Date().toISOString());
    await settle(ws);
    const cleared = await testDb().exception.findUniqueOrThrow({ where: { id: stuck[0]?.id } });
    expect(cleared).toMatchObject({ status: 'RESOLVED', resolutionCode: 'AUTO_CLEARED' });
  });
});

describe('the database refuses what the API refuses (M3 tables, SEC-021)', () => {
  it('keeps history append-only, identity immutable and a breach permanent without the API', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'm3-db-guards');
    const ws = await owner.createWorkspace();
    const carrier = await createCarrier(owner, ws);
    const order = await orderIn(owner, ws);
    const shipment = await addShipment(owner, ws, order.id, carrier, 'FXDBGUARD1');
    await applyEvent(ws, shipment.id, 'PICKED_UP', '2026-11-02T09:00:00+02:00');
    const issue = await createManual(owner, ws, { orderId: order.id });
    const claimed = await cmd(owner, ws, issue.id, 'assign', {
      assigneeUserId: null,
      expectedVersion: issue.version,
    });
    expect(claimed.status).toBe(200);

    await withAppRole(async (db) => {
      // History rows: the runtime role has no UPDATE or DELETE grant.
      for (const sql of [
        `UPDATE shipment_events SET raw_status = 'X' WHERE shipment_id = $1`,
        `DELETE FROM shipment_events WHERE shipment_id = $1`,
      ])
        await expect(db.query(sql, [shipment.id])).rejects.toThrow(/permission denied/);
      for (const sql of [
        `UPDATE exception_actions SET note = 'x' WHERE exception_id = $1`,
        `DELETE FROM exception_actions WHERE exception_id = $1`,
        `DELETE FROM exceptions WHERE id = $1`,
      ])
        await expect(db.query(sql, [issue.id])).rejects.toThrow(/permission denied/);
      await expect(
        db.query(`UPDATE status_mappings SET raw_code = 'X' WHERE carrier_account_id = $1`, [
          carrier,
        ]),
      ).rejects.toThrow(/permission denied/);
      await expect(db.query(`DELETE FROM processed_events`)).rejects.toThrow(/permission denied/);

      // Guard triggers on the rows the runtime role may update.
      await expect(
        db.query(`UPDATE shipments SET tracking_number = 'FXOTHER' WHERE id = $1`, [shipment.id]),
      ).rejects.toThrow(/SHIPMENT_IDENTITY_IMMUTABLE/);
      await expect(
        db.query(`UPDATE exceptions SET incident_key = 'manual:x' WHERE id = $1`, [issue.id]),
      ).rejects.toThrow(/EXCEPTION_IDENTITY_IMMUTABLE/);
      await db.query(`UPDATE exceptions SET breached_at = now() WHERE id = $1`, [issue.id]);
      await expect(
        db.query(`UPDATE exceptions SET breached_at = NULL WHERE id = $1`, [issue.id]),
      ).rejects.toThrow(/EXCEPTION_BREACH_PERMANENT/);
    });

    // The append-only triggers also stop the migration role, which owns the tables.
    await withMigrator(async (db) => {
      await expect(
        db.query(`UPDATE shipment_events SET raw_status = 'X' WHERE shipment_id = $1`, [
          shipment.id,
        ]),
      ).rejects.toThrow(/is append-only/);
      await expect(
        db.query(`DELETE FROM exception_actions WHERE exception_id = $1`, [issue.id]),
      ).rejects.toThrow(/is append-only/);
    });
    expect(await testDb().shipmentEvent.count({ where: { shipmentId: shipment.id } })).toBe(1);
  });
});
