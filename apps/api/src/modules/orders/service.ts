import { z } from 'zod';
import {
  canReach,
  categoriesVisibleTo,
  minorToDecimalString,
  type CreateOrderRequest,
  type Note,
  type Order,
  type OrderExportQuery,
  type OrderListItem,
  type OrderListQuery,
  type OrderStatus,
  type OrderTransitionRequest,
  type TimelineEntry,
  type TimelineQuery,
  type TimelineResponse,
  type UpdateOrderRequest,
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
import { hmacBase64Url, safeEqual, sha256Hex } from '../../infra/crypto.js';
import type { Prisma, Db, Tx } from '../../infra/db.js';
import { uuidv7 } from '../../infra/ids.js';
import { recordAudit } from '../audit/index.js';
import {
  canRevealNow,
  customerColumns,
  exportContact,
  maskedCustomer,
  maskPhone,
  orderAddressSnapshot,
} from '../customers/index.js';
import { hasAssignedActiveException } from '../exceptions/index.js';
import {
  cancelPreHandoverShipmentsInTx,
  lockOrderShipmentsInTx,
  orderShipmentFacts,
} from '../shipments/index.js';
import { confirmActorInTx, type InTx, type Meta } from '../workspaces/index.js';
import { amountRuleViolations, computeAmounts } from './money.js';
import {
  allowedTransitions,
  checkTransition,
  NO_SHIPMENT_FACTS,
  reasonRequired,
  type OrderFacts,
} from './state-machine.js';

const uuid = z.uuid();
/** Exact database time with microseconds, as the timeline cursor carries it. */
const MICRO_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

const ORDER_INCLUDE = {
  items: { orderBy: { lineNo: 'asc' } },
  customer: {
    select: {
      id: true,
      displayName: true,
      phoneE164: true,
      phoneRaw: true,
      addressJson: true,
      anonymizedAt: true,
    },
  },
} satisfies Prisma.OrderInclude;

type OrderRow = Prisma.OrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

type ShipmentSideFacts = Pick<
  OrderFacts,
  'hasActiveShipment' | 'hasPickedUpShipment' | 'allShipmentsCancelledOrReturned' | 'closeBlocker'
>;

/** An order as the detail view needs it: the row, the O8–O13 facts and the caller's reveal right. */
type OrderView = OrderRow & { side: ShipmentSideFacts; canRevealPii: boolean };

/** O13 waiting period after the last delivery or return (docs/02 §6.1, "configurable"). */
export const ORDER_CLOSE_AFTER_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const NOT_ACTIVE_EXCEPTION: ('RESOLVED' | 'CLOSED')[] = ['RESOLVED', 'CLOSED'];

/** Shipment and exception facts for O8–O13, read in the caller's transaction (or snapshot). */
async function loadSideFacts(
  db: Db | Tx,
  workspaceId: string,
  orderId: string,
  status: OrderStatus,
  now: Date,
): Promise<ShipmentSideFacts> {
  const shipments = await orderShipmentFacts(db, workspaceId, orderId);
  let closeBlocker: string | null = null;
  if (status === 'FULFILLED') {
    if (!shipments.allTerminal) {
      closeBlocker = 'Some shipments are still with the carrier.';
    } else {
      // "No non-terminal exception": a RESOLVED exception can still be reopened.
      const openExceptions = await db.exception.count({
        where: {
          workspaceId,
          status: { not: 'CLOSED' },
          OR: [{ orderId }, { shipment: { orderId } }],
        },
      });
      // M4 (docs/02 O13): "no non-terminal return" either.
      const openReturns = await db.return.count({
        where: { workspaceId, orderId, status: { notIn: ['CLOSED', 'REJECTED', 'CANCELLED'] } },
      });
      if (openExceptions > 0) {
        closeBlocker = 'Exceptions on this order are not closed yet.';
      } else if (openReturns > 0) {
        closeBlocker = 'Returns on this order are not finished yet.';
      } else {
        const fulfilled = shipments.lastDeliveredAt
          ? null
          : await db.orderStatusHistory.findFirst({
              where: { workspaceId, orderId, toStatus: 'FULFILLED' },
              orderBy: { occurredAt: 'desc' },
              select: { occurredAt: true },
            });
        const since = shipments.lastDeliveredAt ?? fulfilled?.occurredAt ?? null;
        if (!since || now.getTime() - since.getTime() < ORDER_CLOSE_AFTER_DAYS * DAY_MS) {
          closeBlocker = `Orders can be closed ${ORDER_CLOSE_AFTER_DAYS} days after the last delivery.`;
        }
      }
    }
  }
  return {
    hasActiveShipment: shipments.hasActiveShipment,
    hasPickedUpShipment: shipments.hasPickedUpShipment,
    allShipmentsCancelledOrReturned: shipments.allCancelledOrReturned,
    closeBlocker,
  };
}

/**
 * D6 (M3): OWNER and OPERATIONS_MANAGER may reveal any order's contact; a SUPPORT_AGENT only while
 * an active exception linked to the order (or one of its shipments) is assigned to them.
 */
async function mayRevealOrderContact(
  db: Db | Tx,
  membership: Pick<MembershipContext, 'id' | 'workspaceId' | 'role'>,
  orderId: string,
): Promise<boolean> {
  if (canRevealNow(membership)) return true;
  if (membership.role !== 'SUPPORT_AGENT') return false;
  const member = await db.membership.findUnique({
    where: { id: membership.id },
    select: { userId: true },
  });
  if (!member) return false;
  return hasAssignedActiveException(db, {
    workspaceId: membership.workspaceId,
    userId: member.userId,
    orderId,
  });
}

function factsOf(
  row: {
    status: OrderStatus;
    heldFromStatus: OrderStatus | null;
    itemsSubtotalMinor: bigint;
    shippingChargedToCustomerMinor: bigint;
    discountMinor: bigint;
    codAmountDueMinor: bigint;
    prepaidAmountMinor: bigint;
    itemsCount: number;
  },
  side: ShipmentSideFacts = NO_SHIPMENT_FACTS,
): OrderFacts {
  const total = row.itemsSubtotalMinor + row.shippingChargedToCustomerMinor - row.discountMinor;
  return {
    status: row.status,
    heldFromStatus: row.heldFromStatus,
    itemsCount: row.itemsCount,
    totalsConsistent: total >= 0n && row.codAmountDueMinor + row.prepaidAmountMinor === total,
    ...side,
  };
}

/** Notes on orders: FINANCE is scoped to COD-linked entities (docs/02 §5), none exist in M2. */
/**
 * A storefront revision (storefront.ts writes `kind` CREATED or UPDATED) as the timeline shows it;
 * manual draft edits have no `kind` and get nothing here. Stored JSON is read defensively.
 */
function storeRevisionOf(diff: unknown): {
  storeRevision?: {
    kind: 'CREATED' | 'UPDATED';
    storeStatus: string | null;
    changedFields: string[];
  };
} {
  if (typeof diff !== 'object' || diff === null) return {};
  const d = diff as { kind?: unknown; sourceStatus?: unknown; commercialChanges?: unknown };
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  if (d.kind === 'CREATED') {
    return {
      storeRevision: { kind: 'CREATED', storeStatus: text(d.sourceStatus), changedFields: [] },
    };
  }
  if (d.kind === 'UPDATED') {
    const to =
      typeof d.sourceStatus === 'object' && d.sourceStatus !== null
        ? text((d.sourceStatus as { to?: unknown }).to)
        : null;
    const changed = Array.isArray(d.commercialChanges)
      ? d.commercialChanges.filter((f): f is string => typeof f === 'string')
      : [];
    return { storeRevision: { kind: 'UPDATED', storeStatus: to, changedFields: changed } };
  }
  return {};
}

function canAddNoteNow(membership: Pick<MembershipContext, 'role'>): boolean {
  return canReach(membership.role, 'note.create') && membership.role !== 'FINANCE';
}

/**
 * Phone-suffix search can reveal a 4th digit of any customer, so it stays with the roles that may
 * reveal every contact (M2-D5). SUPPORT_AGENT's scoped reveal (D6) is per order, not a search.
 */
function canSearchPhone(membership: Pick<MembershipContext, 'role'>): boolean {
  return canRevealNow(membership);
}

export function toOrderDto(
  row: OrderRow & Partial<Pick<OrderView, 'side' | 'canRevealPii'>>,
  membership: Pick<MembershipContext, 'role'>,
): Order {
  const facts = factsOf({ ...row, itemsCount: row.items.length }, row.side);
  const allowed = allowedTransitions(facts, membership.role);
  const total = row.itemsSubtotalMinor + row.shippingChargedToCustomerMinor - row.discountMinor;
  return {
    id: row.id,
    orderNumber: row.orderNumber,
    source: row.source,
    externalId: row.externalId,
    importBatchId: row.importBatchId,
    status: row.status,
    heldFromStatus: row.heldFromStatus,
    paymentMethod: row.paymentMethod,
    placedAt: row.placedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
    customer: maskedCustomer(row.customer, row.shippingAddressJson),
    items: row.items.map((item) => ({
      id: item.id,
      lineNo: item.lineNo,
      sku: item.sku,
      name: item.name,
      quantity: item.quantity,
      unitPriceMinor: item.unitPriceMinor.toString(),
      lineTotalMinor: (BigInt(item.quantity) * item.unitPriceMinor).toString(),
    })),
    amounts: {
      itemsSubtotalMinor: row.itemsSubtotalMinor.toString(),
      shippingChargedToCustomerMinor: row.shippingChargedToCustomerMinor.toString(),
      discountMinor: row.discountMinor.toString(),
      orderTotalMinor: total.toString(),
      codAmountDueMinor: row.codAmountDueMinor.toString(),
      prepaidAmountMinor: row.prepaidAmountMinor.toString(),
      currency: 'EGP',
      totalsConsistent: facts.totalsConsistent,
    },
    allowedTransitions: allowed,
    reasonRequiredFor: allowed.filter((to) => reasonRequired(facts, to)),
    capabilities: {
      canEdit:
        canReach(membership.role, 'order.create') &&
        row.source === 'MANUAL' &&
        row.status === 'DRAFT',
      canAddNote: canAddNoteNow(membership),
      canRevealPii: row.canRevealPii ?? canRevealNow(membership),
      // Mirrors the shipment creation guard (FR-018); the server re-checks it.
      canAddShipment:
        canReach(membership.role, 'shipment.manage') &&
        row.status !== 'DRAFT' &&
        row.status !== 'CANCELLED' &&
        row.status !== 'CLOSED',
      // M4: the returnable-quantity check (DR-050) runs on the server when the return is created.
      canCreateReturn:
        canReach(membership.role, 'return.create') &&
        row.status !== 'DRAFT' &&
        row.status !== 'CANCELLED' &&
        row.status !== 'CLOSED',
      canAnonymizeCustomer:
        canReach(membership.role, 'data_subject.request.execute') && !row.customer.anonymizedAt,
    },
  };
}

/** Allocates `count` consecutive order numbers for the workspace (M2-D6). Returns the first. */
export async function allocateOrderNumbers(
  tx: Tx,
  workspaceId: string,
  count: number,
): Promise<number> {
  const rows = await tx.$queryRaw<{ last_value: number }[]>`
    INSERT INTO "order_number_counters" ("workspace_id", "last_value")
    VALUES (${workspaceId}::uuid, ${1000 + count})
    ON CONFLICT ("workspace_id") DO UPDATE
      SET "last_value" = "order_number_counters"."last_value" + ${count}
    RETURNING "last_value"`;
  const last = rows[0]?.last_value;
  if (last === undefined) throw new Error('order number allocation returned no row');
  return Number(last) - count + 1;
}

async function lockOrder(tx: Tx, workspaceId: string, orderId: string): Promise<OrderRow | null> {
  if (!uuid.safeParse(orderId).success) return null;
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "orders" WHERE "workspace_id" = ${workspaceId}::uuid AND "id" = ${orderId}::uuid FOR UPDATE`;
  if (locked.length === 0) return null;
  return tx.order.findFirst({ where: { id: orderId, workspaceId }, include: ORDER_INCLUDE });
}

const AMOUNT_POINTER: Record<string, string> = {
  DISCOUNT_TOO_LARGE: '/discountMinor',
  COD_ON_PREPAID: '/codAmountDueMinor',
  AMOUNT_TOO_LARGE: '/items',
};
const AMOUNT_MESSAGE: Record<string, string> = {
  DISCOUNT_TOO_LARGE: 'Discount cannot be larger than the items plus shipping.',
  COD_ON_PREPAID: 'A prepaid order cannot have a COD amount due.',
  AMOUNT_TOO_LARGE: 'The order amount is too large.',
};

interface CursorPayload {
  v: string;
  i: string;
  f: string;
}

/** Timeline position: exact time (microseconds), entry id, and the order it belongs to. */
interface TimelineCursor {
  t: string;
  i: string;
  o: string;
}

export class OrderService {
  constructor(private readonly deps: Deps) {}

  private get secret(): Buffer {
    return this.deps.config.sessionSecret;
  }

  /** Signed, opaque cursors. The domain keeps a list cursor from being accepted as a timeline one. */
  private sign(domain: string, payload: object): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${hmacBase64Url(this.secret, `${domain}:${body}`)}`;
  }

  private verify(domain: string, cursor: string): Record<string, unknown> {
    const [body, signature, extra] = cursor.split('.');
    if (
      !body ||
      !signature ||
      extra !== undefined ||
      !safeEqual(signature, hmacBase64Url(this.secret, `${domain}:${body}`))
    ) {
      throw problems.malformed('The cursor is not valid.');
    }
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
  }

  private encodeCursor(payload: CursorPayload): string {
    return this.sign('orders-cursor', payload);
  }

  private decodeCursor(cursor: string): CursorPayload {
    const parsed = this.verify('orders-cursor', cursor) as unknown as CursorPayload;
    if (
      typeof parsed.v !== 'string' ||
      typeof parsed.i !== 'string' ||
      !uuid.safeParse(parsed.i).success
    ) {
      throw problems.malformed('The cursor is not valid.');
    }
    return parsed;
  }

  private assertAmountRules(input: Parameters<typeof amountRuleViolations>[0]): void {
    const violations = amountRuleViolations(input);
    if (violations.length > 0) {
      throw problems.validation(
        violations.map((code) => ({
          pointer: AMOUNT_POINTER[code] ?? '/',
          code,
          message: AMOUNT_MESSAGE[code] ?? code,
        })),
      );
    }
  }

  private async load(
    db: Db | Tx,
    membership: MembershipContext,
    orderId: string,
  ): Promise<OrderView> {
    if (!uuid.safeParse(orderId).success) throw problems.notFound();
    const row = await db.order.findFirst({
      where: { id: orderId, workspaceId: membership.workspaceId },
      include: ORDER_INCLUDE,
    });
    if (!row) throw problems.notFound();
    // Sequential: `db` may be a transaction (one connection).
    const side = await loadSideFacts(
      db,
      membership.workspaceId,
      row.id,
      row.status,
      this.deps.now(),
    );
    const canRevealPii = await mayRevealOrderContact(db, membership, row.id);
    return { ...row, side, canRevealPii };
  }

  /** FR-011, O1: a manual order starts as DRAFT. Idempotency-Key is enforced by the route. */
  async create(
    membership: MembershipContext,
    auth: AuthContext,
    input: CreateOrderRequest,
    meta: Meta,
    inTx?: InTx<Order>,
  ): Promise<Order> {
    const items = input.items.map((item) => ({
      ...item,
      unitPriceMinor: BigInt(item.unitPriceMinor),
    }));
    const amounts = {
      items,
      shippingChargedToCustomerMinor: BigInt(input.shippingChargedToCustomerMinor),
      discountMinor: BigInt(input.discountMinor),
      codAmountDueMinor: BigInt(input.codAmountDueMinor),
      prepaidAmountMinor: BigInt(input.prepaidAmountMinor),
      paymentMethod: input.paymentMethod,
    };
    this.assertAmountRules(amounts);
    const { itemsSubtotalMinor } = computeAmounts(amounts);
    const workspaceId = membership.workspaceId;
    const now = this.deps.now();

    return this.deps.db.$transaction(async (tx) => {
      const actor = await confirmActorInTx(tx, membership, 'order.create');
      const orderNumber = await allocateOrderNumbers(tx, workspaceId, 1);
      const customerId = uuidv7(now.getTime());
      const orderId = uuidv7(now.getTime());
      await tx.customer.create({
        data: { id: customerId, workspaceId, ...customerColumns(input.customer) },
      });
      await tx.order.create({
        data: {
          id: orderId,
          workspaceId,
          orderNumber,
          source: 'MANUAL',
          customerId,
          shippingAddressJson: orderAddressSnapshot(input.customer.address),
          status: 'DRAFT',
          paymentMethod: input.paymentMethod,
          itemsSubtotalMinor,
          shippingChargedToCustomerMinor: amounts.shippingChargedToCustomerMinor,
          discountMinor: amounts.discountMinor,
          codAmountDueMinor: amounts.codAmountDueMinor,
          prepaidAmountMinor: amounts.prepaidAmountMinor,
          currency: 'EGP',
          placedAt: new Date(input.placedAt),
          createdByUserId: auth.user.id,
          updatedByUserId: auth.user.id,
          createdAt: now,
          updatedAt: now,
        },
      });
      await tx.orderItem.createMany({
        data: items.map((item, index) => ({
          workspaceId,
          orderId,
          lineNo: index + 1,
          sku: item.sku ?? null,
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
          toStatus: 'DRAFT',
          actorType: 'USER',
          actorUserId: auth.user.id,
          source: 'MANUAL',
          requestId: meta.requestId,
          occurredAt: now,
        },
      });
      await tx.outboxEvent.create({
        data: {
          workspaceId,
          aggregateType: 'order',
          aggregateId: orderId,
          eventType: 'order.created',
          payloadJson: { to: 'DRAFT', source: 'MANUAL', aggregateVersion: 1 },
          requestId: meta.requestId,
        },
      });
      await recordAudit(tx, {
        workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'order.created',
        target: { type: 'order', id: orderId },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: {
          orderNumber,
          itemsCount: items.length,
          codAmountDueMinor: input.codAmountDueMinor,
        },
      });
      const dto = toOrderDto(await this.load(tx, membership, orderId), actor);
      await inTx?.(tx, dto);
      return dto;
    });
  }

  async get(membership: MembershipContext, orderId: string): Promise<Order> {
    return toOrderDto(await this.load(this.deps.db, membership, orderId), membership);
  }

  /** FR-013: server-side filters, whitelisted sorts, signed keyset cursor bound to the filters. */
  async list(
    membership: MembershipContext,
    query: OrderListQuery,
  ): Promise<{
    data: OrderListItem[];
    page: { nextCursor: string | null; hasMore: boolean; limit: number; totalCount?: number };
  }> {
    if (query.phoneLast4 && !canSearchPhone(membership)) {
      throw problems.forbidden(
        'Searching by phone digits needs permission to see contact details.',
      );
    }
    const workspaceId = membership.workspaceId;
    const filterHash = sha256Hex(
      JSON.stringify([
        workspaceId,
        query.status ?? null,
        query.paymentMethod ?? null,
        query.source ?? null,
        query.from ?? null,
        query.to ?? null,
        query.q ?? null,
        query.phoneLast4 ?? null,
        query.hasOpenException ?? null,
        query.carrierAccountId ?? null,
        query.sort,
      ]),
    ).slice(0, 16);

    const like = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);
    const filters: Prisma.OrderWhereInput[] = [{ workspaceId }];
    if (query.status && query.status.length > 0) filters.push({ status: { in: query.status } });
    if (query.paymentMethod) filters.push({ paymentMethod: query.paymentMethod });
    if (query.source) filters.push({ source: query.source });
    if (query.from) filters.push({ placedAt: { gte: new Date(query.from) } });
    if (query.to) filters.push({ placedAt: { lt: new Date(query.to) } });
    if (query.phoneLast4) filters.push({ customer: { phoneLast4: query.phoneLast4 } });
    // M3: an active exception the caller may see, on the order or on one of its shipments.
    const activeException: Prisma.ExceptionWhereInput = {
      status: { notIn: NOT_ACTIVE_EXCEPTION },
      category: { in: [...categoriesVisibleTo(membership.role)] },
    };
    const withOpenException: Prisma.OrderWhereInput = {
      OR: [
        { exceptions: { some: activeException } },
        { shipments: { some: { exceptions: { some: activeException } } } },
      ],
    };
    if (query.hasOpenException === 'true') filters.push(withOpenException);
    if (query.hasOpenException === 'false') filters.push({ NOT: withOpenException });
    if (query.carrierAccountId) {
      filters.push({ shipments: { some: { carrierAccountId: query.carrierAccountId } } });
    }
    if (query.q) {
      const number = /^#?([0-9]{1,9})$/.exec(query.q);
      filters.push({
        OR: [
          ...(number ? [{ orderNumber: Number(number[1]) }] : []),
          { externalId: { startsWith: like(query.q) } },
          { customer: { displayName: { contains: like(query.q), mode: 'insensitive' } } },
        ],
      });
    }
    const where: Prisma.OrderWhereInput = { AND: filters };

    const field = query.sort.startsWith('updatedAt') ? 'updatedAt' : 'placedAt';
    const direction: Prisma.SortOrder = query.sort.endsWith(':asc') ? 'asc' : 'desc';
    const pageWhere: Prisma.OrderWhereInput[] = [where];
    if (query.cursor) {
      const cursor = this.decodeCursor(query.cursor);
      if (cursor.f !== filterHash) {
        throw new AppError(
          400,
          'CURSOR_FILTER_MISMATCH',
          'Cursor does not match filters',
          'Start again from the first page.',
        );
      }
      const at = new Date(cursor.v);
      if (Number.isNaN(at.getTime())) throw problems.malformed('The cursor is not valid.');
      const op = direction === 'desc' ? 'lt' : 'gt';
      pageWhere.push({ OR: [{ [field]: { [op]: at } }, { [field]: at, id: { [op]: cursor.i } }] });
    }

    const [rows, totalCount] = await Promise.all([
      this.deps.db.order.findMany({
        where: { AND: pageWhere },
        orderBy: [{ [field]: direction }, { id: direction }],
        take: query.limit + 1,
        select: {
          id: true,
          orderNumber: true,
          source: true,
          externalId: true,
          status: true,
          paymentMethod: true,
          placedAt: true,
          updatedAt: true,
          itemsSubtotalMinor: true,
          shippingChargedToCustomerMinor: true,
          discountMinor: true,
          codAmountDueMinor: true,
          customer: {
            select: { displayName: true, phoneE164: true, phoneRaw: true, anonymizedAt: true },
          },
        },
      }),
      query.includeCount === 'true' && !query.cursor
        ? this.deps.db.order.count({ where })
        : Promise.resolve(undefined),
    ]);
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    const flagged = page.length
      ? await this.deps.db.order.findMany({
          where: { workspaceId, id: { in: page.map((row) => row.id) }, ...withOpenException },
          select: { id: true },
        })
      : [];
    const hasOpen = new Set(flagged.map((row) => row.id));
    // M7 slice 7: counted for this page only. Prisma's `_count` grouped the whole order_items
    // table (every workspace) on each page: 637 ms per page at 5,000 items, growing with all data.
    const itemCounts = page.length
      ? await this.deps.db.orderItem.groupBy({
          by: ['orderId'],
          where: { workspaceId, orderId: { in: page.map((row) => row.id) } },
          _count: { _all: true },
        })
      : [];
    const itemsOf = new Map(itemCounts.map((row) => [row.orderId, row._count._all]));
    return {
      data: page.map((row) => ({
        id: row.id,
        orderNumber: row.orderNumber,
        source: row.source,
        externalId: row.externalId,
        status: row.status,
        paymentMethod: row.paymentMethod,
        placedAt: row.placedAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        customerName: row.customer.displayName,
        phoneMasked: row.customer.anonymizedAt
          ? null
          : maskPhone(row.customer.phoneE164, row.customer.phoneRaw),
        itemsCount: itemsOf.get(row.id) ?? 0,
        codAmountDueMinor: row.codAmountDueMinor.toString(),
        orderTotalMinor: (
          row.itemsSubtotalMinor +
          row.shippingChargedToCustomerMinor -
          row.discountMinor
        ).toString(),
        currency: 'EGP' as const,
        hasOpenException: hasOpen.has(row.id),
      })),
      page: {
        nextCursor:
          hasMore && last
            ? this.encodeCursor({ v: last[field].toISOString(), i: last.id, f: filterHash })
            : null,
        hasMore,
        limit: query.limit,
        ...(totalCount !== undefined ? { totalCount } : {}),
      },
    };
  }

  /**
   * FR-052 (M7 D-6): the orders list as a formula-safe CSV, same filters and sort, at most 5,000
   * rows. Contact columns are masked unless a role that may reveal asks for them
   * (`includeContact=true`); every export is audited, with the opt-in and the filter names.
   */
  async exportCsv(
    membership: MembershipContext,
    auth: AuthContext,
    query: OrderExportQuery,
    meta: Meta,
  ): Promise<{ csv: string; fileName: string }> {
    assertOperationalExport(membership);
    const full = query.includeContact === 'true';
    if (full && !canRevealNow(membership)) {
      throw problems.forbidden('Exporting contact details needs permission to see them.');
    }
    const { includeContact: _optIn, ...filters } = query;
    const rows = await collectForExport(
      (cursor, limit) => this.list(membership, { ...filters, limit, cursor }),
      'orders',
    );
    const contacts = new Map<string, ReturnType<typeof exportContact>>();
    for (let start = 0; start < rows.length; start += 500) {
      const ids = rows.slice(start, start + 500).map((row) => row.id);
      const found = await this.deps.db.order.findMany({
        where: { workspaceId: membership.workspaceId, id: { in: ids } },
        select: {
          id: true,
          shippingAddressJson: true,
          customer: { select: ORDER_INCLUDE.customer.select },
        },
      });
      for (const order of found) {
        contacts.set(order.id, exportContact(order.customer, order.shippingAddressJson, full));
      }
    }
    const amount = (minor: string) => minorToDecimalString(BigInt(minor));
    const header = [
      'order_number',
      'source',
      'external_id',
      'status',
      'payment_method',
      'placed_at_utc',
      'updated_at_utc',
      'customer_name',
      full ? 'phone' : 'phone_masked',
      ...(full ? ['address_line1'] : []),
      'city',
      'governorate',
      'items',
      'currency',
      'order_total',
      'cod_amount_due',
      'open_exception',
    ];
    const lines = rows.map((row) => {
      const contact = contacts.get(row.id) ?? { phone: '', line1: '', city: '', governorate: '' };
      return [
        String(row.orderNumber),
        row.source,
        row.externalId ?? '',
        row.status,
        row.paymentMethod,
        exportTime(row.placedAt),
        exportTime(row.updatedAt),
        row.customerName,
        contact.phone,
        ...(full ? [contact.line1] : []),
        contact.city,
        contact.governorate,
        String(row.itemsCount),
        row.currency,
        amount(row.orderTotalMinor),
        amount(row.codAmountDueMinor),
        row.hasOpenException ? 'yes' : 'no',
      ];
    });
    await recordAudit(this.deps.db, {
      workspaceId: membership.workspaceId,
      actor: { type: 'USER', userId: auth.user.id },
      action: 'export.created',
      target: { type: 'export', id: 'orders' },
      requestId: meta.requestId,
      ipHash: meta.ipHash,
      summary: {
        kind: 'ORDERS',
        rows: rows.length,
        includeContact: full,
        filters: filterNames(filters, ['sort']),
      },
    });
    return { csv: toCsv([header, ...lines]), fileName: exportFileName('orders', this.deps.now()) };
  }

  /** M2-D3: edit a manual DRAFT (optimistic version). Every edit is an order_revisions row. */
  async update(
    membership: MembershipContext,
    auth: AuthContext,
    orderId: string,
    input: UpdateOrderRequest,
    meta: Meta,
  ): Promise<Order> {
    const workspaceId = membership.workspaceId;
    const now = this.deps.now();
    return this.deps.db.$transaction(async (tx) => {
      const actor = await confirmActorInTx(tx, membership, 'order.create');
      const row = await lockOrder(tx, workspaceId, orderId);
      if (!row) throw problems.notFound();
      if (row.version !== input.expectedVersion) throw problems.versionConflict();
      if (row.source !== 'MANUAL' || row.status !== 'DRAFT') {
        throw problems.illegalTransition(
          'Only draft orders entered by hand can be edited.',
          row.status,
          allowedTransitions(factsOf({ ...row, itemsCount: row.items.length }), actor.role),
        );
      }
      // FR-054: an anonymized customer is never filled with contact details again (M7 security
      // review); storefront ingest skips them the same way.
      if (input.customer && row.customer.anonymizedAt) {
        throw problems.validation([
          {
            pointer: '/customer',
            code: 'CUSTOMER_ANONYMIZED',
            message: 'This customer was anonymized; their details cannot be entered again.',
          },
        ]);
      }
      const items = input.items
        ? input.items.map((item) => ({ ...item, unitPriceMinor: BigInt(item.unitPriceMinor) }))
        : row.items.map((item) => ({
            sku: item.sku ?? undefined,
            name: item.name,
            quantity: item.quantity,
            unitPriceMinor: item.unitPriceMinor,
          }));
      const next = {
        items,
        paymentMethod: input.paymentMethod ?? row.paymentMethod,
        shippingChargedToCustomerMinor:
          input.shippingChargedToCustomerMinor !== undefined
            ? BigInt(input.shippingChargedToCustomerMinor)
            : row.shippingChargedToCustomerMinor,
        discountMinor:
          input.discountMinor !== undefined ? BigInt(input.discountMinor) : row.discountMinor,
        codAmountDueMinor:
          input.codAmountDueMinor !== undefined
            ? BigInt(input.codAmountDueMinor)
            : row.codAmountDueMinor,
        prepaidAmountMinor:
          input.prepaidAmountMinor !== undefined
            ? BigInt(input.prepaidAmountMinor)
            : row.prepaidAmountMinor,
        placedAt: input.placedAt ? new Date(input.placedAt) : row.placedAt,
      };
      this.assertAmountRules(next);
      const { itemsSubtotalMinor } = computeAmounts(next);

      const changed: string[] = [];
      if (input.customer) changed.push('customer');
      if (input.items) changed.push('items');
      if (next.paymentMethod !== row.paymentMethod) changed.push('paymentMethod');
      for (const key of [
        'shippingChargedToCustomerMinor',
        'discountMinor',
        'codAmountDueMinor',
        'prepaidAmountMinor',
      ] as const) {
        if (next[key] !== row[key]) changed.push(key);
      }
      if (next.placedAt.getTime() !== row.placedAt.getTime()) changed.push('placedAt');
      if (changed.length === 0) return toOrderDto(row, actor);

      if (input.customer) {
        await tx.customer.update({
          where: { id: row.customerId },
          data: { ...customerColumns(input.customer), updatedAt: now },
        });
      }
      if (input.items) {
        await tx.orderItem.deleteMany({ where: { workspaceId, orderId: row.id } });
        await tx.orderItem.createMany({
          data: items.map((item, index) => ({
            workspaceId,
            orderId: row.id,
            lineNo: index + 1,
            sku: item.sku ?? null,
            name: item.name,
            quantity: item.quantity,
            unitPriceMinor: item.unitPriceMinor,
          })),
        });
      }
      await tx.order.update({
        where: { id: row.id },
        data: {
          paymentMethod: next.paymentMethod,
          itemsSubtotalMinor,
          shippingChargedToCustomerMinor: next.shippingChargedToCustomerMinor,
          discountMinor: next.discountMinor,
          codAmountDueMinor: next.codAmountDueMinor,
          prepaidAmountMinor: next.prepaidAmountMinor,
          placedAt: next.placedAt,
          ...(input.customer
            ? { shippingAddressJson: orderAddressSnapshot(input.customer.address) }
            : {}),
          version: { increment: 1 },
          updatedByUserId: auth.user.id,
          updatedAt: now,
        },
      });
      const previous = await tx.orderRevision.aggregate({
        where: { orderId: row.id },
        _max: { revisionNo: true },
      });
      await tx.orderRevision.create({
        data: {
          workspaceId,
          orderId: row.id,
          revisionNo: (previous._max.revisionNo ?? 0) + 1,
          source: 'MANUAL',
          actorUserId: auth.user.id,
          payloadHash: sha256Hex(JSON.stringify(input)),
          // Field names and non-personal amounts only; customer values are never copied here.
          diffJson: {
            changedFields: changed,
            before: {
              itemsSubtotalMinor: row.itemsSubtotalMinor.toString(),
              codAmountDueMinor: row.codAmountDueMinor.toString(),
              paymentMethod: row.paymentMethod,
            },
            after: {
              itemsSubtotalMinor: itemsSubtotalMinor.toString(),
              codAmountDueMinor: next.codAmountDueMinor.toString(),
              paymentMethod: next.paymentMethod,
            },
          },
          requestId: meta.requestId,
          receivedAt: now,
        },
      });
      await recordAudit(tx, {
        workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'order.updated',
        target: { type: 'order', id: row.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { orderNumber: row.orderNumber, changedFields: changed.join(',') },
      });
      return toOrderDto(await this.load(tx, membership, row.id), actor);
    });
  }

  /** FR-015: one transaction — lock, version, guard, state, history, outbox, audit. */
  async transition(
    membership: MembershipContext,
    auth: AuthContext,
    orderId: string,
    input: OrderTransitionRequest,
    meta: Meta,
    inTx?: InTx<Order>,
  ): Promise<Order> {
    const workspaceId = membership.workspaceId;
    const now = this.deps.now();
    return this.deps.db.$transaction(async (tx) => {
      const actor = await confirmActorInTx(tx, membership, 'order.transition');
      const row = await lockOrder(tx, workspaceId, orderId);
      if (!row) throw problems.notFound();
      if (row.version !== input.expectedVersion) throw problems.versionConflict();
      // Shipment rows are locked before their facts are read, so a carrier event cannot move a
      // shipment past READY_FOR_PICKUP between the O8 guard and the cascade below.
      await lockOrderShipmentsInTx(tx, workspaceId, row.id);
      const side = await loadSideFacts(tx, workspaceId, row.id, row.status, now);
      const facts = factsOf({ ...row, itemsCount: row.items.length }, side);
      const check = checkTransition(facts, input.to);
      if (!check.ok && check.kind === 'ILLEGAL') {
        throw problems.illegalTransition(
          check.detail,
          row.status,
          allowedTransitions(facts, actor.role),
        );
      }
      if (!check.ok) {
        throw problems.validation([{ pointer: '/to', code: check.code, message: check.detail }]);
      }
      if (reasonRequired(facts, input.to) && !input.reason) {
        throw problems.validation([
          {
            pointer: '/reason',
            code: 'REQUIRED',
            message:
              input.to === 'FULFILLED'
                ? 'Describe how the order was fulfilled (no shipment was picked up).'
                : row.status === 'CANCEL_REQUESTED'
                  ? 'A shipment is not cancelled or returned. Give the reason for cancelling anyway.'
                  : 'A reason is required for this change.',
          },
        ]);
      }
      // O8: shipments not yet handed over are cancelled with the order, in this transaction.
      const cascaded =
        input.to === 'CANCELLED' && (row.status === 'CONFIRMED' || row.status === 'ON_HOLD')
          ? await cancelPreHandoverShipmentsInTx(
              tx,
              {
                workspaceId,
                orderId: row.id,
                actorUserId: auth.user.id,
                reason: input.reason ?? '',
                requestId: meta.requestId,
              },
              now,
            )
          : 0;
      const holding = input.to === 'ON_HOLD';
      await tx.order.update({
        where: { id: row.id },
        data: {
          status: input.to,
          heldFromStatus: holding ? row.status : null,
          version: { increment: 1 },
          updatedByUserId: auth.user.id,
          updatedAt: now,
        },
      });
      await tx.orderStatusHistory.create({
        data: {
          workspaceId,
          orderId: row.id,
          fromStatus: row.status,
          toStatus: input.to,
          actorType: 'USER',
          actorUserId: auth.user.id,
          reason: input.reason ?? null,
          source: 'MANUAL',
          requestId: meta.requestId,
          occurredAt: now,
        },
      });
      await tx.outboxEvent.create({
        data: {
          workspaceId,
          aggregateType: 'order',
          aggregateId: row.id,
          eventType: check.outboxEvent,
          payloadJson: {
            from: row.status,
            to: input.to,
            reason: input.reason ?? null,
            aggregateVersion: row.version + 1,
          },
          requestId: meta.requestId,
        },
      });
      await recordAudit(tx, {
        workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'order.transitioned',
        target: { type: 'order', id: row.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: {
          orderNumber: row.orderNumber,
          from: row.status,
          to: input.to,
          ...(cascaded > 0 ? { shipmentsCancelled: cascaded } : {}),
        },
      });
      const dto = toOrderDto(await this.load(tx, membership, row.id), actor);
      await inTx?.(tx, dto);
      return dto;
    });
  }

  /** FR-017: append-only plain-text note; an edit is a new note pointing at the one it revises. */
  async addNote(
    membership: MembershipContext,
    auth: AuthContext,
    orderId: string,
    input: { body: string; revisionOfNoteId?: string | undefined },
    meta: Meta,
    inTx?: InTx<Note>,
  ): Promise<Note> {
    const workspaceId = membership.workspaceId;
    if (!uuid.safeParse(orderId).success) throw problems.notFound();
    return this.deps.db.$transaction(async (tx) => {
      const actor = await confirmActorInTx(tx, membership, 'note.create');
      const order = await tx.order.findFirst({
        where: { id: orderId, workspaceId },
        select: { id: true, orderNumber: true },
      });
      if (!order) throw problems.notFound();
      if (!canAddNoteNow(actor)) {
        throw problems.forbidden('Finance can add notes to COD settlement records only.');
      }
      if (input.revisionOfNoteId) {
        const original = await tx.note.findFirst({
          where: {
            id: input.revisionOfNoteId,
            workspaceId,
            targetType: 'ORDER',
            targetId: order.id,
          },
          select: { authorUserId: true },
        });
        if (!original) throw problems.notFound();
        if (original.authorUserId !== auth.user.id) {
          throw problems.forbidden('Only the author can revise a note.');
        }
      }
      const note = await tx.note.create({
        data: {
          workspaceId,
          targetType: 'ORDER',
          targetId: order.id,
          revisionOfNoteId: input.revisionOfNoteId ?? null,
          body: input.body,
          authorUserId: auth.user.id,
          requestId: meta.requestId,
          createdAt: this.deps.now(),
        },
      });
      await recordAudit(tx, {
        workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'order.note_added',
        target: { type: 'order', id: order.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: {
          orderNumber: order.orderNumber,
          noteId: note.id,
          length: input.body.length,
          revision: Boolean(input.revisionOfNoteId),
        },
      });
      const dto: Note = {
        id: note.id,
        body: note.body,
        revisionOfNoteId: note.revisionOfNoteId,
        authorUserId: note.authorUserId,
        authorDisplayName: auth.user.displayName,
        createdAt: note.createdAt.toISOString(),
      };
      await inTx?.(tx, dto);
      return dto;
    });
  }

  /**
   * FR-014: status history, edits, notes, shipment events and exception actions, newest first, one page at a time
   * (DR-035b). The keyset is the exact database time (microseconds) then the entry id, so entries
   * written within the same millisecond are neither skipped nor repeated across pages.
   */
  async timeline(
    membership: MembershipContext,
    orderId: string,
    query: TimelineQuery,
  ): Promise<TimelineResponse> {
    const workspaceId = membership.workspaceId;
    const order = await this.load(this.deps.db, membership, orderId);
    let after: TimelineCursor | null = null;
    if (query.cursor) {
      const parsed = this.verify('orders-timeline-cursor', query.cursor);
      if (
        typeof parsed.t !== 'string' ||
        !MICRO_ISO.test(parsed.t) ||
        typeof parsed.i !== 'string' ||
        !uuid.safeParse(parsed.i).success ||
        typeof parsed.o !== 'string'
      ) {
        throw problems.malformed('The cursor is not valid.');
      }
      if (parsed.o !== order.id) {
        throw new AppError(
          400,
          'CURSOR_FILTER_MISMATCH',
          'Cursor does not match this order',
          'Start again from the newest entries.',
        );
      }
      after = { t: parsed.t, i: parsed.i, o: parsed.o };
    }
    const take = query.limit + 1;
    const afterAt = after?.t ?? null;
    const afterId = after?.i ?? null;
    const categories = [...categoriesVisibleTo(membership.role)];
    // Each branch is bounded by the same keyset and uses its (workspace, order, time) index.
    // Shipment events sort by the carrier's event time; exception actions FINANCE cannot see
    // (non-COD categories) are left out, as in the Action Center.
    const keys = await this.deps.db.$queryRaw<
      { kind: TimelineEntry['kind']; id: string; ts: string }[]
    >`
      SELECT t."kind", t."id", to_char(t."ts" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "ts"
        FROM (
          (SELECT 'STATUS' AS "kind", "id", "occurred_at" AS "ts" FROM "order_status_history"
            WHERE "workspace_id" = ${workspaceId}::uuid AND "order_id" = ${order.id}::uuid
              AND (${afterAt}::timestamptz IS NULL
                   OR ("occurred_at", "id") < (${afterAt}::timestamptz, ${afterId}::uuid))
            ORDER BY "occurred_at" DESC, "id" DESC LIMIT ${take})
          UNION ALL
          (SELECT 'REVISION', "id", "received_at" FROM "order_revisions"
            WHERE "workspace_id" = ${workspaceId}::uuid AND "order_id" = ${order.id}::uuid
              AND (${afterAt}::timestamptz IS NULL
                   OR ("received_at", "id") < (${afterAt}::timestamptz, ${afterId}::uuid))
            ORDER BY "received_at" DESC, "id" DESC LIMIT ${take})
          UNION ALL
          (SELECT 'NOTE', "id", "created_at" FROM "notes"
            WHERE "workspace_id" = ${workspaceId}::uuid AND "target_type" = 'ORDER'
              AND "target_id" = ${order.id}::uuid
              AND (${afterAt}::timestamptz IS NULL
                   OR ("created_at", "id") < (${afterAt}::timestamptz, ${afterId}::uuid))
            ORDER BY "created_at" DESC, "id" DESC LIMIT ${take})
          UNION ALL
          (SELECT 'SHIPMENT', e."id", e."provider_occurred_at" FROM "shipment_events" e
             JOIN "shipments" s ON s."workspace_id" = e."workspace_id" AND s."id" = e."shipment_id"
            WHERE e."workspace_id" = ${workspaceId}::uuid AND s."order_id" = ${order.id}::uuid
              AND (${afterAt}::timestamptz IS NULL
                   OR (e."provider_occurred_at", e."id") < (${afterAt}::timestamptz, ${afterId}::uuid))
            ORDER BY e."provider_occurred_at" DESC, e."id" DESC LIMIT ${take})
          UNION ALL
          (SELECT 'EXCEPTION', a."id", a."occurred_at" FROM "exception_actions" a
             JOIN "exceptions" x ON x."workspace_id" = a."workspace_id" AND x."id" = a."exception_id"
             LEFT JOIN "shipments" s ON s."workspace_id" = x."workspace_id" AND s."id" = x."shipment_id"
            WHERE a."workspace_id" = ${workspaceId}::uuid
              AND (x."order_id" = ${order.id}::uuid OR s."order_id" = ${order.id}::uuid)
              AND x."category"::text = ANY(${categories}::text[])
              AND (${afterAt}::timestamptz IS NULL
                   OR (a."occurred_at", a."id") < (${afterAt}::timestamptz, ${afterId}::uuid))
            ORDER BY a."occurred_at" DESC, a."id" DESC LIMIT ${take})
          UNION ALL
          (SELECT 'RETURN', v."id", v."occurred_at" FROM "return_events" v
             JOIN "returns" r ON r."workspace_id" = v."workspace_id" AND r."id" = v."return_id"
            WHERE v."workspace_id" = ${workspaceId}::uuid AND r."order_id" = ${order.id}::uuid
              AND v."action" <> 'VALIDATED'
              AND (${afterAt}::timestamptz IS NULL
                   OR (v."occurred_at", v."id") < (${afterAt}::timestamptz, ${afterId}::uuid))
            ORDER BY v."occurred_at" DESC, v."id" DESC LIMIT ${take})
        ) AS t
       ORDER BY t."ts" DESC, t."id" DESC
       LIMIT ${take}`;
    const hasMore = keys.length > query.limit;
    const pageKeys = keys.slice(0, query.limit);
    const idsOf = (kind: TimelineEntry['kind']) =>
      pageKeys.filter((key) => key.kind === kind).map((key) => key.id);
    const [history, revisions, notes, shipmentEvents, exceptionActions, returnEvents] =
      await Promise.all([
        this.deps.db.orderStatusHistory.findMany({
          where: { workspaceId, orderId: order.id, id: { in: idsOf('STATUS') } },
        }),
        this.deps.db.orderRevision.findMany({
          where: { workspaceId, orderId: order.id, id: { in: idsOf('REVISION') } },
        }),
        this.deps.db.note.findMany({
          where: {
            workspaceId,
            targetType: 'ORDER',
            targetId: order.id,
            id: { in: idsOf('NOTE') },
          },
        }),
        this.deps.db.shipmentEvent.findMany({
          where: { workspaceId, id: { in: idsOf('SHIPMENT') }, shipment: { orderId: order.id } },
          include: { shipment: { select: { trackingNumber: true } } },
        }),
        this.deps.db.exceptionAction.findMany({
          where: { workspaceId, id: { in: idsOf('EXCEPTION') } },
          include: { exception: { select: { exceptionNumber: true, type: true } } },
        }),
        this.deps.db.returnEvent.findMany({
          where: { workspaceId, id: { in: idsOf('RETURN') }, return: { orderId: order.id } },
          include: { return: { select: { returnNumber: true } } },
        }),
      ]);
    const userIds = [
      ...new Set(
        [
          ...history.map((h) => h.actorUserId),
          ...revisions.map((r) => r.actorUserId),
          ...notes.map((n) => n.authorUserId),
          ...shipmentEvents.map((e) => e.actorUserId),
          ...exceptionActions.map((a) => a.actorUserId),
          ...returnEvents.map((v) => v.actorUserId),
        ].filter((id): id is string => Boolean(id)),
      ),
    ];
    const users = await this.deps.db.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, displayName: true },
    });
    const nameOf = new Map(users.map((user) => [user.id, user.displayName]));
    const sourceOf = (actorType: string, channel: string): TimelineEntry['source'] =>
      channel === 'WOOCOMMERCE' ? 'STOREFRONT' : actorType === 'USER' ? 'USER' : 'ORDERBRIDGE';

    const entries: TimelineEntry[] = [
      ...history.map((h) => ({
        id: h.id,
        kind: 'STATUS' as const,
        occurredAt: h.occurredAt.toISOString(),
        source: sourceOf(h.actorType, h.source),
        channel: h.source,
        actorUserId: h.actorUserId,
        actorDisplayName: h.actorUserId ? (nameOf.get(h.actorUserId) ?? null) : null,
        fromStatus: h.fromStatus,
        toStatus: h.toStatus,
        reason: h.reason,
        importBatchId: h.importBatchId,
      })),
      ...revisions.map((r) => ({
        id: r.id,
        kind: 'REVISION' as const,
        occurredAt: r.receivedAt.toISOString(),
        source: sourceOf(r.actorUserId ? 'USER' : 'SYSTEM', r.source),
        channel: r.source,
        actorUserId: r.actorUserId,
        actorDisplayName: r.actorUserId ? (nameOf.get(r.actorUserId) ?? null) : null,
        changedFields: Array.isArray((r.diffJson as { changedFields?: unknown }).changedFields)
          ? ((r.diffJson as { changedFields: unknown[] }).changedFields.filter(
              (f) => typeof f === 'string',
            ) as string[])
          : [],
        ...storeRevisionOf(r.diffJson),
      })),
      ...notes.map((n) => ({
        id: n.id,
        kind: 'NOTE' as const,
        occurredAt: n.createdAt.toISOString(),
        source: 'USER' as const,
        channel: 'MANUAL' as const,
        actorUserId: n.authorUserId,
        actorDisplayName: nameOf.get(n.authorUserId) ?? null,
        note: {
          id: n.id,
          body: n.body,
          revisionOfNoteId: n.revisionOfNoteId,
          authorUserId: n.authorUserId,
          authorDisplayName: nameOf.get(n.authorUserId) ?? null,
          createdAt: n.createdAt.toISOString(),
        },
      })),
      ...shipmentEvents.map((e) => ({
        id: e.id,
        kind: 'SHIPMENT' as const,
        occurredAt: e.providerOccurredAt.toISOString(),
        source:
          e.source === 'MANUAL'
            ? ('USER' as const)
            : e.source === 'REEVALUATION'
              ? ('ORDERBRIDGE' as const)
              : ('CARRIER' as const),
        channel: e.source === 'CSV' ? ('CSV' as const) : ('MANUAL' as const),
        actorUserId: e.actorUserId,
        actorDisplayName: e.actorUserId ? (nameOf.get(e.actorUserId) ?? null) : null,
        importBatchId: e.importBatchId,
        shipmentEvent: {
          shipmentId: e.shipmentId,
          trackingNumber: e.shipment.trackingNumber,
          rawStatus: e.rawStatus,
          fromStatus: e.fromStatus,
          toStatus: e.toStatus,
          applied: e.applied,
          notAppliedReason: e.notAppliedReason,
          eventSource: e.source,
        },
      })),
      ...exceptionActions.map((a) => ({
        id: a.id,
        kind: 'EXCEPTION' as const,
        occurredAt: a.occurredAt.toISOString(),
        source: a.actorType === 'USER' ? ('USER' as const) : ('ORDERBRIDGE' as const),
        channel: 'MANUAL' as const,
        actorUserId: a.actorUserId,
        actorDisplayName: a.actorUserId ? (nameOf.get(a.actorUserId) ?? null) : null,
        exceptionAction: {
          exceptionId: a.exceptionId,
          exceptionNumber: a.exception.exceptionNumber,
          exceptionType: a.exception.type,
          action: a.action,
          fromStatus: a.fromStatus,
          toStatus: a.toStatus,
        },
      })),
      ...returnEvents.map((v) => ({
        id: v.id,
        kind: 'RETURN' as const,
        occurredAt: v.occurredAt.toISOString(),
        source: v.actorType === 'USER' ? ('USER' as const) : ('ORDERBRIDGE' as const),
        channel: 'MANUAL' as const,
        actorUserId: v.actorUserId,
        actorDisplayName: v.actorUserId ? (nameOf.get(v.actorUserId) ?? null) : null,
        reason: v.reason,
        returnEvent: {
          returnId: v.returnId,
          returnNumber: v.return.returnNumber,
          action: v.action,
          fromStatus: v.fromStatus,
          toStatus: v.toStatus,
        },
      })),
    ];
    const position = new Map(pageKeys.map((key, index) => [key.id, index]));
    entries.sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));
    const last = pageKeys.at(-1);
    return {
      data: entries,
      page: {
        nextCursor:
          hasMore && last
            ? this.sign('orders-timeline-cursor', { t: last.ts, i: last.id, o: order.id })
            : null,
        hasMore,
        limit: query.limit,
      },
    };
  }
}
