import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import {
  type Client,
  type TestApp,
  addMember,
  makeApp,
  membershipIdOf,
  signedInUser,
  withAppRole,
} from './harness.js';

/**
 * O-1 / DR-027 (SEC-005, FR-006): removing a member ends their access to THAT workspace at once;
 * their sessions and other memberships stay valid. Role changes and removals apply to the next
 * protected request and also to a request already in flight (in-transaction re-check).
 */

async function auditCount(workspaceId: string, action: string): Promise<number> {
  const res = await withAppRole((db) =>
    db.query(
      'SELECT count(*)::int AS n FROM audit_events WHERE workspace_id = $1 AND action = $2',
      [workspaceId, action],
    ),
  );
  return res.rows[0].n as number;
}

/** Every protected workspace endpoint, with known record IDs from the workspace. */
function protectedRequests(
  c: Client,
  ws: string,
  ids: { membershipId: string; version: number; invitationId: string },
) {
  const base = `/api/v1/workspaces/${ws}`;
  return [
    ['GET workspace', () => c.get(base)],
    ['PATCH settings', () => c.patch(`${base}/settings`, { name: 'Taken', expectedVersion: 1 })],
    ['GET members', () => c.get(`${base}/members`)],
    [
      'PATCH member',
      () =>
        c.patch(`${base}/members/${ids.membershipId}`, {
          role: 'VIEWER',
          expectedVersion: ids.version,
        }),
    ],
    ['DELETE member', () => c.delete(`${base}/members/${ids.membershipId}`)],
    ['GET invitations', () => c.get(`${base}/invitations`)],
    [
      'POST invitation',
      () =>
        c.post(
          `${base}/invitations`,
          { email: `x.${randomUUID().slice(0, 8)}@example.test`, role: 'VIEWER' },
          { 'Idempotency-Key': randomUUID() },
        ),
    ],
    ['DELETE invitation', () => c.delete(`${base}/invitations/${ids.invitationId}`)],
    ['GET audit events', () => c.get(`${base}/audit-events`)],
  ] as const;
}

async function knownIds(t: TestApp, owner: Client, ws: string) {
  const other = await signedInUser(t, 'bystander');
  await addMember(t, owner, ws, other, 'SUPPORT_AGENT');
  const m = await membershipIdOf(owner, ws, other.userId);
  const inv = await owner.post(
    `/api/v1/workspaces/${ws}/invitations`,
    { email: `pending.${randomUUID().slice(0, 8)}@example.test`, role: 'VIEWER' },
    { 'Idempotency-Key': randomUUID() },
  );
  expect(inv.status).toBe(201);
  return { membershipId: m.id, version: m.version, invitationId: inv.body.data.id as string };
}

/**
 * Holds the workspace row lock (as removal and role changes do), starts `request`, waits until it
 * is blocked on that lock, applies `change` in the same transaction, commits, and returns the
 * request's response. This puts the change exactly between the pipeline check and the write.
 */
