import {
  ORDER_IMPORT_FIELDS,
  ORDER_IMPORT_TEMPLATE_HEADERS,
  REQUIRED_ORDER_IMPORT_FIELDS,
  type ImportDateFormat,
  type ImportMapping,
  type OrderImportField,
} from '@orderbridge/contracts';
import { normalizePhone, type NormalizedPhone } from '../customers/index.js';
import {
  amountRuleViolations,
  computeAmounts,
  formatMinor,
  normalizeDigits,
  parseMinorUnits,
} from './money.js';
import { hasControlCharacters, looksLikeFormula } from './csv.js';

/** One validated import row, ready to become a CONFIRMED order (O2). */
export interface ParsedOrderRow {
  externalId: string;
  placedAt: Date;
  customerName: string;
  phone: NormalizedPhone | null;
  address: { line1?: string; city?: string; governorate?: string } | null;
  paymentMethod: 'COD' | 'PREPAID';
  sku: string | null;
  itemName: string;
  quantity: number;
  unitPriceMinor: bigint;
  shippingChargedToCustomerMinor: bigint;
  discountMinor: bigint;
  codAmountDueMinor: bigint;
  prepaidAmountMinor: bigint;
  itemsSubtotalMinor: bigint;
}

export interface RowIssue {
  field: OrderImportField | null;
  code: string;
  message: string;
}

export interface RowResult {
  errors: RowIssue[];
  warnings: RowIssue[];
  externalId: string | null;
  order: ParsedOrderRow | null;
}

const LABEL: Record<OrderImportField, string> = {
  externalId: 'Order ID',
  placedAt: 'Order date',
  customerName: 'Customer name',
  customerPhone: 'Customer phone',
  addressLine: 'Address',
  city: 'City',
  governorate: 'Governorate',
  paymentMethod: 'Payment method',
  currency: 'Currency',
  sku: 'SKU',
  itemName: 'Item name',
  quantity: 'Quantity',
  unitPrice: 'Unit price',
  shippingFee: 'Shipping fee',
  discount: 'Discount',
  codAmountDue: 'COD amount due',
  prepaidAmount: 'Prepaid amount',
};

const TEXT_LIMITS: Partial<Record<OrderImportField, number>> = {
  externalId: 128,
  customerName: 120,
  customerPhone: 40,
  addressLine: 200,
  city: 80,
  governorate: 80,
  sku: 64,
  itemName: 200,
};

const MONEY_MESSAGES: Record<string, string> = {
  INVALID_AMOUNT: 'is not a valid amount (use digits and an optional "." for piasters)',
  NEGATIVE_AMOUNT: 'cannot be negative',
  TOO_MANY_DECIMALS: 'has more than 2 decimal places; amounts are never rounded',
  AMOUNT_TOO_LARGE: 'is too large',
};

/** Suggests a mapping from header names: template names first, then loose matches. */
export function suggestMapping(headers: readonly string[]): ImportMapping {
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
  const byKey = new Map(headers.map((header) => [normalize(header), header]));
  const mapping: ImportMapping = {};
  for (const field of ORDER_IMPORT_FIELDS) {
    const candidates = [ORDER_IMPORT_TEMPLATE_HEADERS[field], field];
    for (const candidate of candidates) {
      const found = byKey.get(normalize(candidate));
      if (found) {
        mapping[field] = found;
        break;
      }
    }
  }
  return mapping;
}

/** UTC offset (ms) of an IANA zone at an instant, from the runtime tz database (docs/02 §7.5). */
function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0');
  const wall = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return wall - Math.floor(utcMs / 1000) * 1000;
}

function zonedToUtc(
  fields: [number, number, number, number, number, number],
  timeZone: string,
): number {
  const guess = Date.UTC(fields[0], fields[1] - 1, fields[2], fields[3], fields[4], fields[5]);
  const first = zoneOffsetMs(guess, timeZone);
  const second = zoneOffsetMs(guess - first, timeZone);
  return guess - (second === first ? first : second);
}

function validCalendar(y: number, m: number, d: number, h: number, mi: number, s: number): boolean {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || h > 23 || mi > 59 || s > 59) return false;
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

const ISO_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/;
const DMY_DATE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

