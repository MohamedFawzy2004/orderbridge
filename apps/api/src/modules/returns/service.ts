import { z } from 'zod';
import {
  RETURN_POLICY_DEFAULTS,
  RETURN_VIEW_STATUSES,
  RETURN_VIEWS,
  type CreateReturnRequest,
  formatMinor,
  type FieldError,
  type PermissionKey,
  type Return,
  type ReturnAction,
  type ReturnExportQuery,
  type ReturnInspectionRequest,
  type ReturnListQuery,
  type ReturnListResponse,
  type ReturnPolicy,
  type ReturnReceiptRequest,
  type ReturnResolutionRequest,
  type ReturnStatus,
  type ReturnTransitionRequest,
  type ReturnView,
  type Returnable,
  type ShipmentStatus,
  type UpdateReturnPolicyRequest,
} from '@orderbridge/contracts';
import type { AuthContext, Deps, MembershipContext } from '../../http/context.js';
import {
  assertOperationalExport,
  collectForExport,
  exportFileName,
  exportTime,
  filterNames,
} from '../../http/exports.js';
import { AppError, problems } from '../../http/problem.js';
import { toCsv } from '../../infra/csv.js';
import { hmacBase64Url, safeEqual } from '../../infra/crypto.js';
import type { Prisma } from '../../infra/db.js';
import { isDbError, isUniqueViolation, type Db, type Tx } from '../../infra/db.js';
import { recordAudit } from '../audit/index.js';
import { maskedCustomer } from '../customers/index.js';
import { confirmActorInTx, type InTx, type Meta } from '../workspaces/index.js';
import {
  allowedReturnActions,
  isLinkableStatus,
  isOutsideWindow,
  itemsRefundCap,
  mayNote,
  mayOverrideDelivery,
  orderEligibility,
  reopenResolutionTarget,
  returnLegHasLeft,
  type Eligibility,
} from './state.js';

const uuid = z.uuid();
const RELEASED: ReturnStatus[] = ['REJECTED', 'CANCELLED'];
const LINKABLE_STATUSES: ShipmentStatus[] = [
  'CREATED',
  'READY_FOR_PICKUP',
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERY_FAILED',
  'RETURN_INITIATED',
  'RETURN_IN_TRANSIT',
];

/** Which permission each command needs (docs/02 §5); the service checks it under the row lock. */
const ACTION_PERMISSION: Record<ReturnAction, PermissionKey> = {
  APPROVE: 'return.review',
  REJECT: 'return.review',
  CANCEL: 'return.cancel',
  REOPEN: 'return.review',
  LINK_SHIPMENT: 'return.receive_inspect',
  RECEIVE: 'return.receive_inspect',
  INSPECT: 'return.receive_inspect',
  RECORD_RESOLUTION: 'return.resolution.record',
  CLOSE: 'return.review',
  REOPEN_RESOLUTION: 'return.review',
  ADD_NOTE: 'note.create',
};