async function changeWhileInFlight<T>(
  ws: string,
  request: () => PromiseLike<T>,
  change: (db: pg.Client) => Promise<unknown>,
): Promise<T> {
  return withAppRole(async (db) => {
    await db.query('BEGIN');
    try {
      await db.query('SELECT 1 FROM workspaces WHERE id = $1 FOR UPDATE', [ws]);
      const pending = Promise.resolve(request());
      const deadline = Date.now() + 10_000;
      for (;;) {
        // Blocked by THIS transaction (any lock type), not by unrelated work.
        const waiting = await db.query(
          'SELECT count(*)::int AS n FROM pg_stat_activity WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))',
        );
        if ((waiting.rows[0].n as number) > 0) break;
        if (Date.now() > deadline) throw new Error('request never blocked on the workspace lock');
        await new Promise((r) => setTimeout(r, 20));
      }
      await change(db);
      await db.query('COMMIT');
      return await pending;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  });
}

describe('membership revocation (O-1, DR-027)', () => {
  it('a removed member is denied (404) on every protected endpoint, including known record IDs', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'owner');
    const ws = await owner.createWorkspace();
    const leaver = await signedInUser(t, 'leaver');
    await addMember(t, owner, ws, leaver, 'OWNER'); // most privileged role before removal
    const ids = await knownIds(t, owner, ws);
    expect((await leaver.get(`/api/v1/workspaces/${ws}/members`)).status).toBe(200);

    const m = await membershipIdOf(owner, ws, leaver.userId);
    expect((await owner.delete(`/api/v1/workspaces/${ws}/members/${m.id}`)).status).toBe(200);

    for (const [name, send] of protectedRequests(leaver, ws, ids)) {
      const res = await send();
      expect(res.status, name).toBe(404);
      expect(res.body.code, name).toBe('NOT_FOUND');
      expect(JSON.stringify(res.body), name).not.toContain(ids.membershipId);
    }
    // Nothing the removed member attempted was written.
    expect(await auditCount(ws, 'workspace.settings_updated')).toBe(0);
    expect(await auditCount(ws, 'invitation.revoked')).toBe(0);
    const stillThere = await owner.get(`/api/v1/workspaces/${ws}/members`);
    expect(stillThere.body.data).toHaveLength(2); // owner + bystander; the leaver is gone

    // Audit: who removed whom, with the removed role.
    const audit = await withAppRole((db) =>
      db.query(
        `SELECT actor_user_id, target_id, summary_json AS summary FROM audit_events
          WHERE workspace_id = $1 AND action = 'member.removed'`,
        [ws],
      ),
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].actor_user_id).toBe(owner.userId);
    expect(audit.rows[0].target_id).toBe(m.id);
    expect(audit.rows[0].summary).toMatchObject({ role: 'OWNER', memberUserId: leaver.userId });
  });

  it('the existing session stays valid and keeps access to the member’s other workspaces', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'owner');
    const wsA = await owner.createWorkspace('Store A');
    const member = await signedInUser(t, 'two-ws');
    const wsB = await member.createWorkspace('Store B'); // member owns B
    await addMember(t, owner, wsA, member, 'OPERATIONS_MANAGER');

    const m = await membershipIdOf(owner, wsA, member.userId);
    expect((await owner.delete(`/api/v1/workspaces/${wsA}/members/${m.id}`)).status).toBe(200);

    // Same cookie, no re-login: A is gone, B still works, including a write.
    expect((await member.get(`/api/v1/workspaces/${wsA}`)).status).toBe(404);
    const session = await member.get('/api/v1/auth/session');
    expect(session.status).toBe(200);
    expect(
      session.body.data.memberships.map((x: { workspaceId: string }) => x.workspaceId),
    ).toEqual([wsB]);
    expect((await member.get(`/api/v1/workspaces/${wsB}/members`)).status).toBe(200);
    const write = await member.patch(`/api/v1/workspaces/${wsB}/settings`, {
      name: 'Store B renamed',
      expectedVersion: 1,
    });
    expect(write.status).toBe(200);
    // The session row was not revoked (removal is workspace-scoped, DR-027).
    const row = await withAppRole((db) =>
      db.query(
        'SELECT count(*)::int AS n FROM sessions WHERE user_id = $1 AND revoked_at IS NULL',
        [member.userId],
      ),
    );
    expect(row.rows[0].n).toBeGreaterThanOrEqual(1);
  });

  it('a role downgrade removes privileged access on the next request and is audited', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'owner');
    const ws = await owner.createWorkspace();
    const coOwner = await signedInUser(t, 'co-owner');
    await addMember(t, owner, ws, coOwner, 'OWNER');
    const ids = await knownIds(t, owner, ws);
    const m = await membershipIdOf(owner, ws, coOwner.userId);
    const down = await owner.patch(`/api/v1/workspaces/${ws}/members/${m.id}`, {
      role: 'VIEWER',
      expectedVersion: m.version,
    });
    expect(down.status).toBe(200);

    const expected: Record<string, number> = {
      'GET workspace': 200,
      'PATCH settings': 403,
      'GET members': 403,
      'PATCH member': 403,
      'DELETE member': 403,
      'GET invitations': 403,
      'POST invitation': 403,
      'DELETE invitation': 403,
      'GET audit events': 403,
    };
    for (const [name, send] of protectedRequests(coOwner, ws, ids)) {
      expect((await send()).status, name).toBe(expected[name]);
    }
    expect((await coOwner.get(`/api/v1/workspaces/${ws}`)).body.data.myRole).toBe('VIEWER');
    const audit = await withAppRole((db) =>
      db.query(
        `SELECT actor_user_id, summary_json AS summary FROM audit_events
          WHERE workspace_id = $1 AND action = 'member.role_changed'`,
        [ws],
      ),
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].actor_user_id).toBe(owner.userId);
    expect(audit.rows[0].summary).toMatchObject({ fromRole: 'OWNER', toRole: 'VIEWER' });
  });

  it('a removal that commits while a request is in flight stops that request (404, nothing written)', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'owner');
    const ws = await owner.createWorkspace('Before');
    const actor = await signedInUser(t, 'in-flight');
    await addMember(t, owner, ws, actor, 'OWNER');
    const m = await membershipIdOf(owner, ws, actor.userId);

    const res = await changeWhileInFlight(
      ws,
      () => actor.patch(`/api/v1/workspaces/${ws}/settings`, { name: 'After', expectedVersion: 1 }),
      (db) =>
        db.query(
          "UPDATE memberships SET status = 'REMOVED', ended_at = now(), version = version + 1 WHERE id = $1",
          [m.id],
        ),
    );
    expect(res.status).toBe(404);
    const wsNow = await owner.get(`/api/v1/workspaces/${ws}`);
    expect(wsNow.body.data.name).toBe('Before');
    expect(wsNow.body.data.version).toBe(1);
    expect(await auditCount(ws, 'workspace.settings_updated')).toBe(0);
  });

  it('a downgrade that commits while a request is in flight stops that request (403, nothing written)', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'owner');
    const ws = await owner.createWorkspace();
    const actor = await signedInUser(t, 'stale-role');
    await addMember(t, owner, ws, actor, 'OWNER');
    const m = await membershipIdOf(owner, ws, actor.userId);
    const invitee = `late.${randomUUID().slice(0, 8)}@example.test`;
    const before = await auditCount(ws, 'invitation.created');

    const res = await changeWhileInFlight(
      ws,
      () =>
        actor.post(
          `/api/v1/workspaces/${ws}/invitations`,
          { email: invitee, role: 'FINANCE' },
          { 'Idempotency-Key': randomUUID() },
        ),
      (db) =>
        db.query("UPDATE memberships SET role = 'VIEWER', version = version + 1 WHERE id = $1", [
          m.id,
        ]),
    );
    expect(res.status).toBe(403);
    const pending = await withAppRole((db) =>
      db.query(
        'SELECT count(*)::int AS n FROM invitations WHERE workspace_id = $1 AND email = $2',
        [ws, invitee],
      ),
    );
    expect(pending.rows[0].n).toBe(0);
    expect(await auditCount(ws, 'invitation.created')).toBe(before);
    expect(t.mailer.lastTo(invitee, 'invitation')).toBeUndefined();
  });

  it('two owners removing each other at the same time: exactly one succeeds, the other is refused', async () => {
    const t = makeApp();
    const a = await signedInUser(t, 'owner-a');
    const ws = await a.createWorkspace();
    const b = await signedInUser(t, 'owner-b');
    const c = await signedInUser(t, 'owner-c');
    await addMember(t, a, ws, b, 'OWNER');
    await addMember(t, a, ws, c, 'OWNER'); // three owners: the last-owner rule cannot interfere
    const ma = await membershipIdOf(a, ws, a.userId);
    const mb = await membershipIdOf(a, ws, b.userId);
    const [r1, r2] = await Promise.all([
      a.delete(`/api/v1/workspaces/${ws}/members/${mb.id}`),
      b.delete(`/api/v1/workspaces/${ws}/members/${ma.id}`),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 404]);
    const active = await withAppRole((db) =>
      db.query(
        "SELECT count(*)::int AS n FROM memberships WHERE workspace_id = $1 AND status = 'ACTIVE'",
        [ws],
      ),
    );
    expect(active.rows[0].n).toBe(2);
    expect(await auditCount(ws, 'member.removed')).toBe(1);
  });
});
