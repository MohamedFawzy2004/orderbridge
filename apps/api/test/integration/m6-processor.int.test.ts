import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { processInboxItem } from '../../src/modules/integrations/index.js';
import {
  COMPLETED_RELEASES_HOLD,
  COMPLETED_WITHOUT_EVIDENCE,
} from '../../src/modules/orders/index.js';
import { makeApp, signedInUser, testDb } from './harness.js';
import {
  addShipment,
  applyEvent,
  createCarrier,
  makeWorker,
  transitionOrder,
} from './m3-harness.js';
import {
  backfillContext,
  base,
  connectStore,
  deliver,
  fakeStore,
  key,
  publicIdOf,
  wooOrder,
} from './m6-harness.js';

/**
 * M6 inbox processor on real PostgreSQL (FR-046, DR-016 / D-1, D-4; T-023, T-024, T-025, docs/02
 * §6.1 storefront conflict policy). Deliveries go through the signed webhook endpoint and the real
 * worker; every store, order and person is fictional.
 */

let nextId = 7000;
const freshId = () => (nextId += 1);

async function setup() {
  const store = fakeStore();
  const t = makeApp({}, { integrationNet: store.net });
  const owner = await signedInUser(t, 'owner');
  const workspaceId = await owner.createWorkspace();
  const connected = await connectStore(owner, workspaceId, store);
  expect(connected.res.status, connected.res.text).toBe(201);
  const publicId = publicIdOf(connected.integration.webhookUrl);
  // The connection's queued backfill runs against the same (empty) fake store.
  const w = makeWorker(0, { integrations: backfillContext(t, store) });
  const db = testDb();
  const send = async (
    order: Record<string, unknown>,
    options: { deliveryId?: string | null } = {},
  ) => {
    const res = await deliver(t, publicId, JSON.stringify(order), {
      secret: connected.webhookSecret,
      ...options,
    });
    expect(res.status, res.text).toBe(200);
    return res.body.data.status as string;
  };
  const sendAndSettle = async (order: Record<string, unknown>) => {
    const status = await send(order);
    await w.settle(workspaceId);
    return status;
  };
  const orderOf = (externalId: number) =>
    db.order.findFirst({
      where: { workspaceId, source: 'WOOCOMMERCE', externalId: String(externalId) },
      include: { items: { orderBy: { lineNo: 'asc' } }, customer: true },
    });
  const inboxOf = (externalId: number) =>
    db.webhookInbox.findMany({
      where: { workspaceId, resourceId: String(externalId) },
      orderBy: { receivedAt: 'asc' },
    });
  const exceptionsOf = (type: string) =>
    db.exception.findMany({ where: { workspaceId, type }, orderBy: { createdAt: 'asc' } });
  return {
    t,
    owner,
    workspaceId,
    integration: connected.integration,
    w,
    db,
    send,
    sendAndSettle,
    orderOf,
    inboxOf,
    exceptionsOf,
  };
}

