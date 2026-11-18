import { describe, expect, it } from 'vitest';
import type { Return } from '@orderbridge/contracts';
import { manualOrderBody } from '../fixtures/orders.js';
import {
  makeApp,
  testDb,
  withAppRole,
  withMigrator,
  workspaceWithRoles,
  type Client,
} from './harness.js';
import {
  addShipment,
  applyEvent,
  base,
  createCarrier,
  getOrder,
  key,
  makeWorker,
  transitionOrder,
} from './m3-harness.js';

/**
 * M4 returns (T-045 … T-052, FR-029 … FR-036) against a real PostgreSQL database. Fictional data only.
 * Order fixture: 2 × mug at EGP 450.00 + gift wrap EGP 100.00, discount EGP 50.00, shipping EGP 50.00.
 */

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

type Members = Awaited<ReturnType<typeof workspaceWithRoles>>['members'];

async function setup() {
  const t = makeApp();
  const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
  const carrier = await createCarrier(owner, ws);
  return { t, ws, owner, members, carrier };
}

/** A manual order whose only outbound shipment was delivered `deliveredDaysAgo` days ago. */
async function deliveredOrder(
  owner: Client,
  ws: string,
  carrier: string,
  options: { body?: Record<string, unknown>; deliveredDaysAgo?: number } = {},
) {
  const created = await owner.post(`${base(ws)}/orders`, manualOrderBody(options.body), key());
  if (created.status !== 201) throw new Error(`order failed ${created.status} ${created.text}`);
  let order = created.body.data;
  for (const to of ['CONFIRMED', 'PROCESSING']) {
    const res = await transitionOrder(owner, ws, order.id, to, order.version);
    if (res.status !== 200) throw new Error(`transition failed ${res.status} ${res.text}`);
    order = res.body.data;
  }
  const shipment = await addShipment(owner, ws, order.id, carrier);
  const days = options.deliveredDaysAgo ?? 1;
  await applyEvent(ws, shipment.id, 'PICKED_UP', ago(days + 2));
  await applyEvent(ws, shipment.id, 'OUT_FOR_DELIVERY', ago(days + 1));
  await applyEvent(ws, shipment.id, 'DELIVERED', ago(days));
  const items = order.items as { id: string; sku: string | null; quantity: number }[];
  return { order, shipment, items };
}

async function createReturn(
  client: Client,
  ws: string,
  orderId: string,
  items: { orderItemId: string; quantity: number; reasonCode?: string; reasonNote?: string }[],
  extra: Record<string, unknown> = {},
) {
  return client.post(
    `${base(ws)}/orders/${orderId}/returns`,
    {
      items: items.map((item) => ({ reasonCode: 'CHANGED_MIND', ...item })),
      ...extra,
    },
    key(),
  );
}

async function act(
  client: Client,
  ws: string,
  ret: Pick<Return, 'id' | 'version'>,
  body: Record<string, unknown>,
) {
  return client.post(
    `${base(ws)}/returns/${ret.id}/transitions`,
    { expectedVersion: ret.version, ...body },
    key(),
  );
}

async function receive(
  client: Client,
  ws: string,
  ret: Return,
  qty: (item: Return['items'][number]) => number = (item) => item.approvedQty ?? 0,
) {
  return client.post(
    `${base(ws)}/returns/${ret.id}/receipt`,
    {
      items: ret.items.map((item) => ({ returnItemId: item.id, receivedQty: qty(item) })),
      expectedVersion: ret.version,
    },
    key(),
  );
}

async function inspect(client: Client, ws: string, ret: Return, condition = 'SELLABLE') {
  return client.post(
    `${base(ws)}/returns/${ret.id}/inspection`,
    {
      items: ret.items.map((item) => ({ returnItemId: item.id, condition })),
      expectedVersion: ret.version,
    },
    key(),
  );
}

async function resolve(client: Client, ws: string, ret: Return, body: Record<string, unknown>) {
  return client.post(
    `${base(ws)}/returns/${ret.id}/resolution`,
    { expectedVersion: ret.version, ...body },
    key(),
  );
}

function ok(res: { status: number; text: string; body: { data: Return } }, status = 200): Return {
  expect(res.status, res.text).toBe(status);
  return res.body.data;
}

/** Approved return of `qty` mugs, created and approved by the operations manager. */
async function approvedReturn(
  members: Members,
  ws: string,
  orderId: string,
  mugId: string,
  qty = 1,
) {
  const created = ok(
    await createReturn(members.OPERATIONS_MANAGER, ws, orderId, [
      { orderItemId: mugId, quantity: qty },
    ]),
    201,
  );
  return ok(await act(members.OPERATIONS_MANAGER, ws, created, { action: 'APPROVE' }));
}

