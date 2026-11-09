import { z } from 'zod';
import {
  canReach,
  type CreateOrderRequest,
  type Note,
  type Order,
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
import { AppError, problems } from '../../http/problem.js';
import { hmacBase64Url, safeEqual, sha256Hex } from '../../infra/crypto.js';
import type { Prisma, Db, Tx } from '../../infra/db.js';
import { uuidv7 } from '../../infra/ids.js';
import { recordAudit } from '../audit/index.js';
import { canRevealNow, customerColumns, maskedCustomer, maskPhone } from '../customers/index.js';
import { confirmActorInTx, type InTx, type Meta } from '../workspaces/index.js';
import { amountRuleViolations, computeAmounts } from './money.js';
import {
  allowedTransitions,
  checkTransition,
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

function factsOf(row: {
  status: OrderStatus;
  heldFromStatus: OrderStatus | null;
  itemsSubtotalMinor: bigint;
  shippingChargedToCustomerMinor: bigint;
  discountMinor: bigint;
  codAmountDueMinor: bigint;
  prepaidAmountMinor: bigint;
  itemsCount: number;
}): OrderFacts {
  const total = row.itemsSubtotalMinor + row.shippingChargedToCustomerMinor - row.discountMinor;
  return {
    status: row.status,
    heldFromStatus: row.heldFromStatus,
    itemsCount: row.itemsCount,
    totalsConsistent: total >= 0n && row.codAmountDueMinor + row.prepaidAmountMinor === total,
    hasActiveShipment: false, // M2: shipments do not exist yet (M3)
    closeGuardAvailable: false, // M2: O13 needs delivery data (M3)
  };
}

/** Notes on orders: FINANCE is scoped to COD-linked entities (docs/02 §5), none exist in M2. */
function canAddNoteNow(membership: Pick<MembershipContext, 'role'>): boolean {
  return canReach(membership.role, 'note.create') && membership.role !== 'FINANCE';
}

/**
 * Phone-suffix search can reveal a 4th digit; only roles that may reveal now can use it (M2-D5).
 * SUPPORT_AGENT's scoped reveal needs assigned exceptions or returns (M3/M4), so it is not met yet.
 */
function canSearchPhone(membership: Pick<MembershipContext, 'role'>): boolean {
  return canRevealNow(membership);
}

export function toOrderDto(row: OrderRow, membership: Pick<MembershipContext, 'role'>): Order {
  const facts = factsOf({ ...row, itemsCount: row.items.length });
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
    customer: maskedCustomer(row.customer),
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
    allowedTransitions: allowedTransitions(facts, membership.role),
    capabilities: {
      canEdit:
        canReach(membership.role, 'order.create') &&
        row.source === 'MANUAL' &&
        row.status === 'DRAFT',
      canAddNote: canAddNoteNow(membership),
      canRevealPii: canRevealNow(membership),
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
  ): Promise<OrderRow> {
    if (!uuid.safeParse(orderId).success) throw problems.notFound();
    const row = await db.order.findFirst({
      where: { id: orderId, workspaceId: membership.workspaceId },
      include: ORDER_INCLUDE,
    });
    if (!row) throw problems.notFound();
    return row;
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
          _count: { select: { items: true } },
        },
      }),
      query.includeCount === 'true' && !query.cursor
        ? this.deps.db.order.count({ where })
        : Promise.resolve(undefined),
    ]);
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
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
        itemsCount: row._count.items,
        codAmountDueMinor: row.codAmountDueMinor.toString(),
        orderTotalMinor: (
          row.itemsSubtotalMinor +
          row.shippingChargedToCustomerMinor -
          row.discountMinor
        ).toString(),
        currency: 'EGP' as const,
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
      const facts = factsOf({ ...row, itemsCount: row.items.length });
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
      if (reasonRequired(row.status, input.to) && !input.reason) {
        throw problems.validation([
          {
            pointer: '/reason',
            code: 'REQUIRED',
            message:
              input.to === 'FULFILLED'
                ? 'Describe how the order was fulfilled (no shipment is recorded yet).'
                : 'A reason is required for this change.',
          },
        ]);
      }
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
        summary: { orderNumber: row.orderNumber, from: row.status, to: input.to },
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
   * FR-014 (M2 part): status history, edits and notes, newest first, one page at a time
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
    // Each branch is bounded by the same keyset and uses its (workspace, order, time) index.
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
        ) AS t
       ORDER BY t."ts" DESC, t."id" DESC
       LIMIT ${take}`;
    const hasMore = keys.length > query.limit;
    const pageKeys = keys.slice(0, query.limit);
    const idsOf = (kind: TimelineEntry['kind']) =>
      pageKeys.filter((key) => key.kind === kind).map((key) => key.id);
    const [history, revisions, notes] = await Promise.all([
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
    ]);
    const userIds = [
      ...new Set(
        [
          ...history.map((h) => h.actorUserId),
          ...revisions.map((r) => r.actorUserId),
          ...notes.map((n) => n.authorUserId),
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
