import { z } from 'zod';
import type { RevealedContact } from '@orderbridge/contracts';
import { Prisma, type Tx } from '../../infra/db.js';
import type { AuthContext, Deps, MembershipContext } from '../../http/context.js';
import { problems } from '../../http/problem.js';
import { recordAudit } from '../audit/index.js';
import { hasAssignedActiveException } from '../exceptions/index.js';
import { confirmActorInTx, type Meta } from '../workspaces/index.js';
import { maskPhone, normalizePhone } from './phone.js';

const uuid = z.uuid();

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
 */
export function maskedCustomer(row: CustomerRow) {
  if (row.anonymizedAt) {
    return { id: row.id, displayName: row.displayName, phoneMasked: null, address: null };
  }
  const address = readAddress(row.addressJson);
  return {
    id: row.id,
    displayName: row.displayName,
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
  ): Promise<RevealedContact> {
    if (!uuid.safeParse(customerId).success) throw problems.notFound();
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
        summary: { fields: 'contact', ...(scoped ? { scope: 'assigned_exception' } : {}) },
      });
      if (customer.anonymizedAt) return { phone: null, phoneRaw: null, address: null };
      const address = readAddress(customer.addressJson);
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
}
