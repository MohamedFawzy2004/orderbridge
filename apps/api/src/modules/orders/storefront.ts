import type { OrderStatus } from '@orderbridge/contracts';
import type { Prisma, Tx } from '../../infra/db.js';
import { uuidv7 } from '../../infra/ids.js';
import { recordAudit } from '../audit/index.js';
import { customerColumns, orderAddressSnapshot, sameName } from '../customers/index.js';
import { lockOrderShipmentsInTx, orderShipmentFacts } from '../shipments/index.js';
import { allocateOrderNumbers } from './service.js';
import { checkTransition, type OrderFacts } from './state-machine.js';

/**
 * Storefront orders (M6: FR-046, FR-047; DR-016 / M6 D-1 and D-4; docs/02 §6.1 storefront conflict
 * policy; docs/08 §3 step 7). The integrations module turns a provider payload into this input;
 * this file applies it to the order aggregate inside the caller's transaction.
 *
 * - One storefront order is serialized by an advisory lock on (integration, external ID) and its
 *   row lock, so two deliveries of the same order cannot both create it.
 * - Revisions are ordered by the storefront's `date_modified`: older → STALE; equal with a
 *   different projection hash → CONFLICT (not applied, flagged); equal and identical → DUPLICATE.
 * - Items and amounts never change after ingestion (M2-D3 freezes items outside DRAFT, and COD
 *   expected amounts must not change silently): an edit becomes an `order_revisions` row and a
 *   STOREFRONT_CONFLICT exception.
 * - Status follows DR-016 only along legal edges (ORDER_EDGES and their guards). Anything the
 *   mapping cannot apply keeps the commercial status and is flagged; nothing is best-effort.
 * - Exceptions are opened by the rules consumer from the outbox events written here.
 */

export type StorefrontIntent =
  | { kind: 'NOT_INGESTED' }
  | { kind: 'SET'; status: 'CONFIRMED' | 'ON_HOLD' }
  | { kind: 'COMPLETED' }
  | { kind: 'CANCELLED' }
  | { kind: 'UNMAPPED' };

export type StorefrontConflictReason =
  'COMMERCIAL_EDIT' | 'CANCEL_BLOCKED' | 'STATUS_REGRESSED' | 'SAME_MODIFIED_TIME';

export interface StorefrontOrderInput {
  workspaceId: string;
  integrationId: string;
  externalId: string;
  sourceStatus: string;
  intent: StorefrontIntent;
  placedAt: Date;
  modifiedAt: Date;
  paymentMethod: 'COD' | 'PREPAID';
  currency: 'EGP';
  itemsSubtotalMinor: bigint;
  shippingChargedToCustomerMinor: bigint;
  discountMinor: bigint;
  codAmountDueMinor: bigint;
  prepaidAmountMinor: bigint;
  items: {
    lineNo: number;
    sku: string | null;
    name: string;
    quantity: number;
    unitPriceMinor: bigint;
  }[];
  customer: {
    externalCustomerId: string | null;
    name: string;
    phone: string | null;
    address: { line1?: string; city?: string; governorate?: string };
  };
  projectionSha256: string;
  /** The inbox row this revision came from (history `source_event_id`, exception evidence). */
  sourceEventId: string;
  now: Date;
}

export type StorefrontResult =
  | { outcome: 'CREATED'; orderId: string; orderNumber: number; status: OrderStatus }
  | {
      outcome: 'APPLIED';
      orderId: string;
      status: OrderStatus;
      statusChanged: boolean;
      conflicts: StorefrontConflictReason[];
    }
  | { outcome: 'DUPLICATE'; orderId: string }
  | { outcome: 'STALE'; orderId: string }
  | { outcome: 'CONFLICT'; orderId: string }
  | { outcome: 'NOT_INGESTED'; reason: 'STATUS_NOT_INGESTED' | 'UNMAPPED_STATUS' };

const SOURCE = 'WOOCOMMERCE' as const;
const SYSTEM = { type: 'SYSTEM' as const };

/** D-1: a storefront "completed" is not proof of delivery. Shown on the timeline as the reason. */
export const COMPLETED_WITHOUT_EVIDENCE =
  'The storefront reports "completed", but no shipment was picked up, so the order stays CONFIRMED.';

export const COMPLETED_RELEASES_HOLD =
  'The storefront reports "completed", which ends the hold; no shipment was picked up, so the order is not fulfilled.';

const ITEM_ORDER = { orderBy: { lineNo: 'asc' } } as const;

