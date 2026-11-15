import { normalizeDigits } from './money.js';

/**
 * COD reconciliation rules (docs/02 §6.5 and §7, approved money model 2026-11-15). Pure functions
 * shared by the API and the web app: exact integer piasters, no floats, nothing assumed. The API
 * is the authority; the web app uses them only to explain what the server decided.
 */

// -------------------------------------------------------------------------------------------------
// Parsing (docs/02 §7.3, T-019)
// -------------------------------------------------------------------------------------------------

/** How a statement writes decimals: `1,234.50` (DOT) or `1.234,50` (COMMA). */
export type DecimalStyle = 'DOT' | 'COMMA';

export type SignedMoneyParseResult =
  | { ok: true; minor: bigint; arabicDigits: boolean }
  | { ok: false; code: 'INVALID_AMOUNT' | 'TOO_MANY_DECIMALS' | 'AMOUNT_TOO_LARGE' };

const MAX_INTEGER_DIGITS = 13;

/**
 * Parses a signed decimal amount into piasters. More than two decimals is an error, never rounded;
 * an empty cell is not an amount (the caller treats it as absent, never as zero).
 */
export function parseSignedMinorUnits(
  input: string,
  style: DecimalStyle = 'DOT',
): SignedMoneyParseResult {
  const { text: normalized, converted } = normalizeDigits(input.trim());
  let text = normalized.replace(/\s+/g, '');
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  if (text.startsWith('-') || text.startsWith('−')) {
    negative = !negative;
    text = text.slice(1);
  } else if (text.startsWith('+')) {
    text = text.slice(1);
  }
  const group = style === 'DOT' ? ',' : '.';
  const decimal = style === 'DOT' ? '.' : ',';
  const esc = (c: string) => (c === '.' ? '\\.' : c);
  const plain = new RegExp(`^([0-9]+)(?:${esc(decimal)}([0-9]+))?$`);
  const grouped = new RegExp(
    `^([0-9]{1,3}(?:${esc(group)}[0-9]{3})+)(?:${esc(decimal)}([0-9]+))?$`,
  );
  const match = plain.exec(text) ?? grouped.exec(text);
  if (!match) return { ok: false, code: 'INVALID_AMOUNT' };
  const integerPart = (match[1] ?? '')
    .split(group)
    .join('')
    .replace(/^0+(?=\d)/, '');
  const fraction = match[2] ?? '';
  if (fraction.length > 2) return { ok: false, code: 'TOO_MANY_DECIMALS' };
  if (integerPart.length > MAX_INTEGER_DIGITS) return { ok: false, code: 'AMOUNT_TOO_LARGE' };
  const abs = BigInt(integerPart) * 100n + BigInt(fraction.padEnd(2, '0'));
  return { ok: true, minor: negative ? -abs : abs, arabicDigits: converted };
}

// -------------------------------------------------------------------------------------------------
// Fees (docs/02 §7.2, §7.3; model COLLECT_FULL_DEDUCT_FEES only)
// -------------------------------------------------------------------------------------------------

export interface FeeTerms {
  fixedFeeMinor: bigint;
  /** Percent of the collected COD amount in basis points (250 = 2.5 %). */
  percentFeeBps: number;
}

/** `(amount × bps + 5000) / 10000`, half-up on the final division (T-019: 99999 × 2.5 % = 2500). */
export function percentFeeMinor(amountMinor: bigint, bps: number): bigint {
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) throw new RangeError('bps out of range');
  if (amountMinor < 0n) throw new RangeError('amount must not be negative');
  return (amountMinor * BigInt(bps) + 5000n) / 10_000n;
}

export interface Expectation {
  collectMinor: bigint;
  feeMinor: bigint;
  /** collect − merchant-borne fees (adjustments are separate entries). */
  remittanceMinor: bigint;
}

export function expectedRemittance(collectMinor: bigint, terms: FeeTerms): Expectation {
  const feeMinor = terms.fixedFeeMinor + percentFeeMinor(collectMinor, terms.percentFeeBps);
  return { collectMinor, feeMinor, remittanceMinor: collectMinor - feeMinor };
}