describe('return lifecycle (US-028 … US-033)', () => {
  it('runs request → review → receipt → inspection → refund decision → close, with history and no money moved', async () => {
    const { ws, owner, members, carrier } = await setup();
    const { order, shipment, items } = await deliveredOrder(owner, ws, carrier);
    const mug = items.find((item) => item.sku === 'MUG-1')!;
    const ordersBefore = await testDb().order.count({ where: { workspaceId: ws } });

    const created = ok(
      await createReturn(members.SUPPORT_AGENT, ws, order.id, [
        { orderItemId: mug.id, quantity: 1, reasonCode: 'DEFECTIVE' },
      ]),
      201,
    );
    expect(created.returnNumber).toBeGreaterThanOrEqual(1001);
    expect(created.status).toBe('ELIGIBILITY_REVIEW');
    expect(created.deliveryBasis).toBe('DELIVERED_SHIPMENT');
    expect(created.outsideWindow).toBe(false);
    expect(created.windowDays).toBe(14);
    expect(created.allowedActions).not.toContain('APPROVE'); // SUPPORT cannot review

    // FINANCE cannot approve eligibility; VIEWER cannot act at all.
    expect((await act(members.FINANCE, ws, created, { action: 'APPROVE' })).status).toBe(403);
    expect((await act(members.VIEWER, ws, created, { action: 'APPROVE' })).status).toBe(403);
    expect((await act(members.SUPPORT_AGENT, ws, created, { action: 'APPROVE' })).status).toBe(403);

    const approved = ok(await act(members.OPERATIONS_MANAGER, ws, created, { action: 'APPROVE' }));
    expect(approved.status).toBe('APPROVED');
    expect(approved.items[0]?.approvedQty).toBe(1);
    // Discount 50.00 split 45.00 / 5.00 by line total; one mug: ⌊(90000 − 4500) / 2⌋ = 42750.
    expect(approved.refundCap).toEqual({
      itemsMinor: '42750',
      shippingMinor: '5000',
      currency: 'EGP',
    });

    // Stale version is a conflict, not a silent overwrite.
    expect((await receive(members.SUPPORT_AGENT, ws, created)).status).toBe(409);
    const received = ok(await receive(members.SUPPORT_AGENT, ws, approved));
    expect(received.status).toBe('RECEIVED');
    expect(received.receiptMethod).toBe('DROP_OFF');

    expect((await inspect(members.FINANCE, ws, received)).status).toBe(403);
    const inspected = ok(await inspect(members.SUPPORT_AGENT, ws, received));
    expect(inspected.items[0]?.condition).toBe('SELLABLE');

    // SUPPORT cannot record a resolution; FINANCE can.
    expect(
      (await resolve(members.SUPPORT_AGENT, ws, inspected, { type: 'NO_ACTION' })).status,
    ).toBe(403);
    const resolved = ok(
      await resolve(members.FINANCE, ws, inspected, {
        type: 'REFUND_DECISION',
        refundDecisionMinor: '42750',
        shippingRefundDecisionMinor: '0',
      }),
    );
    expect(resolved.status).toBe('RESOLUTION_RECORDED');
    expect(resolved.currentResolution).toMatchObject({
      type: 'REFUND_DECISION',
      refundDecisionMinor: '42750',
      moneyMoved: false,
      revisionNo: 1,
    });

    const closed = ok(await act(members.OPERATIONS_MANAGER, ws, resolved, { action: 'CLOSE' }));
    expect(closed.status).toBe('CLOSED');
    expect(closed.closedAt).not.toBeNull();
    expect(closed.events.map((event) => event.action)).toEqual([
      'REQUESTED',
      'VALIDATED',
      'APPROVED',
      'RECEIVED',
      'INSPECTED',
      'RESOLUTION_RECORDED',
      'CLOSED',
    ]);

    // No order, payment or shipment change was created by the return (DR-007, ADR-0005).
    expect(await testDb().order.count({ where: { workspaceId: ws } })).toBe(ordersBefore);
    const shipmentAfter = await testDb().shipment.findUnique({ where: { id: shipment.id } });
    expect(shipmentAfter?.status).toBe('DELIVERED');
    const audit = await testDb().auditEvent.findMany({
      where: { workspaceId: ws, targetType: 'return', targetId: created.id },
      select: { action: true, category: true },
    });
    expect(audit.map((row) => row.action)).toEqual(
      expect.arrayContaining([
        'return.created',
        'return.transitioned',
        'return.received',
        'return.inspected',
      ]),
    );
    expect(audit.find((row) => row.action === 'return.resolution_recorded')?.category).toBe(
      'financial',
    );
    const outbox = await testDb().outboxEvent.findFirst({
      where: { workspaceId: ws, aggregateId: created.id, eventType: 'return.resolution_recorded' },
    });
    expect(outbox?.payloadJson).toMatchObject({ moneyMoved: false, paymentMethod: 'COD' });

    // The order timeline shows the return; the order detail offers a new return for the rest.
    const timeline = await owner.get(`${base(ws)}/orders/${order.id}/timeline`);
    expect(timeline.status, timeline.text).toBe(200);
    const kinds = (timeline.body.data as { kind: string; returnEvent?: { action: string } }[])
      .filter((entry) => entry.kind === 'RETURN')
      .map((entry) => entry.returnEvent?.action);
    expect(kinds).toContain('CLOSED');
    expect(kinds).not.toContain('VALIDATED');
    expect((await getOrder(owner, ws, order.id)).capabilities.canCreateReturn).toBe(true);
  });

  it('lists returns with view counts, search by RT number and a filter-bound cursor', async () => {
    const { ws, owner, members, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier);
    const mug = items.find((item) => item.sku === 'MUG-1')!;
    const wrap = items.find((item) => item.sku === null)!;
    const first = ok(
      await createReturn(owner, ws, order.id, [{ orderItemId: mug.id, quantity: 1 }]),
      201,
    );
    ok(await act(owner, ws, first, { action: 'APPROVE' }));
    const second = ok(
      await createReturn(owner, ws, order.id, [{ orderItemId: wrap.id, quantity: 1 }]),
      201,
    );
    const all = await members.VIEWER.get(`${base(ws)}/returns?limit=1`);
    expect(all.status, all.text).toBe(200);
    expect(all.body.counts).toMatchObject({ all: 2, needs_review: 1, in_progress: 1, closed: 0 });
    expect(all.body.data[0].id).toBe(second.id);
    expect(all.body.data[0].customerName).toBe('Fictional Customer');
    const next = await members.VIEWER.get(
      `${base(ws)}/returns?limit=1&cursor=${encodeURIComponent(all.body.page.nextCursor)}`,
    );
    expect(next.body.data[0].id).toBe(first.id);
    const mismatch = await members.VIEWER.get(
      `${base(ws)}/returns?view=closed&limit=1&cursor=${encodeURIComponent(all.body.page.nextCursor)}`,
    );
    expect(mismatch.status).toBe(400);
    const byNumber = await members.VIEWER.get(`${base(ws)}/returns?q=RT-${first.returnNumber}`);
    expect(byNumber.body.data.map((row: { id: string }) => row.id)).toEqual([first.id]);
    const review = await members.VIEWER.get(`${base(ws)}/returns?view=needs_review`);
    expect(review.body.data.map((row: { id: string }) => row.id)).toEqual([second.id]);
  });
});

