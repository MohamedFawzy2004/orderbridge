import { z } from 'zod';
import type { AnonymizedCustomer, RevealedContact } from '@orderbridge/contracts';
import { Prisma, type Tx } from '../../infra/db.js';
import type { AuthContext, Deps, MembershipContext } from '../../http/context.js';
import { problems } from '../../http/problem.js';
import { recordAudit } from '../audit/index.js';
import { hasAssignedActiveException } from '../exceptions/index.js';
import { confirmActorInTx, type Meta } from '../workspaces/index.js';
import { maskPhone, normalizePhone } from './phone.js';

const uuid = z.uuid();

/** Stored in place of the name (FR-054). The screens show it as a translated label. */
export const ANONYMIZED_DISPLAY_NAME = 'Anonymized customer';

export interface CustomerInput {
  name: string;
  phone?: string | undefined;
  address?:
    | { line1?: string | undefined; city?: string | undefined; governorate?: string | undefined }
    | undefined;
}

export interface StoredAddress {
  line1?: string;
  city?: string;
  governorate?: string;
}

/** The data columns of a customer row (no IDs), from manual or imported input. */
export function customerColumns(input: CustomerInput): {
  displayName: string;
  phoneE164: string | null;
  phoneRaw: string | null;
  phoneLast4: string | null;
  addressJson: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;
} {
  const phone = input.phone ? normalizePhone(input.phone) : null;
  const address: StoredAddress = {};
  if (input.address?.line1) address.line1 = input.address.line1;
  if (input.address?.city) address.city = input.address.city;
  if (input.address?.governorate) address.governorate = input.address.governorate;
  return {
    displayName: input.name,
    phoneE164: phone?.e164 ?? null,
    phoneRaw: phone?.raw ?? null,
    phoneLast4: phone?.last4 ?? null,
    addressJson:
      Object.keys(address).length > 0 ? (address as Prisma.InputJsonValue) : Prisma.DbNull,
  };
}

/**
 * The delivery address saved with a new order (D-5, R-041): always an object, `{}` when none was
 * given, so NULL keeps meaning "created before M7".
 */
export function orderAddressSnapshot(input: CustomerInput['address']): Prisma.InputJsonValue {
  const address: StoredAddress = {};
  if (input?.line1) address.line1 = input.line1;
  if (input?.city) address.city = input.city;
  if (input?.governorate) address.governorate = input.governorate;
  return address as Prisma.InputJsonValue;
}

/** Names compared for a phone match (R-041): Unicode-normalized, trimmed, spaces collapsed, case-folded. */
export function sameName(a: string, b: string): boolean {
  const norm = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  return norm(a) === norm(b);
}

function readAddress(json: unknown): StoredAddress | null {
  if (!json || typeof json !== 'object') return null;
  const value = json as Record<string, unknown>;
  const text = (key: string) =>
    typeof value[key] === 'string' ? (value[key] as string) : undefined;
  const address: StoredAddress = {};
  const line1 = text('line1');
  const city = text('city');
  const governorate = text('governorate');
  if (line1) address.line1 = line1;
  if (city) address.city = city;
  if (governorate) address.governorate = governorate;
  return Object.keys(address).length > 0 ? address : null;
}

export interface CustomerRow {
  id: string;
  displayName: string;
  phoneE164: string | null;
  phoneRaw: string | null;
  addressJson: unknown;
  anonymizedAt: Date | null;
}

/**
 * The customer as every role sees it by default (FR-016): masked phone, city and governorate, never
 * the street line. Full values leave the server only through the audited reveal endpoint.
 * `orderAddress` is the order's own `shipping_address_json` (D-5); NULL or omitted means the order
 * predates it, and the customer's current address is shown instead (`addressFromOrder: false`).
 */
export function maskedCustomer(row: CustomerRow, orderAddress?: unknown) {
  const addressFromOrder = orderAddress !== undefined && orderAddress !== null;
  if (row.anonymizedAt) {
    return {
      id: row.id,
      displayName: row.displayName,
      phoneMasked: null,
      address: null,
      addressFromOrder,
    };
  }
  const address = readAddress(addressFromOrder ? orderAddress : row.addressJson);
  return {
    id: row.id,
    displayName: row.displayName,
    addressFromOrder,
    phoneMasked: maskPhone(row.phoneE164, row.phoneRaw),
    address: address
      ? {
          city: address.city ?? null,
          governorate: address.governorate ?? null,
          hasStreetLine: Boolean(address.line1),
        }
      : null,
  };
}