// -------------------------------------------------------------------------------------------------
// Line matching (docs/02 §6.5.2). Name or phone is never a criterion (T-015).
// -------------------------------------------------------------------------------------------------

export const COD_REASON_CODES = [
  'MISSING_IDENTIFIER',
  'TRACKING_NOT_FOUND',
  'TRACKING_AMBIGUOUS',
  'CURRENCY_MISMATCH',
  'STATUS_NOT_COLLECTED',
  'FEE_UNKNOWN',
  'FEE_MISMATCH',
  'AMOUNT_SHORT',
  'AMOUNT_OVER',
  'NEGATIVE_AMOUNT',
  'ZERO_AMOUNT',
  'DUPLICATE_LINE',
  'STATEMENT_TOTAL_MISMATCH',
  'UNCONFIGURED_DEDUCTION',
  'MULTIPLE_SHIPMENTS',
  'NOT_COD_SHIPMENT',
] as const;
export type CodReasonCode = (typeof COD_REASON_CODES)[number];

/** Reasons that leave the expected amount unknown: such a line can only be rejected (F-05). */
export const EXPECTATION_BLOCKING_REASONS: readonly CodReasonCode[] = [
  'FEE_UNKNOWN',
  'MULTIPLE_SHIPMENTS',
  'NOT_COD_SHIPMENT',
  'CURRENCY_MISMATCH',
];

/** Reasons that make a line unusable for any allocation (rejected or fixed and re-run). */
export const UNALLOCATABLE_REASONS: readonly CodReasonCode[] = [
  ...EXPECTATION_BLOCKING_REASONS,
  'MISSING_IDENTIFIER',
  'TRACKING_NOT_FOUND',
  'TRACKING_AMBIGUOUS',
  'DUPLICATE_LINE',
];

export interface LineFacts {
  trackingPresent: boolean;
  /** Shipments in the same workspace and carrier account with the normalized tracking number. */
  candidateCount: number;
  currency: string;
  netRemittedMinor: bigint;
  /** Absent in the file → null, never zero. */
  feeMinor: bigint | null;
  /** A tax or other deduction column that the agreement does not cover, when non-zero. */
  unconfiguredDeductionMinor: bigint | null;
  duplicate: boolean;
  statementTotalMismatch: boolean;
}

export interface ShipmentFacts {
  /** Shipment status counts as collected under the agreement (default DELIVERED). */
  collected: boolean;
  /** COD due on the order; 0 for prepaid. */
  codDueMinor: bigint;
  /** Outbound, non-cancelled shipments on the order. */
  outboundShipments: number;
  /** Agreement in force on the delivery date, or null. */
  terms: FeeTerms | null;
  /** Σ allocations already counted for this shipment from other lines (provisional). */
  alreadyAllocatedMinor: bigint;
}

export interface LineEvaluation {
  status: 'MATCHED' | 'NEEDS_REVIEW';
  reasons: CodReasonCode[];
  expectation: Expectation | null;
  remainingBeforeMinor: bigint | null;
}

/**
 * Applies every strict criterion and returns all failing reasons. `MATCHED` only when none fails.
 * `shipment` is null when there is not exactly one candidate.
 */
