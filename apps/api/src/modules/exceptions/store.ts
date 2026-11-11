import {
  EXCEPTION_TYPE_RULES,
  type ExceptionCategory,
  type ExceptionSeverity,
  type ExceptionStatus,
  type ExceptionType,
} from '@orderbridge/contracts';
import type { Prisma, Tx } from '../../infra/db.js';
import { uuidv7 } from '../../infra/ids.js';
import { recordAudit, type AuditActor } from '../audit/index.js';
import { loadWorkspaceSla } from './calendar.js';
import { addBusinessMinutes } from './sla.js';

/**
 * Writes shared by rules (SYSTEM) and user commands: open an exception once per active incident
 * key (DB-03), auto-resolve, stamp a breach, append an action. Every call runs in the caller's
 * transaction.
 */

export type EvidenceValue = string | number | boolean | null;

export interface ActionActor {
  type: 'USER' | 'SYSTEM';
  userId: string | null;
}

export interface LockedException {
  id: string;
  workspace_id: string;
  exception_number: number;
  type: ExceptionType;
  category: ExceptionCategory;
  severity: ExceptionSeverity;
  status: ExceptionStatus;
  incident_key: string;
  assignee_user_id: string | null;
  sla_due_at: Date;
  breached_at: Date | null;
  snoozed_until: Date | null;
  closed_at: Date | null;
  created_at: Date;
  first_action_at: Date | null;
  order_id: string | null;
  shipment_id: string | null;
  version: number;
}

export async function lockException(
  tx: Tx,
  workspaceId: string,
  exceptionId: string,
): Promise<LockedException | null> {
  const rows = await tx.$queryRaw<LockedException[]>`
    SELECT "id", "workspace_id", "exception_number", "type", "category"::text AS "category",
           "severity"::text AS "severity", "status"::text AS "status", "incident_key",
           "assignee_user_id", "sla_due_at", "breached_at", "snoozed_until", "closed_at",
           "created_at", "first_action_at", "order_id", "shipment_id", "version"
      FROM "exceptions"
     WHERE "workspace_id" = ${workspaceId}::uuid AND "id" = ${exceptionId}::uuid
       FOR UPDATE`;
  return rows[0] ?? null;
}

export async function appendAction(
  tx: Tx,
  input: {
    workspaceId: string;
    exceptionId: string;
    action: string;
    fromStatus?: ExceptionStatus | null;
    toStatus?: ExceptionStatus | null;
    actor: ActionActor;
    note?: string | null;
    payload?: Record<string, EvidenceValue>;
    requestId?: string | null;
    occurredAt: Date;
  },
): Promise<void> {
  await tx.exceptionAction.create({
    data: {
      workspaceId: input.workspaceId,
      exceptionId: input.exceptionId,
      action: input.action,
      fromStatus: input.fromStatus ?? null,
      toStatus: input.toStatus ?? null,
      actorType: input.actor.type,
      actorUserId: input.actor.type === 'USER' ? input.actor.userId : null,
      note: input.note ?? null,
      payloadJson: (input.payload ?? {}) as Prisma.InputJsonValue,
      requestId: input.requestId ?? null,
      occurredAt: input.occurredAt,
    },
  });
}

export async function writeExceptionOutbox(
  tx: Tx,
  input: {
    workspaceId: string;
    exceptionId: string;
    eventType: string;
    payload: Record<string, EvidenceValue>;
    requestId?: string | null;
  },
): Promise<void> {
  await tx.outboxEvent.create({
    data: {
      workspaceId: input.workspaceId,
      aggregateType: 'exception',
      aggregateId: input.exceptionId,
      eventType: input.eventType,
      payloadJson: input.payload,
      requestId: input.requestId ?? null,
    },
  });
}

async function allocateExceptionNumber(tx: Tx, workspaceId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ last_value: number }[]>`
    INSERT INTO "exception_number_counters" ("workspace_id", "last_value")
    VALUES (${workspaceId}::uuid, 1001)
    ON CONFLICT ("workspace_id") DO UPDATE
      SET "last_value" = "exception_number_counters"."last_value" + 1
    RETURNING "last_value"`;
  const value = rows[0]?.last_value;
  if (value === undefined) throw new Error('exception number allocation returned no row');
  return Number(value);
}

export interface OpenInput {
  workspaceId: string;
  type: ExceptionType;
  /** Required for MANUAL; rule types use the catalogue. */
  category?: ExceptionCategory;
  severity?: ExceptionSeverity;
  incidentKey: string;
  title: string;
  evidence: Record<string, EvidenceValue>;
  orderId: string | null;
  shipmentId: string | null;
  carrierAccountId: string | null;
  /** M4: set for return-category rules (RETURN_OVERDUE). */
  returnId?: string | null;
  linkedFromExceptionId?: string | null;
  actor: ActionActor;
  note?: string | null;
  requestId?: string | null;
  ipHash?: string;
  now: Date;
}