/**
 * FR-052 (M7 D-6): the contact columns of an order export. Masked by default, as on screen: masked
 * phone, city and governorate, no street line. `full` (an audited opt-in of a role that may reveal)
 * adds the phone and street line. Anonymized customers export blank contact columns either way.
 */
export function exportContact(
  row: CustomerRow,
  orderAddress: unknown,
  full: boolean,
): { phone: string; line1: string; city: string; governorate: string } {
  if (row.anonymizedAt) return { phone: '', line1: '', city: '', governorate: '' };
  const fromOrder = orderAddress !== undefined && orderAddress !== null;
  const address = readAddress(fromOrder ? orderAddress : row.addressJson);
  return {
    phone: (full ? (row.phoneE164 ?? row.phoneRaw) : maskPhone(row.phoneE164, row.phoneRaw)) ?? '',
    line1: full ? (address?.line1 ?? '') : '',
    city: address?.city ?? '',
    governorate: address?.governorate ?? '',
  };
}

/**
 * Whether this member may reveal every customer's contact details. SUPPORT_AGENT is scoped instead
 * (D6, docs/02 §5): only customers of orders linked to an active exception assigned to them; the
 * reveal command checks that per customer. Returns (M4) will widen the scope. FINANCE, VIEWER: never.
 */
export function canRevealNow(membership: Pick<MembershipContext, 'role'>): boolean {
  return membership.role === 'OWNER' || membership.role === 'OPERATIONS_MANAGER';
}

export class CustomerService {
  constructor(private readonly deps: Deps) {}

