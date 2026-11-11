import { describe, expect, it } from 'vitest';
import { RETURN_STATUSES, ROLES, type ReturnStatus, type Role } from '@orderbridge/contracts';
import {
  allocateDiscount,
  allowedReturnActions,
  isLinkableStatus,
  isOutsideWindow,
  itemsRefundCap,
  mayCancel,
  orderEligibility,
  reopenResolutionTarget,
  returnLegHasLeft,
  type CapLine,
  type ReturnFacts,
} from '../../src/modules/returns/state.js';

const CREATOR = 'user-creator';
const OTHER = 'user-other';

const facts = (status: ReturnStatus, extra: Partial<ReturnFacts> = {}): ReturnFacts => ({
  status,
  createdByUserId: CREATOR,
  returnShipmentId: null,
  inspectedAt: null,
  ...extra,
});

const actions = (
  role: Role,
  status: ReturnStatus,
  options: { userId?: string; requireInspection?: boolean; extra?: Partial<ReturnFacts> } = {},
) =>
  allowedReturnActions({
    role,
    userId: options.userId ?? OTHER,
    facts: facts(status, options.extra),
    requireInspection: options.requireInspection ?? true,
  });

describe('return state machine (docs/02 §6.4, R1–R13)', () => {
  it('only OWNER and OPERATIONS_MANAGER approve or reject (R3, R4); FINANCE never approves eligibility', () => {
    for (const role of ['OWNER', 'OPERATIONS_MANAGER'] as const) {
      expect(actions(role, 'ELIGIBILITY_REVIEW')).toEqual(
        expect.arrayContaining(['APPROVE', 'REJECT']),
      );
    }
    for (const role of ['SUPPORT_AGENT', 'FINANCE', 'VIEWER'] as const) {
      const allowed = actions(role, 'ELIGIBILITY_REVIEW', { userId: CREATOR });
      expect(allowed).not.toContain('APPROVE');
      expect(allowed).not.toContain('REJECT');
    }
  });

  it('VIEWER gets no command in any status', () => {
    for (const status of RETURN_STATUSES) {
      expect(actions('VIEWER', status, { userId: CREATOR }), status).toEqual([]);
    }
  });

  it('FINANCE only records resolutions (R8, R13), and never notes, cancels or handles goods', () => {
    for (const status of RETURN_STATUSES) {
      for (const action of actions('FINANCE', status, { requireInspection: false })) {
        expect(action, status).toBe('RECORD_RESOLUTION');
      }
    }
    expect(actions('FINANCE', 'INSPECTED')).toEqual(['RECORD_RESOLUTION']);
  });

  it('R10: cancel only before receipt; SUPPORT_AGENT only on returns they created', () => {
    const cancellable = new Set<ReturnStatus>(['REQUESTED', 'ELIGIBILITY_REVIEW', 'APPROVED']);
    for (const status of RETURN_STATUSES) {
      expect(actions('OWNER', status).includes('CANCEL'), status).toBe(cancellable.has(status));
    }
    expect(actions('SUPPORT_AGENT', 'APPROVED', { userId: CREATOR })).toContain('CANCEL');
    expect(actions('SUPPORT_AGENT', 'APPROVED', { userId: OTHER })).not.toContain('CANCEL');
    expect(mayCancel('SUPPORT_AGENT', CREATOR, CREATOR)).toBe(true);
    expect(mayCancel('SUPPORT_AGENT', OTHER, CREATOR)).toBe(false);
    expect(mayCancel('FINANCE', CREATOR, CREATOR)).toBe(false);
  });

  it('R5/R6: the return leg is linked once, and goods can be received from APPROVED or in transit', () => {
    expect(actions('SUPPORT_AGENT', 'APPROVED')).toEqual(
      expect.arrayContaining(['LINK_SHIPMENT', 'RECEIVE']),
    );
    expect(
      actions('SUPPORT_AGENT', 'APPROVED', { extra: { returnShipmentId: 'shipment-1' } }),
    ).not.toContain('LINK_SHIPMENT');
    expect(actions('OPERATIONS_MANAGER', 'RETURN_IN_TRANSIT')).toContain('RECEIVE');
    expect(actions('OPERATIONS_MANAGER', 'RETURN_IN_TRANSIT')).not.toContain('LINK_SHIPMENT');
  });

  it('R13: a decision straight after receipt only when the policy does not require inspection', () => {
    expect(actions('OWNER', 'RECEIVED', { requireInspection: true })).not.toContain(
      'RECORD_RESOLUTION',
    );
    expect(actions('OWNER', 'RECEIVED', { requireInspection: false })).toContain(
      'RECORD_RESOLUTION',
    );
    expect(actions('OWNER', 'RECEIVED')).toContain('INSPECT');
  });

  it('R9, R11, R12: close after a decision, reopen rejected/cancelled/closed returns', () => {
    expect(actions('OWNER', 'INSPECTED')).not.toContain('CLOSE');
    expect(actions('OWNER', 'RESOLUTION_RECORDED')).toContain('CLOSE');
    expect(actions('FINANCE', 'RESOLUTION_RECORDED')).not.toContain('CLOSE');
    expect(actions('OWNER', 'REJECTED')).toContain('REOPEN');
    expect(actions('OWNER', 'CANCELLED')).toContain('REOPEN');
    expect(actions('SUPPORT_AGENT', 'CANCELLED', { userId: CREATOR })).not.toContain('REOPEN');
    expect(actions('OWNER', 'CLOSED')).toContain('REOPEN_RESOLUTION');
    expect(actions('FINANCE', 'CLOSED')).toEqual([]);
  });

  it('reopening a decision goes back to INSPECTED, or to RECEIVED when inspection was skipped', () => {
    expect(reopenResolutionTarget({ inspectedAt: new Date() })).toBe('INSPECTED');
    expect(reopenResolutionTarget({ inspectedAt: null })).toBe('RECEIVED');
  });

  it('notes: OWNER, OPS and SUPPORT in every status; never FINANCE or VIEWER', () => {
    for (const role of ROLES) {
      const writes = role === 'OWNER' || role === 'OPERATIONS_MANAGER' || role === 'SUPPORT_AGENT';
      expect(actions(role, 'CLOSED').includes('ADD_NOTE'), role).toBe(writes);
    }
  });
});

