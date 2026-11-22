import { z } from 'zod';
import {
  DEFAULT_TIMEZONE,
  canReach,
  type Invitation,
  type Member,
  type MembershipSummary,
  type PermissionKey,
  type Role,
  type Workspace,
} from '@orderbridge/contracts';
import { pseudonymize, randomToken, sha256Hex } from '../../infra/crypto.js';
import { isDbError, isUniqueViolation, type Db, type Tx } from '../../infra/db.js';
import type { AuthContext, Deps, MembershipContext } from '../../http/context.js';
import { problems } from '../../http/problem.js';
import { recordAudit } from '../audit/index.js';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // DR-019: invitations expire after 7 days
const uuid = z.uuid();

export interface Meta {
  requestId: string;
  ipHash: string;
}

/** Runs inside the service's transaction just before it commits (idempotent responses). */
export type InTx<T> = (tx: Tx, result: T) => Promise<void>;

// ---------------------------------------------------------------------------------------------
// Queries used by other modules and by the tenancy middleware (public API via index.ts)
// ---------------------------------------------------------------------------------------------

export async function listMembershipSummaries(
  db: Db,
  userId: string,
): Promise<MembershipSummary[]> {
  const rows = await db.membership.findMany({
    where: { userId, status: 'ACTIVE' },
    select: { role: true, workspace: { select: { id: true, name: true } } },
    orderBy: { workspace: { name: 'asc' } },
  });
  return rows.map((row) => ({
    workspaceId: row.workspace.id,
    workspaceName: row.workspace.name,
    role: row.role,
  }));
}

/** Active membership of the user in the workspace, or null (→ 404 for the caller). */
export async function findActiveMembership(
  db: Db,
  workspaceId: string,
  userId: string,
): Promise<MembershipContext | null> {
  if (!uuid.safeParse(workspaceId).success) return null;
  const row = await db.membership.findFirst({
    where: { workspaceId, userId, status: 'ACTIVE' },
    select: { id: true, workspaceId: true, role: true },
  });
  return row;
}

// ---------------------------------------------------------------------------------------------

function toWorkspace(
  row: {
    id: string;
    name: string;
    timezone: string;
    version: number;
    createdAt: Date;
    requireMfa: boolean;
  },
  role: Role,
): Workspace {
  return {
    id: row.id,
    name: row.name,
    timezone: row.timezone,
    currency: 'EGP',
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    myRole: role,
    requireMfa: row.requireMfa,
  };
}

async function lockWorkspace(tx: Tx, workspaceId: string, mode: 'update' | 'share'): Promise<void> {
  if (mode === 'share') {
    await tx.$queryRaw`SELECT 1 FROM "workspaces" WHERE "id" = ${workspaceId}::uuid FOR SHARE`;
  } else {
    await tx.$queryRaw`SELECT 1 FROM "workspaces" WHERE "id" = ${workspaceId}::uuid FOR UPDATE`;
  }
}

/**
 * O-1 (DR-027): the access pipeline checks membership before the handler runs, outside any
 * transaction. A removal or role change can commit between that check and the write. Every
 * workspace mutation therefore locks the workspace row (the same lock removal and role changes
 * take) and re-reads the actor's membership inside its transaction. A revoked actor gets 404 and a
 * downgraded actor gets 403, and nothing is written. Returns the actor's current membership.
 */
async function lockAndConfirmActor(
  tx: Tx,
  membership: MembershipContext,
  permission: PermissionKey,
  mode: 'update' | 'share' = 'update',
): Promise<MembershipContext> {
  await lockWorkspace(tx, membership.workspaceId, mode);
  const current = await tx.membership.findFirst({
    where: { id: membership.id, workspaceId: membership.workspaceId, status: 'ACTIVE' },
    select: { id: true, workspaceId: true, role: true },
  });
  if (!current) throw problems.notFound();
  if (!canReach(current.role, permission)) throw problems.forbidden();
  return current;
}

/**
 * The O-1 check for business modules (orders, imports, notes). It takes a SHARE lock on the
 * workspace row, which conflicts with the UPDATE lock that member removal and role changes take,
 * but not with other business writes. A removal therefore waits for in-flight writes, and a write
 * that starts after a removal sees it. Business writes in one workspace still run in parallel.
 */
export async function confirmActorInTx(
  tx: Tx,
  membership: MembershipContext,
  permission: PermissionKey,
): Promise<MembershipContext> {
  return lockAndConfirmActor(tx, membership, permission, 'share');
}

async function activeOwnerCount(tx: Tx, workspaceId: string): Promise<number> {
  return tx.membership.count({ where: { workspaceId, role: 'OWNER', status: 'ACTIVE' } });
}