/**
 * Parses an order date. Values without an offset are read in the workspace time zone (default
 * Africa/Cairo); the preview says so once for the whole file.
 */
export function parseOrderDate(
  value: string,
  format: ImportDateFormat,
  timeZone: string,
): Date | null {
  const text = normalizeDigits(value.trim()).text;
  let y: number, m: number, d: number, h: number, mi: number, s: number;
  let offset: string | undefined;
  if (format === 'ISO') {
    const match = ISO_DATE.exec(text);
    if (!match) return null;
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
    h = Number(match[4] ?? 0);
    mi = Number(match[5] ?? 0);
    s = Number(match[6] ?? 0);
    offset = match[7];
  } else {
    const match = DMY_DATE.exec(text);
    if (!match) return null;
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    h = Number(match[4] ?? 0);
    mi = Number(match[5] ?? 0);
    s = Number(match[6] ?? 0);
  }
  if (!validCalendar(y, m, d, h, mi, s)) return null;
  if (offset) {
    const base = Date.UTC(y, m - 1, d, h, mi, s);
    if (offset === 'Z') return new Date(base);
    const sign = offset.startsWith('-') ? -1 : 1;
    const digits = offset.slice(1).replace(':', '');
    const minutes = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4));
    if (minutes > 14 * 60) return null;
    return new Date(base - sign * minutes * 60_000);
  }
  return new Date(zonedToUtc([y, m, d, h, mi, s], timeZone));
}

export interface RowContext {
  headerIndex: ReadonlyMap<string, number>;
  mapping: ImportMapping;
  dateFormat: ImportDateFormat;
  timeZone: string;
}