export async function applyStorefrontOrderInTx(
  tx: Tx,
  input: StorefrontOrderInput,
): Promise<StorefrontResult> {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`storefront:${input.integrationId}:${input.externalId}`}, 0))`;
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "orders"
     WHERE "workspace_id" = ${input.workspaceId}::uuid AND "source" = 'WOOCOMMERCE'
       AND "integration_id" = ${input.integrationId}::uuid AND "external_id" = ${input.externalId}
       FOR UPDATE`;
  const orderId = locked[0]?.id;
  return orderId ? applyToExisting(tx, input, orderId) : create(tx, input);
}

// -------------------------------------------------------------------------------------------------
// New orders
// -------------------------------------------------------------------------------------------------

async function create(tx: Tx, input: StorefrontOrderInput): Promise<StorefrontResult> {
  const { intent, workspaceId, now } = input;
  if (intent.kind === 'NOT_INGESTED')
    return { outcome: 'NOT_INGESTED', reason: 'STATUS_NOT_INGESTED' };
  if (intent.kind === 'UNMAPPED') {
    await unmappedStatusEvent(tx, input, null);
    return { outcome: 'NOT_INGESTED', reason: 'UNMAPPED_STATUS' };
  }
  const status: OrderStatus =
    intent.kind === 'SET' ? intent.status : intent.kind === 'CANCELLED' ? 'CANCELLED' : 'CONFIRMED';
  const reason =
    intent.kind === 'COMPLETED'
      ? COMPLETED_WITHOUT_EVIDENCE
      : intent.kind === 'CANCELLED'
        ? `The storefront reports "${input.sourceStatus}".`
        : intent.status === 'ON_HOLD'
          ? 'The storefront has the order on hold.'
          : null;

  const customerId = await customerFor(tx, input);
  const orderNumber = await allocateOrderNumbers(tx, workspaceId, 1);
  const orderId = uuidv7(now.getTime());
  await tx.order.create({
    data: {
      id: orderId,
      workspaceId,
      orderNumber,
      source: SOURCE,
      integrationId: input.integrationId,
      externalId: input.externalId,
      sourceStatus: input.sourceStatus,
      sourceModifiedAt: input.modifiedAt,
      sourcePayloadSha256: input.projectionSha256,
      customerId,
      shippingAddressJson: orderAddressSnapshot(input.customer.address),
      status,
      // ON_HOLD needs the status it resumes to; a storefront hold starts from CONFIRMED.
      heldFromStatus: status === 'ON_HOLD' ? 'CONFIRMED' : null,
      paymentMethod: input.paymentMethod,
      itemsSubtotalMinor: input.itemsSubtotalMinor,
      shippingChargedToCustomerMinor: input.shippingChargedToCustomerMinor,
      discountMinor: input.discountMinor,
      codAmountDueMinor: input.codAmountDueMinor,
      prepaidAmountMinor: input.prepaidAmountMinor,
      currency: input.currency,
      placedAt: input.placedAt,
      createdAt: now,
      updatedAt: now,
    },
  });
  await tx.orderItem.createMany({
    data: input.items.map((item) => ({
      workspaceId,
      orderId,
      lineNo: item.lineNo,
      sku: item.sku,
      name: item.name,
      quantity: item.quantity,
      unitPriceMinor: item.unitPriceMinor,
    })),
  });
  await tx.orderStatusHistory.create({
    data: {
      workspaceId,
      orderId,
      fromStatus: null,
      toStatus: status,
      actorType: 'SYSTEM',
      actorUserId: null,
      reason,
      source: SOURCE,
      sourceEventId: input.sourceEventId,
      occurredAt: now,
    },
  });
  await tx.orderRevision.create({
    data: {
      workspaceId,
      orderId,
      revisionNo: 1,
      source: SOURCE,
      payloadHash: input.projectionSha256,
      diffJson: {
        kind: 'CREATED',
        sourceStatus: input.sourceStatus,
        sourceModifiedAt: input.modifiedAt.toISOString(),
        status,
      },
      receivedAt: now,
    },
  });
  await tx.outboxEvent.create({
    data: {
      workspaceId,
      aggregateType: 'order',
      aggregateId: orderId,
      eventType: 'order.ingested',
      payloadJson: { to: status, source: SOURCE, aggregateVersion: 1 },
    },
  });
  await recordAudit(tx, {
    workspaceId,
    actor: SYSTEM,
    action: 'order.created',
    target: { type: 'order', id: orderId },
    summary: { orderNumber, source: SOURCE, status, itemsCount: input.items.length },
  });
  return { outcome: 'CREATED', orderId, orderNumber, status };
}