export class WorkspaceService {
  constructor(private readonly deps: Deps) {}

  private emailHash(email: string): string {
    return pseudonymize(this.deps.config.sessionSecret, 'email', email);
  }

  async create(
    auth: AuthContext,
    input: { name: string; timezone?: string | undefined },
    meta: Meta,
    inTx?: InTx<Workspace>,
  ): Promise<Workspace> {
    const timezone = input.timezone ?? DEFAULT_TIMEZONE;
    return this.deps.db.$transaction(async (tx) => {
      const workspace = await tx.workspace.create({ data: { name: input.name, timezone } });
      const membership = await tx.membership.create({
        data: { workspaceId: workspace.id, userId: auth.user.id, role: 'OWNER' },
        select: { id: true },
      });
      await recordAudit(tx, {
        workspaceId: workspace.id,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'workspace.created',
        target: { type: 'workspace', id: workspace.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { name: workspace.name, timezone, ownerMembershipId: membership.id },
      });
      const result = toWorkspace(workspace, 'OWNER');
      await inTx?.(tx, result);
      return result;
    });
  }

  async get(membership: MembershipContext): Promise<Workspace> {
    const row = await this.deps.db.workspace.findUniqueOrThrow({
      where: { id: membership.workspaceId },
    });
    return toWorkspace(row, membership.role);
  }

  async updateSettings(
    membership: MembershipContext,
    auth: AuthContext,
    input: {
      name?: string | undefined;
      timezone?: string | undefined;
      requireMfa?: boolean | undefined;
      expectedVersion: number;
    },
    meta: Meta,
  ): Promise<Workspace> {
    return this.deps.db.$transaction(async (tx) => {
      const actor = await lockAndConfirmActor(tx, membership, 'workspace.settings.manage');
      const before = await tx.workspace.findUniqueOrThrow({
        where: { id: membership.workspaceId },
      });
      const updated = await tx.workspace.updateMany({
        where: { id: membership.workspaceId, version: input.expectedVersion },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
          ...(input.requireMfa !== undefined ? { requireMfa: input.requireMfa } : {}),
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) throw problems.versionConflict();
      const after = await tx.workspace.findUniqueOrThrow({ where: { id: membership.workspaceId } });
      await recordAudit(tx, {
        workspaceId: membership.workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'workspace.settings_updated',
        target: { type: 'workspace', id: membership.workspaceId },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: {
          nameBefore: before.name,
          nameAfter: after.name,
          timezoneBefore: before.timezone,
          timezoneAfter: after.timezone,
        },
      });
      if (before.requireMfa !== after.requireMfa) {
        // A security event of its own, so a security review of the audit log finds every change.
        await recordAudit(tx, {
          workspaceId: membership.workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action: 'workspace.mfa_policy_changed',
          target: { type: 'workspace', id: membership.workspaceId },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: { requireMfaBefore: before.requireMfa, requireMfaAfter: after.requireMfa },
        });
      }
      return toWorkspace(after, actor.role);
    });
  }

  /** OWNER sees emails; OPERATIONS_MANAGER sees names only (docs/07 §3.2). */
  async listMembers(membership: MembershipContext): Promise<Member[]> {
    const rows = await this.deps.db.membership.findMany({
      where: { workspaceId: membership.workspaceId, status: 'ACTIVE' },
      include: { user: { select: { id: true, displayName: true, email: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const withEmail = membership.role === 'OWNER';
    return rows.map((row) => ({
      membershipId: row.id,
      userId: row.user.id,
      displayName: row.user.displayName,
      ...(withEmail ? { email: row.user.email } : {}),
      role: row.role,
      status: 'ACTIVE' as const,
      version: row.version,
      joinedAt: row.createdAt.toISOString(),
    }));
  }

  private async loadTarget(tx: Tx, workspaceId: string, membershipId: string) {
    if (!uuid.safeParse(membershipId).success) throw problems.notFound();
    const target = await tx.membership.findFirst({
      where: { id: membershipId, workspaceId, status: 'ACTIVE' },
      include: { user: { select: { id: true, displayName: true, email: true } } },
    });
    if (!target) throw problems.notFound();
    return target;
  }

  async changeRole(
    membership: MembershipContext,
    auth: AuthContext,
    targetId: string,
    input: { role: Role; expectedVersion: number },
    meta: Meta,
  ): Promise<Member> {
    try {
      return await this.deps.db.$transaction(async (tx) => {
        await lockAndConfirmActor(tx, membership, 'member.manage');
        const target = await this.loadTarget(tx, membership.workspaceId, targetId);
        if (target.version !== input.expectedVersion) throw problems.versionConflict();
        if (
          target.role === 'OWNER' &&
          input.role !== 'OWNER' &&
          (await activeOwnerCount(tx, membership.workspaceId)) <= 1
        ) {
          throw problems.lastOwner();
        }
        const updated = await tx.membership.updateMany({
          where: { id: target.id, version: input.expectedVersion, status: 'ACTIVE' },
          data: { role: input.role, version: { increment: 1 } },
        });
        if (updated.count !== 1) throw problems.versionConflict();
        await recordAudit(tx, {
          workspaceId: membership.workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action: 'member.role_changed',
          target: { type: 'membership', id: target.id },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: { fromRole: target.role, toRole: input.role, memberUserId: target.user.id },
        });
        // BS-15: exceptions the member can no longer hold go back to the queue (exception rules).
        await tx.outboxEvent.create({
          data: {
            workspaceId: membership.workspaceId,
            aggregateType: 'membership',
            aggregateId: target.id,
            eventType: 'member.role_changed',
            payloadJson: { userId: target.user.id, fromRole: target.role, toRole: input.role },
            requestId: meta.requestId,
          },
        });
        return {
          membershipId: target.id,
          userId: target.user.id,
          displayName: target.user.displayName,
          email: target.user.email,
          role: input.role,
          status: 'ACTIVE' as const,
          version: target.version + 1,
          joinedAt: target.createdAt.toISOString(),
        };
      });
    } catch (error) {
      if (isDbError(error, 'LAST_OWNER')) throw problems.lastOwner();
      throw error;
    }
  }

  async removeMember(
    membership: MembershipContext,
    auth: AuthContext,
    targetId: string,
    meta: Meta,
  ): Promise<{ ok: true }> {
    const at = this.deps.now();
    try {
      await this.deps.db.$transaction(async (tx) => {
        await lockAndConfirmActor(tx, membership, 'member.manage');
        const target = await this.loadTarget(tx, membership.workspaceId, targetId);
        if (target.role === 'OWNER' && (await activeOwnerCount(tx, membership.workspaceId)) <= 1) {
          throw problems.lastOwner();
        }
        await tx.membership.update({
          where: { id: target.id },
          data: { status: 'REMOVED', endedAt: at, version: { increment: 1 } },
        });
        await recordAudit(tx, {
          workspaceId: membership.workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action: 'member.removed',
          target: { type: 'membership', id: target.id },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: { role: target.role, memberUserId: target.user.id },
        });
        // BS-15: the member's active exceptions return to the unassigned queue (exception rules).
        await tx.outboxEvent.create({
          data: {
            workspaceId: membership.workspaceId,
            aggregateType: 'membership',
            aggregateId: target.id,
            eventType: 'member.removed',
            payloadJson: { userId: target.user.id, role: target.role },
            requestId: meta.requestId,
          },
        });
      });
    } catch (error) {
      if (isDbError(error, 'LAST_OWNER')) throw problems.lastOwner();
      throw error;
    }
    return { ok: true };
  }

  private toInvitation(row: {
    id: string;
    email: string;
    role: Role;
    expiresAt: Date;
    createdAt: Date;
    invitedBy: { displayName: string } | null;
  }): Invitation {
    return {
      id: row.id,
      email: row.email,
      role: row.role,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      invitedBy: row.invitedBy?.displayName ?? null,
    };
  }

  async listInvitations(membership: MembershipContext): Promise<Invitation[]> {
    const rows = await this.deps.db.invitation.findMany({
      where: {
        workspaceId: membership.workspaceId,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: this.deps.now() },
      },
      include: { invitedBy: { select: { displayName: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map((row) => this.toInvitation(row));
  }

  async invite(
    membership: MembershipContext,
    auth: AuthContext,
    input: { email: string; role: Role },
    meta: Meta,
    inTx?: InTx<Invitation>,
  ): Promise<Invitation> {
    const { db, config, mailer } = this.deps;
    const at = this.deps.now();
    const token = randomToken();
    const invitation = await db.$transaction(async (tx) => {
      await lockAndConfirmActor(tx, membership, 'member.manage');
      const alreadyMember = await tx.membership.findFirst({
        where: {
          workspaceId: membership.workspaceId,
          status: 'ACTIVE',
          user: { email: input.email },
        },
        select: { id: true },
      });
      if (alreadyMember)
        throw problems.duplicate('This person is already a member of the workspace.');
      // Re-inviting revokes the previous token (FR-005).
      await tx.invitation.updateMany({
        where: {
          workspaceId: membership.workspaceId,
          email: input.email,
          acceptedAt: null,
          revokedAt: null,
        },
        data: { revokedAt: at },
      });
      const created = await tx.invitation.create({
        data: {
          workspaceId: membership.workspaceId,
          email: input.email,
          role: input.role,
          tokenHash: sha256Hex(token),
          createdAt: at,
          expiresAt: new Date(at.getTime() + INVITATION_TTL_MS),
          invitedByUserId: auth.user.id,
        },
        include: {
          invitedBy: { select: { displayName: true } },
          workspace: { select: { name: true } },
        },
      });
      await recordAudit(tx, {
        workspaceId: membership.workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'invitation.created',
        target: { type: 'invitation', id: created.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { role: input.role, inviteeEmailHash: this.emailHash(input.email) },
      });
      await inTx?.(tx, this.toInvitation(created));
      return created;
    });
    const link = `${config.publicAppUrl}/invite#token=${token}`;
    await mailer.send({
      kind: 'invitation',
      to: input.email,
      // No free text from members (workspace or inviter name) in the email: the invitation page
      // shows the workspace after the link is opened (SEC-038, F-M8-2).
      subject: 'You have an invitation to an OrderBridge workspace',
      text: `You were invited to join an OrderBridge workspace as ${input.role}. Open this link to see the workspace and accept. It works for 7 days and only for this email address: ${link}`,
      link,
    });
    return this.toInvitation(invitation);
  }

  async revokeInvitation(
    membership: MembershipContext,
    auth: AuthContext,
    invitationId: string,
    meta: Meta,
  ): Promise<{ ok: true }> {
    if (!uuid.safeParse(invitationId).success) throw problems.notFound();
    await this.deps.db.$transaction(async (tx) => {
      await lockAndConfirmActor(tx, membership, 'member.manage');
      const result = await tx.invitation.updateMany({
        where: {
          id: invitationId,
          workspaceId: membership.workspaceId,
          acceptedAt: null,
          revokedAt: null,
        },
        data: { revokedAt: this.deps.now() },
      });
      if (result.count !== 1) throw problems.notFound();
      await recordAudit(tx, {
        workspaceId: membership.workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'invitation.revoked',
        target: { type: 'invitation', id: invitationId },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
      });
    });
    return { ok: true };
  }

  /**
   * Finds a usable invitation for this signed-in user. DR-024: the account's VERIFIED email must equal
   * the invited email (case-insensitive; both are stored lower-case). Every failure is the same 410.
   */
  private async usableInvitation(db: Db | Tx, auth: AuthContext, token: string) {
    const invitation = await db.invitation.findUnique({
      where: { tokenHash: sha256Hex(token) },
      include: { workspace: { select: { id: true, name: true } } },
    });
    const now = this.deps.now();
    if (
      !invitation ||
      invitation.acceptedAt ||
      invitation.revokedAt ||
      invitation.expiresAt <= now ||
      !auth.user.emailVerifiedAt ||
      auth.user.email !== invitation.email
    ) {
      throw problems.invitationInvalid();
    }
    return invitation;
  }

  async previewInvitation(auth: AuthContext, token: string) {
    const invitation = await this.usableInvitation(this.deps.db, auth, token);
    return {
      workspaceName: invitation.workspace.name,
      role: invitation.role,
      expiresAt: invitation.expiresAt.toISOString(),
    };
  }

  async acceptInvitation(
    auth: AuthContext,
    token: string,
    meta: Meta,
  ): Promise<{ workspaceId: string; role: Role }> {
    const at = this.deps.now();
    try {
      return await this.deps.db.$transaction(async (tx) => {
        const invitation = await this.usableInvitation(tx, auth, token);
        const claimed = await tx.invitation.updateMany({
          where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: at } },
          data: { acceptedAt: at, acceptedByUserId: auth.user.id },
        });
        if (claimed.count !== 1) throw problems.invitationInvalid();
        const membership = await tx.membership.create({
          data: {
            workspaceId: invitation.workspaceId,
            userId: auth.user.id,
            role: invitation.role,
            createdAt: at,
          },
          select: { id: true },
        });
        await recordAudit(tx, {
          workspaceId: invitation.workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action: 'invitation.accepted',
          target: { type: 'invitation', id: invitation.id },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: { role: invitation.role, membershipId: membership.id },
        });
        return { workspaceId: invitation.workspaceId, role: invitation.role };
      });
    } catch (error) {
      if (isUniqueViolation(error) || isDbError(error, 'memberships_one_active_per_user_uq')) {
        throw problems.duplicate('You are already a member of this workspace.');
      }
      throw error;
    }
  }
}
