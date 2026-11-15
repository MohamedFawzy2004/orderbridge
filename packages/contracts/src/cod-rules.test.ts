import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  csvSafeCell,
  evaluateLine,
  expectedRemittance,
  minorToDecimalString,
  parseSignedMinorUnits,
  percentFeeMinor,
  settlementStatus,
  type LineFacts,
  type ShipmentFacts,
} from './cod-rules.js';

const line = (over: Partial<LineFacts> = {}): LineFacts => ({
  trackingPresent: true,
  candidateCount: 1,
  currency: 'EGP',
  netRemittedMinor: 95_000n,
  feeMinor: 5_000n,
  unconfiguredDeductionMinor: null,
  duplicate: false,
  statementTotalMismatch: false,
  ...over,
});
const shipment = (over: Partial<ShipmentFacts> = {}): ShipmentFacts => ({
  collected: true,
  codDueMinor: 100_000n,
  outboundShipments: 1,
  terms: { fixedFeeMinor: 5_000n, percentFeeBps: 0 },
  alreadyAllocatedMinor: 0n,
  ...over,
});

describe('exact parsing (T-019)', () => {
  it('rejects three decimals instead of rounding', () => {
    expect(parseSignedMinorUnits('950.005')).toEqual({ ok: false, code: 'TOO_MANY_DECIMALS' });
  });
  it('reads separators per profile', () => {
    expect(parseSignedMinorUnits('1.234,50', 'COMMA')).toMatchObject({ ok: true, minor: 123_450n });
    expect(parseSignedMinorUnits('1,234.50', 'DOT')).toMatchObject({ ok: true, minor: 123_450n });
    expect(parseSignedMinorUnits('1.234,50', 'DOT')).toEqual({ ok: false, code: 'INVALID_AMOUNT' });
  });
  it('normalizes Arabic-Indic digits and records it', () => {
    expect(parseSignedMinorUnits('٩٥٠٫٥٠')).toEqual({
      ok: true,
      minor: 95_050n,
      arabicDigits: true,
    });
  });
  it('reads negatives with a minus or parentheses', () => {
    expect(parseSignedMinorUnits('-100.00')).toMatchObject({ ok: true, minor: -10_000n });
    expect(parseSignedMinorUnits('(50)')).toMatchObject({ ok: true, minor: -5_000n });
  });
  it('treats text and empty cells as invalid, never zero', () => {
    expect(parseSignedMinorUnits('')).toEqual({ ok: false, code: 'INVALID_AMOUNT' });
    expect(parseSignedMinorUnits('12a')).toEqual({ ok: false, code: 'INVALID_AMOUNT' });
  });
});

describe('fee arithmetic (docs/02 §7.3)', () => {
  it('computes 2.5 % of 99999 piasters as 2500, half-up', () => {
    expect(percentFeeMinor(99_999n, 250)).toBe(2_500n);
    expect(percentFeeMinor(19_998n, 250)).toBe(500n); // 499.95 → 500
    expect(percentFeeMinor(19_997n, 250)).toBe(500n); // 499.925 → 500
    expect(percentFeeMinor(19_979n, 250)).toBe(499n); // 499.475 → 499
  });
  it('adds the fixed fee and deducts from the collected amount', () => {
    expect(expectedRemittance(100_000n, { fixedFeeMinor: 3_000n, percentFeeBps: 200 })).toEqual({
      collectMinor: 100_000n,
      feeMinor: 5_000n,
      remittanceMinor: 95_000n,
    });
  });
});

describe('line matching criteria (docs/02 §6.5.2)', () => {
  it('T-001 simple exact → MATCHED', () => {
    expect(evaluateLine(line(), shipment())).toMatchObject({ status: 'MATCHED', reasons: [] });
  });
  it('T-002 short and T-003 over → NEEDS_REVIEW', () => {
    expect(evaluateLine(line({ netRemittedMinor: 90_000n }), shipment()).reasons).toEqual([
      'AMOUNT_SHORT',
    ]);
    expect(evaluateLine(line({ netRemittedMinor: 98_000n }), shipment()).reasons).toEqual([
      'AMOUNT_OVER',
    ]);
  });
  it('T-004 unknown fee is never assumed', () => {
    const result = evaluateLine(line({ feeMinor: null }), shipment({ terms: null }));
    expect(result).toMatchObject({
      status: 'NEEDS_REVIEW',
      reasons: ['FEE_UNKNOWN'],
      expectation: null,
    });
  });
  it('T-005 compares with the remaining amount after earlier payments', () => {
    const r = evaluateLine(
      line({ netRemittedMinor: 45_000n, feeMinor: null }),
      shipment({ alreadyAllocatedMinor: 50_000n }),
    );
    expect(r).toMatchObject({ status: 'MATCHED', remainingBeforeMinor: 45_000n });
  });
  it('T-008 wrong currency, T-009 negative, T-014 VAT, T-015/T-016 missing identifier', () => {
    expect(evaluateLine(line({ currency: 'USD' }), shipment()).reasons).toContain(
      'CURRENCY_MISMATCH',
    );
    expect(evaluateLine(line({ netRemittedMinor: -10_000n }), shipment()).reasons).toContain(
      'NEGATIVE_AMOUNT',
    );
    expect(evaluateLine(line({ unconfiguredDeductionMinor: 700n }), shipment()).reasons).toContain(
      'UNCONFIGURED_DEDUCTION',
    );
    expect(evaluateLine(line({ trackingPresent: false, candidateCount: 0 }), null).reasons).toEqual(
      ['MISSING_IDENTIFIER'],
    );
  });
  it('T-011 status not collected, ambiguity, multiple shipments, prepaid, fee mismatch, duplicate', () => {
    expect(evaluateLine(line(), shipment({ collected: false })).reasons).toContain(
      'STATUS_NOT_COLLECTED',
    );
    expect(evaluateLine(line({ candidateCount: 2 }), null).reasons).toEqual(['TRACKING_AMBIGUOUS']);
    expect(evaluateLine(line(), shipment({ outboundShipments: 2 })).reasons).toEqual([
      'MULTIPLE_SHIPMENTS',
    ]);
    expect(evaluateLine(line(), shipment({ codDueMinor: 0n })).reasons).toEqual([
      'NOT_COD_SHIPMENT',
    ]);
    expect(evaluateLine(line({ feeMinor: 6_000n }), shipment()).reasons).toEqual(['FEE_MISMATCH']);
    expect(evaluateLine(line({ duplicate: true }), shipment()).reasons).toContain('DUPLICATE_LINE');
  });
  it('lists every failing reason, not only the first', () => {
    const r = evaluateLine(
      line({ currency: 'USD', statementTotalMismatch: true, netRemittedMinor: 0n }),
      shipment({ collected: false }),
    );
    expect(r.reasons).toEqual(
      expect.arrayContaining([
        'CURRENCY_MISMATCH',
        'ZERO_AMOUNT',
        'STATEMENT_TOTAL_MISMATCH',
        'STATUS_NOT_COLLECTED',
      ]),
    );
  });
});