/** Validates one data row. Pure: duplicates and existing orders are checked by the caller. */
export function validateRow(cells: readonly string[], ctx: RowContext): RowResult {
  const errors: RowIssue[] = [];
  const warnings: RowIssue[] = [];
  const value = (field: OrderImportField): string => {
    const header = ctx.mapping[field];
    if (!header) return '';
    const index = ctx.headerIndex.get(header);
    return index === undefined ? '' : (cells[index] ?? '').trim();
  };
  const error = (field: OrderImportField | null, code: string, message: string) =>
    errors.push({ field, code, message });

  for (const field of REQUIRED_ORDER_IMPORT_FIELDS) {
    if (value(field) === '') error(field, 'REQUIRED', `${LABEL[field]} is required.`);
  }
  for (const [field, max] of Object.entries(TEXT_LIMITS) as [OrderImportField, number][]) {
    const text = value(field);
    if (text.length > max)
      error(field, 'TOO_LONG', `${LABEL[field]} is longer than ${max} characters.`);
    if (hasControlCharacters(text)) {
      error(field, 'CONTROL_CHARACTERS', `${LABEL[field]} contains control characters.`);
    }
    if (text && looksLikeFormula(text) && field !== 'customerPhone') {
      warnings.push({
        field,
        code: 'FORMULA_LIKE_TEXT',
        message: `${LABEL[field]} starts like a spreadsheet formula. It is stored as plain text and neutralized in downloads.`,
      });
    }
  }

  const externalId = value('externalId') || null;

  const placedAtText = value('placedAt');
  const placedAt = placedAtText ? parseOrderDate(placedAtText, ctx.dateFormat, ctx.timeZone) : null;
  if (placedAtText && !placedAt) {
    error(
      'placedAt',
      'INVALID_DATE',
      ctx.dateFormat === 'ISO'
        ? 'Order date is not a valid date in YYYY-MM-DD form (time optional).'
        : 'Order date is not a valid date in DD/MM/YYYY form (time optional).',
    );
  }

  const currency = value('currency');
  if (currency && currency.toUpperCase() !== 'EGP') {
    error(
      'currency',
      'UNSUPPORTED_CURRENCY',
      `Currency ${currency.slice(0, 8)} is not supported. Only EGP is accepted; amounts are never converted.`,
    );
  }

  const paymentText = value('paymentMethod').toUpperCase();
  const paymentMethod = paymentText === 'COD' || paymentText === 'PREPAID' ? paymentText : null;
  if (paymentText && !paymentMethod) {
    error('paymentMethod', 'INVALID_VALUE', 'Payment method must be COD or PREPAID.');
  }

  const quantityText = normalizeDigits(value('quantity')).text;
  const quantity = /^[0-9]{1,6}$/.test(quantityText) ? Number(quantityText) : NaN;
  if (quantityText && !(Number.isInteger(quantity) && quantity >= 1 && quantity <= 100_000)) {
    error('quantity', 'INVALID_QUANTITY', 'Quantity must be a whole number from 1 to 100,000.');
  }

  const money = (field: OrderImportField, required: boolean): bigint | null => {
    const text = value(field);
    if (!text) return required ? null : 0n;
    const parsed = parseMinorUnits(text);
    if (!parsed.ok) {
      error(
        field,
        parsed.code,
        `${LABEL[field]} ${MONEY_MESSAGES[parsed.code] ?? 'is not valid'}.`,
      );
      return null;
    }
    if (parsed.arabicDigits) {
      warnings.push({
        field,
        code: 'ARABIC_DIGITS',
        message: `${LABEL[field]} used Arabic-Indic digits; they were read as ${formatMinor(parsed.minor)}.`,
      });
    }
    return parsed.minor;
  };
  const unitPriceMinor = money('unitPrice', true);
  const shipping = money('shippingFee', false);
  const discount = money('discount', false);
  const cod = money('codAmountDue', true);
  const prepaid = money('prepaidAmount', false);

  const phoneText = value('customerPhone');
  const phone = phoneText ? normalizePhone(phoneText) : null;
  if (phone && !phone.e164) {
    warnings.push({
      field: 'customerPhone',
      code: 'PHONE_UNRECOGNIZED',
      message: 'Customer phone is not a recognized number. It is kept as written.',
    });
  }

  if (
    errors.length === 0 &&
    paymentMethod &&
    placedAt &&
    unitPriceMinor !== null &&
    shipping !== null &&
    discount !== null &&
    cod !== null &&
    prepaid !== null
  ) {
    const amounts = {
      items: [{ quantity, unitPriceMinor }],
      shippingChargedToCustomerMinor: shipping,
      discountMinor: discount,
      codAmountDueMinor: cod,
      prepaidAmountMinor: prepaid,
    };
    for (const violation of amountRuleViolations({ ...amounts, paymentMethod })) {
      if (violation === 'DISCOUNT_TOO_LARGE')
        error('discount', violation, 'Discount is larger than the items plus shipping.');
      if (violation === 'COD_ON_PREPAID')
        error('codAmountDue', violation, 'A PREPAID order cannot have a COD amount due.');
      if (violation === 'AMOUNT_TOO_LARGE')
        error('unitPrice', violation, 'The order amount is too large.');
    }
    const computed = computeAmounts(amounts);
    if (errors.length === 0 && !computed.totalsConsistent) {
      error(
        'codAmountDue',
        'TOTAL_MISMATCH',
        `COD amount due (${formatMinor(cod)}) plus prepaid (${formatMinor(prepaid)}) must equal the order total (${formatMinor(computed.orderTotalMinor)} = items ${formatMinor(computed.itemsSubtotalMinor)} + shipping ${formatMinor(shipping)} − discount ${formatMinor(discount)}).`,
      );
    }
    if (errors.length === 0 && externalId) {
      const address = {
        ...(value('addressLine') ? { line1: value('addressLine') } : {}),
        ...(value('city') ? { city: value('city') } : {}),
        ...(value('governorate') ? { governorate: value('governorate') } : {}),
      };
      return {
        errors,
        warnings,
        externalId,
        order: {
          externalId,
          placedAt,
          customerName: value('customerName'),
          phone,
          address: Object.keys(address).length > 0 ? address : null,
          paymentMethod,
          sku: value('sku') || null,
          itemName: value('itemName'),
          quantity,
          unitPriceMinor,
          shippingChargedToCustomerMinor: shipping,
          discountMinor: discount,
          codAmountDueMinor: cod,
          prepaidAmountMinor: prepaid,
          itemsSubtotalMinor: computed.itemsSubtotalMinor,
        },
      };
    }
  }
  return { errors, warnings, externalId, order: null };
}
