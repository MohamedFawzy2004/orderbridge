import { describe, expect, it } from 'vitest';
import { ORDER_STATUSES, type OrderStatus } from '@orderbridge/contracts';
import { maskPhone, normalizePhone } from '../../src/modules/customers/phone.js';
import {
  amountRuleViolations,
  computeAmounts,
  formatMinor,
  parseMinorUnits,
} from '../../src/modules/orders/money.js';
import {
  ORDER_EDGES,
  allowedTransitions,
  checkTransition,
  reasonRequired,
  type OrderFacts,
} from '../../src/modules/orders/state-machine.js';

describe('money parsing (NFR-019, docs/02 §7)', () => {
  it('EGP 1,000.00 is exactly 100000 minor units, in every accepted spelling', () => {
    for (const text of [
      '1000',
      '1000.00',
      '1,000.00',
      '1000.0',
      ' 1000 ',
      '١٠٠٠',
      '١٬٠٠٠٫٠٠',
      '۱۰۰۰',
    ]) {
      const parsed = parseMinorUnits(text);
      expect(parsed, text).toMatchObject({ ok: true, minor: 100000n });
    }
    expect(parseMinorUnits('١٠٠٠')).toMatchObject({ arabicDigits: true });
    expect(parseMinorUnits('1000')).toMatchObject({ arabicDigits: false });
  });

  it('never rounds: three decimals is an error, not 1000.01', () => {
    expect(parseMinorUnits('1000.005')).toEqual({ ok: false, code: 'TOO_MANY_DECIMALS' });
    expect(parseMinorUnits('0.10')).toMatchObject({ ok: true, minor: 10n });
    expect(parseMinorUnits('0.1')).toMatchObject({ ok: true, minor: 10n });
    expect(parseMinorUnits('19.99')).toMatchObject({ ok: true, minor: 1999n });
  });

  it('keeps precision where binary floats lose it', () => {
    // 0.1 + 0.2 style: 9007199254740.99 is not representable as a double.
    expect(parseMinorUnits('9007199254740.99')).toMatchObject({
      ok: true,
      minor: 900719925474099n,
    });
  });

  it('rejects negatives, garbage, misplaced separators and oversized values', () => {
    expect(parseMinorUnits('-5')).toEqual({ ok: false, code: 'NEGATIVE_AMOUNT' });
    for (const text of [
      '',
      'abc',
      '1.2.3',
      '1,00',
      '1e3',
      '0x10',
      '$10',
      '10 EGP',
      'NaN',
      'Infinity',
      '.5',
    ]) {
      expect(parseMinorUnits(text), text).toEqual({ ok: false, code: 'INVALID_AMOUNT' });
    }
    expect(parseMinorUnits('99999999999999')).toEqual({ ok: false, code: 'AMOUNT_TOO_LARGE' });
    expect(parseMinorUnits('9999999999999.99')).toMatchObject({ ok: true });
  });

  it('formats minor units for messages', () => {
    expect(formatMinor(100000n)).toBe('1,000.00');
    expect(formatMinor(5n)).toBe('0.05');
    expect(formatMinor(-123456n)).toBe('-1,234.56');
  });

  it('computes totals and the M2-D2 consistency rule exactly', () => {
    const base = {
      items: [
        { quantity: 3, unitPriceMinor: 33333n },
        { quantity: 1, unitPriceMinor: 1n },
      ],
      shippingChargedToCustomerMinor: 5000n,
      discountMinor: 1000n,
      codAmountDueMinor: 104000n,
      prepaidAmountMinor: 0n,
    };
    expect(computeAmounts(base)).toEqual({
      itemsSubtotalMinor: 100000n,
      orderTotalMinor: 104000n,
      totalsConsistent: true,
    });
    expect(computeAmounts({ ...base, codAmountDueMinor: 103999n }).totalsConsistent).toBe(false);
    expect(
      computeAmounts({ ...base, codAmountDueMinor: 4000n, prepaidAmountMinor: 100000n })
        .totalsConsistent,
    ).toBe(true);
  });

  it('flags discounts above items + shipping and COD on prepaid orders', () => {
    const order = {
      items: [{ quantity: 1, unitPriceMinor: 1000n }],
      shippingChargedToCustomerMinor: 0n,
      discountMinor: 1001n,
      codAmountDueMinor: 5n,
      prepaidAmountMinor: 0n,
      paymentMethod: 'PREPAID' as const,
    };
    expect(amountRuleViolations(order)).toEqual(['DISCOUNT_TOO_LARGE', 'COD_ON_PREPAID']);
    expect(amountRuleViolations({ ...order, discountMinor: 1000n, codAmountDueMinor: 0n })).toEqual(
      [],
    );
  });
});