describe('ingesting a storefront order (FR-046, D-4)', () => {
  it('creates one CONFIRMED order with exact amounts, customer, items, history, revision and audit', async () => {
    const s = await setup();
    const id = freshId();
    const payload = wooOrder({ id });
    expect(await s.sendAndSettle(payload)).toBe('ACCEPTED');

    const order = await s.orderOf(id);
    expect(order).toMatchObject({
      status: 'CONFIRMED',
      source: 'WOOCOMMERCE',
      integrationId: s.integration.id,
      sourceStatus: 'processing',
      paymentMethod: 'COD',
      currency: 'EGP',
      itemsSubtotalMinor: 130050n,
      shippingChargedToCustomerMinor: 5000n,
      discountMinor: 10000n,
      codAmountDueMinor: 125050n,
      prepaidAmountMinor: 0n,
      version: 1,
    });
    expect(order!.sourceModifiedAt?.toISOString()).toBe('2026-11-15T08:05:00.000Z');
    expect(order!.items.map((i) => [i.lineNo, i.sku, i.quantity, i.unitPriceMinor])).toEqual([
      [1, 'FX-SHIRT', 2, 30000n],
      [2, null, 1, 70050n],
    ]);
    expect(order!.customer).toMatchObject({
      integrationId: s.integration.id,
      externalCustomerId: '42',
      phoneE164: '+201000000123',
      displayName: 'Nour Fictional',
    });

    const [inbox] = await s.inboxOf(id);
    expect(inbox).toMatchObject({ status: 'PROCESSED', orderId: order!.id, attempts: 1 });
    const history = await s.db.orderStatusHistory.findMany({ where: { orderId: order!.id } });
    expect(history).toEqual([
      expect.objectContaining({
        fromStatus: null,
        toStatus: 'CONFIRMED',
        actorType: 'SYSTEM',
        actorUserId: null,
        source: 'WOOCOMMERCE',
        sourceEventId: inbox!.id,
      }),
    ]);
    const revisions = await s.db.orderRevision.findMany({ where: { orderId: order!.id } });
    expect(revisions).toHaveLength(1);
    expect(revisions[0]).toMatchObject({ revisionNo: 1, source: 'WOOCOMMERCE' });
    const audit = await s.db.auditEvent.findFirst({
      where: { workspaceId: s.workspaceId, action: 'order.created', targetId: order!.id },
    });
    expect(audit).toMatchObject({ actorType: 'SYSTEM', actorUserId: null });

    // The same revision again (a WooCommerce retry with a new delivery ID) changes nothing.
    expect(await s.sendAndSettle(payload)).toBe('DUPLICATE');
    expect(await s.db.order.count({ where: { workspaceId: s.workspaceId } })).toBe(1);
  });

  it('maps a non-COD payment to PREPAID with the total prepaid', async () => {
    const s = await setup();
    const id = freshId();
    await s.sendAndSettle(wooOrder({ id, payment_method: 'bacs' }));
    expect(await s.orderOf(id)).toMatchObject({
      paymentMethod: 'PREPAID',
      codAmountDueMinor: 0n,
      prepaidAmountMinor: 125050n,
    });
  });

  it('reuses a customer by storefront ID, else by normalized phone, and links the ID once', async () => {
    const s = await setup();
    // Same person: the name agrees once spaces and case are normalized (R-041).
    const existing = await s.db.customer.create({
      data: {
        id: randomUUID(),
        workspaceId: s.workspaceId,
        displayName: '  nour   FICTIONAL ',
        phoneE164: '+201000000555',
        phoneRaw: '01000000555',
        phoneLast4: '0555',
      },
    });
    const a = freshId();
    await s.sendAndSettle(
      wooOrder({
        id: a,
        customer_id: 77,
        billing: { ...(wooOrder().billing as object), phone: '+20 100 000 0555' },
      }),
    );
    const first = await s.orderOf(a);
    expect(first!.customerId).toBe(existing.id);
    expect(first!.customer).toMatchObject({
      externalCustomerId: '77',
      displayName: 'Nour Fictional',
    });

    const b = freshId();
    await s.sendAndSettle(
      wooOrder({ id: b, customer_id: 77, billing: { first_name: 'Nour', phone: '01000000999' } }),
    );
    expect((await s.orderOf(b))!.customerId).toBe(existing.id);
    expect(await s.db.customer.count({ where: { workspaceId: s.workspaceId } })).toBe(1);

    const guest = freshId();
    await s.sendAndSettle(
      wooOrder({
        id: guest,
        customer_id: 0,
        billing: { first_name: 'Guest', phone: '01000000888' },
      }),
    );
    const guestOrder = await s.orderOf(guest);
    expect(guestOrder!.customerId).not.toBe(existing.id);
    expect(guestOrder!.customer).toMatchObject({ integrationId: null, externalCustomerId: null });
  });

  it('R-041: one phone, two names stay two customers; every order keeps its own delivery address', async () => {
    const s = await setup();
    const guest = (id: number, first: string, line1: string, city: string, phone: string) =>
      wooOrder({
        id,
        customer_id: 0,
        billing: { first_name: first, last_name: 'Fictional', phone, address_1: line1, city },
      });
    // A household sharing one phone, ordering as guests.
    const a = freshId();
    await s.sendAndSettle(guest(a, 'Mona', '5 First Fictional Road', 'Giza', '01000000444'));
    const b = freshId();
    await s.sendAndSettle(guest(b, 'Karim', '9 Second Fictional Road', 'Dokki', '01000000444'));
    const orderA = (await s.orderOf(a))!;
    const orderB = (await s.orderOf(b))!;
    expect(orderB.customerId).not.toBe(orderA.customerId);
    expect(orderA.customer.displayName).toBe('Mona Fictional');
    expect(orderB.customer.displayName).toBe('Karim Fictional');

    // Mona again, from a new address: same customer, and order A keeps the address it shipped to.
    const c = freshId();
    await s.sendAndSettle(guest(c, ' MONA', '7 Third Fictional Road', 'Maadi', '+20 100 000 0444'));
    const orderC = (await s.orderOf(c))!;
    expect(orderC.customerId).toBe(orderA.customerId);
    expect(orderC.shippingAddressJson).toMatchObject({ line1: '7 Third Fictional Road' });
    expect((await s.orderOf(a))!.shippingAddressJson).toMatchObject({
      line1: '5 First Fictional Road',
      city: 'Giza',
    });
    const detailA = await s.owner.get(`${base(s.workspaceId)}/orders/${orderA.id}`);
    expect(detailA.body.data.customer).toMatchObject({
      addressFromOrder: true,
      address: { city: 'Giza', hasStreetLine: true },
    });

    // Reveal from order A shows A's street; without an order, the customer's current one.
    const reveal = (query: string) =>
      s.owner.post(`${base(s.workspaceId)}/customers/${orderA.customerId}/reveal${query}`, {});
    const fromA = await reveal(`?orderId=${orderA.id}`);
    expect(fromA.status, fromA.text).toBe(200);
    expect(fromA.body.data.address).toMatchObject({ line1: '5 First Fictional Road' });
    expect((await reveal('')).body.data.address).toMatchObject({ city: 'Maadi' });
    // Another customer's order cannot be named.
    expect((await reveal(`?orderId=${orderB.id}`)).status).toBe(404);
    const audits = await s.db.auditEvent.findMany({
      where: { workspaceId: s.workspaceId, action: 'customer.pii.revealed' },
    });
    expect(audits).toHaveLength(2);

    // A later store revision of order A corrects its delivery address: order A only.
    await s.sendAndSettle({
      ...guest(a, 'Mona', '11 Corrected Fictional Road', 'Giza', '01000000444'),
      date_modified_gmt: '2026-11-15T09:00:00',
    });
    expect((await s.orderOf(a))!.shippingAddressJson).toMatchObject({
      line1: '11 Corrected Fictional Road',
    });
    expect((await s.orderOf(c))!.shippingAddressJson).toMatchObject({
      line1: '7 Third Fictional Road',
    });
    // Once the customer is anonymized, a later revision does not bring an address back.
    const anonymized = await s.owner.post(
      `${base(s.workspaceId)}/customers/${orderA.customerId}/anonymize`,
      { confirm: 'ANONYMIZE' },
      key(),
    );
    expect(anonymized.status, anonymized.text).toBe(200);
    await s.sendAndSettle({
      ...guest(a, 'Mona', '12 Fictional Road', 'Giza', '01000000444'),
      date_modified_gmt: '2026-11-15T10:00:00',
    });
    expect((await s.orderOf(a))!.shippingAddressJson).toEqual({});
    expect((await s.orderOf(c))!.shippingAddressJson).toEqual({});
  });
});

