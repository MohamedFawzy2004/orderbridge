import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Role, ShipmentGeography, ShipmentTransitions } from '@orderbridge/contracts';
import { ShipmentAggregateService } from '../../src/modules/reporting/index.js';
import { makeApp, signedInUser, testDb, workspaceWithRoles } from './harness.js';
import { addShipment, applyEvent, base, createCarrier, orderIn } from './m3-harness.js';

/**
 * Overview aggregates (signature redesign): shipments per governorate × carrier × status, and
 * applied status changes per carrier. Answers are worked out by hand in the comments. HTTP tests
 * cover the permission (`order.read`, as the shipment list), tenancy and input validation, and
 * that no address text leaves the server.
 */
const t = makeApp();
const db = testDb();
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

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

let exceptionNo = 900_000;
async function issue(workspaceId: string, shipmentId: string, status: 'OPEN' | 'RESOLVED') {
  exceptionNo += 1;
  await db.exception.create({
    data: {
      workspaceId,
      exceptionNumber: exceptionNo,
      type: 'MANUAL',
      category: 'DATA',
      severity: 'S3',
      status,
      incidentKey: `agg-${randomUUID()}`,
      title: 'Fictional aggregate case',
      shipmentId,
      slaDueAt: new Date('2030-01-01T00:00:00Z'),
      resolvedAt: status === 'RESOLVED' ? new Date() : null,
      resolutionCode: status === 'RESOLVED' ? 'OTHER' : null,
    },
  });
}

const service = (now: Date) => new ShipmentAggregateService({ db, now: () => now });
const member = (workspaceId: string) => ({ id: randomUUID(), workspaceId, role: 'OWNER' as Role });

describe('shipments by governorate', () => {
  it('folds spellings into one governorate, separates unrecognized and missing, counts open issues', async () => {
    const owner = await signedInUser(t, 'geo-owner');
    const ws = await owner.createWorkspace('Fictional Geo Store');
    const carrierA = await createCarrier(owner, ws, 'Fictional Courier A');
    const carrierB = await createCarrier(owner, ws, 'Fictional Courier B');

    // Three spellings of Cairo with carrier A; one has an open issue, one only a resolved one.
    const cairo: string[] = [];
    for (const text of ['Cairo', 'القاهرة', 'EGC']) {
      const order = await orderIn(owner, ws);
      await setGovernorate(order.id, text);
      cairo.push((await addShipment(owner, ws, order.id, carrierA)).id);
    }
    await issue(ws, cairo[0]!, 'OPEN');
    await issue(ws, cairo[1]!, 'RESOLVED');
    // Giza (with "governorate" and an article) with carrier B; an unknown place; no governorate.
    const giza = await orderIn(owner, ws);
    await setGovernorate(giza.id, 'El Giza Governorate');
    await addShipment(owner, ws, giza.id, carrierB);
    const unknown = await orderIn(owner, ws);
    await setGovernorate(unknown.id, 'Atlantis');
    await addShipment(owner, ws, unknown.id, carrierB);
    const none = await orderIn(owner, ws);
    await setGovernorate(none.id, null);
    await addShipment(owner, ws, none.id, carrierB);

    // Another workspace's shipment never counts.
    const other = await signedInUser(t, 'geo-other');
    const otherWs = await other.createWorkspace('Fictional Other Store');
    const otherCarrier = await createCarrier(other, otherWs);
    const otherOrder = await orderIn(other, otherWs);
    await setGovernorate(otherOrder.id, 'Cairo');
    await addShipment(other, otherWs, otherOrder.id, otherCarrier);

    const now = new Date(Date.now() + 60_000);
    const thirty: ShipmentGeography = await service(now).geography(member(ws), { days: '30' });
    expect(thirty.days).toBe(30);
    expect(thirty.carriers.map((c) => c.displayName)).toEqual([
      'Fictional Courier A',
      'Fictional Courier B',
    ]);
    expect(thirty.cells).toEqual([
      {
        region: 'EG-C',
        carrierAccountId: carrierA,
        status: 'CREATED',
        shipments: 3,
        withOpenIssues: 1,
      },
      {
        region: 'EG-GZ',
        carrierAccountId: carrierB,
        status: 'CREATED',
        shipments: 1,
        withOpenIssues: 0,
      },
      {
        region: 'NOT_GIVEN',
        carrierAccountId: carrierB,
        status: 'CREATED',
        shipments: 1,
        withOpenIssues: 0,
      },
      {
        region: 'UNRECOGNIZED',
        carrierAccountId: carrierB,
        status: 'CREATED',
        shipments: 1,
        withOpenIssues: 0,
      },
    ]);
    // created_at cannot be backdated (trigger), so the clock moves instead: 31 days on, the
    // shipments are outside a 30-day window and inside a 90-day one.
    const later = new Date(now.getTime() + 31 * DAY);
    expect((await service(later).geography(member(ws), { days: '30' })).cells).toEqual([]);
    const ninety = await service(later).geography(member(ws), { days: '90' });
    expect(ninety.cells.find((c) => c.region === 'EG-C')?.shipments).toBe(3);
    expect(new Date(ninety.window.end).getTime() - new Date(ninety.window.start).getTime()).toBe(
      90 * DAY,
    );
  }, 120_000);
});