/**
 * D-4: the storefront customer ID inside this integration, else the normalized phone inside the
 * workspace, else a new customer. The storefront owns its customers' contact data, so a matched
 * customer takes the newest name, phone and address. Anonymized customers are never reused.
 *
 * M7 (D-5, R-041): a phone match is reused only when the name also agrees (Unicode-normalized,
 * spaces collapsed, case-folded). Two people sharing one phone (a family, a shop counter) stay two
 * customers. Each order keeps its own delivery address in any case.
 */
async function customerFor(tx: Tx, input: StorefrontOrderInput): Promise<string> {
  const { workspaceId, integrationId, now } = input;
  const columns = customerColumns({
    name: input.customer.name,
    phone: input.customer.phone ?? undefined,
    address: input.customer.address,
  });
  const externalCustomerId = input.customer.externalCustomerId;
  let externalIdFree = externalCustomerId !== null;
  if (externalCustomerId) {
    const known = await tx.customer.findFirst({
      where: { workspaceId, integrationId, externalCustomerId },
      select: { id: true, anonymizedAt: true },
    });
    if (known && !known.anonymizedAt) {
      await tx.customer.update({ where: { id: known.id }, data: { ...columns, updatedAt: now } });
      return known.id;
    }
    // An anonymized customer keeps its storefront ID; the new customer is created without one.
    if (known) externalIdFree = false;
  }
  if (columns.phoneE164) {
    const candidates = await tx.customer.findMany({
      where: { workspaceId, phoneE164: columns.phoneE164, anonymizedAt: null },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: { id: true, externalCustomerId: true, displayName: true },
      take: 50,
    });
    const samePhone = candidates.find((c) => sameName(c.displayName, columns.displayName));
    if (samePhone) {
      const link =
        externalIdFree && samePhone.externalCustomerId === null
          ? { integrationId, externalCustomerId }
          : {};
      await tx.customer.update({
        where: { id: samePhone.id },
        data: { ...columns, ...link, updatedAt: now },
      });
      return samePhone.id;
    }
  }
  const id = uuidv7(now.getTime());
  await tx.customer.create({
    data: {
      id,
      workspaceId,
      ...columns,
      ...(externalIdFree ? { integrationId, externalCustomerId } : {}),
      createdAt: now,
      updatedAt: now,
    },
  });
  return id;
}

// -------------------------------------------------------------------------------------------------
// Existing orders
// -------------------------------------------------------------------------------------------------

type ExistingOrder = Prisma.OrderGetPayload<{
  include: { items: typeof ITEM_ORDER; customer: { select: { anonymizedAt: true } } };
}>;

/** Fields whose change after ingestion is an edit the storefront cannot apply (docs/02 §6.1). */
function commercialChanges(row: ExistingOrder, input: StorefrontOrderInput): string[] {
  const changed: string[] = [];
  const amounts = [
    'itemsSubtotalMinor',
    'shippingChargedToCustomerMinor',
    'discountMinor',
    'codAmountDueMinor',
    'prepaidAmountMinor',
  ] as const;
  for (const field of amounts) if (row[field] !== input[field]) changed.push(field);
  if (row.paymentMethod !== input.paymentMethod) changed.push('paymentMethod');
  const items = (
    list: {
      lineNo: number;
      sku: string | null;
      name: string;
      quantity: number;
      unitPriceMinor: bigint;
    }[],
  ) =>
    JSON.stringify(
      list.map((i) => [i.lineNo, i.sku, i.name, i.quantity, String(i.unitPriceMinor)]),
    );
  if (items(row.items) !== items(input.items)) changed.push('items');
  return changed;
}

interface StatusPlan {
  to: OrderStatus | null;
  reason: string | null;
  conflict: StorefrontConflictReason | null;
  unmapped: boolean;
}