/**
 * E1: opens an exception unless one is already active for the incident key. Returns the id, and
 * whether it was created (false = an active one already existed, which is the dedup guarantee).
 */
export async function openExceptionInTx(
  tx: Tx,
  input: OpenInput,
): Promise<{ id: string; created: boolean }> {
  const existing = await tx.exception.findFirst({
    where: {
      workspaceId: input.workspaceId,
      incidentKey: input.incidentKey,
      status: { notIn: ['RESOLVED', 'CLOSED'] },
    },
    select: { id: true },
  });
  if (existing) return { id: existing.id, created: false };
  const rule = EXCEPTION_TYPE_RULES[input.type];
  const category = rule.category ?? input.category;
  const severity = input.severity ?? rule.severity;
  if (!category || !severity)
    throw new Error(`exception ${input.type} needs category and severity`);
  const sla = await loadWorkspaceSla(tx, input.workspaceId);
  const slaDueAt = addBusinessMinutes(input.now, sla.slaHours[severity] * 60, sla.calendar);
  const number = await allocateExceptionNumber(tx, input.workspaceId);
  const id = uuidv7(input.now.getTime());
  const createdBy = input.actor.type === 'USER' ? input.actor.userId : null;
  const inserted = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO "exceptions" (
      "id", "workspace_id", "exception_number", "type", "category", "severity", "status",
      "incident_key", "title", "evidence_json", "order_id", "shipment_id", "carrier_account_id",
      "linked_from_exception_id", "return_id", "sla_due_at", "created_by_user_id", "created_at",
      "updated_at")
    VALUES (
      ${id}::uuid, ${input.workspaceId}::uuid, ${number}, ${input.type},
      ${category}::"exception_category", ${severity}::"exception_severity", 'OPEN',
      ${input.incidentKey}, ${input.title}, ${JSON.stringify(input.evidence)}::jsonb,
      ${input.orderId}::uuid, ${input.shipmentId}::uuid, ${input.carrierAccountId}::uuid,
      ${input.linkedFromExceptionId ?? null}::uuid, ${input.returnId ?? null}::uuid,
      ${slaDueAt}::timestamptz, ${createdBy}::uuid,
      ${input.now}::timestamptz, ${input.now}::timestamptz)
    ON CONFLICT ("workspace_id", "incident_key") WHERE "status" NOT IN ('RESOLVED', 'CLOSED')
    DO NOTHING
    RETURNING "id"`;
  if (inserted.length === 0) {
    const winner = await tx.exception.findFirst({
      where: {
        workspaceId: input.workspaceId,
        incidentKey: input.incidentKey,
        status: { notIn: ['RESOLVED', 'CLOSED'] },
      },
      select: { id: true },
    });
    if (!winner) throw new Error('exception insert conflicted but no active row was found');
    return { id: winner.id, created: false };
  }
  await appendAction(tx, {
    workspaceId: input.workspaceId,
    exceptionId: id,
    action: 'OPENED',
    toStatus: 'OPEN',
    actor: input.actor,
    note: input.note ?? null,
    payload: { type: input.type, severity, slaDueAt: slaDueAt.toISOString() },
    requestId: input.requestId ?? null,
    occurredAt: input.now,
  });
  if (input.linkedFromExceptionId) {
    await appendAction(tx, {
      workspaceId: input.workspaceId,
      exceptionId: id,
      action: 'LINKED',
      actor: input.actor,
      payload: { linkedFromExceptionId: input.linkedFromExceptionId },
      requestId: input.requestId ?? null,
      occurredAt: input.now,
    });
  }
  await writeExceptionOutbox(tx, {
    workspaceId: input.workspaceId,
    exceptionId: id,
    eventType: 'exception.opened',
    payload: { type: input.type, severity, slaDueAt: slaDueAt.toISOString(), assignee: null },
    requestId: input.requestId ?? null,
  });
  const auditActor: AuditActor =
    input.actor.type === 'USER' && input.actor.userId
      ? { type: 'USER', userId: input.actor.userId }
      : { type: 'SYSTEM' };
  await recordAudit(tx, {
    workspaceId: input.workspaceId,
    actor: auditActor,
    action: 'exception.opened',
    target: { type: 'exception', id },
    ...(input.requestId ? { requestId: input.requestId } : {}),
    ...(input.ipHash ? { ipHash: input.ipHash } : {}),
    summary: { exceptionNumber: number, type: input.type, severity },
  });
  return { id, created: true };
}

/**
 * E8 by the system: resolves the active exception for the key with `AUTO_CLEARED`, when the rule
 * type is auto-resolvable. The caller has re-checked that the trigger condition no longer holds.
 */
export async function autoResolveInTx(
  tx: Tx,
  input: { workspaceId: string; incidentKey: string; note: string; now: Date },
): Promise<boolean> {
  const active = await tx.exception.findFirst({
    where: {
      workspaceId: input.workspaceId,
      incidentKey: input.incidentKey,
      status: { notIn: ['RESOLVED', 'CLOSED'] },
    },
    select: { id: true },
  });
  if (!active) return false;
  const row = await lockException(tx, input.workspaceId, active.id);
  if (!row || row.status === 'RESOLVED' || row.status === 'CLOSED') return false;
  if (!EXCEPTION_TYPE_RULES[row.type].autoResolvable) return false;
  await stampBreachIfDue(tx, row, input.now);
  await tx.exception.update({
    where: { id: row.id },
    data: {
      status: 'RESOLVED',
      resolutionCode: 'AUTO_CLEARED',
      resolvedAt: input.now,
      snoozedUntil: null,
      snoozeReason: null,
      version: { increment: 1 },
      updatedAt: input.now,
    },
  });
  await appendAction(tx, {
    workspaceId: input.workspaceId,
    exceptionId: row.id,
    action: 'RESOLVED',
    fromStatus: row.status,
    toStatus: 'RESOLVED',
    actor: { type: 'SYSTEM', userId: null },
    note: input.note,
    payload: { resolutionCode: 'AUTO_CLEARED' },
    occurredAt: input.now,
  });
  await writeExceptionOutbox(tx, {
    workspaceId: input.workspaceId,
    exceptionId: row.id,
    eventType: 'exception.resolved',
    payload: { type: row.type, resolutionCode: 'AUTO_CLEARED', from: row.status },
  });
  await recordAudit(tx, {
    workspaceId: input.workspaceId,
    actor: { type: 'SYSTEM' },
    action: 'exception.auto_resolved',
    target: { type: 'exception', id: row.id },
    summary: { exceptionNumber: row.exception_number, type: row.type },
  });
  return true;
}

/** FR-027: stamps `breached_at` once, never clears it (the DB trigger enforces the latter). */
export async function stampBreachIfDue(tx: Tx, row: LockedException, now: Date): Promise<boolean> {
  if (row.breached_at !== null) return false;
  if (row.status === 'RESOLVED' || row.status === 'CLOSED') return false;
  if (now.getTime() <= row.sla_due_at.getTime()) return false;
  await tx.exception.update({
    where: { id: row.id },
    // The version is not bumped: a breach changes how the row is shown, not what a user decided,
    // so a command prepared before the sweep still applies.
    data: { breachedAt: row.sla_due_at },
  });
  row.breached_at = row.sla_due_at;
  await appendAction(tx, {
    workspaceId: row.workspace_id,
    exceptionId: row.id,
    action: 'BREACHED',
    actor: { type: 'SYSTEM', userId: null },
    payload: { slaDueAt: row.sla_due_at.toISOString() },
    occurredAt: now,
  });
  return true;
}

/**
 * BS-15: active exceptions assigned to a member who left, or whose new role cannot hold the
 * category, go back to the unassigned queue (→ OPEN) with a SYSTEM action. `mayHold` decides per
 * category; it is evaluated against the membership as it is now (the caller re-reads it).
 */
export async function unassignMemberExceptionsInTx(
  tx: Tx,
  input: {
    workspaceId: string;
    userId: string;
    mayHold: (category: ExceptionCategory) => boolean;
    note: string;
    now: Date;
  },
): Promise<number> {
  const rows = await tx.exception.findMany({
    where: {
      workspaceId: input.workspaceId,
      assigneeUserId: input.userId,
      status: { in: ['ASSIGNED', 'IN_PROGRESS', 'WAITING_EXTERNAL'] },
    },
    select: { id: true, category: true },
  });
  let count = 0;
  for (const { id, category } of rows) {
    if (input.mayHold(category)) continue;
    const row = await lockException(tx, input.workspaceId, id);
    if (!row || row.assignee_user_id !== input.userId) continue;
    if (row.status === 'OPEN' || row.status === 'RESOLVED' || row.status === 'CLOSED') continue;
    await tx.exception.update({
      where: { id },
      data: {
        status: 'OPEN',
        assigneeUserId: null,
        followUpAt: null,
        version: { increment: 1 },
        updatedAt: input.now,
      },
    });
    await appendAction(tx, {
      workspaceId: input.workspaceId,
      exceptionId: id,
      action: 'UNASSIGNED',
      fromStatus: row.status,
      toStatus: 'OPEN',
      actor: { type: 'SYSTEM', userId: null },
      note: input.note,
      payload: { previousAssigneeUserId: input.userId },
      occurredAt: input.now,
    });
    await writeExceptionOutbox(tx, {
      workspaceId: input.workspaceId,
      exceptionId: id,
      eventType: 'exception.unassigned',
      payload: { type: row.type, from: row.status, to: 'OPEN', system: true },
    });
    count += 1;
  }
  return count;
}