describe('status mapping for new orders (DR-016 / D-1)', () => {
  it('ingests processing, on-hold, completed and cancelled; skips pending; flags a custom status', async () => {
    const s = await setup();
    const [pending, onHold, completed, cancelled, custom] = [1, 2, 3, 4, 5].map(freshId);

    await s.sendAndSettle(wooOrder({ id: pending, status: 'pending' }));
    expect(await s.orderOf(pending!)).toBeNull();
    expect((await s.inboxOf(pending!))[0]).toMatchObject({
      status: 'IGNORED',
      reason: 'STATUS_NOT_INGESTED',
    });
    // Paid later: the newer revision creates it.
    await s.sendAndSettle(
      wooOrder({ id: pending, status: 'processing', date_modified_gmt: '2026-11-15T09:00:00' }),
    );
    expect(await s.orderOf(pending!)).toMatchObject({ status: 'CONFIRMED' });

    await s.sendAndSettle(wooOrder({ id: onHold, status: 'on-hold' }));
    expect(await s.orderOf(onHold!)).toMatchObject({
      status: 'ON_HOLD',
      heldFromStatus: 'CONFIRMED',
    });

    await s.sendAndSettle(wooOrder({ id: completed, status: 'completed' }));
    const done = await s.orderOf(completed!);
    expect(done).toMatchObject({ status: 'CONFIRMED', sourceStatus: 'completed' });
    const note = await s.db.orderStatusHistory.findFirst({ where: { orderId: done!.id } });
    expect(note!.reason).toBe(COMPLETED_WITHOUT_EVIDENCE);

    await s.sendAndSettle(wooOrder({ id: cancelled, status: 'cancelled' }));
    expect(await s.orderOf(cancelled!)).toMatchObject({ status: 'CANCELLED' });

    await s.sendAndSettle(wooOrder({ id: custom, status: 'awaiting-pickup' }));
    expect(await s.orderOf(custom!)).toBeNull();
    expect((await s.inboxOf(custom!))[0]).toMatchObject({
      status: 'IGNORED',
      reason: 'UNMAPPED_STATUS',
    });
    const unmapped = await s.exceptionsOf('UNMAPPED_STATUS');
    expect(unmapped).toHaveLength(1);
    expect(unmapped[0]).toMatchObject({
      incidentKey: `integration:${s.integration.id}:status:awaiting-pickup`,
      orderId: null,
      status: 'OPEN',
    });
  });
});