describe('delivery basis and window (DR-050, FR-036)', () => {
  it('returnable once delivered and nothing else is still moving; cancelled shipments do not count', () => {
    expect(orderEligibility({ orderStatus: 'PROCESSING', outboundStatuses: ['DELIVERED'] })).toBe(
      'DELIVERED',
    );
    expect(
      orderEligibility({ orderStatus: 'PROCESSING', outboundStatuses: ['DELIVERED', 'CANCELLED'] }),
    ).toBe('DELIVERED');
    expect(
      orderEligibility({
        orderStatus: 'PROCESSING',
        outboundStatuses: ['DELIVERED', 'IN_TRANSIT'],
      }),
    ).toBe('SHIPMENT_IN_PROGRESS');
    expect(orderEligibility({ orderStatus: 'PROCESSING', outboundStatuses: ['CANCELLED'] })).toBe(
      'NO_SHIPMENT',
    );
    expect(orderEligibility({ orderStatus: 'PROCESSING', outboundStatuses: ['RETURNED'] })).toBe(
      'NOT_DELIVERED',
    );
    for (const orderStatus of ['DRAFT', 'CANCELLED', 'CLOSED']) {
      expect(orderEligibility({ orderStatus, outboundStatuses: ['DELIVERED'] })).toBe(
        'ORDER_NOT_RETURNABLE',
      );
    }
  });

  it('the window counts whole days after delivery; no delivery date is never "outside"', () => {
    const delivered = new Date('2026-11-01T10:00:00Z');
    const at = (iso: string) => new Date(iso);
    expect(isOutsideWindow(delivered, 14, at('2026-11-15T10:00:00Z'))).toBe(false);
    expect(isOutsideWindow(delivered, 14, at('2026-11-15T10:00:01Z'))).toBe(true);
    expect(isOutsideWindow(delivered, 0, at('2026-11-01T10:00:01Z'))).toBe(true);
    expect(isOutsideWindow(null, 0, at('2030-01-01T00:00:00Z'))).toBe(false);
  });

  it('a return leg counts as "left" once the carrier picks it up; finished shipments cannot be linked', () => {
    expect(returnLegHasLeft('READY_FOR_PICKUP')).toBe(false);
    expect(returnLegHasLeft('CREATED')).toBe(false);
    expect(returnLegHasLeft('PICKED_UP')).toBe(true);
    expect(returnLegHasLeft('RETURNED')).toBe(true);
    expect(isLinkableStatus('CREATED')).toBe(true);
    expect(isLinkableStatus('DELIVERED')).toBe(false);
    expect(isLinkableStatus('CANCELLED')).toBe(false);
    expect(isLinkableStatus('LOST')).toBe(false);
  });
});

describe('refund cap in integer piasters (docs/02 §7.4)', () => {
  const line = (id: string, lineNo: number, quantity: number, unit: bigint, stored = 0n) =>
    ({
      id,
      lineNo,
      quantity,
      unitPriceMinor: unit,
      discountAllocatedMinor: stored,
    }) satisfies CapLine;

  it('splits an order discount by line total so the parts add up exactly (largest remainder)', () => {
    const lines = [line('a', 1, 1, 10000n), line('b', 2, 1, 10000n), line('c', 3, 1, 10000n)];
    const split = allocateDiscount(lines, 100n);
    expect([...split.values()]).toEqual([34n, 33n, 33n]);
    expect([...split.values()].reduce((x, y) => x + y, 0n)).toBe(100n);
  });

  it('uses stored allocations only when they add up to the order discount', () => {
    const stored = [line('a', 1, 1, 10000n, 70n), line('b', 2, 1, 10000n, 30n)];
    expect([...allocateDiscount(stored, 100n).values()]).toEqual([70n, 30n]);
    expect([...allocateDiscount(stored, 50n).values()]).toEqual([25n, 25n]);
  });

  it('never allocates more discount than the goods are worth, and none when there is no discount', () => {
    const lines = [line('a', 1, 2, 500n)];
    expect(allocateDiscount(lines, 5000n).get('a')).toBe(1000n);
    expect(allocateDiscount(lines, 0n).get('a')).toBe(0n);
  });

  it('caps per return with a floor, so separate returns of one line never exceed its net total', () => {
    // 3 × EGP 333.33 with EGP 0.01 discount: net 99,998 piasters for 3 units.
    const lines = [line('a', 1, 3, 33333n)];
    const one = itemsRefundCap(lines, 1n, new Map([['a', 1]]));
    expect(one).toBe(33332n);
    expect(one * 3n).toBeLessThanOrEqual(99998n);
    expect(itemsRefundCap(lines, 1n, new Map([['a', 3]]))).toBe(99998n);
  });

  it('ignores lines with nothing approved and returns a bigint (no float on the way)', () => {
    const lines = [line('a', 1, 2, 42750n), line('b', 2, 1, 5000n)];
    const cap = itemsRefundCap(lines, 0n, new Map([['a', 1]]));
    expect(typeof cap).toBe('bigint');
    expect(cap).toBe(42750n);
    expect(itemsRefundCap(lines, 0n, new Map())).toBe(0n);
  });
});