describe('settlement status (docs/02 §6.5.3, F-05)', () => {
  const s = (expectedMinor: bigint | null, amounts: bigint[], extra = {}) =>
    settlementStatus({
      expectedMinor,
      amountsMinor: amounts,
      finalSettlement: false,
      windowElapsed: false,
      ...extra,
    }).status;
  it('derives each status', () => {
    expect(s(95_000n, [])).toBe('NOT_RECEIVED');
    expect(s(95_000n, [50_000n])).toBe('PARTIAL');
    expect(s(95_000n, [50_000n, 45_000n])).toBe('COMPLETE');
    expect(s(95_000n, [98_000n])).toBe('OVERPAID');
    expect(s(95_000n, [90_000n], { finalSettlement: true })).toBe('SHORT_PAID');
    expect(s(95_000n, [], { windowElapsed: true })).toBe('SHORT_PAID');
    expect(s(95_000n, [95_000n, -95_000n])).toBe('REVERSED');
    expect(s(null, [95_000n])).toBe('EXPECTATION_UNKNOWN');
  });
});

describe('T-020 property: money is conserved and statuses agree with amounts', () => {
  const amount = fc.bigInt({ min: -2_000_000n, max: 2_000_000n });
  it('allocated total is the exact sum and the status matches the amounts', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 2_000_000n }),
        fc.array(amount, { maxLength: 8 }),
        fc.boolean(),
        fc.boolean(),
        (e, amounts, fin, win) => {
          const { status, allocatedMinor } = settlementStatus({
            expectedMinor: e,
            amountsMinor: amounts,
            finalSettlement: fin,
            windowElapsed: win,
          });
          expect(allocatedMinor).toBe(amounts.reduce((a, b) => a + b, 0n));
          if (status === 'COMPLETE') expect(allocatedMinor).toBe(e);
          if (status === 'OVERPAID') expect(allocatedMinor > e).toBe(true);
          if (status === 'PARTIAL')
            expect(allocatedMinor > 0n && allocatedMinor < e && !fin && !win).toBe(true);
          if (status === 'SHORT_PAID')
            expect(allocatedMinor >= 0n && allocatedMinor < e && (fin || win)).toBe(true);
          if (status === 'REVERSED') expect(allocatedMinor <= 0n).toBe(true);
        },
      ),
    );
  });
  it('a MATCHED line always pays exactly the remaining expected amount', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 5_000_000n }),
        fc.integer({ min: 0, max: 10_000 }),
        fc.bigInt({ min: 0n, max: 100_000n }),
        fc.bigInt({ min: -1_000_000n, max: 6_000_000n }),
        (cod, bps, fixed, net) => {
          const terms = { fixedFeeMinor: fixed, percentFeeBps: bps };
          const r = evaluateLine(
            line({ netRemittedMinor: net, feeMinor: null }),
            shipment({ codDueMinor: cod, terms }),
          );
          if (r.status === 'MATCHED') {
            expect(net).toBe(expectedRemittance(cod, terms).remittanceMinor);
            expect(net > 0n).toBe(true);
          }
        },
      ),
    );
  });
  it('percent fee never exceeds the amount and is monotonic', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10_000_000n }),
        fc.integer({ min: 0, max: 10_000 }),
        (a, bps) => {
          const fee = percentFeeMinor(a, bps);
          expect(fee >= 0n && fee <= a).toBe(true);
          expect(percentFeeMinor(a + 1n, bps) >= fee).toBe(true);
        },
      ),
    );
  });
});

describe('export safety (T-063)', () => {
  it('neutralizes formula starts and quotes delimiters', () => {
    for (const bad of ['=1+1', '+1', '-1', '@SUM(A1)', '\tx', '\rx']) {
      expect(csvSafeCell(bad).replace(/^"/, '').startsWith("'")).toBe(true);
    }
    expect(csvSafeCell('a,b')).toBe('"a,b"');
    expect(csvSafeCell('plain')).toBe('plain');
  });
  it('writes exact decimal strings', () => {
    expect(minorToDecimalString(-95_000n)).toBe('-950.00');
    expect(minorToDecimalString(5n)).toBe('0.05');
  });
});