describe('revision ordering (T-023, T-024, T-025)', () => {
  it('T-023: an older revision after a newer one is IGNORED_STALE and changes nothing', async () => {
    const s = await setup();
    const id = freshId();
    await s.sendAndSettle(
      wooOrder({ id, status: 'on-hold', date_modified_gmt: '2026-11-15T08:10:00' }),
    );
    await s.sendAndSettle(
      wooOrder({ id, status: 'processing', date_modified_gmt: '2026-11-15T08:05:00' }),
    );
    const inbox = await s.inboxOf(id);
    expect(inbox.map((row) => row.status)).toEqual(['PROCESSED', 'IGNORED_STALE']);
    const order = await s.orderOf(id);
    expect(order).toMatchObject({ status: 'ON_HOLD', sourceStatus: 'on-hold', version: 1 });
    expect(order!.sourceModifiedAt?.toISOString()).toBe('2026-11-15T08:10:00.000Z');

    // A newer "processing" releases the storefront hold (O7, resume to the held-from status).
    await s.sendAndSettle(
      wooOrder({ id, status: 'processing', date_modified_gmt: '2026-11-15T08:20:00' }),
    );
    expect(await s.orderOf(id)).toMatchObject({
      status: 'CONFIRMED',
      heldFromStatus: null,
      version: 2,
    });
    const resumed = await s.db.outboxEvent.findFirst({
      where: { aggregateId: order!.id, eventType: 'order.resumed' },
    });
    expect(resumed).not.toBeNull();
  });

  it('T-024: same date_modified with different content is CONFLICT, not applied, and flagged', async () => {
    const s = await setup();
    const id = freshId();
    await s.sendAndSettle(wooOrder({ id }));
    const before = await s.orderOf(id);
    await s.sendAndSettle(wooOrder({ id, shipping_total: '60.00', total: '1260.50' }));
    const inbox = await s.inboxOf(id);
    expect(inbox.map((row) => row.status)).toEqual(['PROCESSED', 'CONFLICT']);
    const after = await s.orderOf(id);
    expect(after!.shippingChargedToCustomerMinor).toBe(5000n);
    expect(after!.codAmountDueMinor).toBe(before!.codAmountDueMinor);
    expect(after!.updatedAt).toEqual(before!.updatedAt);
    const flagged = await s.exceptionsOf('STOREFRONT_CONFLICT');
    expect(flagged).toHaveLength(1);
    expect(flagged[0]).toMatchObject({
      incidentKey: `order:${before!.id}:storefront:SAME_MODIFIED_TIME`,
      orderId: before!.id,
    });

    // Same content in different bytes (key order) is the same revision: ignored, not a conflict.
    const reordered = Object.fromEntries(Object.entries(wooOrder({ id })).reverse());
    await s.sendAndSettle(reordered);
    expect((await s.inboxOf(id)).at(-1)).toMatchObject({
      status: 'IGNORED',
      reason: 'SAME_REVISION',
    });
  });

  it('T-025: without a delivery ID, the payload fingerprint deduplicates; other content is kept', async () => {
    const s = await setup();
    const id = freshId();
    const body = wooOrder({ id });
    expect(await s.send(body, { deliveryId: null })).toBe('ACCEPTED');
    expect(await s.send(body, { deliveryId: null })).toBe('DUPLICATE');
    // Documented collision behaviour: the key is topic + order ID + SHA-256 of the raw bytes, so
    // only byte-identical bodies collide; a different revision of the same order is its own row.
    expect(
      await s.send(wooOrder({ id, date_modified_gmt: '2026-11-15T08:06:00' }), {
        deliveryId: null,
      }),
    ).toBe('ACCEPTED');
    await s.w.settle(s.workspaceId);
    const inbox = await s.inboxOf(id);
    expect(inbox).toHaveLength(2);
    expect(inbox.every((row) => row.deliveryId === null)).toBe(true);
    expect(await s.db.order.count({ where: { workspaceId: s.workspaceId } })).toBe(1);
  });
});

