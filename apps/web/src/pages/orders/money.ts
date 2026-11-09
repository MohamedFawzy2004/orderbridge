import { formatMinor, parseMinorUnits } from '@orderbridge/contracts';
import { locale, t, type MessageKey } from '../../i18n';

/**
 * Money on screen (NFR-019). Amounts travel as minor-unit strings; they are shown with Intl from an
 * exact decimal string and typed amounts go through the same exact parser as the server. No float.
 */

const formatter = new Intl.NumberFormat(locale, {
  style: 'currency',
  currency: 'EGP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** `"100000"` → `"EGP 1,000.00"` (locale-aware). */
export function formatMoney(minor: string): string {
  const decimal = formatMinor(BigInt(minor)).replace(/,/g, '');
  // Intl accepts an exact decimal string (Intl.NumberFormat v3); no conversion to a binary float.
  return formatter.format(decimal as unknown as number);
}

/** `"100050"` → `"1000.50"` for an input field. */
export function minorToInput(minor: string): string {
  return formatMinor(BigInt(minor)).replace(/,/g, '');
}

const MESSAGES: Record<string, MessageKey> = {
  INVALID_AMOUNT: 'orderForm.invalidAmount',
  TOO_MANY_DECIMALS: 'orderForm.tooManyDecimals',
  NEGATIVE_AMOUNT: 'orderForm.negative',
  AMOUNT_TOO_LARGE: 'orderForm.tooLarge',
};

/** A typed amount to minor units, or a field message. Empty is an error only when required. */
export function inputToMinor(
  text: string,
  required = true,
): { ok: true; minor: string } | { ok: false; message: string } {
  if (text.trim() === '') {
    return required ? { ok: false, message: t('orderForm.required') } : { ok: true, minor: '0' };
  }
  const parsed = parseMinorUnits(text);
  if (!parsed.ok)
    return { ok: false, message: t(MESSAGES[parsed.code] ?? 'orderForm.invalidAmount') };
  return { ok: true, minor: parsed.minor.toString() };
}
