import { z } from 'zod';
import { computeAmounts, parseMinorUnits } from '@orderbridge/contracts';
import { sha256Hex } from '../../infra/crypto.js';
import { stripControlCharacters } from '../../infra/csv.js';

/**
 * WooCommerce order payload → OrderBridge order (DR-016, DR-053 D-1 and D-4, docs/08 §3 step 7).
 *
 * Pure: no database, no clock. Every payload is untrusted. The result is either a normalized order or
 * a quarantine reason; nothing is rounded, converted or guessed:
 * - money is parsed as exact decimal text into piasters (more than 2 decimals → quarantine);
 * - only EGP (no FX, CLAUDE.md §7);
 * - the storefront total must equal items + shipping − discount, because OrderBridge has no tax or
 *   fee fields: an order with tax or fee lines is quarantined (`UNSUPPORTED_TOTALS`), not adjusted;
 * - a line's unit price is its pre-discount subtotal divided by quantity and must divide exactly.
 */

export type QuarantineReason =
  | 'MALFORMED_PAYLOAD'
  | 'UNSUPPORTED_CURRENCY'
  | 'INVALID_AMOUNT'
  | 'UNSUPPORTED_TOTALS'
  | 'UNIT_PRICE_NOT_EXACT'
  | 'NO_ITEMS'
  | 'TOO_MANY_ITEMS'
  | 'FIELD_TOO_LONG';

/** What a WooCommerce status asks OrderBridge to do (DR-016 as approved in D-1). */
export type WooStatusIntent =
  | { kind: 'NOT_INGESTED' }
  | { kind: 'SET'; status: 'CONFIRMED' | 'ON_HOLD' }
  | { kind: 'COMPLETED' }
  | { kind: 'CANCELLED' }
  | { kind: 'UNMAPPED' };

const NOT_INGESTED = new Set(['pending', 'failed', 'checkout-draft']);

export function wooStatusIntent(status: string): WooStatusIntent {
  if (NOT_INGESTED.has(status)) return { kind: 'NOT_INGESTED' };
  if (status === 'processing') return { kind: 'SET', status: 'CONFIRMED' };
  if (status === 'on-hold') return { kind: 'SET', status: 'ON_HOLD' };
  if (status === 'completed') return { kind: 'COMPLETED' };
  if (status === 'cancelled' || status === 'refunded') return { kind: 'CANCELLED' };
  return { kind: 'UNMAPPED' };
}

const money = z.string().max(32);
const text = z.string().max(1000).nullish();

const AddressSchema = z
  .object({
    first_name: text,
    last_name: text,
    company: text,
    address_1: text,
    address_2: text,
    city: text,
    state: text,
    country: text,
    phone: text,
  })
  .partial();

/**
 * WooCommerce stores Egyptian governorates as codes (`EGC`), not names: observed on 11.3.0 in
 * INT-WOO-V01; list from `WC()->countries->get_states('EG')` there. Other values pass through.
 */
const EG_GOVERNORATES: Readonly<Record<string, string>> = {
  EGALX: 'Alexandria',
  EGASN: 'Aswan',
  EGAST: 'Asyut',
  EGBA: 'Red Sea',
  EGBH: 'Beheira',
  EGBNS: 'Beni Suef',
  EGC: 'Cairo',
  EGDK: 'Dakahlia',
  EGDT: 'Damietta',
  EGFYM: 'Faiyum',
  EGGH: 'Gharbia',
  EGGZ: 'Giza',
  EGIS: 'Ismailia',
  EGJS: 'South Sinai',
  EGKB: 'Qalyubia',
  EGKFS: 'Kafr el-Sheikh',
  EGKN: 'Qena',
  EGLX: 'Luxor',
  EGMN: 'Minya',
  EGMNF: 'Monufia',
  EGMT: 'Matrouh',
  EGPTS: 'Port Said',
  EGSHG: 'Sohag',
  EGSHR: 'Al Sharqia',
  EGSIN: 'North Sinai',
  EGSUZ: 'Suez',
  EGWAD: 'New Valley',
};

export function governorateName(
  state: string | null | undefined,
  country: string | null | undefined,
): string | null {
  if (!state) return null;
  const code = state.trim();
  if (country?.trim().toUpperCase() === 'EG' && Object.hasOwn(EG_GOVERNORATES, code)) {
    return EG_GOVERNORATES[code] ?? code;
  }
  return state;
}

/** Only the fields we read; everything else in the payload is ignored (and kept raw in the inbox). */
export const WooOrderSchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  status: z.string().regex(/^[a-z0-9_-]{1,40}$/),
  currency: z.string().max(8),
  date_created_gmt: z.string().max(40),
  date_modified_gmt: z.string().max(40),
  payment_method: z.string().max(100).nullish(),
  customer_id: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullish(),
  total: money,
  total_tax: money.nullish(),
  shipping_total: money.nullish(),
  discount_total: money.nullish(),
  billing: AddressSchema.nullish(),
  shipping: AddressSchema.nullish(),
  line_items: z
    .array(
      z.object({
        name: z.string().max(1000),
        sku: text,
        quantity: z.number(),
        subtotal: money,
      }),
    )
    .max(1000),
  fee_lines: z.array(z.unknown()).max(1000).nullish(),
});