const DETAIL_INCLUDE = {
  order: {
    select: {
      id: true,
      orderNumber: true,
      status: true,
      paymentMethod: true,
      discountMinor: true,
      shippingChargedToCustomerMinor: true,
      currency: true,
      customer: true,
      items: { orderBy: { lineNo: 'asc' } },
    },
  },
  returnShipment: {
    select: {
      id: true,
      trackingNumber: true,
      status: true,
      carrierAccount: { select: { displayName: true } },
    },
  },
  items: true,
  resolutions: { orderBy: { revisionNo: 'desc' } },
  events: { orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.ReturnInclude;
type DetailRow = Prisma.ReturnGetPayload<{ include: typeof DETAIL_INCLUDE }>;
type ReturnRow = Prisma.ReturnGetPayload<object>;

interface PolicyValues {
  windowDays: number;
  requireInspection: boolean;
  isDefault: boolean;
  version: number;
  updatedAt: Date | null;
}

interface ListCursor {
  c: string;
  i: string;
  f: string;
}

type Summary = Record<string, string | number | boolean | null>;

function fieldError(pointer: string, code: string, message: string): AppError {
  return problems.validation([{ pointer, code, message }]);
}

function capError(error: unknown): AppError | null {
  if (isDbError(error, 'RETURN_QUANTITY_CAP')) {
    return fieldError(
      '/items',
      'QUANTITY_CAP_EXCEEDED',
      'Those units are already held by another return. Reload and try again.',
    );
  }
  return null;
}

export async function loadReturnPolicy(db: Db | Tx, workspaceId: string): Promise<PolicyValues> {
  const row = await db.returnPolicy.findUnique({ where: { workspaceId } });
  if (!row) {
    return { ...RETURN_POLICY_DEFAULTS, isDefault: true, version: 0, updatedAt: null };
  }
  return {
    windowDays: row.windowDays,
    requireInspection: row.requireInspection,
    isDefault: false,
    version: row.version,
    updatedAt: row.updatedAt,
  };
}

/** DR-050: which shipments are outbound, whether the order counts as delivered, and when. */
async function deliveryFacts(
  db: Db | Tx,
  workspaceId: string,
  orderId: string,
  orderStatus: string,
): Promise<{ eligibility: Eligibility; deliveredAt: Date | null }> {
  // Sequential: `db` may be a transaction client, which must not run overlapping queries (M3 F-2).
  const shipments = await db.shipment.findMany({
    where: { workspaceId, orderId },
    select: { id: true, status: true, lastProgressAt: true },
  });
  const legs = await db.return.findMany({
    where: { workspaceId, orderId, returnShipmentId: { not: null } },
    select: { returnShipmentId: true },
  });
  const legIds = new Set(legs.map((leg) => leg.returnShipmentId));
  const outbound = shipments.filter((shipment) => !legIds.has(shipment.id));
  const eligibility = orderEligibility({
    orderStatus,
    outboundStatuses: outbound.map((shipment) => shipment.status),
  });
  if (eligibility !== 'DELIVERED') return { eligibility, deliveredAt: null };
  const delivered = outbound.filter((shipment) => shipment.status === 'DELIVERED');
  const latest = await db.shipmentEvent.aggregate({
    where: {
      workspaceId,
      shipmentId: { in: delivered.map((shipment) => shipment.id) },
      applied: true,
      toStatus: 'DELIVERED',
    },
    // The carrier's event time: an import of an old delivery does not restart the window.
    _max: { providerOccurredAt: true },
  });
  const fallback = delivered.reduce<Date | null>(
    (max, shipment) => (!max || shipment.lastProgressAt > max ? shipment.lastProgressAt : max),
    null,
  );
  return { eligibility, deliveredAt: latest._max.providerOccurredAt ?? fallback };
}

/** Units held by returns that are not rejected or cancelled, per order item. */
async function reservedByItem(
  db: Db | Tx,
  workspaceId: string,
  orderItemIds: string[],
  excludeReturnId?: string,
): Promise<Map<string, number>> {
  if (orderItemIds.length === 0) return new Map();
  const rows = await db.returnItem.groupBy({
    by: ['orderItemId'],
    where: {
      workspaceId,
      orderItemId: { in: orderItemIds },
      ...(excludeReturnId ? { returnId: { not: excludeReturnId } } : {}),
      return: { status: { notIn: RELEASED } },
    },
    _sum: { requestedQty: true },
  });
  return new Map(rows.map((row) => [row.orderItemId, row._sum.requestedQty ?? 0]));
}

async function lockOrderItems(tx: Tx, workspaceId: string, orderItemIds: string[]): Promise<void> {
  if (orderItemIds.length === 0) return;
  // Same order as the DB-04 trigger (by id), so concurrent returns queue instead of deadlocking.
  await tx.$queryRaw`
    SELECT "id" FROM "order_items"
     WHERE "workspace_id" = ${workspaceId}::uuid AND "id" = ANY(${orderItemIds}::uuid[])
     ORDER BY "id" FOR UPDATE`;
}

async function lockOrder(
  tx: Tx,
  workspaceId: string,
  orderId: string,
): Promise<{ id: string; status: string } | null> {
  const rows = await tx.$queryRaw<{ id: string; status: string }[]>`
    SELECT "id", "status"::text AS "status" FROM "orders"
     WHERE "workspace_id" = ${workspaceId}::uuid AND "id" = ${orderId}::uuid
       FOR UPDATE`;
  return rows[0] ?? null;
}

async function allocateReturnNumber(tx: Tx, workspaceId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ last_value: number }[]>`
    INSERT INTO "return_number_counters" ("workspace_id", "last_value")
    VALUES (${workspaceId}::uuid, 1001)
    ON CONFLICT ("workspace_id") DO UPDATE
      SET "last_value" = "return_number_counters"."last_value" + 1
    RETURNING "last_value"`;
  const value = rows[0]?.last_value;
  if (value === undefined) throw new Error('return number allocation returned no row');
  return Number(value);
}

async function appendEvent(
  tx: Tx,
  input: {
    workspaceId: string;
    returnId: string;
    action: string;
    fromStatus?: ReturnStatus | null;
    toStatus?: ReturnStatus | null;
    actorUserId: string | null;
    reason?: string | null;
    payload?: Record<string, string | number | boolean | null>;
    requestId?: string | null;
    occurredAt: Date;
  },
): Promise<void> {
  await tx.returnEvent.create({
    data: {
      workspaceId: input.workspaceId,
      returnId: input.returnId,
      action: input.action,
      fromStatus: input.fromStatus ?? null,
      toStatus: input.toStatus ?? null,
      actorType: input.actorUserId ? 'USER' : 'SYSTEM',
      actorUserId: input.actorUserId,
      reason: input.reason ?? null,
      payloadJson: input.payload ?? {},
      requestId: input.requestId ?? null,
      occurredAt: input.occurredAt,
    },
  });
}

export async function writeReturnOutbox(
  tx: Tx,
  input: {
    workspaceId: string;
    returnId: string;
    eventType: string;
    payload: Record<string, string | number | boolean | null>;
    requestId?: string | null;
  },
): Promise<void> {
  await tx.outboxEvent.create({
    data: {
      workspaceId: input.workspaceId,
      aggregateType: 'return',
      aggregateId: input.returnId,
      eventType: input.eventType,
      payloadJson: input.payload,
      requestId: input.requestId ?? null,
    },
  });
}

/**
 * R6 by the system: an APPROVED return whose linked shipment has left the customer moves to
 * RETURN_IN_TRANSIT. Called under the return's row lock (worker consumer or LINK_SHIPMENT).
 */
export async function markInTransitInTx(
  tx: Tx,
  input: {
    workspaceId: string;
    returnId: string;
    actorUserId: string | null;
    now: Date;
    requestId?: string | null;
  },
): Promise<boolean> {
  const row = await tx.return.findFirst({
    where: { id: input.returnId, workspaceId: input.workspaceId },
    select: { status: true, returnShipmentId: true, returnNumber: true },
  });
  if (!row || row.status !== 'APPROVED' || !row.returnShipmentId) return false;
  await tx.return.update({
    where: { id: input.returnId },
    data: { status: 'RETURN_IN_TRANSIT', version: { increment: 1 }, updatedAt: input.now },
  });
  await appendEvent(tx, {
    workspaceId: input.workspaceId,
    returnId: input.returnId,
    action: 'IN_TRANSIT',
    fromStatus: 'APPROVED',
    toStatus: 'RETURN_IN_TRANSIT',
    actorUserId: input.actorUserId,
    payload: { shipmentId: row.returnShipmentId },
    requestId: input.requestId ?? null,
    occurredAt: input.now,
  });
  await writeReturnOutbox(tx, {
    workspaceId: input.workspaceId,
    returnId: input.returnId,
    eventType: 'return.in_transit',
    payload: { returnNumber: row.returnNumber, shipmentId: row.returnShipmentId },
    requestId: input.requestId ?? null,
  });
  if (!input.actorUserId) {
    await recordAudit(tx, {
      workspaceId: input.workspaceId,
      actor: { type: 'SYSTEM' },
      action: 'return.transitioned',
      target: { type: 'return', id: input.returnId },
      summary: {
        returnNumber: row.returnNumber,
        action: 'IN_TRANSIT',
        from: 'APPROVED',
        to: 'RETURN_IN_TRANSIT',
      },
    });
  }
  return true;
}

export class ReturnService {
  constructor(private readonly deps: Deps) {}

  // ---------------------------------------------------------------------------------------------
  // Cursors (signed and bound to the filters, like the other lists)
  // ---------------------------------------------------------------------------------------------

  private sign(payload: ListCursor): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${hmacBase64Url(this.deps.config.sessionSecret, `returns-cursor:${body}`)}`;
  }

  private verify(cursor: string): ListCursor {
    const [body, signature, extra] = cursor.split('.');
    if (
      !body ||
      !signature ||
      extra !== undefined ||
      !safeEqual(signature, hmacBase64Url(this.deps.config.sessionSecret, `returns-cursor:${body}`))
    ) {
      throw problems.malformed('The cursor is not valid.');
    }
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as ListCursor;
    if (typeof parsed.c !== 'string' || !uuid.safeParse(parsed.i).success) {
      throw problems.malformed('The cursor is not valid.');
    }
    return parsed;
  }

  private async names(
    db: Db | Tx,
    ids: (string | null | undefined)[],
  ): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (unique.length === 0) return new Map();
    const users = await db.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, displayName: true },
    });
    return new Map(users.map((user) => [user.id, user.displayName]));
  }

  // ---------------------------------------------------------------------------------------------
  // Policy (FR-036)
  // ---------------------------------------------------------------------------------------------

  async getPolicy(membership: MembershipContext): Promise<ReturnPolicy> {
    const policy = await loadReturnPolicy(this.deps.db, membership.workspaceId);
    return this.policyDto(policy, membership);
  }

  private policyDto(policy: PolicyValues, membership: MembershipContext): ReturnPolicy {
    return {
      windowDays: policy.windowDays,
      requireInspection: policy.requireInspection,
      isDefault: policy.isDefault,
      version: policy.version,
      updatedAt: policy.updatedAt ? policy.updatedAt.toISOString() : null,
      canEdit: membership.role === 'OWNER',
    };
  }

  async updatePolicy(
    membership: MembershipContext,
    auth: AuthContext,
    input: UpdateReturnPolicyRequest,
    meta: Meta,
    inTx?: InTx<ReturnPolicy>,
  ): Promise<ReturnPolicy> {
    const workspaceId = membership.workspaceId;
    try {
      return await this.deps.db.$transaction(async (tx) => {
        const actor = await confirmActorInTx(tx, membership, 'workspace.settings.manage');
        const current = await tx.$queryRaw<{ version: number }[]>`
          SELECT "version" FROM "return_policies"
           WHERE "workspace_id" = ${workspaceId}::uuid FOR UPDATE`;
        const existing = current[0];
        if ((existing?.version ?? 0) !== input.expectedVersion) throw problems.versionConflict();
        const now = this.deps.now();
        if (existing) {
          await tx.returnPolicy.update({
            where: { workspaceId },
            data: {
              windowDays: input.windowDays,
              requireInspection: input.requireInspection,
              version: { increment: 1 },
              updatedByUserId: auth.user.id,
              updatedAt: now,
            },
          });
        } else {
          await tx.returnPolicy.create({
            data: {
              workspaceId,
              windowDays: input.windowDays,
              requireInspection: input.requireInspection,
              version: 1,
              updatedByUserId: auth.user.id,
              updatedAt: now,
            },
          });
        }
        await recordAudit(tx, {
          workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action: 'return_policy.updated',
          target: { type: 'workspace', id: workspaceId },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: { windowDays: input.windowDays, requireInspection: input.requireInspection },
        });
        const dto = this.policyDto(await loadReturnPolicy(tx, workspaceId), actor);
        await inTx?.(tx, dto);
        return dto;
      });
    } catch (error) {
      // Two first saves at once: the second one lost the race.
      if (isUniqueViolation(error)) throw problems.versionConflict();
      throw error;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Create (R1, R2; FR-029, FR-030)
  // ---------------------------------------------------------------------------------------------

  async returnable(membership: MembershipContext, orderId: string): Promise<Returnable> {
    if (!uuid.safeParse(orderId).success) throw problems.notFound();
    const workspaceId = membership.workspaceId;
    const order = await this.deps.db.order.findFirst({
      where: { id: orderId, workspaceId },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        items: { orderBy: { lineNo: 'asc' } },
      },
    });
    if (!order) throw problems.notFound();
    const [policy, facts, reserved] = await Promise.all([
      loadReturnPolicy(this.deps.db, workspaceId),
      deliveryFacts(this.deps.db, workspaceId, order.id, order.status),
      reservedByItem(
        this.deps.db,
        workspaceId,
        order.items.map((item) => item.id),
      ),
    ]);
    const delivered = facts.eligibility === 'DELIVERED';
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      eligibility: facts.eligibility,
      deliveredAt: facts.deliveredAt ? facts.deliveredAt.toISOString() : null,
      windowDays: policy.windowDays,
      outsideWindow: isOutsideWindow(facts.deliveredAt, policy.windowDays, this.deps.now()),
      canOverride:
        facts.eligibility !== 'ORDER_NOT_RETURNABLE' &&
        !delivered &&
        mayOverrideDelivery(membership.role),
      items: order.items.map((item) => {
        const held = reserved.get(item.id) ?? 0;
        return {
          orderItemId: item.id,
          lineNo: item.lineNo,
          sku: item.sku,
          name: item.name,
          orderedQty: item.quantity,
          // DR-050: the stored count is written by the first return; before that, a delivered
          // order counts every ordered unit as delivered.
          deliveredQty: delivered ? item.quantity : item.deliveredQuantity,
          reservedQty: held,
          returnableQty: delivered ? Math.max(0, item.quantity - held) : 0,
        };
      }),
    };
  }

  async create(
    membership: MembershipContext,
    auth: AuthContext,
    orderId: string,
    input: CreateReturnRequest,
    meta: Meta,
    inTx?: InTx<Return>,
  ): Promise<Return> {
    if (!uuid.safeParse(orderId).success) throw problems.notFound();
    const workspaceId = membership.workspaceId;
    const errors: FieldError[] = [];
    const seen = new Set<string>();
    input.items.forEach((item, index) => {
      if (seen.has(item.orderItemId)) {
        errors.push({
          pointer: `/items/${index}/orderItemId`,
          code: 'DUPLICATE_ITEM',
          message: 'Each item can appear once per return.',
        });
      }
      seen.add(item.orderItemId);
      if (item.reasonCode === 'OTHER' && !item.reasonNote) {
        errors.push({
          pointer: `/items/${index}/reasonNote`,
          code: 'REQUIRED',
          message: 'Describe the reason when you choose Other.',
        });
      }
    });
    if (errors.length > 0) throw problems.validation(errors);
    try {
      return await this.deps.db.$transaction(async (tx) => {
        const actor = await confirmActorInTx(tx, membership, 'return.create');
        const order = await lockOrder(tx, workspaceId, orderId);
        if (!order) throw problems.notFound();
        const facts = await deliveryFacts(tx, workspaceId, orderId, order.status);
        if (facts.eligibility === 'ORDER_NOT_RETURNABLE') {
          throw problems.illegalTransition(
            `A return cannot be created for a ${order.status.toLowerCase()} order.`,
            order.status,
            [],
          );
        }
        const override = input.deliveryOverrideReason;
        if (facts.eligibility === 'DELIVERED' && override) {
          throw fieldError(
            '/deliveryOverrideReason',
            'OVERRIDE_NOT_NEEDED',
            'The order is delivered; no override is needed.',
          );
        }
        if (facts.eligibility !== 'DELIVERED') {
          if (!override) {
            throw fieldError(
              '/deliveryOverrideReason',
              'NOT_DELIVERED',
              facts.eligibility === 'SHIPMENT_IN_PROGRESS'
                ? 'A shipment of this order is still on its way.'
                : 'There is no delivered shipment for this order yet.',
            );
          }
          if (!mayOverrideDelivery(actor.role)) throw problems.forbidden();
        }
        const items = await tx.orderItem.findMany({
          where: { workspaceId, orderId },
          select: { id: true, quantity: true, deliveredQuantity: true },
        });
        const byId = new Map(items.map((item) => [item.id, item]));
        input.items.forEach((item, index) => {
          if (!byId.has(item.orderItemId)) {
            errors.push({
              pointer: `/items/${index}/orderItemId`,
              code: 'UNKNOWN_ITEM',
              message: 'This item is not on the order.',
            });
          }
        });
        if (errors.length > 0) throw problems.validation(errors);
        const ids = input.items.map((item) => item.orderItemId);
        await lockOrderItems(tx, workspaceId, ids);
        // DR-050: the first return on a delivered (or overridden) order records the delivered units.
        await tx.$executeRaw`
          UPDATE "order_items" SET "delivered_quantity" = "quantity"
           WHERE "workspace_id" = ${workspaceId}::uuid AND "order_id" = ${orderId}::uuid
             AND "delivered_quantity" < "quantity"`;
        const reserved = await reservedByItem(tx, workspaceId, ids);
        input.items.forEach((item, index) => {
          const ordered = byId.get(item.orderItemId)?.quantity ?? 0;
          const available = Math.max(0, ordered - (reserved.get(item.orderItemId) ?? 0));
          if (item.quantity > available) {
            errors.push({
              pointer: `/items/${index}/quantity`,
              code: 'QUANTITY_CAP_EXCEEDED',
              message: `Only ${available} ${available === 1 ? 'unit' : 'units'} can still be returned.`,
            });
          }
        });
        if (errors.length > 0) throw problems.validation(errors);

        const policy = await loadReturnPolicy(tx, workspaceId);
        const now = this.deps.now();
        const returnNumber = await allocateReturnNumber(tx, workspaceId);
        const delivered = facts.eligibility === 'DELIVERED';
        const created = await tx.return.create({
          data: {
            workspaceId,
            returnNumber,
            orderId,
            status: 'ELIGIBILITY_REVIEW',
            deliveryBasis: delivered ? 'DELIVERED_SHIPMENT' : 'MANAGER_OVERRIDE',
            overrideReason: delivered ? null : (override ?? null),
            deliveredAt: facts.deliveredAt,
            windowDaysApplied: policy.windowDays,
            outsideWindow: isOutsideWindow(facts.deliveredAt, policy.windowDays, now),
            createdByUserId: auth.user.id,
            createdAt: now,
            updatedAt: now,
          },
          select: { id: true, outsideWindow: true },
        });
        for (const item of input.items) {
          await tx.returnItem.create({
            data: {
              workspaceId,
              returnId: created.id,
              orderItemId: item.orderItemId,
              requestedQty: item.quantity,
              reasonCode: item.reasonCode,
              reasonNote: item.reasonNote ?? null,
              createdAt: now,
            },
          });
        }
        const units = input.items.reduce((sum, item) => sum + item.quantity, 0);
        await appendEvent(tx, {
          workspaceId,
          returnId: created.id,
          action: 'REQUESTED',
          toStatus: 'REQUESTED',
          actorUserId: auth.user.id,
          reason: delivered ? null : (override ?? null),
          payload: {
            units,
            lines: input.items.length,
            deliveryBasis: delivered ? 'DELIVERED_SHIPMENT' : 'MANAGER_OVERRIDE',
          },
          requestId: meta.requestId,
          occurredAt: now,
        });
        // R2 in the same transaction (P-1): the request is complete, so it goes to review.
        await appendEvent(tx, {
          workspaceId,
          returnId: created.id,
          action: 'VALIDATED',
          fromStatus: 'REQUESTED',
          toStatus: 'ELIGIBILITY_REVIEW',
          actorUserId: null,
          payload: { outsideWindow: created.outsideWindow },
          requestId: meta.requestId,
          occurredAt: now,
        });
        await recordAudit(tx, {
          workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action: 'return.created',
          target: { type: 'return', id: created.id },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: {
            returnNumber,
            orderId,
            units,
            deliveryBasis: delivered ? 'DELIVERED_SHIPMENT' : 'MANAGER_OVERRIDE',
            outsideWindow: created.outsideWindow,
          },
        });
        await writeReturnOutbox(tx, {
          workspaceId,
          returnId: created.id,
          eventType: 'return.created',
          payload: { returnNumber, orderId, units },
          requestId: meta.requestId,
        });
        const dto = await this.detail(tx, actor, auth, created.id);
        await inTx?.(tx, dto);
        return dto;
      });
    } catch (error) {
      throw capError(error) ?? error;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Reads
  // ---------------------------------------------------------------------------------------------

  async get(membership: MembershipContext, auth: AuthContext, returnId: string): Promise<Return> {
    if (!uuid.safeParse(returnId).success) throw problems.notFound();
    return this.detail(this.deps.db, membership, auth, returnId);
  }

  private async detail(
    db: Db | Tx,
    membership: MembershipContext,
    auth: AuthContext,
    returnId: string,
  ): Promise<Return> {
    const workspaceId = membership.workspaceId;
    const row: DetailRow | null = await db.return.findFirst({
      where: { id: returnId, workspaceId },
      include: DETAIL_INCLUDE,
    });
    if (!row) throw problems.notFound();
    const orderItemIds = row.items.map((item) => item.orderItemId);
    // Sequential: `db` is a transaction client after a command (M3 F-2).
    const policy = await loadReturnPolicy(db, workspaceId);
    const reservedElsewhere = await reservedByItem(db, workspaceId, orderItemIds, row.id);
    const otherShipping = await db.returnResolution.aggregate({
      where: {
        workspaceId,
        supersededAt: null,
        return: { orderId: row.orderId, id: { not: row.id } },
      },
      _sum: { shippingRefundDecisionMinor: true },
    });
    const notes = await db.note.findMany({
      where: { workspaceId, targetType: 'RETURN', targetId: row.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const linkable =
      row.status === 'APPROVED' && !row.returnShipmentId
        ? await db.shipment.findMany({
            where: {
              workspaceId,
              orderId: row.orderId,
              status: { in: LINKABLE_STATUSES },
              // An outbound parcel that was delivered is not a return leg (DR-050).
              events: { none: { applied: true, toStatus: 'DELIVERED' } },
              returns: { none: { status: { notIn: RELEASED } } },
            },
            select: { id: true, trackingNumber: true, status: true },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 50,
          })
        : [];
    const names = await this.names(db, [
      row.createdByUserId,
      ...row.events.map((event) => event.actorUserId),
      ...row.resolutions.map((resolution) => resolution.recordedByUserId),
      ...notes.map((note) => note.authorUserId),
    ]);
    const lines = new Map(row.order.items.map((item) => [item.id, item]));
    const approved = new Map(row.items.map((item) => [item.orderItemId, item.approvedQty ?? 0]));
    const itemsCap = itemsRefundCap(row.order.items, row.order.discountMinor, approved);
    const shippingLeft =
      row.order.shippingChargedToCustomerMinor -
      (otherShipping._sum.shippingRefundDecisionMinor ?? 0n);
    const resolutions = row.resolutions.map((resolution) => ({
      id: resolution.id,
      revisionNo: resolution.revisionNo,
      type: resolution.type,
      refundDecisionMinor: resolution.refundDecisionMinor.toString(),
      shippingRefundDecisionMinor: resolution.shippingRefundDecisionMinor.toString(),
      currency: 'EGP' as const,
      instructionText: resolution.instructionText,
      supersededAt: resolution.supersededAt ? resolution.supersededAt.toISOString() : null,
      recordedByDisplayName: names.get(resolution.recordedByUserId) ?? 'Former member',
      createdAt: resolution.createdAt.toISOString(),
      moneyMoved: false as const,
    }));
    const customer = maskedCustomer(row.order.customer);
    return {
      id: row.id,
      returnNumber: row.returnNumber,
      orderId: row.orderId,
      orderNumber: row.order.orderNumber,
      paymentMethod: row.order.paymentMethod,
      status: row.status,
      customerName: customer.displayName,
      phoneMasked: customer.phoneMasked,
      deliveryBasis: row.deliveryBasis as Return['deliveryBasis'],
      overrideReason: row.overrideReason,
      deliveredAt: row.deliveredAt ? row.deliveredAt.toISOString() : null,
      windowDays: row.windowDaysApplied,
      outsideWindow: row.outsideWindow,
      returnShipment: row.returnShipment
        ? {
            id: row.returnShipment.id,
            trackingNumber: row.returnShipment.trackingNumber,
            carrierDisplayName: row.returnShipment.carrierAccount.displayName,
            status: row.returnShipment.status,
          }
        : null,
      receiptMethod: row.receiptMethod as Return['receiptMethod'],
      rejectionReasonCode: row.rejectionReasonCode as Return['rejectionReasonCode'],
      approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
      receivedAt: row.receivedAt ? row.receivedAt.toISOString() : null,
      inspectedAt: row.inspectedAt ? row.inspectedAt.toISOString() : null,
      resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
      closedAt: row.closedAt ? row.closedAt.toISOString() : null,
      createdByUserId: row.createdByUserId,
      createdByDisplayName: names.get(row.createdByUserId) ?? 'Former member',
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      version: row.version,
      requireInspection: policy.requireInspection,
      items: row.items
        .map((item) => {
          const line = lines.get(item.orderItemId);
          return {
            id: item.id,
            orderItemId: item.orderItemId,
            lineNo: line?.lineNo ?? 0,
            sku: line?.sku ?? null,
            name: line?.name ?? '',
            orderedQty: line?.quantity ?? 0,
            deliveredQty: line?.deliveredQuantity ?? 0,
            reservedByOtherReturns: reservedElsewhere.get(item.orderItemId) ?? 0,
            requestedQty: item.requestedQty,
            approvedQty: item.approvedQty,
            receivedQty: item.receivedQty,
            condition: item.condition,
            reasonCode: item.reasonCode as Return['items'][number]['reasonCode'],
            reasonNote: item.reasonNote,
            unitPriceMinor: (line?.unitPriceMinor ?? 0n).toString(),
          };
        })
        .sort((a, b) => a.lineNo - b.lineNo),
      currentResolution: resolutions.find((resolution) => resolution.supersededAt === null) ?? null,
      resolutions,
      refundCap: {
        itemsMinor: itemsCap.toString(),
        shippingMinor: (shippingLeft > 0n ? shippingLeft : 0n).toString(),
        currency: 'EGP',
      },
      events: row.events.map((event) => ({
        id: event.id,
        action: event.action,
        fromStatus: event.fromStatus,
        toStatus: event.toStatus,
        actorType: event.actorType === 'USER' ? 'USER' : 'SYSTEM',
        actorDisplayName: event.actorUserId
          ? (names.get(event.actorUserId) ?? 'Former member')
          : null,
        reason: event.reason,
        occurredAt: event.occurredAt.toISOString(),
      })),
      notes: notes.map((note) => ({
        id: note.id,
        body: note.body,
        authorDisplayName: names.get(note.authorUserId) ?? 'Former member',
        createdAt: note.createdAt.toISOString(),
      })),
      allowedActions: allowedReturnActions({
        role: membership.role,
        userId: auth.user.id,
        facts: row,
        requireInspection: policy.requireInspection,
      }),
      linkableShipments: linkable,
    };
  }

  /**
   * FR-052 (M7 D-6): the Return Center list as a formula-safe CSV, same tab and filters, at most
   * 5,000 rows, audited. The customer's name only, as on screen; no contact columns.
   */
  async exportCsv(
    membership: MembershipContext,
    auth: AuthContext,
    query: ReturnExportQuery,
    meta: Meta,
  ): Promise<{ csv: string; fileName: string }> {
    assertOperationalExport(membership);
    const rows = await collectForExport(
      (cursor, limit) => this.list(membership, { ...query, limit, cursor }),
      'returns',
    );
    const header = [
      'return_number',
      'order_number',
      'status',
      'customer_name',
      'items',
      'outside_window',
      'delivery_basis',
      'created_at_utc',
      'updated_at_utc',
    ];
    const lines = rows.map((row) => [
      String(row.returnNumber),
      String(row.orderNumber),
      row.status,
      row.customerName,
      String(row.itemCount),
      row.outsideWindow ? 'yes' : 'no',
      row.deliveryBasis,
      exportTime(row.createdAt),
      exportTime(row.updatedAt),
    ]);
    await recordAudit(this.deps.db, {
      workspaceId: membership.workspaceId,
      actor: { type: 'USER', userId: auth.user.id },
      action: 'export.created',
      target: { type: 'export', id: 'returns' },
      requestId: meta.requestId,
      ipHash: meta.ipHash,
      summary: {
        kind: 'RETURNS',
        rows: rows.length,
        includeContact: false,
        filters: filterNames(query, []),
      },
    });
    return { csv: toCsv([header, ...lines]), fileName: exportFileName('returns', this.deps.now()) };
  }

  /** SCR-11: tabs with counts, filters, newest first, keyset cursor bound to the filters. */
  async list(membership: MembershipContext, query: ReturnListQuery): Promise<ReturnListResponse> {
    const workspaceId = membership.workspaceId;
    const filterKey = JSON.stringify([
      query.view,
      query.status ?? null,
      query.outsideWindow ?? null,
      query.orderId ?? null,
      query.q ?? null,
      query.from ?? null,
      query.to ?? null,
    ]);
    let after: ListCursor | null = null;
    if (query.cursor) {
      const parsed = this.verify(query.cursor);
      if (parsed.f !== filterKey) {
        throw new AppError(
          400,
          'CURSOR_FILTER_MISMATCH',
          'Cursor does not match filters',
          'Start again from the first page.',
        );
      }
      after = parsed;
    }
    const base: Prisma.ReturnWhereInput = { workspaceId };
    const and: Prisma.ReturnWhereInput[] = [];
    if (query.outsideWindow) base.outsideWindow = query.outsideWindow === 'true';
    if (query.orderId) base.orderId = query.orderId;
    if (query.from || query.to) {
      base.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lt: new Date(query.to) } : {}),
      };
    }
    if (query.q) {
      // `RT-1001` is a return number; bare digits match a return or an order number.
      const match = /^(RT-?)?(\d{1,9})$/i.exec(query.q.trim());
      if (!match?.[2]) {
        and.push({ id: { in: [] } });
      } else {
        const n = Number.parseInt(match[2], 10);
        and.push(
          match[1]
            ? { returnNumber: n }
            : { OR: [{ returnNumber: n }, { order: { orderNumber: n } }] },
        );
      }
    }
    if (and.length > 0) base.AND = [...and];
    const counted = await this.deps.db.return.groupBy({
      by: ['status'],
      where: base,
      _count: { _all: true },
    });
    const byStatus = new Map(counted.map((row) => [row.status, row._count._all]));
    const counts = Object.fromEntries(
      RETURN_VIEWS.map((view) => [
        view,
        view === 'all'
          ? [...byStatus.values()].reduce((a, b) => a + b, 0)
          : RETURN_VIEW_STATUSES[view].reduce((a, status) => a + (byStatus.get(status) ?? 0), 0),
      ]),
    ) as Record<ReturnView, number>;

    const where: Prisma.ReturnWhereInput = { ...base, AND: [...and] };
    const statuses: ReturnStatus[] | null =
      query.view === 'all' ? null : [...RETURN_VIEW_STATUSES[query.view]];
    const wanted = query.status
      ? statuses
        ? query.status.filter((status) => statuses.includes(status))
        : query.status
      : statuses;
    if (wanted) where.status = { in: wanted };
    if (after) {
      const at = new Date(after.c);
      (where.AND as Prisma.ReturnWhereInput[]).push({
        OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: after.i } }],
      });
    }
    const rows = await this.deps.db.return.findMany({
      where,
      include: {
        order: { select: { orderNumber: true, customer: true } },
        items: { select: { requestedQty: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    return {
      data: page.map((row) => ({
        id: row.id,
        returnNumber: row.returnNumber,
        orderId: row.orderId,
        orderNumber: row.order.orderNumber,
        status: row.status,
        customerName: maskedCustomer(row.order.customer).displayName,
        itemCount: row.items.reduce((sum, item) => sum + item.requestedQty, 0),
        outsideWindow: row.outsideWindow,
        deliveryBasis: row.deliveryBasis as Return['deliveryBasis'],
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
      counts,
      page: {
        nextCursor:
          hasMore && last
            ? this.sign({ c: last.createdAt.toISOString(), i: last.id, f: filterKey })
            : null,
        hasMore,
        limit: query.limit,
      },
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Commands: lock, version, permission, legal action, write, event, audit, outbox, response.
  // ---------------------------------------------------------------------------------------------

  private async command(
    membership: MembershipContext,
    auth: AuthContext,
    returnId: string,
    action: ReturnAction,
    expectedVersion: number | null,
    meta: Meta,
    body: (ctx: {
      tx: Tx;
      actor: MembershipContext;
      row: ReturnRow;
      policy: PolicyValues;
      now: Date;
    }) => Promise<Summary>,
    inTx?: InTx<Return>,
  ): Promise<Return> {
    if (!uuid.safeParse(returnId).success) throw problems.notFound();
    const workspaceId = membership.workspaceId;
    try {
      return await this.deps.db.$transaction(async (tx) => {
        const actor = await confirmActorInTx(tx, membership, ACTION_PERMISSION[action]);
        await tx.$queryRaw`
          SELECT "id" FROM "returns"
           WHERE "workspace_id" = ${workspaceId}::uuid AND "id" = ${returnId}::uuid FOR UPDATE`;
        const row = await tx.return.findFirst({ where: { id: returnId, workspaceId } });
        if (!row) throw problems.notFound();
        if (expectedVersion !== null && row.version !== expectedVersion) {
          throw problems.versionConflict();
        }
        const policy = await loadReturnPolicy(tx, workspaceId);
        const allowed = allowedReturnActions({
          role: actor.role,
          userId: auth.user.id,
          facts: row,
          requireInspection: policy.requireInspection,
        });
        if (!allowed.includes(action)) {
          // Legal in this state for someone, but not for this caller: a permission refusal.
          const legal = allowedReturnActions({
            role: 'OWNER',
            userId: row.createdByUserId,
            facts: row,
            requireInspection: policy.requireInspection,
          });
          if (legal.includes(action)) throw problems.forbidden();
          throw problems.illegalTransition(
            action === 'RECORD_RESOLUTION' && row.status === 'RECEIVED'
              ? 'The return policy requires an inspection before a resolution is recorded.'
              : `This action is not available while the return is ${row.status.toLowerCase().replaceAll('_', ' ')}.`,
            row.status,
            allowed,
          );
        }
        const now = this.deps.now();
        const summary = await body({ tx, actor, row, policy, now });
        await recordAudit(tx, {
          workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action:
            action === 'RECEIVE'
              ? 'return.received'
              : action === 'INSPECT'
                ? 'return.inspected'
                : action === 'RECORD_RESOLUTION'
                  ? 'return.resolution_recorded'
                  : action === 'ADD_NOTE'
                    ? 'return.note_added'
                    : 'return.transitioned',
          target: { type: 'return', id: row.id },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: { returnNumber: row.returnNumber, action, ...summary },
        });
        const dto = await this.detail(tx, actor, auth, row.id);
        await inTx?.(tx, dto);
        return dto;
      });
    } catch (error) {
      throw capError(error) ?? error;
    }
  }

  /** Moves the row to `to` with a version bump, appends the event and writes the outbox row. */
  private async move(
    tx: Tx,
    row: ReturnRow,
    input: {
      to: ReturnStatus;
      action: string;
      eventType: string;
      data?: Prisma.ReturnUncheckedUpdateInput;
      actorUserId: string;
      reason?: string | null;
      payload?: Record<string, string | number | boolean | null>;
      requestId: string;
      now: Date;
    },
  ): Promise<void> {
    await tx.return.update({
      where: { id: row.id },
      data: { ...input.data, status: input.to, version: { increment: 1 }, updatedAt: input.now },
    });
    await appendEvent(tx, {
      workspaceId: row.workspaceId,
      returnId: row.id,
      action: input.action,
      fromStatus: row.status,
      toStatus: input.to,
      actorUserId: input.actorUserId,
      reason: input.reason ?? null,
      payload: input.payload ?? {},
      requestId: input.requestId,
      occurredAt: input.now,
    });
    await writeReturnOutbox(tx, {
      workspaceId: row.workspaceId,
      returnId: row.id,
      eventType: input.eventType,
      payload: {
        returnNumber: row.returnNumber,
        orderId: row.orderId,
        from: row.status,
        to: input.to,
        ...(input.payload ?? {}),
      },
      requestId: input.requestId,
    });
  }

  /** R3, R4, R5, R10–R13 (`POST …/transitions`). */
  async transition(
    membership: MembershipContext,
    auth: AuthContext,
    returnId: string,
    input: ReturnTransitionRequest,
    meta: Meta,
    inTx?: InTx<Return>,
  ): Promise<Return> {
    const needsReason = ['CANCEL', 'REOPEN', 'REOPEN_RESOLUTION'].includes(input.action);
    if (needsReason && !input.reason) {
      throw fieldError('/reason', 'REQUIRED', 'Give a reason for this action.');
    }
    if (input.action === 'REJECT') {
      if (!input.rejectionReasonCode) {
        throw fieldError('/rejectionReasonCode', 'REQUIRED', 'Choose why the return is rejected.');
      }
      if (input.rejectionReasonCode === 'OTHER' && !input.reason) {
        throw fieldError('/reason', 'REQUIRED', 'Describe the reason when you choose Other.');
      }
    }
    if (input.action === 'LINK_SHIPMENT' && !input.shipmentId) {
      throw fieldError('/shipmentId', 'REQUIRED', 'Choose the shipment that carries the return.');
    }
    return this.command(
      membership,
      auth,
      returnId,
      input.action,
      input.expectedVersion,
      meta,
      async ({ tx, row, now }): Promise<Summary> => {
        const base = {
          actorUserId: auth.user.id,
          reason: input.reason ?? null,
          requestId: meta.requestId,
          now,
        };
        switch (input.action) {
          case 'APPROVE': {
            // P-2: approval covers the full requested quantity.
            await tx.$executeRaw`
              UPDATE "return_items" SET "approved_qty" = "requested_qty"
               WHERE "workspace_id" = ${row.workspaceId}::uuid AND "return_id" = ${row.id}::uuid`;
            await this.move(tx, row, {
              ...base,
              to: 'APPROVED',
              action: 'APPROVED',
              eventType: 'return.approved',
              data: { approvedAt: now },
            });
            return { from: row.status, to: 'APPROVED' };
          }
          case 'REJECT': {
            const code = input.rejectionReasonCode ?? 'OTHER';
            await this.move(tx, row, {
              ...base,
              to: 'REJECTED',
              action: 'REJECTED',
              eventType: 'return.rejected',
              data: { rejectionReasonCode: code },
              payload: { rejectionReasonCode: code },
            });
            return { from: row.status, to: 'REJECTED', rejectionReasonCode: code };
          }
          case 'CANCEL': {
            await this.move(tx, row, {
              ...base,
              to: 'CANCELLED',
              action: 'CANCELLED',
              eventType: 'return.cancelled',
            });
            return { from: row.status, to: 'CANCELLED' };
          }
          case 'REOPEN': {
            const order = await lockOrder(tx, row.workspaceId, row.orderId);
            if (!order || ['CANCELLED', 'CLOSED'].includes(order.status)) {
              throw problems.illegalTransition(
                'The order is closed or cancelled, so this return cannot be reopened.',
                row.status,
                [],
              );
            }
            // R11: the units must still be free; the DB-04 trigger checks again on the update.
            const items = await tx.returnItem.findMany({
              where: { workspaceId: row.workspaceId, returnId: row.id },
              select: {
                orderItemId: true,
                requestedQty: true,
                orderItem: { select: { deliveredQuantity: true } },
              },
            });
            await lockOrderItems(
              tx,
              row.workspaceId,
              items.map((item) => item.orderItemId),
            );
            const held = await reservedByItem(
              tx,
              row.workspaceId,
              items.map((item) => item.orderItemId),
              row.id,
            );
            const short = items.find(
              (item) =>
                item.requestedQty + (held.get(item.orderItemId) ?? 0) >
                item.orderItem.deliveredQuantity,
            );
            if (short) {
              throw fieldError(
                '/action',
                'QUANTITY_CAP_EXCEEDED',
                'Some of these units are now held by another return, so this one cannot be reopened.',
              );
            }
            await tx.returnItem.updateMany({
              where: { workspaceId: row.workspaceId, returnId: row.id },
              data: { approvedQty: null },
            });
            await this.move(tx, row, {
              ...base,
              to: 'ELIGIBILITY_REVIEW',
              action: 'REOPENED',
              eventType: 'return.reopened',
              data: {
                approvedAt: null,
                rejectionReasonCode: null,
                returnShipmentId: null,
              },
            });
            return { from: row.status, to: 'ELIGIBILITY_REVIEW' };
          }
          case 'LINK_SHIPMENT': {
            const shipmentId = input.shipmentId ?? '';
            const locked = await tx.$queryRaw<{ id: string; status: ShipmentStatus }[]>`
              SELECT "id", "status" FROM "shipments"
               WHERE "workspace_id" = ${row.workspaceId}::uuid AND "id" = ${shipmentId}::uuid
                 AND "order_id" = ${row.orderId}::uuid
                 FOR UPDATE`;
            const shipment = locked[0];
            // Sequential on the transaction client (M3 F-2).
            const deliveredBefore = shipment
              ? await tx.shipmentEvent.count({
                  where: {
                    workspaceId: row.workspaceId,
                    shipmentId,
                    applied: true,
                    toStatus: 'DELIVERED',
                  },
                })
              : 0;
            const linkedElsewhere = shipment
              ? await tx.return.count({
                  where: {
                    workspaceId: row.workspaceId,
                    returnShipmentId: shipmentId,
                    status: { notIn: RELEASED },
                  },
                })
              : 0;
            if (
              !shipment ||
              !isLinkableStatus(shipment.status) ||
              deliveredBefore > 0 ||
              linkedElsewhere > 0
            ) {
              throw fieldError(
                '/shipmentId',
                'SHIPMENT_NOT_LINKABLE',
                'Choose a shipment of this order that is not cancelled, delivered or already carrying a return.',
              );
            }
            await tx.return.update({
              where: { id: row.id },
              data: { returnShipmentId: shipmentId, version: { increment: 1 }, updatedAt: now },
            });
            await appendEvent(tx, {
              workspaceId: row.workspaceId,
              returnId: row.id,
              action: 'SHIPMENT_LINKED',
              fromStatus: row.status,
              toStatus: row.status,
              actorUserId: auth.user.id,
              payload: { shipmentId, shipmentStatus: shipment.status },
              requestId: meta.requestId,
              occurredAt: now,
            });
            await writeReturnOutbox(tx, {
              workspaceId: row.workspaceId,
              returnId: row.id,
              eventType: 'return.shipment_linked',
              payload: { returnNumber: row.returnNumber, shipmentId },
              requestId: meta.requestId,
            });
            // P-8: a parcel that already left the customer means the return is on its way.
            const moved = returnLegHasLeft(shipment.status)
              ? await markInTransitInTx(tx, {
                  workspaceId: row.workspaceId,
                  returnId: row.id,
                  actorUserId: auth.user.id,
                  now,
                  requestId: meta.requestId,
                })
              : false;
            return { shipmentId, to: moved ? 'RETURN_IN_TRANSIT' : row.status };
          }
          case 'CLOSE': {
            await this.move(tx, row, {
              ...base,
              to: 'CLOSED',
              action: 'CLOSED',
              eventType: 'return.closed',
              data: { closedAt: now },
            });
            return { from: row.status, to: 'CLOSED' };
          }
          case 'REOPEN_RESOLUTION': {
            const order = await lockOrder(tx, row.workspaceId, row.orderId);
            if (!order || order.status === 'CLOSED') {
              throw problems.illegalTransition(
                'The order is closed, so this return cannot be reopened.',
                row.status,
                [],
              );
            }
            const to = reopenResolutionTarget(row);
            await this.move(tx, row, {
              ...base,
              to,
              action: 'REOPENED',
              eventType: 'return.reopened',
              data: { closedAt: null },
            });
            return { from: row.status, to };
          }
        }
      },
      inTx,
    );
  }

  /** R7: one receipt per return; partial receipt allowed, never above the approved quantity. */
  async receive(
    membership: MembershipContext,
    auth: AuthContext,
    returnId: string,
    input: ReturnReceiptRequest,
    meta: Meta,
    inTx?: InTx<Return>,
  ): Promise<Return> {
    return this.command(
      membership,
      auth,
      returnId,
      'RECEIVE',
      input.expectedVersion,
      meta,
      async ({ tx, row, now }) => {
        const items = await tx.returnItem.findMany({
          where: { workspaceId: row.workspaceId, returnId: row.id },
          select: { id: true, approvedQty: true },
        });
        const errors = coverEveryItem(items, input.items, 'returnItemId');
        input.items.forEach((entry, index) => {
          const item = items.find((candidate) => candidate.id === entry.returnItemId);
          if (item && entry.receivedQty > (item.approvedQty ?? 0)) {
            errors.push({
              pointer: `/items/${index}/receivedQty`,
              code: 'RECEIVED_ABOVE_APPROVED',
              message: `At most ${item.approvedQty ?? 0} can be received for this item.`,
            });
          }
        });
        if (errors.length > 0) throw problems.validation(errors);
        for (const entry of input.items) {
          await tx.returnItem.update({
            where: { id: entry.returnItemId },
            data: { receivedQty: entry.receivedQty },
          });
        }
        const received = input.items.reduce((sum, entry) => sum + entry.receivedQty, 0);
        const approved = items.reduce((sum, item) => sum + (item.approvedQty ?? 0), 0);
        const method = row.returnShipmentId ? 'SHIPMENT' : 'DROP_OFF';
        await this.move(tx, row, {
          to: 'RECEIVED',
          action: 'RECEIVED',
          eventType: 'return.received',
          data: { receivedAt: now, receiptMethod: method },
          actorUserId: auth.user.id,
          reason: input.note ?? null,
          payload: { received, approved, partial: received < approved, receiptMethod: method },
          requestId: meta.requestId,
          now,
        });
        return { received, approved, receiptMethod: method };
      },
      inTx,
    );
  }

  /** R8: SELLABLE / DAMAGED / WRONG_ITEM / MISSING per item (MISSING only for units not received). */
  async inspect(
    membership: MembershipContext,
    auth: AuthContext,
    returnId: string,
    input: ReturnInspectionRequest,
    meta: Meta,
    inTx?: InTx<Return>,
  ): Promise<Return> {
    return this.command(
      membership,
      auth,
      returnId,
      'INSPECT',
      input.expectedVersion,
      meta,
      async ({ tx, row, now }) => {
        const items = await tx.returnItem.findMany({
          where: { workspaceId: row.workspaceId, returnId: row.id },
          select: { id: true, approvedQty: true, receivedQty: true },
        });
        const errors = coverEveryItem(items, input.items, 'returnItemId');
        input.items.forEach((entry, index) => {
          const item = items.find((candidate) => candidate.id === entry.returnItemId);
          if (!item) return;
          const received = item.receivedQty ?? 0;
          const approved = item.approvedQty ?? 0;
          if (entry.condition === 'MISSING' && received >= approved) {
            errors.push({
              pointer: `/items/${index}/condition`,
              code: 'INVALID_CONDITION',
              message: 'Every approved unit arrived, so this item cannot be marked missing.',
            });
          } else if (entry.condition !== 'MISSING' && received === 0) {
            errors.push({
              pointer: `/items/${index}/condition`,
              code: 'INVALID_CONDITION',
              message: 'Nothing arrived for this item, so mark it missing.',
            });
          }
        });
        if (errors.length > 0) throw problems.validation(errors);
        const tally: Record<string, number> = {
          SELLABLE: 0,
          DAMAGED: 0,
          WRONG_ITEM: 0,
          MISSING: 0,
        };
        for (const entry of input.items) {
          tally[entry.condition] = (tally[entry.condition] ?? 0) + 1;
          await tx.returnItem.update({
            where: { id: entry.returnItemId },
            data: { condition: entry.condition },
          });
        }
        await this.move(tx, row, {
          to: 'INSPECTED',
          action: 'INSPECTED',
          eventType: 'return.inspected',
          data: { inspectedAt: now },
          actorUserId: auth.user.id,
          reason: input.note ?? null,
          payload: {
            sellable: tally.SELLABLE ?? 0,
            damaged: tally.DAMAGED ?? 0,
            wrongItem: tally.WRONG_ITEM ?? 0,
            missing: tally.MISSING ?? 0,
          },
          requestId: meta.requestId,
          now,
        });
        return { sellable: tally.SELLABLE ?? 0, missing: tally.MISSING ?? 0 };
      },
      inTx,
    );
  }

  /**
   * R9 (FR-034, DR-007): records a decision. Nothing is paid or refunded, and the COD settlement
   * is not adjusted before M5 (P-7). A new revision supersedes the current one; history is kept.
   */
  async recordResolution(
    membership: MembershipContext,
    auth: AuthContext,
    returnId: string,
    input: ReturnResolutionRequest,
    meta: Meta,
    inTx?: InTx<Return>,
  ): Promise<Return> {
    const refund = BigInt(input.refundDecisionMinor ?? '0');
    const shipping = BigInt(input.shippingRefundDecisionMinor ?? '0');
    if (input.type === 'REFUND_DECISION' && refund + shipping <= 0n) {
      throw fieldError('/refundDecisionMinor', 'REQUIRED', 'Enter the amount to refund.');
    }
    if (input.type !== 'REFUND_DECISION' && (refund > 0n || shipping > 0n)) {
      throw fieldError(
        '/refundDecisionMinor',
        'NOT_ALLOWED',
        'Only a refund decision carries an amount.',
      );
    }
    if (
      (input.type === 'EXCHANGE_INSTRUCTION' || input.type === 'STORE_CREDIT_NOTE') &&
      !input.instructionText
    ) {
      throw fieldError('/instructionText', 'REQUIRED', 'Write the instruction for the team.');
    }
    return this.command(
      membership,
      auth,
      returnId,
      'RECORD_RESOLUTION',
      input.expectedVersion,
      meta,
      async ({ tx, row, now }) => {
        // The order row lock serialises shipping refund decisions across the order's returns.
        const order = await lockOrder(tx, row.workspaceId, row.orderId);
        if (!order) throw problems.notFound();
        const facts = await tx.order.findFirst({
          where: { id: row.orderId, workspaceId: row.workspaceId },
          select: {
            paymentMethod: true,
            currency: true,
            discountMinor: true,
            shippingChargedToCustomerMinor: true,
            items: true,
          },
        });
        if (!facts) throw problems.notFound();
        const items = await tx.returnItem.findMany({
          where: { workspaceId: row.workspaceId, returnId: row.id },
          select: { orderItemId: true, approvedQty: true },
        });
        const itemsCap = itemsRefundCap(
          facts.items,
          facts.discountMinor,
          new Map(items.map((item) => [item.orderItemId, item.approvedQty ?? 0])),
        );
        const otherShipping = await tx.returnResolution.aggregate({
          where: {
            workspaceId: row.workspaceId,
            supersededAt: null,
            return: { orderId: row.orderId, id: { not: row.id } },
          },
          _sum: { shippingRefundDecisionMinor: true },
        });
        const shippingCap =
          facts.shippingChargedToCustomerMinor -
          (otherShipping._sum.shippingRefundDecisionMinor ?? 0n);
        const errors: FieldError[] = [];
        if (refund > itemsCap) {
          errors.push({
            pointer: '/refundDecisionMinor',
            code: 'REFUND_CAP_EXCEEDED',
            message: `The items part can be at most EGP ${formatMinor(itemsCap)}.`,
          });
        }
        if (shipping > (shippingCap > 0n ? shippingCap : 0n)) {
          errors.push({
            pointer: '/shippingRefundDecisionMinor',
            code: 'REFUND_CAP_EXCEEDED',
            message: `The shipping part can be at most EGP ${formatMinor(shippingCap > 0n ? shippingCap : 0n)}.`,
          });
        }
        if (errors.length > 0) throw problems.validation(errors);
        const previous = await tx.returnResolution.findFirst({
          where: { workspaceId: row.workspaceId, returnId: row.id },
          orderBy: { revisionNo: 'desc' },
          select: { id: true, revisionNo: true, supersededAt: true },
        });
        if (previous && previous.supersededAt === null) {
          await tx.returnResolution.update({
            where: { id: previous.id },
            data: { supersededAt: now },
          });
        }
        const revisionNo = (previous?.revisionNo ?? 0) + 1;
        await tx.returnResolution.create({
          data: {
            workspaceId: row.workspaceId,
            returnId: row.id,
            revisionNo,
            type: input.type,
            refundDecisionMinor: refund,
            shippingRefundDecisionMinor: shipping,
            currency: facts.currency,
            instructionText: input.instructionText ?? null,
            recordedByUserId: auth.user.id,
            requestId: meta.requestId,
            createdAt: now,
          },
        });
        await this.move(tx, row, {
          to: 'RESOLUTION_RECORDED',
          action: 'RESOLUTION_RECORDED',
          // P-7: M5 reads this to propose COD adjustments; nothing consumes it before then.
          eventType: 'return.resolution_recorded',
          data: { resolvedAt: now },
          actorUserId: auth.user.id,
          payload: {
            type: input.type,
            revisionNo,
            refundDecisionMinor: refund.toString(),
            shippingRefundDecisionMinor: shipping.toString(),
            currency: facts.currency,
            paymentMethod: facts.paymentMethod,
            moneyMoved: false,
          },
          requestId: meta.requestId,
          now,
        });
        return {
          type: input.type,
          revisionNo,
          refundDecisionMinor: refund.toString(),
          shippingRefundDecisionMinor: shipping.toString(),
          moneyMoved: false,
        };
      },
      inTx,
    );
  }

  /** Notes on a return (P-13). Writing a note does not change the return's version. */
  async addNote(
    membership: MembershipContext,
    auth: AuthContext,
    returnId: string,
    input: { body: string },
    meta: Meta,
    inTx?: InTx<Return>,
  ): Promise<Return> {
    if (!mayNote(membership.role)) throw problems.forbidden();
    return this.command(
      membership,
      auth,
      returnId,
      'ADD_NOTE',
      null,
      meta,
      async ({ tx, row, now }) => {
        const note = await tx.note.create({
          data: {
            workspaceId: row.workspaceId,
            targetType: 'RETURN',
            targetId: row.id,
            body: input.body,
            authorUserId: auth.user.id,
            requestId: meta.requestId,
            createdAt: now,
          },
          select: { id: true },
        });
        await appendEvent(tx, {
          workspaceId: row.workspaceId,
          returnId: row.id,
          action: 'NOTE_ADDED',
          actorUserId: auth.user.id,
          payload: { noteId: note.id },
          requestId: meta.requestId,
          occurredAt: now,
        });
        return { length: input.body.length };
      },
      inTx,
    );
  }
}

/** Receipt and inspection list every item of the return exactly once. */
function coverEveryItem(
  items: { id: string }[],
  entries: { returnItemId: string }[],
  key: 'returnItemId',
): FieldError[] {
  const errors: FieldError[] = [];
  const known = new Set(items.map((item) => item.id));
  const seen = new Set<string>();
  entries.forEach((entry, index) => {
    if (!known.has(entry[key])) {
      errors.push({
        pointer: `/items/${index}/${key}`,
        code: 'UNKNOWN_ITEM',
        message: 'This item is not part of the return.',
      });
    } else if (seen.has(entry[key])) {
      errors.push({
        pointer: `/items/${index}/${key}`,
        code: 'DUPLICATE_ITEM',
        message: 'Each item can appear once.',
      });
    }
    seen.add(entry[key]);
  });
  if (errors.length === 0 && seen.size !== known.size) {
    errors.push({
      pointer: '/items',
      code: 'ITEMS_INCOMPLETE',
      message: 'Record every item of the return.',
    });
  }
  return errors;
}
