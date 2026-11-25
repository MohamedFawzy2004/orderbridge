import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ShipmentListResponse } from '@orderbridge/contracts';
import { makeApp, signedInUser, testDb, workspaceWithRoles } from './harness.js';
import { addShipment, base, createCarrier, orderIn } from './m3-harness.js';

/**
 * Shipment list `governorate` filter (final signature: the Overview map drills down to it). The
 * free-text governorate of the shipping address is matched with the same rule as the map
 * aggregate, so the list shows exactly the shipments a governorate was counted with. Covers the
 * match, validation, tenancy and the cursor being bound to the filter.
 */
const t = makeApp();
const db = testDb();

async function setGovernorate(orderId: string, governorate: string | null) {
  await db.order.update({
    where: { id: orderId },
    data: {
      shippingAddressJson:
        governorate === null
          ? { line1: '1 Fictional Lane', city: 'Fictional City' }
          : { line1: '1 Fictional Lane', city: 'Fictional City', governorate },
    },
  });
}

describe('GET /shipments?governorate=', () => {
  it('lists the shipments whose address matches the governorate, in every spelling, and only those', async () => {
    const owner = await signedInUser(t, 'gov-owner');
    const ws = await owner.createWorkspace('Fictional Governorate Store');
    const carrier = await createCarrier(owner, ws, 'Fictional Courier');

    const cairo: string[] = [];
    for (const text of ['Cairo', 'القاهرة', '  cairo governorate ']) {
      const order = await orderIn(owner, ws);
      await setGovernorate(order.id, text);
      cairo.push((await addShipment(owner, ws, order.id, carrier)).id);
    }
    const giza = await orderIn(owner, ws);
    await setGovernorate(giza.id, 'Giza');
    const gizaShipment = (await addShipment(owner, ws, giza.id, carrier)).id;
    const none = await orderIn(owner, ws);
    await setGovernorate(none.id, null);
    await addShipment(owner, ws, none.id, carrier);

    // Another workspace's Cairo shipment never appears.
    const other = await signedInUser(t, 'gov-other');
    const otherWs = await other.createWorkspace('Fictional Other Store');
    const otherCarrier = await createCarrier(other, otherWs);
    const otherOrder = await orderIn(other, otherWs);
    await setGovernorate(otherOrder.id, 'Cairo');
    const otherShipment = (await addShipment(other, otherWs, otherOrder.id, otherCarrier)).id;

    const res = await owner.get(`${base(ws)}/shipments?governorate=EG-C`);
    expect(res.status).toBe(200);
    const ids = (res.body as ShipmentListResponse).data.map((s) => s.id).sort();
    expect(ids).toEqual([...cairo].sort());
    expect(ids).not.toContain(otherShipment);

    const gizaRes = await owner.get(`${base(ws)}/shipments?governorate=EG-GZ`);
    expect((gizaRes.body as ShipmentListResponse).data.map((s) => s.id)).toEqual([gizaShipment]);

    // A governorate with no shipments is an empty page, not an error.
    const aswan = await owner.get(`${base(ws)}/shipments?governorate=EG-ASN`);
    expect(aswan.status).toBe(200);
    expect((aswan.body as ShipmentListResponse).data).toEqual([]);

    // Combines with the other filters (status here).
    const combined = await owner.get(`${base(ws)}/shipments?governorate=EG-C&status=DELIVERED`);
    expect((combined.body as ShipmentListResponse).data).toEqual([]);
  }, 120_000);

  it('binds the cursor to the governorate filter', async () => {
    const owner = await signedInUser(t, 'gov-cursor');
    const ws = await owner.createWorkspace('Fictional Cursor Store');
    const carrier = await createCarrier(owner, ws);
    for (let i = 0; i < 3; i += 1) {
      const order = await orderIn(owner, ws);
      await setGovernorate(order.id, 'Alexandria');
      await addShipment(owner, ws, order.id, carrier);
    }
    const first = await owner.get(`${base(ws)}/shipments?governorate=EG-ALX&limit=2`);
    expect(first.status).toBe(200);
    const page = first.body as ShipmentListResponse;
    expect(page.data).toHaveLength(2);
    expect(page.page.hasMore).toBe(true);
    const cursor = encodeURIComponent(page.page.nextCursor ?? '');
    const next = await owner.get(
      `${base(ws)}/shipments?governorate=EG-ALX&limit=2&cursor=${cursor}`,
    );
    expect((next.body as ShipmentListResponse).data).toHaveLength(1);
    const mismatch = await owner.get(`${base(ws)}/shipments?limit=2&cursor=${cursor}`);
    expect(mismatch.status).toBe(400);
  }, 120_000);

  it('rejects unknown codes, keeps the list permission, and hides other workspaces', async () => {
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    expect((await owner.get(`${base(ws)}/shipments?governorate=Cairo`)).status).toBe(422);
    expect((await owner.get(`${base(ws)}/shipments?governorate=EG-XX`)).status).toBe(422);
    // Same permission as the unfiltered list (order.read): every role can use it.
    for (const role of ['OPERATIONS_MANAGER', 'SUPPORT_AGENT', 'FINANCE', 'VIEWER'] as const) {
      const res = await members[role].get(`${base(ws)}/shipments?governorate=EG-C`);
      expect(res.status, role).toBe(200);
    }
    const outsider = await signedInUser(t, 'gov-outsider');
    await outsider.createWorkspace('Fictional Outsider Store');
    const known = await outsider.get(`${base(ws)}/shipments?governorate=EG-C`);
    const random = await outsider.get(`${base(randomUUID())}/shipments?governorate=EG-C`);
    expect(known.status).toBe(random.status);
    expect([403, 404]).toContain(known.status);
  }, 120_000);
});