describe('phone normalization and masking (FR-016)', () => {
  it('normalizes Egyptian numbers written in common ways to one E.164 form', () => {
    for (const text of [
      '01001234567',
      '+201001234567',
      '00201001234567',
      '201001234567',
      '010 0123 4567',
      '(010)-0123-4567',
      '٠١٠٠١٢٣٤٥٦٧',
    ]) {
      expect(normalizePhone(text), text).toMatchObject({ e164: '+201001234567', last4: '4567' });
    }
  });

  it('keeps unrecognized text raw without inventing an E.164 number', () => {
    expect(normalizePhone('call me')).toEqual({ raw: 'call me', e164: null, last4: null });
    expect(normalizePhone('0100')).toMatchObject({ e164: null });
    expect(normalizePhone('+44 20 7946 0958')).toMatchObject({ e164: '+442079460958' });
  });

  it('masks to the country code, first national digit and the last three digits only', () => {
    expect(maskPhone('+201001234567', '01001234567')).toBe('+20 1•• ••• •567');
    expect(maskPhone('+442079460958', null)).toBe('+••• ••• 958');
    expect(maskPhone(null, '12345')).toBe('•••');
    expect(maskPhone(null, null)).toBeNull();
    const masked = maskPhone('+201001234567', null) ?? '';
    expect(masked).not.toContain('1234');
  });
});

const facts = (status: OrderStatus, extra: Partial<OrderFacts> = {}): OrderFacts => ({
  status,
  heldFromStatus: null,
  itemsCount: 1,
  totalsConsistent: true,
  hasActiveShipment: false,
  hasPickedUpShipment: false,
  allShipmentsCancelledOrReturned: false,
  closeBlocker: null,
  ...extra,
});