describe('quantity caps (FR-030, DB-04)', () => {
  const threeMugs = {
    items: [{ sku: 'MUG-3', name: 'Fictional mug', quantity: 3, unitPriceMinor: '30000' }],
    shippingChargedToCustomerMinor: '5000',
    discountMinor: '3000',
    codAmountDueMinor: '92000',
  };

  it('T-045: delivered 3 with 1 held → a request for 3 is refused, a request for 2 is allowed', async () => {
    const { ws, owner, members, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier, { body: threeMugs });
    const mug = items[0]!;
    // Before any return, a delivered order already reports every unit as delivered (DR-050).
    const before = await owner.get(`${base(ws)}/orders/${order.id}/returnable`);
    expect(before.body.data.items[0]).toMatchObject({
      orderedQty: 3,
      deliveredQty: 3,
      reservedQty: 0,
      returnableQty: 3,
    });
    ok(await createReturn(owner, ws, order.id, [{ orderItemId: mug.id, quantity: 1 }]), 201);
    const tooMany = await createReturn(members.SUPPORT_AGENT, ws, order.id, [
      { orderItemId: mug.id, quantity: 3 },
    ]);
    expect(tooMany.status).toBe(422);
    expect(tooMany.body.errors[0]).toMatchObject({
      pointer: '/items/0/quantity',
      code: 'QUANTITY_CAP_EXCEEDED',
      message: 'Only 2 units can still be returned.',
    });
    ok(
      await createReturn(members.SUPPORT_AGENT, ws, order.id, [
        { orderItemId: mug.id, quantity: 2 },
      ]),
      201,
    );
    const returnable = await owner.get(`${base(ws)}/orders/${order.id}/returnable`);
    expect(returnable.body.data.items[0]).toMatchObject({
      orderedQty: 3,
      deliveredQty: 3,
      reservedQty: 3,
      returnableQty: 0,
    });
  });

  it('T-046: concurrent requests for the last units → exactly one succeeds', async () => {
    const { ws, owner, members, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier, { body: threeMugs });
    const mug = items[0]!;
    ok(await createReturn(owner, ws, order.id, [{ orderItemId: mug.id, quantity: 1 }]), 201);
    const results = await Promise.all(
      [owner, members.OPERATIONS_MANAGER, members.SUPPORT_AGENT].map((client) =>
        createReturn(client, ws, order.id, [{ orderItemId: mug.id, quantity: 2 }]),
      ),
    );
    expect(results.map((res) => res.status).sort()).toEqual([201, 422, 422]);
    const held = await testDb().returnItem.aggregate({
      where: { workspaceId: ws, orderItemId: mug.id },
      _sum: { requestedQty: true },
    });
    expect(held._sum.requestedQty).toBe(3);
  });

  it('the database refuses an over-allocation even when the service is bypassed (DB-04)', async () => {
    const { ws, owner, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier, { body: threeMugs });
    const mug = items[0]!;
    const first = ok(
      await createReturn(owner, ws, order.id, [{ orderItemId: mug.id, quantity: 3 }]),
      201,
    );
    ok(await act(owner, ws, first, { action: 'CANCEL', reason: 'Customer withdrew' }));
    ok(await createReturn(owner, ws, order.id, [{ orderItemId: mug.id, quantity: 3 }]), 201);
    // Reviving the cancelled return straight in SQL would hold 6 of 3 units: the trigger refuses.
    await expect(
      testDb().$executeRaw`
        UPDATE "returns" SET "status" = 'ELIGIBILITY_REVIEW' WHERE "id" = ${first.id}::uuid`,
    ).rejects.toThrow(/RETURN_QUANTITY_CAP/);
  });

  it('T-049: reopening a rejected return re-checks the caps under lock', async () => {
    const { ws, owner, members, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier, { body: threeMugs });
    const mug = items[0]!;
    const ops = members.OPERATIONS_MANAGER;
    const a = ok(
      await createReturn(ops, ws, order.id, [{ orderItemId: mug.id, quantity: 2 }]),
      201,
    );
    expect((await act(ops, ws, a, { action: 'REJECT' })).status).toBe(422); // code required
    const rejected = ok(
      await act(ops, ws, a, { action: 'REJECT', rejectionReasonCode: 'OUTSIDE_POLICY_WINDOW' }),
    );
    expect(rejected.status).toBe('REJECTED');
    const b = ok(
      await createReturn(ops, ws, order.id, [{ orderItemId: mug.id, quantity: 2 }]),
      201,
    );
    expect((await act(ops, ws, rejected, { action: 'REOPEN' })).status).toBe(422); // reason required
    const blocked = await act(ops, ws, rejected, { action: 'REOPEN', reason: 'Customer appealed' });
    expect(blocked.status).toBe(422);
    expect(blocked.body.errors[0].code).toBe('QUANTITY_CAP_EXCEEDED');
    ok(await act(ops, ws, b, { action: 'CANCEL', reason: 'Duplicate request' }));
    const reopened = ok(
      await act(ops, ws, rejected, { action: 'REOPEN', reason: 'Customer appealed' }),
    );
    expect(reopened.status).toBe('ELIGIBILITY_REVIEW');
    expect(reopened.rejectionReasonCode).toBeNull();
    expect(reopened.events.at(-1)).toMatchObject({
      action: 'REOPENED',
      reason: 'Customer appealed',
    });
  });
});