describe('storefront conflict policy (docs/02 §6.1)', () => {
  it('records an items/amount edit as a revision and STOREFRONT_CONFLICT; COD amount unchanged', async () => {
    const s = await setup();
    const id = freshId();
    await s.sendAndSettle(wooOrder({ id }));
    await s.sendAndSettle(
      wooOrder({
        id,
        date_modified_gmt: '2026-11-15T10:00:00',
        total: '1550.50',
        line_items: [
          { name: 'Linen shirt', sku: 'FX-SHIRT', quantity: 3, subtotal: '900.00' },
          { name: 'Canvas bag', sku: '', quantity: 1, subtotal: '700.50' },
        ],
      }),
    );
    const order = await s.orderOf(id);
    expect(order).toMatchObject({ codAmountDueMinor: 125050n, itemsSubtotalMinor: 130050n });
    expect(order!.items[0]!.quantity).toBe(2);
    expect(order!.sourceModifiedAt?.toISOString()).toBe('2026-11-15T10:00:00.000Z');
    const revisions = await s.db.orderRevision.findMany({
      where: { orderId: order!.id },
      orderBy: { revisionNo: 'asc' },
    });
    expect(revisions.map((r) => r.revisionNo)).toEqual([1, 2]);
    expect(revisions[1]!.diffJson).toMatchObject({
      commercialApplied: false,
      commercialChanges: ['itemsSubtotalMinor', 'codAmountDueMinor', 'items'],
    });
    expect((await s.inboxOf(id)).at(-1)).toMatchObject({ status: 'PROCESSED' });
    // The timeline says what the store sent; it never presents it as a draft edit.
    const timeline = await s.owner.get(`${base(s.workspaceId)}/orders/${order!.id}/timeline`);
    expect(timeline.status).toBe(200);
    const storeRevisions = (
      timeline.body.data as { kind: string; channel: string; storeRevision?: unknown }[]
    )
      .filter((e) => e.kind === 'REVISION')
      .map((e) => ({ channel: e.channel, storeRevision: e.storeRevision }));
    expect(storeRevisions).toEqual(
      expect.arrayContaining([
        {
          channel: 'WOOCOMMERCE',
          storeRevision: { kind: 'CREATED', storeStatus: 'processing', changedFields: [] },
        },
        {
          channel: 'WOOCOMMERCE',
          storeRevision: {
            kind: 'UPDATED',
            storeStatus: 'processing',
            changedFields: ['itemsSubtotalMinor', 'codAmountDueMinor', 'items'],
          },
        },
      ]),
    );
    expect(storeRevisions).toHaveLength(2);
    const flagged = await s.exceptionsOf('STOREFRONT_CONFLICT');
    expect(flagged.map((e) => e.incidentKey)).toEqual([
      `order:${order!.id}:storefront:COMMERCIAL_EDIT`,
    ]);
  });

  it('cancels a CONFIRMED order without shipments; flags a cancel it cannot apply', async () => {
    const s = await setup();
    const free = freshId();
    await s.sendAndSettle(wooOrder({ id: free }));
    await s.sendAndSettle(
      wooOrder({ id: free, status: 'refunded', date_modified_gmt: '2026-11-15T11:00:00' }),
    );
    const cancelled = await s.orderOf(free);
    expect(cancelled).toMatchObject({ status: 'CANCELLED', sourceStatus: 'refunded', version: 2 });
    const last = await s.db.orderStatusHistory.findFirst({
      where: { orderId: cancelled!.id, toStatus: 'CANCELLED' },
    });
    expect(last).toMatchObject({
      actorType: 'SYSTEM',
      reason: 'The storefront reports "refunded".',
    });

    // PROCESSING has no direct edge to CANCELLED: the status stays and a person decides.
    const busy = freshId();
    await s.sendAndSettle(wooOrder({ id: busy }));
    const order = await s.orderOf(busy);
    const moved = await s.owner.post(
      `${base(s.workspaceId)}/orders/${order!.id}/transitions`,
      { to: 'PROCESSING', expectedVersion: 1 },
      key(),
    );
    expect(moved.status, moved.text).toBe(200);
    // "completed" without a picked-up shipment is not fulfilment evidence: nothing changes.
    await s.sendAndSettle(
      wooOrder({ id: busy, status: 'completed', date_modified_gmt: '2026-11-15T11:00:00' }),
    );
    expect(await s.orderOf(busy)).toMatchObject({
      status: 'PROCESSING',
      sourceStatus: 'completed',
    });
    await s.sendAndSettle(
      wooOrder({ id: busy, status: 'cancelled', date_modified_gmt: '2026-11-15T12:00:00' }),
    );
    expect(await s.orderOf(busy)).toMatchObject({
      status: 'PROCESSING',
      sourceStatus: 'cancelled',
    });
    const flagged = await s.exceptionsOf('STOREFRONT_CONFLICT');
    expect(flagged.map((e) => e.incidentKey)).toEqual([
      `order:${order!.id}:storefront:CANCEL_BLOCKED`,
    ]);
  });

  it('D-1: a shipment not yet handed over still blocks a storefront cancel (no system cascade)', async () => {
    const s = await setup();
    const id = freshId();
    await s.sendAndSettle(wooOrder({ id }));
    const order = await s.orderOf(id);
    const carrier = await createCarrier(s.owner, s.workspaceId);
    const shipment = await addShipment(s.owner, s.workspaceId, order!.id, carrier);
    expect(shipment.status).toBe('CREATED');
    await s.sendAndSettle(
      wooOrder({ id, status: 'cancelled', date_modified_gmt: '2026-11-15T13:00:00' }),
    );
    expect(await s.orderOf(id)).toMatchObject({ status: 'CONFIRMED', sourceStatus: 'cancelled' });
    const flagged = await s.exceptionsOf('STOREFRONT_CONFLICT');
    expect(flagged.map((e) => e.incidentKey)).toEqual([
      `order:${order!.id}:storefront:CANCEL_BLOCKED`,
    ]);
    const still = await s.db.shipment.findUnique({ where: { id: shipment.id } });
    expect(still?.status).toBe('CREATED');
  });

  it('D-1: "completed" fulfils a PROCESSING order only once a shipment was picked up', async () => {
    const s = await setup();
    const id = freshId();
    await s.sendAndSettle(wooOrder({ id }));
    const order = await s.orderOf(id);
    const moved = await transitionOrder(s.owner, s.workspaceId, order!.id, 'PROCESSING', 1);
    expect(moved.status, moved.text).toBe(200);
    const carrier = await createCarrier(s.owner, s.workspaceId);
    const shipment = await addShipment(s.owner, s.workspaceId, order!.id, carrier);
    await applyEvent(s.workspaceId, shipment.id, 'PICKED_UP', '2026-11-15T12:00:00Z');
    await s.sendAndSettle(
      wooOrder({ id, status: 'completed', date_modified_gmt: '2026-11-15T14:00:00' }),
    );
    expect(await s.orderOf(id)).toMatchObject({ status: 'FULFILLED', version: 3 });
    const history = await s.db.orderStatusHistory.findFirst({
      where: { orderId: order!.id, toStatus: 'FULFILLED' },
    });
    expect(history).toMatchObject({ actorType: 'SYSTEM', source: 'WOOCOMMERCE' });
  });

  it('INT-WOO-V01: "completed" on a held order releases the hold, without fulfilling it', async () => {
    const s = await setup();
    const id = freshId();
    await s.sendAndSettle(wooOrder({ id }));
    await s.sendAndSettle(
      wooOrder({ id, status: 'on-hold', date_modified_gmt: '2026-11-15T10:00:00' }),
    );
    expect(await s.orderOf(id)).toMatchObject({ status: 'ON_HOLD', heldFromStatus: 'CONFIRMED' });
    await s.sendAndSettle(
      wooOrder({ id, status: 'completed', date_modified_gmt: '2026-11-15T11:00:00' }),
    );
    const order = await s.orderOf(id);
    expect(order).toMatchObject({
      status: 'CONFIRMED',
      heldFromStatus: null,
      sourceStatus: 'completed',
    });
    const history = await s.db.orderStatusHistory.findFirst({
      where: { orderId: order!.id, fromStatus: 'ON_HOLD', toStatus: 'CONFIRMED' },
    });
    expect(history).toMatchObject({
      actorType: 'SYSTEM',
      source: 'WOOCOMMERCE',
      reason: COMPLETED_RELEASES_HOLD,
    });
  });

  it('flags an ingested order moved back to pending, without changing it', async () => {
    const s = await setup();
    const id = freshId();
    await s.sendAndSettle(wooOrder({ id }));
    await s.sendAndSettle(
      wooOrder({ id, status: 'failed', date_modified_gmt: '2026-11-15T09:30:00' }),
    );
    const order = await s.orderOf(id);
    expect(order).toMatchObject({ status: 'CONFIRMED', sourceStatus: 'failed' });
    const flagged = await s.exceptionsOf('STOREFRONT_CONFLICT');
    expect(flagged[0]?.incidentKey).toBe(`order:${order!.id}:storefront:STATUS_REGRESSED`);
  });
});

