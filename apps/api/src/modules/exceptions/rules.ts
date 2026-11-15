import type { ExceptionType } from '@orderbridge/contracts';
import type { Db, Tx } from '../../infra/db.js';
import { COD_RULE_EVENT_TYPES, handleCodRuleEvent } from './cod-rules.js';
import { loadWorkspaceSla } from './calendar.js';
import { assignableRoles } from './lifecycle.js';
import { addBusinessDays } from './sla.js';
import {
  appendAction,
  autoResolveInTx,
  lockException,
  openExceptionInTx,
  stampBreachIfDue,
  unassignMemberExceptionsInTx,
  writeExceptionOutbox,
  type EvidenceValue,
} from './store.js';

/**
 * Exception rules (FR-022, docs/02 §6.3 catalogue). They run as an asynchronous outbox consumer
 * (DR-039): each event is handled once per consumer (processed_events) in its own transaction,
 * and every rule re-reads the current state before acting, so late or reordered delivery cannot
 * open an exception for a condition that no longer holds.
 */

export const RULES_CONSUMER = 'exceptions.rules';

/** An outbox row as the dispatcher hands it over. */
export interface OutboxMessage {
  id: string;
  workspaceId: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: Record<string, unknown>;
  createdAt: Date;
}

/** Event types this consumer subscribes to. */
export const RULE_EVENT_TYPES: readonly string[] = [
  'return.in_transit',
  'return.received',
  'return.cancelled',
  'return.rejected',
  'shipment.status_changed',
  'shipment.event_applied',
  'shipment.event_not_applied',
  'status_mapping.reevaluated',
  'order.cancel_requested',
  'order.cancelled',
  'order.cancel_withdrawn',
  'member.removed',
  'member.role_changed',
  'order.storefront_conflict',
  'integration.unmapped_status',
  'integration.sync_failed',
  ...COD_RULE_EVENT_TYPES,
];

const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);

interface ShipmentFacts {
  id: string;
  orderId: string;
  orderNumber: string;
  carrierAccountId: string;
  trackingNumber: string;
  status: string;
}

async function shipmentFacts(
  tx: Tx,
  workspaceId: string,
  id: string,
): Promise<ShipmentFacts | null> {
  const row = await tx.shipment.findFirst({
    where: { id, workspaceId },
    select: {
      id: true,
      orderId: true,
      carrierAccountId: true,
      trackingNumber: true,
      status: true,
      order: { select: { orderNumber: true } },
    },
  });
  if (!row) return null;
  return {
    id: row.id,
    orderId: row.orderId,
    orderNumber: String(row.order.orderNumber),
    carrierAccountId: row.carrierAccountId,
    trackingNumber: row.trackingNumber,
    status: row.status,
  };
}

async function openForShipment(
  tx: Tx,
  event: OutboxMessage,
  shipment: ShipmentFacts,
  type: ExceptionType,
  incidentKey: string,
  title: string,
  evidence: Record<string, EvidenceValue>,
  now: Date,
): Promise<void> {
  await openExceptionInTx(tx, {
    workspaceId: event.workspaceId,
    type,
    incidentKey,
    title,
    evidence: {
      trackingNumber: shipment.trackingNumber,
      orderNumber: shipment.orderNumber,
      sourceEventId: event.id,
      ...evidence,
    },
    orderId: shipment.orderId,
    shipmentId: shipment.id,
    carrierAccountId: shipment.carrierAccountId,
    actor: { type: 'SYSTEM', userId: null },
    now,
  });
}