describe('receipt, inspection and resolution rules', () => {
  it('T-047: receipt above the approved quantity is 422; a partial receipt is kept as partial', async () => {
    const { ws, owner, members, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier);
    const mug = items.find((item) => item.sku === 'MUG-1')!;
    const approved = await approvedReturn(members, ws, order.id, mug.id, 2);
    const over = await receive(members.SUPPORT_AGENT, ws, approved, () => 3);
    expect(over.status).toBe(422);
    expect(over.body.errors[0].code).toBe('RECEIVED_ABOVE_APPROVED');
    const incomplete = await members.SUPPORT_AGENT.post(
      `${base(ws)}/returns/${approved.id}/receipt`,
      { items: [], expectedVersion: approved.version },
      key(),
    );
    expect(incomplete.status).toBe(422);
    const partial = ok(await receive(members.SUPPORT_AGENT, ws, approved, () => 1));
    expect(partial.items[0]?.receivedQty).toBe(1);
    expect(partial.events.at(-1)?.action).toBe('RECEIVED');
    // MISSING only for units that did not arrive; a partial receipt may be either.
    const wrong = await members.SUPPORT_AGENT.post(
      `${base(ws)}/returns/${partial.id}/inspection`,
      {
        items: [{ returnItemId: partial.items[0]!.id, condition: 'MISSING' }],
        expectedVersion: partial.version,
      },
      key(),
    );
    expect(wrong.status, wrong.text).toBe(200);
  });

  it('marks an item that never arrived as MISSING and refuses SELLABLE for it', async () => {
    const { ws, owner, members, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier);
    const mug = items.find((item) => item.sku === 'MUG-1')!;
    const approved = await approvedReturn(members, ws, order.id, mug.id, 1);
    const empty = ok(await receive(members.SUPPORT_AGENT, ws, approved, () => 0));
    const sellable = await inspect(members.SUPPORT_AGENT, ws, empty, 'SELLABLE');
    expect(sellable.status).toBe(422);
    expect(sellable.body.errors[0].code).toBe('INVALID_CONDITION');
    expect(ok(await inspect(members.SUPPORT_AGENT, ws, empty, 'MISSING')).items[0]?.condition).toBe(
      'MISSING',
    );
  });

  it('T-048: refund decision above the cap is 422; shipping is capped separately and across returns', async () => {
    const { ws, owner, members, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier);
    const mug = items.find((item) => item.sku === 'MUG-1')!;
    const wrap = items.find((item) => item.sku === null)!;
    const finance = members.FINANCE;
    let first = await approvedReturn(members, ws, order.id, mug.id, 2);
    first = ok(await receive(members.SUPPORT_AGENT, ws, first));
    first = ok(await inspect(members.SUPPORT_AGENT, ws, first));
    expect(first.refundCap.itemsMinor).toBe('85500'); // 90000 − 4500 allocated discount
    const over = await resolve(finance, ws, first, {
      type: 'REFUND_DECISION',
      refundDecisionMinor: '85501',
    });
    expect(over.status).toBe(422);
    expect(over.body.errors[0]).toMatchObject({
      pointer: '/refundDecisionMinor',
      code: 'REFUND_CAP_EXCEEDED',
      // M4 F-9: the cap is stated as money for every API client, not in piasters.
      message: 'The items part can be at most EGP 855.00.',
    });
    const shippingOver = await resolve(finance, ws, first, {
      type: 'REFUND_DECISION',
      refundDecisionMinor: '1000',
      shippingRefundDecisionMinor: '5001',
    });
    expect(shippingOver.body.errors[0].pointer).toBe('/shippingRefundDecisionMinor');
    const zero = await resolve(finance, ws, first, { type: 'REFUND_DECISION' });
    expect(zero.status).toBe(422);
    const decided = ok(
      await resolve(finance, ws, first, {
        type: 'REFUND_DECISION',
        refundDecisionMinor: '85500',
        shippingRefundDecisionMinor: '3000',
      }),
    );
    expect(decided.currentResolution?.shippingRefundDecisionMinor).toBe('3000');

    // The second return on the order sees only the shipping that is left (5000 − 3000).
    let second = ok(
      await createReturn(owner, ws, order.id, [{ orderItemId: wrap.id, quantity: 1 }]),
      201,
    );
    second = ok(await act(owner, ws, second, { action: 'APPROVE' }));
    second = ok(await receive(owner, ws, second));
    second = ok(await inspect(owner, ws, second));
    expect(second.refundCap).toMatchObject({ itemsMinor: '9500', shippingMinor: '2000' });
    expect(
      (
        await resolve(finance, ws, second, {
          type: 'REFUND_DECISION',
          refundDecisionMinor: '9500',
          shippingRefundDecisionMinor: '2001',
        })
      ).status,
    ).toBe(422);
  });

  it('T-050: cancel after receipt is 409 ILLEGAL_TRANSITION', async () => {
    const { ws, owner, members, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier);
    const approved = await approvedReturn(members, ws, order.id, items[0]!.id, 1);
    const received = ok(await receive(owner, ws, approved));
    const cancel = await act(owner, ws, received, { action: 'CANCEL', reason: 'Too late' });
    expect(cancel.status).toBe(409);
    expect(cancel.body.code).toBe('ILLEGAL_TRANSITION');
    expect(cancel.body.currentState).toBe('RECEIVED');
  });

  it('T-051: a resolution without inspection is 409 while the policy requires one, allowed when it does not', async () => {
    const { ws, owner, members, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier);
    const mug = items.find((item) => item.sku === 'MUG-1')!;
    const received = ok(
      await receive(owner, ws, await approvedReturn(members, ws, order.id, mug.id, 1)),
    );
    const early = await resolve(owner, ws, received, { type: 'NO_ACTION' });
    expect(early.status).toBe(409);
    expect(early.body.detail).toMatch(/requires an inspection/);

    const put = await owner.agent
      .put(`${base(ws)}/return-policy`)
      .set({ Origin: 'http://localhost:5173', 'X-OB-CSRF': owner.csrf, ...key() })
      .send({ windowDays: 14, requireInspection: false, expectedVersion: 0 });
    expect(put.status, put.text).toBe(200);
    const fresh = ok(await owner.get(`${base(ws)}/returns/${received.id}`));
    expect(fresh.allowedActions).toContain('RECORD_RESOLUTION');
    const done = ok(await resolve(owner, ws, fresh, { type: 'NO_ACTION' }));
    expect(done.status).toBe('RESOLUTION_RECORDED');
    expect(done.inspectedAt).toBeNull();
  });

  it('T-052: an exchange instruction creates no order or payment; a new revision supersedes the old one', async () => {
    const { ws, owner, members, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier);
    const mug = items.find((item) => item.sku === 'MUG-1')!;
    let ret = await approvedReturn(members, ws, order.id, mug.id, 1);
    ret = ok(await receive(owner, ws, ret));
    ret = ok(await inspect(owner, ws, ret, 'DAMAGED'));
    const ordersBefore = await testDb().order.count({ where: { workspaceId: ws } });
    const noText = await resolve(owner, ws, ret, { type: 'EXCHANGE_INSTRUCTION' });
    expect(noText.status).toBe(422);
    const withMoney = await resolve(owner, ws, ret, {
      type: 'EXCHANGE_INSTRUCTION',
      instructionText: 'Send a replacement mug',
      refundDecisionMinor: '100',
    });
    expect(withMoney.status).toBe(422);
    const exchange = ok(
      await resolve(owner, ws, ret, {
        type: 'EXCHANGE_INSTRUCTION',
        instructionText: 'Send a replacement mug in the same colour',
      }),
    );
    expect(exchange.currentResolution).toMatchObject({
      type: 'EXCHANGE_INSTRUCTION',
      refundDecisionMinor: '0',
      moneyMoved: false,
    });
    const revised = ok(
      await resolve(members.FINANCE, ws, exchange, {
        type: 'STORE_CREDIT_NOTE',
        instructionText: 'Customer prefers store credit',
      }),
    );
    expect(revised.resolutions).toHaveLength(2);
    expect(revised.currentResolution).toMatchObject({ type: 'STORE_CREDIT_NOTE', revisionNo: 2 });
    expect(revised.resolutions.find((r) => r.revisionNo === 1)?.supersededAt).not.toBeNull();
    expect(await testDb().order.count({ where: { workspaceId: ws } })).toBe(ordersBefore);
    // Recorded resolutions are append-only in the database.
    await expect(
      testDb()
        .$executeRaw`UPDATE "return_resolutions" SET "instruction_text" = 'x' WHERE "return_id" = ${ret.id}::uuid`,
    ).rejects.toThrow(/APPEND_ONLY|permission denied/);
    // Closing and reopening keeps every resolution.
    const closed = ok(await act(owner, ws, revised, { action: 'CLOSE' }));
    const reopened = ok(
      await act(owner, ws, closed, {
        action: 'REOPEN_RESOLUTION',
        reason: 'Customer changed mind',
      }),
    );
    expect(reopened.status).toBe('INSPECTED');
    expect(reopened.resolutions).toHaveLength(2);
  });
});