export function evaluateLine(line: LineFacts, shipment: ShipmentFacts | null): LineEvaluation {
  const reasons: CodReasonCode[] = [];
  if (!line.trackingPresent) reasons.push('MISSING_IDENTIFIER');
  else if (line.candidateCount === 0) reasons.push('TRACKING_NOT_FOUND');
  else if (line.candidateCount > 1) reasons.push('TRACKING_AMBIGUOUS');
  if (line.currency !== 'EGP') reasons.push('CURRENCY_MISMATCH');
  if (line.netRemittedMinor < 0n) reasons.push('NEGATIVE_AMOUNT');
  else if (line.netRemittedMinor === 0n) reasons.push('ZERO_AMOUNT');
  if (line.duplicate) reasons.push('DUPLICATE_LINE');
  if (line.statementTotalMismatch) reasons.push('STATEMENT_TOTAL_MISMATCH');
  if (line.unconfiguredDeductionMinor !== null && line.unconfiguredDeductionMinor !== 0n) {
    reasons.push('UNCONFIGURED_DEDUCTION');
  }

  let expectation: Expectation | null = null;
  let remainingBeforeMinor: bigint | null = null;
  if (shipment && line.candidateCount === 1) {
    if (!shipment.collected) reasons.push('STATUS_NOT_COLLECTED');
    if (shipment.codDueMinor <= 0n) reasons.push('NOT_COD_SHIPMENT');
    else if (shipment.outboundShipments !== 1) reasons.push('MULTIPLE_SHIPMENTS');
    else if (!shipment.terms) reasons.push('FEE_UNKNOWN');
    else {
      expectation = expectedRemittance(shipment.codDueMinor, shipment.terms);
      remainingBeforeMinor = expectation.remittanceMinor - shipment.alreadyAllocatedMinor;
      if (line.feeMinor !== null && line.feeMinor !== expectation.feeMinor) {
        reasons.push('FEE_MISMATCH');
      }
      if (line.netRemittedMinor > 0n) {
        if (line.netRemittedMinor < remainingBeforeMinor) reasons.push('AMOUNT_SHORT');
        else if (line.netRemittedMinor > remainingBeforeMinor) reasons.push('AMOUNT_OVER');
      }
    }
  }
  return {
    status: reasons.length === 0 ? 'MATCHED' : 'NEEDS_REVIEW',
    reasons,
    expectation,
    remainingBeforeMinor,
  };
}

// -------------------------------------------------------------------------------------------------
// Settlement status per shipment (docs/02 §6.5.3 with F-04 and F-05)
// -------------------------------------------------------------------------------------------------

export const SETTLEMENT_STATUSES = [
  'EXPECTATION_UNKNOWN',
  'NOT_RECEIVED',
  'PARTIAL',
  'COMPLETE',
  'OVERPAID',
  'SHORT_PAID',
  'REVERSED',
] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

export interface SettlementInputs {
  /** Expected remittance, or null when unknown (F-05). */
  expectedMinor: bigint | null;
  /** Signed amounts counted (allocations and adjustments), in any order. */
  amountsMinor: readonly bigint[];
  /** FINANCE marked the shipment final, or the carrier line flagged it. */
  finalSettlement: boolean;
  /** The agreement's settlement window has elapsed since delivery. */
  windowElapsed: boolean;
}

/** First rule that holds wins: REVERSED → OVERPAID → COMPLETE → SHORT_PAID → PARTIAL → NOT_RECEIVED. */
export function settlementStatus(input: SettlementInputs): {
  status: SettlementStatus;
  allocatedMinor: bigint;
} {
  const allocatedMinor = input.amountsMinor.reduce((sum, a) => sum + a, 0n);
  if (input.expectedMinor === null) return { status: 'EXPECTATION_UNKNOWN', allocatedMinor };
  const hadPositive = input.amountsMinor.some((a) => a > 0n);
  const hadNegative = input.amountsMinor.some((a) => a < 0n);
  const e = input.expectedMinor;
  let status: SettlementStatus;
  if (hadPositive && hadNegative && allocatedMinor <= 0n) status = 'REVERSED';
  else if (allocatedMinor > e) status = 'OVERPAID';
  else if (allocatedMinor === e) status = 'COMPLETE';
  else if (allocatedMinor >= 0n && (input.finalSettlement || input.windowElapsed)) {
    status = 'SHORT_PAID';
  } else if (allocatedMinor > 0n) status = 'PARTIAL';
  else status = 'NOT_RECEIVED';
  return { status, allocatedMinor };
}

// -------------------------------------------------------------------------------------------------
// Export safety (T-063)
// -------------------------------------------------------------------------------------------------

/** Neutralizes a CSV cell that a spreadsheet would run as a formula (`=`, `+`, `-`, `@`, tab, CR). */
export function csvSafeCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** `-95000n` → `"-950.00"`: exact decimal string for exports (no grouping, no currency). */
export function minorToDecimalString(minor: bigint): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  return `${negative ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}