  /** FR-016: full contact details once per request, audited, never cached by the browser. */
  async reveal(
    membership: MembershipContext,
    auth: AuthContext,
    customerId: string,
    meta: Meta,
    orderId?: string,
  ): Promise<RevealedContact> {
    if (!uuid.safeParse(customerId).success) throw problems.notFound();
    if (orderId !== undefined && !uuid.safeParse(orderId).success) throw problems.notFound();
    return this.deps.db.$transaction(async (tx: Tx) => {
      const actor = await confirmActorInTx(tx, membership, 'customer.pii.reveal');
      const customer = await tx.customer.findFirst({
        where: { id: customerId, workspaceId: membership.workspaceId },
        select: {
          id: true,
          phoneE164: true,
          phoneRaw: true,
          addressJson: true,
          anonymizedAt: true,
        },
      });
      if (!customer) throw problems.notFound();
      // D-5: from an order page, the address saved with that order (it must be this customer's).
      const order = orderId
        ? await tx.order.findFirst({
            where: { id: orderId, workspaceId: membership.workspaceId, customerId: customer.id },
            select: { shippingAddressJson: true },
          })
        : null;
      if (orderId && !order) throw problems.notFound();
      const scoped =
        !canRevealNow(actor) &&
        actor.role === 'SUPPORT_AGENT' &&
        (await hasAssignedActiveException(tx, {
          workspaceId: membership.workspaceId,
          userId: auth.user.id,
          customerId: customer.id,
        }));
      if (!canRevealNow(actor) && !scoped) {
        throw problems.forbidden(
          'You can see contact details only for orders linked to an exception or return assigned to you.',
        );
      }
      await recordAudit(tx, {
        workspaceId: membership.workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'customer.pii.revealed',
        target: { type: 'customer', id: customer.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: {
          fields: 'contact',
          ...(orderId ? { orderId } : {}),
          ...(scoped ? { scope: 'assigned_exception' } : {}),
        },
      });
      if (customer.anonymizedAt) return { phone: null, phoneRaw: null, address: null };
      const address = readAddress(order?.shippingAddressJson ?? customer.addressJson);
      return {
        phone: customer.phoneE164,
        phoneRaw: customer.phoneRaw,
        address: address
          ? {
              line1: address.line1 ?? null,
              city: address.city ?? null,
              governorate: address.governorate ?? null,
            }
          : null,
      };
    });
  }
  /**
   * FR-054 (M7 slice 5): replaces the customer's name, phone and address with tombstones. Orders,
   * shipments, returns, COD lines and audit rows stay as they are (they hold no contact details) and
   * stay linked. The store payloads of those orders are redacted and the raw CSV cells of their import
   * rows cleared in the same transaction. Repeating the request changes nothing.
   *
   * Not covered (recorded in the M7 report): free-text notes typed by staff, store payloads not
   * linked to an order (redacted by the 30-day schedule), and payloads still waiting to be processed.
   */
  async anonymize(
    membership: MembershipContext,
    auth: AuthContext,
    customerId: string,
    meta: Meta,
    record?: (tx: Tx, result: AnonymizedCustomer) => Promise<void>,
  ): Promise<AnonymizedCustomer> {
    if (!uuid.safeParse(customerId).success) throw problems.notFound();
    const now = this.deps.now();
    return this.deps.db.$transaction(async (tx: Tx) => {
      await confirmActorInTx(tx, membership, 'data_subject.request.execute');
      const locked = await tx.$queryRaw<{ id: string; anonymized_at: Date | null }[]>`
        SELECT "id", "anonymized_at" FROM "customers"
         WHERE "workspace_id" = ${membership.workspaceId}::uuid AND "id" = ${customerId}::uuid
           FOR UPDATE`;
      const customer = locked[0];
      if (!customer) throw problems.notFound();
      const orders = await tx.order.count({
        where: { workspaceId: membership.workspaceId, customerId },
      });
      if (customer.anonymized_at) {
        const same: AnonymizedCustomer = {
          customerId,
          anonymizedAt: customer.anonymized_at.toISOString(),
          alreadyAnonymized: true,
          orders,
          inboxRedacted: 0,
          inboxPending: 0,
          importRowsCleared: 0,
        };
        await record?.(tx, same);
        return same;
      }
      await tx.customer.update({
        where: { id: customerId },
        data: {
          displayName: ANONYMIZED_DISPLAY_NAME,
          phoneE164: null,
          phoneRaw: null,
          phoneLast4: null,
          addressJson: Prisma.DbNull,
          anonymizedAt: now,
          updatedAt: now,
        },
      });
      const inboxRedacted = await tx.$executeRaw`
        UPDATE "webhook_inbox" w
           SET "payload_json" = '{"redacted": true}'::jsonb, "payload_redacted_at" = ${now}
          FROM "orders" o
         WHERE o."workspace_id" = ${membership.workspaceId}::uuid AND o."customer_id" = ${customerId}::uuid
           AND w."workspace_id" = o."workspace_id" AND w."order_id" = o."id"
           AND w."payload_redacted_at" IS NULL AND w."status" <> 'RECEIVED'`;
      const pending = await tx.$queryRaw<{ n: number }[]>`
        SELECT count(*)::integer AS n FROM "webhook_inbox" w
          JOIN "orders" o ON o."workspace_id" = w."workspace_id" AND o."id" = w."order_id"
         WHERE o."workspace_id" = ${membership.workspaceId}::uuid AND o."customer_id" = ${customerId}::uuid
           AND w."status" = 'RECEIVED'`;
      // D-5: the delivery address saved with each of their orders goes too.
      await tx.$executeRaw`
        UPDATE "orders" SET "shipping_address_json" = '{}'::jsonb
         WHERE "workspace_id" = ${membership.workspaceId}::uuid AND "customer_id" = ${customerId}::uuid
           AND "shipping_address_json" IS NOT NULL AND "shipping_address_json" <> '{}'::jsonb`;
      const importRowsCleared = await tx.$executeRaw`
        UPDATE "import_rows" r SET "raw_json" = '{}'::jsonb
          FROM "orders" o
         WHERE o."workspace_id" = ${membership.workspaceId}::uuid AND o."customer_id" = ${customerId}::uuid
           AND r."workspace_id" = o."workspace_id" AND r."order_id" = o."id"
           AND r."raw_json" <> '{}'::jsonb`;
      const inboxPending = Number(pending[0]?.n ?? 0);
      await recordAudit(tx, {
        workspaceId: membership.workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'customer.anonymized',
        target: { type: 'customer', id: customerId },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { orders, inboxRedacted, inboxPending, importRowsCleared },
      });
      const result: AnonymizedCustomer = {
        customerId,
        anonymizedAt: now.toISOString(),
        alreadyAnonymized: false,
        orders,
        inboxRedacted,
        inboxPending,
        importRowsCleared,
      };
      await record?.(tx, result);
      return result;
    });
  }
}