/** DR-016 / D-1 for an order that already exists, given its shipment facts. */
function planStatus(
  row: ExistingOrder,
  facts: OrderFacts,
  liveShipments: number,
  input: StorefrontOrderInput,
): StatusPlan {
  const none: StatusPlan = { to: null, reason: null, conflict: null, unmapped: false };
  const { intent } = input;
  switch (intent.kind) {
    case 'UNMAPPED':
      return { ...none, unmapped: true };
    case 'NOT_INGESTED':
      // The storefront moved an ingested order back to pending or failed: nothing to apply.
      return { ...none, conflict: 'STATUS_REGRESSED' };
    case 'SET':
      if (intent.status === 'CONFIRMED' && row.status === 'ON_HOLD' && row.heldFromStatus) {
        return { ...none, to: row.heldFromStatus, reason: 'The storefront released the hold.' };
      }
      if (
        intent.status === 'ON_HOLD' &&
        (row.status === 'CONFIRMED' || row.status === 'PROCESSING')
      ) {
        return { ...none, to: 'ON_HOLD', reason: 'The storefront put the order on hold.' };
      }
      return none;
    case 'COMPLETED':
      if (row.status === 'PROCESSING' && facts.hasPickedUpShipment) {
        return {
          ...none,
          to: 'FULFILLED',
          reason: 'The storefront reports "completed" and a shipment was picked up.',
        };
      }
      // INT-WOO-V01: a store moves on-hold orders straight to "completed". That ends the hold
      // (the store no longer has one); without shipment evidence it is not fulfilment (D-1).
      if (row.status === 'ON_HOLD' && row.heldFromStatus) {
        return { ...none, to: row.heldFromStatus, reason: COMPLETED_RELEASES_HOLD };
      }
      return none;
    case 'CANCELLED': {
      if (row.status === 'CANCELLED') return none;
      const reason = `The storefront reports "${input.sourceStatus}".`;
      // D-1: cancel only while no shipment exists beyond CREATED. A system actor cannot cancel
      // shipments (M3 needs a person on manual shipment events), so any live shipment blocks it.
      if ((row.status === 'CONFIRMED' || row.status === 'ON_HOLD') && liveShipments === 0) {
        return { ...none, to: 'CANCELLED', reason };
      }
      if (row.status === 'CANCEL_REQUESTED' && facts.allShipmentsCancelledOrReturned) {
        return { ...none, to: 'CANCELLED', reason };
      }
      return { ...none, conflict: 'CANCEL_BLOCKED' };
    }
  }
}

