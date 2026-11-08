import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  Client,
  addMember,
  makeApp,
  membershipIdOf,
  signedInUser,
  tokenFromLink,
  uniqueEmail,
  withAppRole,
} from './harness.js';

const WEEK = 7 * 24 * 60 * 60 * 1000;

describe('role changes and removal (T-035)', () => {
  it('changes a role with the current version and refuses a stale version', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'owner');
    const ws = await owner.createWorkspace();
    const member = await signedInUser(t, 'member');
    await addMember(t, owner, ws, member, 'VIEWER');
    const m = await membershipIdOf(owner, ws, member.userId);
    const ok = await owner.patch(`/api/v1/workspaces/${ws}/members/${m.id}`, {
      role: 'FINANCE',
      expectedVersion: m.version,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.data.role).toBe('FINANCE');
    const stale = await owner.patch(`/api/v1/workspaces/${ws}/members/${m.id}`, {
      role: 'VIEWER',
      expectedVersion: m.version,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('VERSION_CONFLICT');
    // The new role takes effect on the member's very next request (per-request authorization).
    expect((await member.get(`/api/v1/workspaces/${ws}`)).body.data.myRole).toBe('FINANCE');
  });

  it('refuses to demote or remove the last owner', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'solo');
    const ws = await owner.createWorkspace();
    const self = await membershipIdOf(owner, ws, owner.userId);
    const demote = await owner.patch(`/api/v1/workspaces/${ws}/members/${self.id}`, {
      role: 'VIEWER',
      expectedVersion: self.version,
    });
    expect(demote.status).toBe(409);
    expect(demote.body.code).toBe('LAST_OWNER');
    const remove = await owner.delete(`/api/v1/workspaces/${ws}/members/${self.id}`);
    expect(remove.status).toBe(409);
    expect(remove.body.code).toBe('LAST_OWNER');
  });

  it('keeps one owner when two owners demote each other at the same time', async () => {
    const t = makeApp();
    const a = await signedInUser(t, 'owner-a');
    const ws = await a.createWorkspace();
    const b = await signedInUser(t, 'owner-b');
    await addMember(t, a, ws, b, 'OWNER');
    const ma = await membershipIdOf(a, ws, a.userId);
    const mb = await membershipIdOf(a, ws, b.userId);
    const [r1, r2] = await Promise.all([
      a.patch(`/api/v1/workspaces/${ws}/members/${mb.id}`, {
        role: 'VIEWER',
        expectedVersion: mb.version,
      }),
      b.patch(`/api/v1/workspaces/${ws}/members/${ma.id}`, {
        role: 'VIEWER',
        expectedVersion: ma.version,
      }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    // Exactly one wins; the loser is refused (last owner) or sees its own role already gone (403).
    expect(statuses[0]).toBe(200);
    expect([403, 409]).toContain(statuses[1]);
    const owners = await withAppRole((db) =>
      db.query(
        "SELECT count(*)::int AS n FROM memberships WHERE workspace_id = $1 AND role = 'OWNER' AND status = 'ACTIVE'",
        [ws],
      ),
    );
    expect(owners.rows[0]?.n).toBe(1);
  });

  it('a database trigger backs up the last-owner rule even if the service is bypassed', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'trigger');
    const ws = await owner.createWorkspace();
    await expect(
      withAppRole((db) =>
        db.query("UPDATE memberships SET role = 'VIEWER' WHERE workspace_id = $1", [ws]),
      ),
    ).rejects.toThrow(/LAST_OWNER/);
  });

  it('a removed member loses access on the next request (404)', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'owner');
    const ws = await owner.createWorkspace();
    const member = await signedInUser(t, 'leaver');
    await addMember(t, owner, ws, member, 'OPERATIONS_MANAGER');
    expect((await member.get(`/api/v1/workspaces/${ws}`)).status).toBe(200);
    const m = await membershipIdOf(owner, ws, member.userId);
    expect((await owner.delete(`/api/v1/workspaces/${ws}/members/${m.id}`)).status).toBe(200);
    const after = await member.get(`/api/v1/workspaces/${ws}`);
    expect(after.status).toBe(404);
    expect((await member.get('/api/v1/auth/session')).body.data.memberships).toEqual([]);
  });

  it('shows member emails to owners only', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'owner');
    const ws = await owner.createWorkspace();
    const ops = await signedInUser(t, 'ops');
    await addMember(t, owner, ws, ops, 'OPERATIONS_MANAGER');
    const asOwner = await owner.get(`/api/v1/workspaces/${ws}/members`);
    const asOps = await ops.get(`/api/v1/workspaces/${ws}/members`);
    expect(asOwner.body.data.every((m: { email?: string }) => typeof m.email === 'string')).toBe(
      true,
    );
    expect(asOps.status).toBe(200);
    expect(asOps.body.data.some((m: { email?: string }) => 'email' in m)).toBe(false);
  });
});