/** Unmapped events of a code that no re-evaluation has handled yet. */
async function remainingUnmapped(
  tx: Tx,
  workspaceId: string,
  carrierAccountId: string,
  code: string,
): Promise<number> {
  const rows = await tx.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS "n" FROM "shipment_events" e
     WHERE e."workspace_id" = ${workspaceId}::uuid
       AND e."carrier_account_id" = ${carrierAccountId}::uuid
       AND e."normalized_status" = 'UNKNOWN'
       AND upper(btrim(e."raw_status")) = ${code}
       AND NOT EXISTS (SELECT 1 FROM "shipment_events" r
                        WHERE r."workspace_id" = e."workspace_id" AND r."reevaluates_event_id" = e."id")`;
  return Number(rows[0]?.n ?? 0);
}

async function onShipmentEvent(tx: Tx, event: OutboxMessage, now: Date): Promise<void> {
  const shipment = await shipmentFacts(tx, event.workspaceId, event.aggregateId);
  if (!shipment) return;
  const p = event.payload;
  const from = str(p.from);
  const to = str(p.to);
  const eventId = str(p.eventId) ?? event.id;
  const keyBase = `shipment:${shipment.id}`;

  if (event.eventType === 'shipment.event_not_applied') {
    const reason = str(p.reason);
    if (reason === 'UNMAPPED') {
      const code = (str(p.rawStatus) ?? '').trim().toUpperCase();
      // Re-check: a re-evaluation may already have handled this event.
      if (
        code &&
        (await remainingUnmapped(tx, event.workspaceId, shipment.carrierAccountId, code)) > 0
      ) {
        await openExceptionInTx(tx, {
          workspaceId: event.workspaceId,
          type: 'UNMAPPED_STATUS',
          incidentKey: `carrier:${shipment.carrierAccountId}:code:${code}`,
          title: `Carrier status "${code}" has no mapping`,
          evidence: {
            rawStatus: code,
            firstTrackingNumber: shipment.trackingNumber,
            sourceEventId: event.id,
          },
          orderId: null,
          shipmentId: null,
          carrierAccountId: shipment.carrierAccountId,
          actor: { type: 'SYSTEM', userId: null },
          now,
        });
      }
    }
    if (p.orderingConflict === true) {
      await openForShipment(
        tx,
        event,
        shipment,
        'ORDERING_CONFLICT',
        `${keyBase}:ordering:${eventId}`,
        `Conflicting carrier events for ${shipment.trackingNumber}`,
        {
          currentStatus: shipment.status,
          eventStatus: str(p.normalizedStatus),
          reason,
          eventId,
        },
        now,
      );
    }
    return;
  }

  // Any applied event is progress: a stuck exception clears (auto-resolvable).
  await autoResolveInTx(tx, {
    workspaceId: event.workspaceId,
    incidentKey: `${keyBase}:stuck`,
    note: 'A new carrier event arrived.',
    now,
  });
  if (event.eventType !== 'shipment.status_changed' || !to) return;

  if (to === 'DELIVERY_FAILED' && shipment.status === 'DELIVERY_FAILED') {
    await openForShipment(
      tx,
      event,
      shipment,
      'DELIVERY_FAILED',
      `${keyBase}:delivery_failed`,
      `Delivery failed for ${shipment.trackingNumber}`,
      { status: to },
      now,
    );
  }
  if (to === 'DELIVERED') {
    await autoResolveInTx(tx, {
      workspaceId: event.workspaceId,
      incidentKey: `${keyBase}:delivery_failed`,
      note: 'The shipment was delivered.',
      now,
    });
  }
  if (
    to === 'RETURN_INITIATED' &&
    ['RETURN_INITIATED', 'RETURN_IN_TRANSIT', 'RETURNED'].includes(shipment.status)
  ) {
    await openForShipment(
      tx,
      event,
      shipment,
      'RETURN_TO_ORIGIN',
      `${keyBase}:rto`,
      `Return to origin started for ${shipment.trackingNumber}`,
      { from },
      now,
    );
    if (from === 'DELIVERED') {
      await openForShipment(
        tx,
        event,
        shipment,
        'DELIVERY_REVERSED',
        `${keyBase}:reversed`,
        `Delivery reversed for ${shipment.trackingNumber}`,
        { from },
        now,
      );
    }
  }
  if (to === 'LOST' && shipment.status === 'LOST') {
    await openForShipment(
      tx,
      event,
      shipment,
      'LOST_PARCEL',
      `${keyBase}:lost`,
      `Parcel ${shipment.trackingNumber} is lost`,
      { declaredByMerchant: p.declaredByMerchant === true },
      now,
    );
  }
  if (from === 'LOST' && (to === 'DELIVERED' || to === 'RETURNED')) {
    // S6: a lost parcel reappeared. The status is applied; a person reviews what it means.
    await openForShipment(
      tx,
      event,
      shipment,
      'ORDERING_CONFLICT',
      `${keyBase}:ordering:${eventId}`,
      `Lost parcel ${shipment.trackingNumber} reported ${to.toLowerCase()}`,
      { from, to, eventId },
      now,
    );
  }
}

/** What each storefront conflict means to the person who resolves it (docs/02 §6.1). */
const STOREFRONT_CONFLICT_TITLES: Record<string, string> = {
  COMMERCIAL_EDIT: 'The storefront changed items or amounts after ingestion',
  CANCEL_BLOCKED: 'The storefront cancelled an order that cannot be cancelled automatically',
  STATUS_REGRESSED: 'The storefront moved the order back to an unpaid status',
  SAME_MODIFIED_TIME: 'Two storefront versions share one modification time',
};

/** M6 (DR-016, docs/02 §6.1): one open STOREFRONT_CONFLICT per order and reason. */
async function onStorefrontConflict(tx: Tx, event: OutboxMessage, now: Date): Promise<void> {
  const reason = str(event.payload.reason);
  const title = reason ? STOREFRONT_CONFLICT_TITLES[reason] : undefined;
  if (!reason || !title) return;
  const order = await tx.order.findFirst({
    where: { id: event.aggregateId, workspaceId: event.workspaceId },
    select: { id: true, orderNumber: true, status: true },
  });
  if (!order) return;
  const fields = Array.isArray(event.payload.fields)
    ? event.payload.fields.filter((f): f is string => typeof f === 'string').join(', ')
    : '';
  await openExceptionInTx(tx, {
    workspaceId: event.workspaceId,
    type: 'STOREFRONT_CONFLICT',
    incidentKey: `order:${order.id}:storefront:${reason}`,
    title: `${title} (order ${order.orderNumber})`,
    evidence: {
      orderNumber: order.orderNumber,
      reason,
      orderStatus: order.status,
      sourceStatus: str(event.payload.sourceStatus),
      sourceModifiedAt: str(event.payload.sourceModifiedAt),
      revisionNo: typeof event.payload.revisionNo === 'number' ? event.payload.revisionNo : null,
      fields: fields || null,
      inboxId: str(event.payload.inboxId),
      sourceEventId: event.id,
    },
    orderId: order.id,
    shipmentId: null,
    carrierAccountId: null,
    actor: { type: 'SYSTEM', userId: null },
    now,
  });
}

/** D-1: a storefront status outside DR-016; one open exception per integration and status. */
async function onUnmappedStorefrontStatus(tx: Tx, event: OutboxMessage, now: Date): Promise<void> {
  const status = str(event.payload.sourceStatus);
  if (!status || !/^[a-z0-9_-]{1,40}$/.test(status)) return;
  const orderId = str(event.payload.orderId);
  const order = orderId
    ? await tx.order.findFirst({
        where: { id: orderId, workspaceId: event.workspaceId },
        select: { id: true },
      })
    : null;
  await openExceptionInTx(tx, {
    workspaceId: event.workspaceId,
    type: 'UNMAPPED_STATUS',
    incidentKey: `integration:${event.aggregateId}:status:${status}`,
    title: `Storefront status "${status}" has no mapping`,
    evidence: {
      sourceStatus: status,
      externalOrderId: str(event.payload.externalId),
      ingested: order !== null,
      inboxId: str(event.payload.inboxId),
      sourceEventId: event.id,
    },
    orderId: order?.id ?? null,
    shipmentId: null,
    carrierAccountId: null,
    actor: { type: 'SYSTEM', userId: null },
    now,
  });
}

/**
 * FR-047 / FR-049: a sync that keeps failing, or cannot work without a person, is visible.
 * Not auto-resolvable (docs/02 §6.3): a person confirms the store is healthy again.
 */
async function onSyncFailed(tx: Tx, event: OutboxMessage, now: Date): Promise<void> {
  const incidentKey = `integration:${event.aggregateId}:sync`;
  // Re-check: the connection may have recovered (or been disabled) since the event was written.
  const integration = await tx.integration.findFirst({
    where: { id: event.aggregateId, workspaceId: event.workspaceId },
    select: { name: true, status: true, consecutiveFailures: true },
  });
  if (!integration || integration.status === 'DISABLED' || integration.consecutiveFailures === 0) {
    return;
  }
  await openExceptionInTx(tx, {
    workspaceId: event.workspaceId,
    type: 'SYNC_FAILURE',
    incidentKey,
    title:
      integration.status === 'CREDENTIAL_ERROR'
        ? `The store refused the REST API keys of "${integration.name}"`.slice(0, 200)
        : `Store sync for "${integration.name}" is failing`.slice(0, 200),
    evidence: {
      kind: str(event.payload.kind),
      message: str(event.payload.message),
      consecutiveFailures: integration.consecutiveFailures,
      connectionStatus: integration.status,
      sourceEventId: event.id,
    },
    orderId: null,
    shipmentId: null,
    carrierAccountId: null,
    actor: { type: 'SYSTEM', userId: null },
    now,
  });
}

async function onOrderEvent(tx: Tx, event: OutboxMessage, now: Date): Promise<void> {
  if (event.eventType === 'order.storefront_conflict') return onStorefrontConflict(tx, event, now);
  const key = `order:${event.aggregateId}:cancel_after_handover`;
  if (event.eventType === 'order.cancel_requested') {
    const order = await tx.order.findFirst({
      where: { id: event.aggregateId, workspaceId: event.workspaceId },
      select: { id: true, orderNumber: true, status: true },
    });
    // Re-check: the request may already be decided.
    if (!order || order.status !== 'CANCEL_REQUESTED') return;
    await openExceptionInTx(tx, {
      workspaceId: event.workspaceId,
      type: 'CANCEL_AFTER_HANDOVER',
      incidentKey: key,
      title: `Cancellation requested after handover for order ${order.orderNumber}`,
      evidence: {
        orderNumber: order.orderNumber,
        reason: str(event.payload.reason),
        sourceEventId: event.id,
      },
      orderId: order.id,
      shipmentId: null,
      carrierAccountId: null,
      actor: { type: 'SYSTEM', userId: null },
      now,
    });
    return;
  }
  // O10 / O11: the cancellation request was decided.
  if (str(event.payload.from) !== 'CANCEL_REQUESTED') return;
  await autoResolveInTx(tx, {
    workspaceId: event.workspaceId,
    incidentKey: key,
    note:
      event.eventType === 'order.cancelled'
        ? 'The cancellation was approved.'
        : 'The cancellation request was withdrawn.',
    now,
  });
}

async function onReevaluated(tx: Tx, event: OutboxMessage, now: Date): Promise<void> {
  const carrierAccountId = str(event.payload.carrierAccountId);
  const codes = Array.isArray(event.payload.codes) ? event.payload.codes : [];
  if (!carrierAccountId) return;
  for (const raw of codes) {
    const code = str(raw);
    if (!code) continue;
    if ((await remainingUnmapped(tx, event.workspaceId, carrierAccountId, code)) > 0) continue;
    await autoResolveInTx(tx, {
      workspaceId: event.workspaceId,
      incidentKey: `carrier:${carrierAccountId}:code:${code}`,
      note: 'The status is now mapped and its events were re-evaluated.',
      now,
    });
  }
}

/** BS-15: re-reads the membership now; exceptions it can no longer hold return to the queue. */
async function onMemberEvent(tx: Tx, event: OutboxMessage, now: Date): Promise<void> {
  const userId = str(event.payload.userId);
  if (!userId) return;
  const member = await tx.membership.findFirst({
    where: { workspaceId: event.workspaceId, userId },
    select: { role: true, status: true },
  });
  const active = member?.status === 'ACTIVE';
  await unassignMemberExceptionsInTx(tx, {
    workspaceId: event.workspaceId,
    userId,
    mayHold: (category) => active && !!member && assignableRoles(category).includes(member.role),
    note: active
      ? "The assignee's new role cannot work on this exception."
      : 'The assignee left the workspace.',
    now,
  });
}

/** Handles one outbox event inside the dispatcher's transaction. */
/** RETURN_OVERDUE clears once the return moves on, or is cancelled or rejected (docs/02 §6.3.1). */
async function onReturnEvent(tx: Tx, event: OutboxMessage, now: Date): Promise<void> {
  const row = await tx.return.findFirst({
    where: { id: event.aggregateId, workspaceId: event.workspaceId },
    select: { status: true },
  });
  // Re-check: still APPROVED (for example after a reopen) keeps the issue open.
  if (!row || row.status === 'APPROVED') return;
  await autoResolveInTx(tx, {
    workspaceId: event.workspaceId,
    incidentKey: `return:${event.aggregateId}:overdue`,
    note: 'The return moved on.',
    now,
  });
}

export async function handleRuleEvent(tx: Tx, event: OutboxMessage, now: Date): Promise<void> {
  if (event.aggregateType === 'membership') return onMemberEvent(tx, event, now);
  if (event.aggregateType === 'return') return onReturnEvent(tx, event, now);
  if (event.aggregateType === 'shipment') return onShipmentEvent(tx, event, now);
  if (event.aggregateType === 'order') return onOrderEvent(tx, event, now);
  if (event.eventType === 'integration.sync_failed') return onSyncFailed(tx, event, now);
  if (event.eventType === 'integration.unmapped_status') {
    return onUnmappedStorefrontStatus(tx, event, now);
  }
  if (event.aggregateType === 'cod_statement' || event.aggregateType === 'cod_adjustment') {
    return handleCodRuleEvent(tx, event, now);
  }
  if (event.eventType === 'status_mapping.reevaluated') return onReevaluated(tx, event, now);
}

// -------------------------------------------------------------------------------------------------
// Scheduled sweeps (worker). Each works in small batches, one transaction per row, and is safe to
// run concurrently in two workers (row locks, re-checks).
// -------------------------------------------------------------------------------------------------

const SWEEP_BATCH = 200;

/** FR-027: stamps `breached_at` on active exceptions past their due time. */
export async function sweepBreaches(db: Db, now: Date): Promise<number> {
  const due = await db.exception.findMany({
    where: {
      breachedAt: null,
      status: { notIn: ['RESOLVED', 'CLOSED'] },
      slaDueAt: { lt: now },
    },
    select: { id: true, workspaceId: true },
    orderBy: { slaDueAt: 'asc' },
    take: SWEEP_BATCH,
  });
  let stamped = 0;
  for (const row of due) {
    await db.$transaction(async (tx) => {
      const locked = await lockException(tx, row.workspaceId, row.id);
      if (locked && (await stampBreachIfDue(tx, locked, now))) {
        stamped += 1;
        await writeExceptionOutbox(tx, {
          workspaceId: row.workspaceId,
          exceptionId: row.id,
          eventType: 'exception.breached',
          payload: { type: locked.type, slaDueAt: locked.sla_due_at.toISOString() },
        });
      }
    });
  }
  return stamped;
}

/**
 * STUCK_IN_TRANSIT: a shipment in PICKED_UP / IN_TRANSIT with no progress for the workspace's
 * configured business days (default 3).
 */
export async function sweepStuck(db: Db, now: Date): Promise<number> {
  const candidates = await db.shipment.findMany({
    where: { status: { in: ['PICKED_UP', 'IN_TRANSIT'] }, lastProgressAt: { lt: now } },
    select: { id: true, workspaceId: true, lastProgressAt: true },
    orderBy: { lastProgressAt: 'asc' },
    take: SWEEP_BATCH * 5,
  });
  const slaCache = new Map<string, Awaited<ReturnType<typeof loadWorkspaceSla>>>();
  let opened = 0;
  for (const candidate of candidates) {
    let sla = slaCache.get(candidate.workspaceId);
    if (!sla) {
      sla = await loadWorkspaceSla(db, candidate.workspaceId);
      slaCache.set(candidate.workspaceId, sla);
    }
    const stuckAt = addBusinessDays(
      candidate.lastProgressAt,
      sla.stuckAfterBusinessDays,
      sla.calendar,
    );
    if (stuckAt.getTime() > now.getTime()) continue;
    await db.$transaction(async (tx) => {
      const shipment = await shipmentFacts(tx, candidate.workspaceId, candidate.id);
      if (!shipment || !['PICKED_UP', 'IN_TRANSIT'].includes(shipment.status)) return;
      const result = await openExceptionInTx(tx, {
        workspaceId: candidate.workspaceId,
        type: 'STUCK_IN_TRANSIT',
        incidentKey: `shipment:${shipment.id}:stuck`,
        title: `No carrier progress for ${shipment.trackingNumber}`,
        evidence: {
          trackingNumber: shipment.trackingNumber,
          orderNumber: shipment.orderNumber,
          status: shipment.status,
          lastProgressAt: candidate.lastProgressAt.toISOString(),
          businessDays: sla!.stuckAfterBusinessDays,
        },
        orderId: shipment.orderId,
        shipmentId: shipment.id,
        carrierAccountId: shipment.carrierAccountId,
        actor: { type: 'SYSTEM', userId: null },
        now,
      });
      if (result.created) opened += 1;
    });
  }
  return opened;
}

/** Days an APPROVED return may wait for transit or receipt before RETURN_OVERDUE (docs/02 §6.3.1). */
export const RETURN_OVERDUE_DAYS = 10;

/** RETURN_OVERDUE: approved returns with no transit or receipt for 10 days. */
export async function sweepReturnOverdue(db: Db, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - RETURN_OVERDUE_DAYS * 86_400_000);
  const candidates = await db.return.findMany({
    where: { status: 'APPROVED', approvedAt: { lte: cutoff } },
    select: { id: true, workspaceId: true },
    orderBy: { approvedAt: 'asc' },
    take: SWEEP_BATCH,
  });
  let opened = 0;
  for (const candidate of candidates) {
    await db.$transaction(async (tx) => {
      // Re-check under the row lock: the return may have moved on since the scan.
      await tx.$queryRaw`
        SELECT "id" FROM "returns"
         WHERE "workspace_id" = ${candidate.workspaceId}::uuid AND "id" = ${candidate.id}::uuid
           FOR UPDATE`;
      const row = await tx.return.findFirst({
        where: { id: candidate.id, workspaceId: candidate.workspaceId },
        select: {
          id: true,
          status: true,
          approvedAt: true,
          returnNumber: true,
          orderId: true,
          order: { select: { orderNumber: true } },
        },
      });
      if (!row || row.status !== 'APPROVED' || !row.approvedAt || row.approvedAt > cutoff) return;
      const result = await openExceptionInTx(tx, {
        workspaceId: candidate.workspaceId,
        type: 'RETURN_OVERDUE',
        incidentKey: `return:${row.id}:overdue`,
        title: `Return RT-${row.returnNumber} approved ${RETURN_OVERDUE_DAYS}+ days ago, not received`,
        evidence: {
          returnNumber: row.returnNumber,
          orderNumber: row.order.orderNumber,
          approvedAt: row.approvedAt.toISOString(),
          days: RETURN_OVERDUE_DAYS,
        },
        orderId: row.orderId,
        shipmentId: null,
        carrierAccountId: null,
        returnId: row.id,
        actor: { type: 'SYSTEM', userId: null },
        now,
      });
      if (result.created) opened += 1;
    });
  }
  return opened;
}

/** E6 by the system: WAITING_EXTERNAL → IN_PROGRESS when the follow-up time arrives. */
export async function sweepFollowUps(db: Db, now: Date): Promise<number> {
  const due = await db.exception.findMany({
    where: { status: 'WAITING_EXTERNAL', followUpAt: { lte: now } },
    select: { id: true, workspaceId: true },
    take: SWEEP_BATCH,
  });
  let resumed = 0;
  for (const row of due) {
    await db.$transaction(async (tx) => {
      const locked = await lockException(tx, row.workspaceId, row.id);
      if (!locked || locked.status !== 'WAITING_EXTERNAL') return;
      const current = await tx.exception.findUnique({
        where: { id: row.id },
        select: { followUpAt: true },
      });
      if (!current?.followUpAt || current.followUpAt.getTime() > now.getTime()) return;
      await stampBreachIfDue(tx, locked, now);
      await tx.exception.update({
        where: { id: row.id },
        data: {
          status: 'IN_PROGRESS',
          followUpAt: null,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await appendAction(tx, {
        workspaceId: row.workspaceId,
        exceptionId: row.id,
        action: 'RESUMED',
        fromStatus: 'WAITING_EXTERNAL',
        toStatus: 'IN_PROGRESS',
        actor: { type: 'SYSTEM', userId: null },
        note: 'Follow-up time reached.',
        occurredAt: now,
      });
      await writeExceptionOutbox(tx, {
        workspaceId: row.workspaceId,
        exceptionId: row.id,
        eventType: 'exception.resumed',
        payload: { type: locked.type, from: 'WAITING_EXTERNAL', to: 'IN_PROGRESS', system: true },
      });
      resumed += 1;
    });
  }
  return resumed;
}

/** E9 by the system: RESOLVED → CLOSED 72 hours after resolution. */
export const AUTO_CLOSE_AFTER_MS = 72 * 3_600_000;

export async function sweepAutoClose(db: Db, now: Date): Promise<number> {
  const due = await db.exception.findMany({
    where: {
      status: 'RESOLVED',
      resolvedAt: { lte: new Date(now.getTime() - AUTO_CLOSE_AFTER_MS) },
    },
    select: { id: true, workspaceId: true },
    take: SWEEP_BATCH,
  });
  let closed = 0;
  for (const row of due) {
    await db.$transaction(async (tx) => {
      const locked = await lockException(tx, row.workspaceId, row.id);
      if (!locked || locked.status !== 'RESOLVED') return;
      await tx.exception.update({
        where: { id: row.id },
        data: { status: 'CLOSED', closedAt: now, version: { increment: 1 }, updatedAt: now },
      });
      await appendAction(tx, {
        workspaceId: row.workspaceId,
        exceptionId: row.id,
        action: 'CLOSED',
        fromStatus: 'RESOLVED',
        toStatus: 'CLOSED',
        actor: { type: 'SYSTEM', userId: null },
        note: 'Closed automatically 72 hours after resolution.',
        occurredAt: now,
      });
      await writeExceptionOutbox(tx, {
        workspaceId: row.workspaceId,
        exceptionId: row.id,
        eventType: 'exception.closed',
        payload: { type: locked.type, from: 'RESOLVED', to: 'CLOSED', system: true },
      });
      closed += 1;
    });
  }
  return closed;
}