describe('quarantine and idempotent processing (docs/08 §3 step 8)', () => {
  it('quarantines a non-EGP order without retrying it, and never converts currency', async () => {
    const s = await setup();
    const id = freshId();
    await s.sendAndSettle(wooOrder({ id, currency: 'USD' }));
    expect(await s.orderOf(id)).toBeNull();
    const [row] = await s.inboxOf(id);
    expect(row).toMatchObject({
      status: 'QUARANTINED',
      reason: 'UNSUPPORTED_CURRENCY',
      attempts: 1,
    });
    const job = await s.db.job.findFirst({
      where: { workspaceId: s.workspaceId, idempotencyKey: `inbox:${row!.id}` },
    });
    expect(job?.status).toBe('SUCCEEDED');
  });

  it('re-running the processor for a handled row is a no-op', async () => {
    const s = await setup();
    const id = freshId();
    await s.sendAndSettle(wooOrder({ id }));
    const [row] = await s.inboxOf(id);
    const before = await s.orderOf(id);
    expect(await processInboxItem(s.db, row!.id, new Date())).toBe('ALREADY_HANDLED');
    const after = await s.orderOf(id);
    expect(after!.version).toBe(before!.version);
    expect(after!.updatedAt).toEqual(before!.updatedAt);
    expect(await s.db.orderRevision.count({ where: { orderId: before!.id } })).toBe(1);
  });

  it('ignores a delivery whose integration was disabled before it was processed', async () => {
    const s = await setup();
    const id = freshId();
    await s.send(wooOrder({ id }));
    const current = await s.owner.get(`${base(s.workspaceId)}/integrations/${s.integration.id}`);
    const disabled = await s.owner.post(
      `${base(s.workspaceId)}/integrations/${s.integration.id}/disable`,
      { expectedVersion: current.body.data.version },
      key(),
    );
    expect(disabled.status, disabled.text).toBe(200);
    await s.w.settle(s.workspaceId);
    expect(await s.orderOf(id)).toBeNull();
    expect((await s.inboxOf(id))[0]).toMatchObject({
      status: 'IGNORED',
      reason: 'INTEGRATION_DISABLED',
    });
  });
});