describe('invitations (T-037, DR-024)', () => {
  async function setup() {
    const t = makeApp();
    const owner = await signedInUser(t, 'owner');
    const ws = await owner.createWorkspace('Invite Store (fictional)');
    const invitee = await signedInUser(t, 'invitee');
    const invite = (email = invitee.email) =>
      owner.post(
        `/api/v1/workspaces/${ws}/invitations`,
        { email, role: 'SUPPORT_AGENT' },
        { 'Idempotency-Key': randomUUID() },
      );
    const tokenFor = (email = invitee.email) =>
      tokenFromLink(t.mailer.lastTo(email, 'invitation')?.link);
    return { t, owner, ws, invitee, invite, tokenFor };
  }

  it('previews and accepts with the invited, verified email; reuse is refused', async () => {
    const { invitee, invite, tokenFor, ws } = await setup();
    expect((await invite()).status).toBe(201);
    const token = tokenFor();
    const preview = await invitee.post('/api/v1/invitations/preview', { token });
    expect(preview.status).toBe(200);
    expect(preview.body.data).toMatchObject({
      workspaceName: 'Invite Store (fictional)',
      role: 'SUPPORT_AGENT',
    });
    const accept = await invitee.post('/api/v1/invitations/accept', { token });
    expect(accept.status).toBe(200);
    expect(accept.body.data).toEqual({ workspaceId: ws, role: 'SUPPORT_AGENT' });
    const again = await invitee.post('/api/v1/invitations/accept', { token });
    expect(again.status).toBe(410);
    expect(again.body.code).toBe('INVITATION_INVALID');
  });

  it('refuses a different signed-in email with the same 410', async () => {
    const { t, invite, tokenFor } = await setup();
    await invite();
    const other = await signedInUser(t, 'other');
    const res = await other.post('/api/v1/invitations/accept', { token: tokenFor() });
    expect(res.status).toBe(410);
    expect(res.body.code).toBe('INVITATION_INVALID');
  });

  it('refuses the invited email while it is unverified', async () => {
    const { t, owner, ws } = await setup();
    const email = uniqueEmail('late');
    await owner.post(
      `/api/v1/workspaces/${ws}/invitations`,
      { email, role: 'VIEWER' },
      { 'Idempotency-Key': randomUUID() },
    );
    const token = tokenFromLink(t.mailer.lastTo(email, 'invitation')?.link);
    const late = new Client(t, email);
    await late.register();
    await late.login();
    expect((await late.post('/api/v1/invitations/accept', { token })).status).toBe(410);
    await late.verifyEmail();
    await late.login();
    expect((await late.post('/api/v1/invitations/accept', { token })).status).toBe(200);
  });

  it('refuses an expired invitation', async () => {
    const { t, invitee, invite, tokenFor } = await setup();
    await invite();
    t.clock.advance(WEEK + 60_000);
    // Re-sign in: the earlier session would be idle-expired after a week.
    await invitee.login();
    expect((await invitee.post('/api/v1/invitations/accept', { token: tokenFor() })).status).toBe(
      410,
    );
  });

  it('refuses a revoked invitation and a superseded one', async () => {
    const { owner, ws, invitee, invite, tokenFor } = await setup();
    const first = await invite();
    const firstToken = tokenFor();
    await invite();
    const secondToken = tokenFor();
    expect((await invitee.post('/api/v1/invitations/accept', { token: firstToken })).status).toBe(
      410,
    );
    const list = await owner.get(`/api/v1/workspaces/${ws}/invitations`);
    const pending = list.body.data as { id: string }[];
    expect(pending.map((i) => i.id)).not.toContain(first.body.data.id);
    expect(pending).toHaveLength(1);
    expect(
      (await owner.delete(`/api/v1/workspaces/${ws}/invitations/${pending[0]?.id}`)).status,
    ).toBe(200);
    expect((await invitee.post('/api/v1/invitations/accept', { token: secondToken })).status).toBe(
      410,
    );
  });

  it('refuses to invite someone who is already a member', async () => {
    const { t, owner, ws, invitee, invite } = await setup();
    await addMember(t, owner, ws, invitee, 'VIEWER');
    const res = await invite();
    expect(res.status).toBe(409);
  });
});