export type WooOrderPayload = z.infer<typeof WooOrderSchema>;

export interface NormalizedWooOrder {
  externalId: string;
  sourceStatus: string;
  intent: WooStatusIntent;
  createdAt: Date;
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
  /** SHA-256 of the order projection (not of the raw payload): equal for equal business content. */
  projectionSha256: string;
}

export type NormalizeResult =
  { ok: true; order: NormalizedWooOrder } | { ok: false; reason: QuarantineReason; detail: string };

const quarantine = (reason: QuarantineReason, detail: string): NormalizeResult => ({
  ok: false,
  reason,
  detail,
});

/** WooCommerce `*_gmt` dates have no zone suffix; they are UTC. */
export function parseWooGmt(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|\+00:00)?$/.exec(
    value,
  );
  if (!match) return null;
  const date = new Date(`${value.slice(0, 19)}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The two inbox facts read from an untrusted store object before it is stored: its WooCommerce id
 * (a positive safe integer, as a string) and its `date_modified_gmt`. Anything else → null.
 */
export function wooResourceFacts(value: unknown): {
  resourceId: string | null;
  modified: Date | null;
} {
  const object =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  const id = object?.id;
  const modifiedRaw = object?.date_modified_gmt;
  return {
    resourceId: typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? String(id) : null,
    modified: typeof modifiedRaw === 'string' ? parseWooGmt(modifiedRaw) : null,
  };
}

/** Trimmed, control characters removed; null when empty. Longer than `max` → error. */
function clean(value: string | null | undefined, max: number): string | null | 'TOO_LONG' {
  if (value === null || value === undefined) return null;
  const out = stripControlCharacters(value).trim();
  if (out.length === 0) return null;
  return out.length > max ? 'TOO_LONG' : out;
}

function amount(value: string | null | undefined, field: string): bigint | NormalizeResult {
  if (value === null || value === undefined || value.trim() === '') return 0n;
  const parsed = parseMinorUnits(value);
  if (!parsed.ok) return quarantine('INVALID_AMOUNT', `${field}: ${parsed.code}`);
  return parsed.minor;
}

const isResult = (value: unknown): value is NormalizeResult =>
  typeof value === 'object' && value !== null && 'ok' in value;

export function normalizeWooOrder(payload: unknown): NormalizeResult {
  const parsed = WooOrderSchema.safeParse(payload);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return quarantine(
      'MALFORMED_PAYLOAD',
      `${first?.path.join('.') || '(root)'}: ${first?.code ?? 'invalid'}`,
    );
  }
  const woo = parsed.data;
  const createdAt = parseWooGmt(woo.date_created_gmt);
  const modifiedAt = parseWooGmt(woo.date_modified_gmt);
  if (!createdAt || !modifiedAt)
    return quarantine('MALFORMED_PAYLOAD', 'date_created_gmt/date_modified_gmt');

  if (woo.currency !== 'EGP')
    return quarantine('UNSUPPORTED_CURRENCY', `currency ${woo.currency.slice(0, 8)}`);

  const total = amount(woo.total, 'total');
  if (isResult(total)) return total;
  const tax = amount(woo.total_tax, 'total_tax');
  if (isResult(tax)) return tax;
  const shipping = amount(woo.shipping_total, 'shipping_total');
  if (isResult(shipping)) return shipping;
  const discount = amount(woo.discount_total, 'discount_total');
  if (isResult(discount)) return discount;
  if (tax !== 0n) return quarantine('UNSUPPORTED_TOTALS', 'order has tax');
  if ((woo.fee_lines?.length ?? 0) > 0)
    return quarantine('UNSUPPORTED_TOTALS', 'order has fee lines');

  if (woo.line_items.length === 0) return quarantine('NO_ITEMS', 'no line items');
  if (woo.line_items.length > 100)
    return quarantine('TOO_MANY_ITEMS', `${woo.line_items.length} line items`);
  const items: NormalizedWooOrder['items'] = [];
  for (const [index, line] of woo.line_items.entries()) {
    const lineNo = index + 1;
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 100_000) {
      return quarantine('MALFORMED_PAYLOAD', `line ${lineNo}: quantity`);
    }
    const name = clean(line.name, 200);
    const sku = clean(line.sku, 64);
    if (name === 'TOO_LONG' || sku === 'TOO_LONG')
      return quarantine('FIELD_TOO_LONG', `line ${lineNo}: name/sku`);
    if (name === null) return quarantine('MALFORMED_PAYLOAD', `line ${lineNo}: name`);
    const subtotal = amount(line.subtotal, `line ${lineNo} subtotal`);
    if (isResult(subtotal)) return subtotal;
    const quantity = BigInt(line.quantity);
    if (subtotal % quantity !== 0n) {
      return quarantine(
        'UNIT_PRICE_NOT_EXACT',
        `line ${lineNo}: subtotal is not a whole multiple of quantity`,
      );
    }
    items.push({ lineNo, sku, name, quantity: line.quantity, unitPriceMinor: subtotal / quantity });
  }

  const paymentMethod = woo.payment_method === 'cod' ? 'COD' : 'PREPAID';
  const amounts = {
    items,
    shippingChargedToCustomerMinor: shipping,
    discountMinor: discount,
    codAmountDueMinor: paymentMethod === 'COD' ? total : 0n,
    prepaidAmountMinor: paymentMethod === 'COD' ? 0n : total,
  };
  const computed = computeAmounts(amounts);
  if (discount > computed.itemsSubtotalMinor + shipping) {
    return quarantine('UNSUPPORTED_TOTALS', 'discount larger than items and shipping');
  }
  if (!computed.totalsConsistent) {
    return quarantine('UNSUPPORTED_TOTALS', 'total is not items + shipping − discount');
  }
  if (computed.itemsSubtotalMinor > 999_999_999_999_999n)
    return quarantine('INVALID_AMOUNT', 'too large');

  // Shipping address first (where the parcel goes), billing as the fallback for each field.
  const ship = woo.shipping ?? {};
  const bill = woo.billing ?? {};
  const pick = (key: keyof typeof ship) => ship[key] || bill[key] || null;
  const name = clean(
    [pick('first_name'), pick('last_name')].filter(Boolean).join(' ') || pick('company'),
    120,
  );
  const phone = clean(bill.phone || ship.phone || null, 40);
  const line1 = clean([pick('address_1'), pick('address_2')].filter(Boolean).join(', '), 200);
  const city = clean(pick('city'), 80);
  // The state and its country come from the same address (the one that has a state).
  const stateSource = ship.state ? ship : bill;
  const governorate = clean(governorateName(stateSource.state, stateSource.country), 80);
  if ([name, phone, line1, city, governorate].includes('TOO_LONG')) {
    return quarantine('FIELD_TOO_LONG', 'customer or address field');
  }
  const address: NormalizedWooOrder['customer']['address'] = {};
  if (line1) address.line1 = line1 as string;
  if (city) address.city = city as string;
  if (governorate) address.governorate = governorate as string;
  const customer = {
    externalCustomerId: woo.customer_id ? String(woo.customer_id) : null,
    name: (name as string | null) ?? `WooCommerce order ${woo.id}`,
    phone: phone as string | null,
    address,
  };

  const order: Omit<NormalizedWooOrder, 'projectionSha256'> = {
    externalId: String(woo.id),
    sourceStatus: woo.status,
    intent: wooStatusIntent(woo.status),
    createdAt,
    modifiedAt,
    paymentMethod,
    currency: 'EGP',
    itemsSubtotalMinor: computed.itemsSubtotalMinor,
    shippingChargedToCustomerMinor: shipping,
    discountMinor: discount,
    codAmountDueMinor: amounts.codAmountDueMinor,
    prepaidAmountMinor: amounts.prepaidAmountMinor,
    items,
    customer,
  };
  return { ok: true, order: { ...order, projectionSha256: projectionHash(order) } };
}

/**
 * Hash of the business content. `modifiedAt` is left out so the same revision seen by a webhook and a
 * backfill page hashes the same; the status and every amount, item and customer field are in.
 */
export function projectionHash(order: Omit<NormalizedWooOrder, 'projectionSha256'>): string {
  const canonical = JSON.stringify([
    order.externalId,
    order.sourceStatus,
    order.createdAt.toISOString(),
    order.paymentMethod,
    order.currency,
    String(order.itemsSubtotalMinor),
    String(order.shippingChargedToCustomerMinor),
    String(order.discountMinor),
    String(order.codAmountDueMinor),
    String(order.prepaidAmountMinor),
    order.items.map((i) => [i.lineNo, i.sku, i.name, i.quantity, String(i.unitPriceMinor)]),
    [
      order.customer.externalCustomerId,
      order.customer.name,
      order.customer.phone,
      order.customer.address.line1 ?? null,
      order.customer.address.city ?? null,
      order.customer.address.governorate ?? null,
    ],
  ]);
  return sha256Hex(canonical);
}

/** True when two revisions differ in anything other than status (items, amounts, customer). */
export function commercialContentChanged(a: NormalizedWooOrder, b: NormalizedWooOrder): boolean {
  return projectionHash({ ...a, sourceStatus: '' }) !== projectionHash({ ...b, sourceStatus: '' });
}