describe('shipment status transitions', () => {
  it('counts applied status changes in the window per carrier; skips unapplied events', async () => {
    const owner = await signedInUser(t, 'flow-owner');
    const ws = await owner.createWorkspace('Fictional Flow Store');
    const carrier = await createCarrier(owner, ws, 'Fictional Courier F');
    const now = new Date();
    const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

    // s1: CREATED → PICKED_UP (2 d) → IN_TRANSIT (1 d) → DELIVERED (2 h, illegal: refused)
    // → OUT_FOR_DELIVERY (90 min) → DELIVERED (1 h); then an unmapped code (refused).
    const o1 = await orderIn(owner, ws);
    const s1 = await addShipment(owner, ws, o1.id, carrier);
    await applyEvent(ws, s1.id, 'PICKED_UP', ago(2 * DAY));
    await applyEvent(ws, s1.id, 'IN_TRANSIT', ago(DAY));
    await applyEvent(ws, s1.id, 'DELIVERED', ago(2 * HOUR));
    await applyEvent(ws, s1.id, 'OUT_FOR_DELIVERY', ago(90 * 60_000));
    await applyEvent(ws, s1.id, 'DELIVERED', ago(HOUR));
    await applyEvent(ws, s1.id, 'UNKNOWN', ago(30 * 60_000), { rawStatus: 'NOT_A_CODE' });
    // s2: CREATED → PICKED_UP 40 days ago (outside 30 d), → IN_TRANSIT 3 days ago.
    const o2 = await orderIn(owner, ws);
    const s2 = await addShipment(owner, ws, o2.id, carrier);
    await applyEvent(ws, s2.id, 'PICKED_UP', ago(40 * DAY));
    await applyEvent(ws, s2.id, 'IN_TRANSIT', ago(3 * DAY));

    const applied = await db.shipmentEvent.count({ where: { workspaceId: ws, applied: true } });
    expect(applied).toBe(6); // the illegal and the unmapped event are recorded, not applied

    const later = new Date(now.getTime() + 60_000);
    const thirty: ShipmentTransitions = await service(later).transitions(member(ws), {
      days: '30',
    });
    expect(thirty.transitions).toEqual([
      { from: 'CREATED', to: 'PICKED_UP', carrierAccountId: carrier, count: 1 },
      { from: 'IN_TRANSIT', to: 'OUT_FOR_DELIVERY', carrierAccountId: carrier, count: 1 },
      { from: 'OUT_FOR_DELIVERY', to: 'DELIVERED', carrierAccountId: carrier, count: 1 },
      { from: 'PICKED_UP', to: 'IN_TRANSIT', carrierAccountId: carrier, count: 2 },
    ]);
    const ninety = await service(later).transitions(member(ws), { days: '90' });
    expect(
      ninety.transitions.find((r) => r.from === 'CREATED' && r.to === 'PICKED_UP')?.count,
    ).toBe(2);
  }, 120_000);
});

describe('GET /reports/*: permission, tenancy and payload', () => {
  const paths = ['reports/shipments-by-governorate', 'reports/shipment-transitions'] as const;

  it('is open to every role that can list shipments (order.read)', async () => {
    const { workspaceId: ws, members } = await workspaceWithRoles(t);
    for (const path of paths) {
      for (const role of [
        'OWNER',
        'OPERATIONS_MANAGER',
        'SUPPORT_AGENT',
        'FINANCE',
        'VIEWER',
      ] as const) {
        const res = await members[role].get(`${base(ws)}/${path}?days=7`);
        expect(res.status, `${role} ${path}`).toBe(200);
        expect(res.body.data.days).toBe(7);
      }
    }
  }, 120_000);

  it('returns counts only, refuses other workspaces like a random id, rejects bad windows', async () => {
    const { workspaceId: ws, owner } = await workspaceWithRoles(t);
    const carrier = await createCarrier(owner, ws);
    const order = await orderIn(owner, ws);
    await setGovernorate(order.id, 'Atlantis Fictional Province');
    await addShipment(owner, ws, order.id, carrier, 'FXSECRET1');
    const res = await owner.get(`${base(ws)}/reports/shipments-by-governorate`);
    expect(res.status).toBe(200);
    expect(res.body.data.days).toBe(30);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('Atlantis');
    expect(text).not.toContain('Fictional Lane');
    expect(text).not.toContain('FXSECRET1');
    expect(res.body.data.cells).toEqual([
      expect.objectContaining({ region: 'UNRECOGNIZED', shipments: 1 }),
    ]);

    const outsider = await signedInUser(t, 'agg-outsider');
    await outsider.createWorkspace('Fictional Outsider Store');
    for (const path of paths) {
      const known = await outsider.get(`${base(ws)}/${path}`);
      const random = await outsider.get(`${base(randomUUID())}/${path}`);
      expect(known.status).toBe(random.status);
      expect(known.body.detail).toBe(random.body.detail);
      expect([403, 404]).toContain(known.status);
      expect((await owner.get(`${base(ws)}/${path}?days=365`)).status).toBe(422);
      expect((await owner.get(`${base(ws)}/${path}?days=30&extra=1`)).status).toBe(422);
    }
  }, 120_000);
});