describe('delivery basis, policy and permissions', () => {
  it('needs delivery evidence or a manager override with a reason', async () => {
    const { ws, owner, members, carrier } = await setup();
    const created = await owner.post(`${base(ws)}/orders`, manualOrderBody(), key());
    let order = created.body.data;
    for (const to of ['CONFIRMED', 'PROCESSING']) {
      order = (await transitionOrder(owner, ws, order.id, to, order.version)).body.data;
    }
    const shipment = await addShipment(owner, ws, order.id, carrier);
    await applyEvent(ws, shipment.id, 'PICKED_UP', ago(1));
    const mugId = (order.items as { id: string; sku: string | null }[]).find(
      (i) => i.sku === 'MUG-1',
    )!.id;
    const returnable = await members.SUPPORT_AGENT.get(`${base(ws)}/orders/${order.id}/returnable`);
    expect(returnable.body.data).toMatchObject({
      eligibility: 'SHIPMENT_IN_PROGRESS',
      canOverride: false,
    });
    const plain = await createReturn(members.SUPPORT_AGENT, ws, order.id, [
      { orderItemId: mugId, quantity: 1 },
    ]);
    expect(plain.status).toBe(422);
    expect(plain.body.errors[0].code).toBe('NOT_DELIVERED');
    const supportOverride = await createReturn(
      members.SUPPORT_AGENT,
      ws,
      order.id,
      [{ orderItemId: mugId, quantity: 1 }],
      { deliveryOverrideReason: 'Customer brought it to the shop' },
    );
    expect(supportOverride.status).toBe(403);
    const overridden = ok(
      await createReturn(
        members.OPERATIONS_MANAGER,
        ws,
        order.id,
        [{ orderItemId: mugId, quantity: 1 }],
        { deliveryOverrideReason: 'Customer brought it to the shop' },
      ),
      201,
    );
    expect(overridden).toMatchObject({
      deliveryBasis: 'MANAGER_OVERRIDE',
      overrideReason: 'Customer brought it to the shop',
      deliveredAt: null,
      outsideWindow: false,
    });
    expect((await members.VIEWER.get(`${base(ws)}/orders/${order.id}/returnable`)).status).toBe(
      403,
    );
    expect(
      (await createReturn(members.FINANCE, ws, order.id, [{ orderItemId: mugId, quantity: 1 }]))
        .status,
    ).toBe(403);
  });

  it('applies the merchant window, refuses OTHER without a note and duplicate lines', async () => {
    const { ws, owner, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier, { deliveredDaysAgo: 20 });
    const mug = items.find((item) => item.sku === 'MUG-1')!;
    const bad = await createReturn(owner, ws, order.id, [
      { orderItemId: mug.id, quantity: 1, reasonCode: 'OTHER' },
      { orderItemId: mug.id, quantity: 1 },
    ]);
    expect(bad.status).toBe(422);
    expect(bad.body.errors.map((e: { code: string }) => e.code).sort()).toEqual([
      'DUPLICATE_ITEM',
      'REQUIRED',
    ]);
    const late = ok(
      await createReturn(owner, ws, order.id, [{ orderItemId: mug.id, quantity: 1 }]),
      201,
    );
    expect(late.outsideWindow).toBe(true);
    const list = await owner.get(`${base(ws)}/returns?outsideWindow=true`);
    expect(list.body.data.map((row: { id: string }) => row.id)).toEqual([late.id]);
  });

  it('policy: everyone reads it, only OWNER changes it, with optimistic versions', async () => {
    const { ws, owner, members } = await setup();
    const read = await members.VIEWER.get(`${base(ws)}/return-policy`);
    expect(read.body.data).toMatchObject({
      windowDays: 14,
      requireInspection: true,
      isDefault: true,
      version: 0,
      canEdit: false,
    });
    const put = (client: Client, body: Record<string, unknown>) =>
      client.agent
        .put(`${base(ws)}/return-policy`)
        .set({ Origin: 'http://localhost:5173', 'X-OB-CSRF': client.csrf, ...key() })
        .send(body);
    expect(
      (
        await put(members.OPERATIONS_MANAGER, {
          windowDays: 7,
          requireInspection: true,
          expectedVersion: 0,
        })
      ).status,
    ).toBe(403);
    expect(
      (await put(owner, { windowDays: 400, requireInspection: true, expectedVersion: 0 })).status,
    ).toBe(422);
    const saved = await put(owner, { windowDays: 7, requireInspection: false, expectedVersion: 0 });
    expect(saved.body.data).toMatchObject({
      windowDays: 7,
      isDefault: false,
      version: 1,
      canEdit: true,
    });
    expect(
      (await put(owner, { windowDays: 10, requireInspection: false, expectedVersion: 0 })).status,
    ).toBe(409);
    expect(
      (await put(owner, { windowDays: 10, requireInspection: false, expectedVersion: 1 })).body.data
        .version,
    ).toBe(2);
    const audit = await testDb().auditEvent.count({
      where: { workspaceId: ws, action: 'return_policy.updated' },
    });
    expect(audit).toBe(2);
  });

  it('SUPPORT cancels only returns they created; FINANCE and VIEWER cannot add notes', async () => {
    const { ws, owner, members, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier);
    const [mug, wrap] = items;
    const mine = ok(
      await createReturn(members.SUPPORT_AGENT, ws, order.id, [
        { orderItemId: mug!.id, quantity: 1 },
      ]),
      201,
    );
    const theirs = ok(
      await createReturn(owner, ws, order.id, [{ orderItemId: wrap!.id, quantity: 1 }]),
      201,
    );
    expect(theirs.allowedActions).toContain('CANCEL');
    const supportView = ok(await members.SUPPORT_AGENT.get(`${base(ws)}/returns/${theirs.id}`));
    expect(supportView.allowedActions).not.toContain('CANCEL');
    expect(
      (await act(members.SUPPORT_AGENT, ws, theirs, { action: 'CANCEL', reason: 'Not needed' }))
        .status,
    ).toBe(403);
    expect((await act(members.SUPPORT_AGENT, ws, mine, { action: 'CANCEL' })).status).toBe(422);
    const cancelled = ok(
      await act(members.SUPPORT_AGENT, ws, mine, { action: 'CANCEL', reason: 'Customer withdrew' }),
    );
    expect(cancelled.status).toBe('CANCELLED');
    // Reopen needs review rights.
    expect(
      (await act(members.SUPPORT_AGENT, ws, cancelled, { action: 'REOPEN', reason: 'x' })).status,
    ).toBe(403);

    const note = (client: Client) =>
      client.post(
        `${base(ws)}/returns/${theirs.id}/notes`,
        { body: 'Called the customer (fictional).' },
        key(),
      );
    expect((await note(members.FINANCE)).status).toBe(403);
    expect((await note(members.VIEWER)).status).toBe(403);
    const noted = ok(await note(members.SUPPORT_AGENT), 201);
    expect(noted.notes.map((n) => n.body)).toEqual(['Called the customer (fictional).']);
    expect(noted.version).toBe(theirs.version);
  });

  it('the database refuses what the API refuses (M4 tables, DB-08, SEC-021)', async () => {
    const { ws, owner, members, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier);
    const mug = items.find((item) => item.sku === 'MUG-1')!;
    const received = ok(
      await receive(owner, ws, await approvedReturn(members, ws, order.id, mug.id)),
    );
    const inspected = ok(await inspect(owner, ws, received));
    const decided = ok(
      await resolve(owner, ws, inspected, { type: 'REFUND_DECISION', refundDecisionMinor: '1000' }),
    );
    const id = decided.id;

    await withAppRole(async (db) => {
      // History and decisions: the runtime role has no UPDATE (except the superseded stamp) or DELETE.
      for (const sql of [
        `UPDATE return_events SET reason = 'x' WHERE return_id = $1`,
        `DELETE FROM return_events WHERE return_id = $1`,
        `UPDATE return_resolutions SET refund_decision_minor = 999999 WHERE return_id = $1`,
        `DELETE FROM return_resolutions WHERE return_id = $1`,
        `DELETE FROM return_items WHERE return_id = $1`,
        `DELETE FROM returns WHERE id = $1`,
      ])
        await expect(db.query(sql, [id]), sql).rejects.toThrow(/permission denied/);
      // Guard triggers on the rows the runtime role may update.
      await expect(
        db.query(`UPDATE returns SET order_id = gen_random_uuid() WHERE id = $1`, [id]),
      ).rejects.toThrow(/RETURN_IDENTITY_IMMUTABLE/);
      await expect(
        db.query(`UPDATE return_items SET requested_qty = 2 WHERE return_id = $1`, [id]),
      ).rejects.toThrow(/RETURN_ITEM_IMMUTABLE/);
      await expect(
        db.query(`UPDATE return_resolutions SET superseded_at = now() WHERE return_id = $1`, [id]),
      ).resolves.toBeDefined();
      await expect(
        db.query(`UPDATE return_resolutions SET superseded_at = now() WHERE return_id = $1`, [id]),
      ).rejects.toThrow(/APPEND_ONLY/);
    });

    // The append-only triggers also stop the migration role, which owns the tables.
    await withMigrator(async (db) => {
      await expect(
        db.query(`UPDATE return_events SET reason = 'x' WHERE return_id = $1`, [id]),
      ).rejects.toThrow(/is append-only/);
      await expect(
        db.query(`DELETE FROM return_resolutions WHERE return_id = $1`, [id]),
      ).rejects.toThrow(/APPEND_ONLY/);
      await expect(db.query(`DELETE FROM return_items WHERE return_id = $1`, [id])).rejects.toThrow(
        /is append-only/,
      );
    });
    expect(await testDb().returnEvent.count({ where: { returnId: id } })).toBeGreaterThanOrEqual(5);
  });

  it('replays an idempotent create instead of creating a second return', async () => {
    const { ws, owner, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier);
    const headers = key();
    const body = {
      items: [{ orderItemId: items[0]!.id, quantity: 1, reasonCode: 'CHANGED_MIND' }],
    };
    const first = await owner.post(`${base(ws)}/orders/${order.id}/returns`, body, headers);
    const again = await owner.post(`${base(ws)}/orders/${order.id}/returns`, body, headers);
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect(again.body.data.id).toBe(first.body.data.id);
    expect(await testDb().return.count({ where: { workspaceId: ws } })).toBe(1);
  });

  it('keeps tenants apart: another workspace gets the same 404 as a random id', async () => {
    const { ws, owner, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier);
    const ret = ok(
      await createReturn(owner, ws, order.id, [{ orderItemId: items[0]!.id, quantity: 1 }]),
      201,
    );
    const other = await setup();
    const known = await other.owner.get(`${base(other.ws)}/returns/${ret.id}`);
    const random = await other.owner.get(
      `${base(other.ws)}/returns/00000000-0000-4000-8000-000000000000`,
    );
    expect(known.status).toBe(404);
    expect(known.body.detail).toBe(random.body.detail);
    const create = await createReturn(other.owner, other.ws, order.id, [
      { orderItemId: items[0]!.id, quantity: 1 },
    ]);
    expect(create.status).toBe(404);
  });

  it('a stale version is a 409 that changes nothing; contact details stay masked for every role', async () => {
    const { ws, owner, members, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier);
    const created = ok(
      await createReturn(owner, ws, order.id, [{ orderItemId: items[0]!.id, quantity: 1 }]),
      201,
    );
    const approved = ok(await act(members.OPERATIONS_MANAGER, ws, created, { action: 'APPROVE' }));
    // A second screen still holding the old version tries to reject the same return.
    const stale = await act(owner, ws, created, {
      action: 'REJECT',
      rejectionReasonCode: 'OUTSIDE_POLICY_WINDOW',
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('VERSION_CONFLICT');
    const after = await owner.get(`${base(ws)}/returns/${created.id}`);
    expect(after.body.data).toMatchObject({ status: 'APPROVED', version: approved.version });

    for (const role of ['OWNER', 'SUPPORT_AGENT', 'FINANCE', 'VIEWER'] as const) {
      const client = role === 'OWNER' ? owner : members[role];
      for (const path of [`returns/${created.id}`, 'returns?view=all']) {
        const res = await client.get(`${base(ws)}/${path}`);
        expect(res.status, `${role} ${path}`).toBe(200);
        // Fixture phone 01001234567 and street "12 Example Street": never in a return response.
        expect(res.text, `${role} ${path}`).not.toMatch(/1001234567|Example Street/);
      }
      const detail = await client.get(`${base(ws)}/returns/${created.id}`);
      expect(detail.body.data.phoneMasked, role).toMatch(/567$/);
    }
  });
});

describe('return shipments, overdue issues and order closure', () => {
  it('a linked return shipment moves the return to RETURN_IN_TRANSIT when the carrier picks it up', async () => {
    const { ws, owner, members, carrier } = await setup();
    const { order, shipment, items } = await deliveredOrder(owner, ws, carrier);
    const approved = await approvedReturn(members, ws, order.id, items[0]!.id, 1);
    expect(approved.linkableShipments.map((s) => s.id)).not.toContain(shipment.id);
    const leg = await addShipment(owner, ws, order.id, carrier);
    const fresh = ok(await owner.get(`${base(ws)}/returns/${approved.id}`));
    expect(fresh.linkableShipments.map((s) => s.id)).toEqual([leg.id]);
    expect(
      (
        await act(members.SUPPORT_AGENT, ws, fresh, {
          action: 'LINK_SHIPMENT',
          shipmentId: shipment.id,
        })
      ).status,
    ).toBe(422);
    const linked = ok(
      await act(members.SUPPORT_AGENT, ws, fresh, { action: 'LINK_SHIPMENT', shipmentId: leg.id }),
    );
    expect(linked.status).toBe('APPROVED');
    expect(linked.returnShipment?.id).toBe(leg.id);

    await applyEvent(ws, leg.id, 'PICKED_UP', new Date().toISOString());
    const { settle } = makeWorker();
    await settle(ws);
    const moving = ok(await owner.get(`${base(ws)}/returns/${approved.id}`));
    expect(moving.status).toBe('RETURN_IN_TRANSIT');
    expect(moving.events.at(-1)).toMatchObject({ action: 'IN_TRANSIT', actorType: 'SYSTEM' });
    const received = ok(await receive(members.SUPPORT_AGENT, ws, moving));
    expect(received.receiptMethod).toBe('SHIPMENT');
    // The outbound shipment is untouched by the return (ADR-0005).
    expect((await testDb().shipment.findUnique({ where: { id: shipment.id } }))?.status).toBe(
      'DELIVERED',
    );
  });

  it('opens RETURN_OVERDUE 10 days after approval and resolves it once the return moves on', async () => {
    const { ws, owner, members, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier);
    const approved = await approvedReturn(members, ws, order.id, items[0]!.id, 1);
    await testDb().$executeRaw`
      UPDATE "returns" SET "approved_at" = now() - interval '11 days' WHERE "id" = ${approved.id}::uuid`;
    const { settle } = makeWorker();
    await settle(ws);
    const issues = await testDb().exception.findMany({
      where: { workspaceId: ws, type: 'RETURN_OVERDUE' },
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ returnId: approved.id, orderId: order.id, status: 'OPEN' });
    await settle(ws); // a second sweep does not open a duplicate
    expect(
      await testDb().exception.count({ where: { workspaceId: ws, type: 'RETURN_OVERDUE' } }),
    ).toBe(1);
    const current = ok(await owner.get(`${base(ws)}/returns/${approved.id}`));
    ok(await receive(owner, ws, current));
    await settle(ws);
    const after = await testDb().exception.findFirst({
      where: { workspaceId: ws, type: 'RETURN_OVERDUE' },
    });
    expect(after?.status).toBe('RESOLVED');
    const list = await owner.get(`${base(ws)}/exceptions?view=resolved`);
    const linked = (list.body.data as { return: { id: string } | null }[]).find(
      (row) => row.return,
    );
    expect(linked?.return?.id).toBe(approved.id);
  });

  it('O13: an order cannot be closed while a return on it is open', async () => {
    const { ws, owner, carrier } = await setup();
    const { order, items } = await deliveredOrder(owner, ws, carrier, { deliveredDaysAgo: 20 });
    const fulfilled = await transitionOrder(
      owner,
      ws,
      order.id,
      'FULFILLED',
      (await getOrder(owner, ws, order.id)).version,
    );
    expect(fulfilled.status, fulfilled.text).toBe(200);
    const ret = ok(
      await createReturn(owner, ws, order.id, [{ orderItemId: items[0]!.id, quantity: 1 }]),
      201,
    );
    const blocked = await transitionOrder(
      owner,
      ws,
      order.id,
      'CLOSED',
      fulfilled.body.data.version,
    );
    expect(blocked.status).toBe(409);
    expect(blocked.body.detail).toMatch(/Returns on this order are not finished/);
    ok(await act(owner, ws, ret, { action: 'CANCEL', reason: 'Customer kept it' }));
    const closed = await transitionOrder(
      owner,
      ws,
      order.id,
      'CLOSED',
      fulfilled.body.data.version,
    );
    expect(closed.status, closed.text).toBe(200);
    expect((await getOrder(owner, ws, order.id)).capabilities.canCreateReturn).toBe(false);
    const late = await createReturn(owner, ws, order.id, [
      { orderItemId: items[0]!.id, quantity: 1 },
    ]);
    expect(late.status).toBe(409);
  });
});
