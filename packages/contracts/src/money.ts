/**
 * Exact money handling (docs/02 §7, NFR-019), shared by the API and the web app so a typed amount is
 * converted to minor units the same way on both sides. Amounts are bigint minor units (piasters);
 * decimal text is parsed digit by digit, never through a binary float. Lint bans float parsing here.
 */

const ARABIC_INDIC = /[٠-٩۰-۹]/g;

/** Maps Arabic-Indic (٠–٩) and Eastern Arabic-Indic (۰–۹) digits and separators to ASCII. */
export function normalizeDigits(text: string): { text: string; converted: boolean } {
  let converted = false;
  const out = text
    .replace(ARABIC_INDIC, (digit) => {
      converted = true;
      const code = digit.charCodeAt(0);
      return String.fromCharCode(48 + (code >= 0x06f0 ? code - 0x06f0 : code - 0x0660));
    })
    .replace(/٫/g, () => {
      converted = true;
      return '.';
    })
    .replace(/٬/g, () => {
      converted = true;
      return ',';
    });
  return { text: out, converted };
}

export type MoneyParseResult =
  | { ok: true; minor: bigint; arabicDigits: boolean }
  | {
      ok: false;
      code: 'INVALID_AMOUNT' | 'NEGATIVE_AMOUNT' | 'TOO_MANY_DECIMALS' | 'AMOUNT_TOO_LARGE';
    };

const PLAIN = /^([0-9]+)(?:\.([0-9]+))?$/;
const GROUPED = /^([0-9]{1,3}(?:,[0-9]{3})+)(?:\.([0-9]+))?$/;
const MAX_INTEGER_DIGITS = 13; // 13 + 2 decimals = 15 digits of minor units (contracts limit)

/**
 * Parses a decimal amount such as `1000`, `1,000.50` or `١٬٠٠٠٫٥٠` into minor units. More than two
 * decimals is an error, never rounded (docs/02 §7.3). Negative values are rejected.
 */
export function parseMinorUnits(input: string): MoneyParseResult {
  const { text, converted } = normalizeDigits(input.trim());
  if (text.startsWith('-')) return { ok: false, code: 'NEGATIVE_AMOUNT' };
  const match = PLAIN.exec(text) ?? GROUPED.exec(text);
  if (!match) return { ok: false, code: 'INVALID_AMOUNT' };
  const integerPart = (match[1] ?? '').replace(/,/g, '').replace(/^0+(?=\d)/, '');
  const fraction = match[2] ?? '';
  if (fraction.length > 2) return { ok: false, code: 'TOO_MANY_DECIMALS' };
  if (integerPart.length > MAX_INTEGER_DIGITS) return { ok: false, code: 'AMOUNT_TOO_LARGE' };
  const minor = BigInt(integerPart) * 100n + BigInt(fraction.padEnd(2, '0'));
  return { ok: true, minor, arabicDigits: converted };
}

/** `100050n` → `"1,000.50"` (for messages only; the UI formats with Intl). */
export function formatMinor(minor: bigint): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const units = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const cents = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${units}.${cents}`;
}

export interface AmountInputs {
  items: readonly { quantity: number; unitPriceMinor: bigint }[];
  shippingChargedToCustomerMinor: bigint;
  discountMinor: bigint;
  codAmountDueMinor: bigint;
  prepaidAmountMinor: bigint;
}

export interface ComputedAmounts {
  itemsSubtotalMinor: bigint;
  orderTotalMinor: bigint;
  /** M2-D2: cod_amount_due + prepaid = subtotal + shipping − discount. */
  totalsConsistent: boolean;
}

export function computeAmounts(input: AmountInputs): ComputedAmounts {
  const itemsSubtotalMinor = input.items.reduce(
    (sum, item) => sum + BigInt(item.quantity) * item.unitPriceMinor,
    0n,
  );
  const orderTotalMinor =
    itemsSubtotalMinor + input.shippingChargedToCustomerMinor - input.discountMinor;
  return {
    itemsSubtotalMinor,
    orderTotalMinor,
    totalsConsistent:
      orderTotalMinor >= 0n &&
      input.codAmountDueMinor + input.prepaidAmountMinor === orderTotalMinor,
  };
}

export type AmountRuleViolation = 'DISCOUNT_TOO_LARGE' | 'COD_ON_PREPAID' | 'AMOUNT_TOO_LARGE';

/** Rules every order must meet, draft or not (the database checks the same). */
export function amountRuleViolations(
  input: AmountInputs & { paymentMethod: 'COD' | 'PREPAID' },
): AmountRuleViolation[] {
  const violations: AmountRuleViolation[] = [];
  const { itemsSubtotalMinor } = computeAmounts(input);
  if (input.discountMinor > itemsSubtotalMinor + input.shippingChargedToCustomerMinor) {
    violations.push('DISCOUNT_TOO_LARGE');
  }
  if (input.paymentMethod === 'PREPAID' && input.codAmountDueMinor !== 0n) {
    violations.push('COD_ON_PREPAID');
  }
  // bigint column limit (int8): keep every stored amount well inside it.
  if (itemsSubtotalMinor > 999_999_999_999_999n) violations.push('AMOUNT_TOO_LARGE');
  return violations;
}