describe('order state machine (docs/02 §6.1, O1–O13)', () => {
  it('rejects every edge that is not in the approved diagram, for every pair of statuses', () => {
    for (const from of ORDER_STATUSES) {
      for (const to of ORDER_STATUSES) {
        const result = checkTransition(
          facts(from, { heldFromStatus: 'CONFIRMED', hasActiveShipment: true }),
          to,
        );
        if (!ORDER_EDGES[from].includes(to)) {
          expect(result, `${from}→${to}`).toMatchObject({ ok: false, kind: 'ILLEGAL' });
        }
      }
    }
  });

  it('without shipments allows O1–O8, O10–O13 but not a cancellation request (O9)', () => {
    const reachable: string[] = [];
    for (const from of ORDER_STATUSES) {
      for (const to of ORDER_STATUSES) {
        const heldFrom =
          from === 'ON_HOLD' ? (to === 'PROCESSING' ? 'PROCESSING' : 'CONFIRMED') : null;
        if (checkTransition(facts(from, { heldFromStatus: heldFrom }), to).ok)
          reachable.push(`${from}>${to}`);
      }
    }
    expect(reachable.sort()).toEqual(
      [
        'DRAFT>CONFIRMED',
        'DRAFT>CANCELLED',
        'CONFIRMED>PROCESSING',
        'CONFIRMED>ON_HOLD',
        'CONFIRMED>CANCELLED',
        'PROCESSING>FULFILLED',
        'PROCESSING>ON_HOLD',
        'ON_HOLD>CONFIRMED',
        'ON_HOLD>PROCESSING',
        'ON_HOLD>CANCELLED',
        'CANCEL_REQUESTED>CANCELLED',
        'CANCEL_REQUESTED>PROCESSING',
        'FULFILLED>CLOSED',
      ].sort(),
    );
  });

  it('O8 vs O9: an active shipment blocks direct cancellation and enables the request', () => {
    const active = { hasActiveShipment: true };
    expect(checkTransition(facts('CONFIRMED', active), 'CANCELLED')).toMatchObject({
      ok: false,
      kind: 'ILLEGAL',
    });
    expect(
      checkTransition(facts('ON_HOLD', { ...active, heldFromStatus: 'CONFIRMED' }), 'CANCELLED'),
    ).toMatchObject({ ok: false, kind: 'ILLEGAL' });
    expect(checkTransition(facts('PROCESSING', active), 'CANCEL_REQUESTED')).toEqual({
      ok: true,
      outboxEvent: 'order.cancel_requested',
    });
    expect(checkTransition(facts('ON_HOLD', active), 'CANCEL_REQUESTED').ok).toBe(true);
    expect(checkTransition(facts('PROCESSING'), 'CANCEL_REQUESTED')).toMatchObject({
      ok: false,
      kind: 'ILLEGAL',
    });
  });

  it('O10/O11 emit the cancelled and withdrawn events', () => {
    expect(checkTransition(facts('CANCEL_REQUESTED'), 'CANCELLED')).toEqual({
      ok: true,
      outboxEvent: 'order.cancelled',
    });
    expect(checkTransition(facts('CANCEL_REQUESTED'), 'PROCESSING')).toEqual({
      ok: true,
      outboxEvent: 'order.cancel_withdrawn',
    });
  });

  it('O13 closes only when nothing blocks it, and says why when something does', () => {
    expect(checkTransition(facts('FULFILLED'), 'CLOSED')).toEqual({
      ok: true,
      outboxEvent: 'order.closed',
    });
    expect(
      checkTransition(facts('FULFILLED', { closeBlocker: 'Exceptions are open.' }), 'CLOSED'),
    ).toEqual({ ok: false, kind: 'ILLEGAL', detail: 'Exceptions are open.' });
  });

  it('resumes a held order only to the status it was held from (O7)', () => {
    expect(
      checkTransition(facts('ON_HOLD', { heldFromStatus: 'PROCESSING' }), 'CONFIRMED'),
    ).toMatchObject({ ok: false, kind: 'ILLEGAL' });
    expect(
      checkTransition(facts('ON_HOLD', { heldFromStatus: 'PROCESSING' }), 'PROCESSING'),
    ).toEqual({ ok: true, outboxEvent: 'order.resumed' });
  });

  it('guards DRAFT→CONFIRMED on items and consistent totals (O3) with distinct codes', () => {
    expect(checkTransition(facts('DRAFT', { itemsCount: 0 }), 'CONFIRMED')).toMatchObject({
      kind: 'GUARD',
      code: 'NO_ITEMS',
    });
    expect(checkTransition(facts('DRAFT', { totalsConsistent: false }), 'CONFIRMED')).toMatchObject(
      { kind: 'GUARD', code: 'TOTALS_INCONSISTENT' },
    );
  });

  it('requires a reason for cancellations, holds and requests', () => {
    expect(reasonRequired(facts('CONFIRMED'), 'CANCELLED')).toBe(true);
    expect(reasonRequired(facts('CONFIRMED'), 'ON_HOLD')).toBe(true);
    expect(reasonRequired(facts('PROCESSING'), 'CANCEL_REQUESTED')).toBe(true);
    expect(reasonRequired(facts('CANCEL_REQUESTED'), 'PROCESSING')).toBe(true);
    expect(reasonRequired(facts('DRAFT'), 'CONFIRMED')).toBe(false);
    expect(reasonRequired(facts('CONFIRMED'), 'PROCESSING')).toBe(false);
    expect(reasonRequired(facts('FULFILLED'), 'CLOSED')).toBe(false);
  });

  it('O12 needs the evidence note only when no shipment was picked up', () => {
    expect(reasonRequired(facts('PROCESSING'), 'FULFILLED')).toBe(true);
    expect(reasonRequired(facts('PROCESSING', { hasPickedUpShipment: true }), 'FULFILLED')).toBe(
      false,
    );
  });

  it('O10 needs the manager reason only while a shipment is not cancelled or returned', () => {
    expect(reasonRequired(facts('CANCEL_REQUESTED'), 'CANCELLED')).toBe(true);
    expect(
      reasonRequired(
        facts('CANCEL_REQUESTED', { allShipmentsCancelledOrReturned: true }),
        'CANCELLED',
      ),
    ).toBe(false);
  });

  it('offers no transitions to roles without order.transition', () => {
    expect(allowedTransitions(facts('CONFIRMED'), 'VIEWER')).toEqual([]);
    expect(allowedTransitions(facts('CONFIRMED'), 'FINANCE')).toEqual([]);
    expect(allowedTransitions(facts('CONFIRMED'), 'SUPPORT_AGENT')).toEqual([]);
    expect(allowedTransitions(facts('CONFIRMED'), 'OPERATIONS_MANAGER')).toEqual([
      'PROCESSING',
      'ON_HOLD',
      'CANCELLED',
    ]);
  });
});