async function applyToExisting(
  tx: Tx,
  input: StorefrontOrderInput,
  orderId: string,
): Promise<StorefrontResult> {
  const { workspaceId, now } = input;
  const row = await tx.order.findFirst({
    where: { id: orderId, workspaceId },
    include: { items: ITEM_ORDER, customer: { select: { anonymizedAt: true } } },
  });
  if (!row) throw new Error('locked storefront order disappeared');

  const stored = row.sourceModifiedAt?.getTime() ?? null;
  const incoming = input.modifiedAt.getTime();
  if (stored !== null && incoming < stored) return { outcome: 'STALE', orderId };
  if (stored !== null && incoming === stored) {
    if (row.sourcePayloadSha256 === input.projectionSha256)
      return { outcome: 'DUPLICATE', orderId };
    await conflictEvent(tx, input, row, 'SAME_MODIFIED_TIME', null, []);
    return { outcome: 'CONFLICT', orderId };
  }

  // A newer revision. Shipment rows are locked before their facts are read (as for user changes).
  await lockOrderShipmentsInTx(tx, workspaceId, orderId);
  const shipments = await orderShipmentFacts(tx, workspaceId, orderId);
  const liveShipments = await tx.shipment.count({
    where: { workspaceId, orderId, status: { not: 'CANCELLED' } },
  });
  const facts: OrderFacts = {
    status: row.status,
    heldFromStatus: row.heldFromStatus,
    itemsCount: row.items.length,
    totalsConsistent: true,
    hasActiveShipment: shipments.hasActiveShipment,
    hasPickedUpShipment: shipments.hasPickedUpShipment,
    allShipmentsCancelledOrReturned: shipments.allCancelledOrReturned,
    closeBlocker: null,
  };
  const commercial = commercialChanges(row, input);
  const plan = planStatus(row, facts, liveShipments, input);
  const conflicts: StorefrontConflictReason[] = [];
  if (commercial.length > 0) conflicts.push('COMMERCIAL_EDIT');
  if (plan.conflict) conflicts.push(plan.conflict);

  let to = plan.to;
  let outboxEvent: string | null = null;
  if (to) {
    const check = checkTransition(facts, to);
    if (check.ok) outboxEvent = check.outboxEvent;
    else {
      // Defensive: the plan only proposes legal edges; if a guard says no, flag instead of forcing.
      to = null;
      if (input.intent.kind === 'CANCELLED') conflicts.push('CANCEL_BLOCKED');
    }
  }

  const revisionNo =
    ((await tx.orderRevision.aggregate({ where: { orderId }, _max: { revisionNo: true } }))._max
      .revisionNo ?? 0) + 1;
  await tx.orderRevision.create({
    data: {
      workspaceId,
      orderId,
      revisionNo,
      source: SOURCE,
      payloadHash: input.projectionSha256,
      diffJson: {
        kind: 'UPDATED',
        sourceStatus: { from: row.sourceStatus, to: input.sourceStatus },
        sourceModifiedAt: input.modifiedAt.toISOString(),
        status: to ? { from: row.status, to } : null,
        // Changed commercial fields are recorded, never applied (amounts stay as ingested).
        commercialChanges: commercial,
        commercialApplied: false,
      },
      receivedAt: now,
    },
  });

  await tx.order.update({
    where: { id: orderId },
    data: {
      sourceStatus: input.sourceStatus,
      sourceModifiedAt: input.modifiedAt,
      sourcePayloadSha256: input.projectionSha256,
      ...(to
        ? {
            status: to,
            heldFromStatus: to === 'ON_HOLD' ? row.status : null,
            version: { increment: 1 },
            updatedByUserId: null,
          }
        : {}),
      updatedAt: now,
    },
  });
  // The storefront owns its customers' contact data (D-4); anonymized customers stay anonymized.
  if (!row.customer.anonymizedAt) {
    // D-5: the store's latest delivery address for this order, on this order only.
    await tx.order.update({
      where: { id: orderId },
      data: { shippingAddressJson: orderAddressSnapshot(input.customer.address) },
    });
    await tx.customer.update({
      where: { id: row.customerId },
      data: {
        ...customerColumns({
          name: input.customer.name,
          phone: input.customer.phone ?? undefined,
          address: input.customer.address,
        }),
        updatedAt: now,
      },
    });
  }

  if (to && outboxEvent) {
    await tx.orderStatusHistory.create({
      data: {
        workspaceId,
        orderId,
        fromStatus: row.status,
        toStatus: to,
        actorType: 'SYSTEM',
        actorUserId: null,
        reason: plan.reason,
        source: SOURCE,
        sourceEventId: input.sourceEventId,
        occurredAt: now,
      },
    });
    await tx.outboxEvent.create({
      data: {
        workspaceId,
        aggregateType: 'order',
        aggregateId: orderId,
        eventType: outboxEvent,
        payloadJson: {
          from: row.status,
          to,
          reason: plan.reason,
          source: SOURCE,
          aggregateVersion: row.version + 1,
        },
      },
    });
    await recordAudit(tx, {
      workspaceId,
      actor: SYSTEM,
      action: 'order.transitioned',
      target: { type: 'order', id: orderId },
      summary: { orderNumber: row.orderNumber, from: row.status, to, source: SOURCE },
    });
  }
  for (const reason of conflicts) {
    await conflictEvent(
      tx,
      input,
      row,
      reason,
      revisionNo,
      reason === 'COMMERCIAL_EDIT' ? commercial : [],
    );
  }
  if (plan.unmapped) await unmappedStatusEvent(tx, input, orderId);
  return {
    outcome: 'APPLIED',
    orderId,
    status: to ?? row.status,
    statusChanged: to !== null,
    conflicts,
  };
}

// -------------------------------------------------------------------------------------------------
// Outbox events the exception rules turn into STOREFRONT_CONFLICT / UNMAPPED_STATUS
// -------------------------------------------------------------------------------------------------

async function conflictEvent(
  tx: Tx,
  input: StorefrontOrderInput,
  row: { id: string; status: OrderStatus },
  reason: StorefrontConflictReason,
  revisionNo: number | null,
  fields: string[],
): Promise<void> {
  await tx.outboxEvent.create({
    data: {
      workspaceId: input.workspaceId,
      aggregateType: 'order',
      aggregateId: row.id,
      eventType: 'order.storefront_conflict',
      payloadJson: {
        reason,
        status: row.status,
        sourceStatus: input.sourceStatus,
        sourceModifiedAt: input.modifiedAt.toISOString(),
        revisionNo,
        fields,
        inboxId: input.sourceEventId,
      },
    },
  });
}

async function unmappedStatusEvent(
  tx: Tx,
  input: StorefrontOrderInput,
  orderId: string | null,
): Promise<void> {
  await tx.outboxEvent.create({
    data: {
      workspaceId: input.workspaceId,
      aggregateType: 'integration',
      aggregateId: input.integrationId,
      eventType: 'integration.unmapped_status',
      payloadJson: {
        sourceStatus: input.sourceStatus,
        externalId: input.externalId,
        orderId,
        inboxId: input.sourceEventId,
      },
    },
  });
}
