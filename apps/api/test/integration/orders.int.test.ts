import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Role } from '@orderbridge/contracts';
import { Prisma } from '../../src/infra/db.js';
import { manualOrderBody } from '../fixtures/orders.js';
import {
  addMember,
  makeApp,
  signedInUser,
  testDb,
  withAppRole,
  workspaceWithRoles,
  type Client,
} from './harness.js';

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}`;

async function createOrder(client: Client, workspaceId: string, body: object = manualOrderBody()) {
  const res = await client.post(`${base(workspaceId)}/orders`, body, {
    'Idempotency-Key': randomUUID(),
  });
  if (res.status !== 201) throw new Error(`create failed ${res.status} ${res.text}`);
  return res.body.data as {
    id: string;
    version: number;
    orderNumber: number;
    customer: { id: string };
  };
}

async function transition(
  client: Client,
  workspaceId: string,
  orderId: string,
  to: string,
  expectedVersion: number,
  reason?: string,
) {
  return client.post(
    `${base(workspaceId)}/orders/${orderId}/transitions`,
    { to, expectedVersion, ...(reason ? { reason } : {}) },
    { 'Idempotency-Key': randomUUID() },
  );
}

describe('manual order creation (US-011, FR-011)', () => {
  it('stores EGP 1,000.00 as exactly 100000 minor units with items, history, outbox and audit', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'orders-owner');
    const ws = await owner.createWorkspace();
    const res = await owner.post(`${base(ws)}/orders`, manualOrderBody(), {
      'Idempotency-Key': randomUUID(),
    });
    expect(res.status).toBe(201);
    const order = res.body.data;
    expect(order).toMatchObject({
      status: 'DRAFT',
      source: 'MANUAL',
      orderNumber: 1001,
      version: 1,
      amounts: {
        itemsSubtotalMinor: '100000',
        orderTotalMinor: '100000',
        codAmountDueMinor: '100000',
        currency: 'EGP',
        totalsConsistent: true,
      },
      allowedTransitions: ['CONFIRMED', 'CANCELLED'],
      capabilities: { canEdit: true, canAddNote: true, canRevealPii: true },
    });
    expect(order.items.map((i: { lineTotalMinor: string }) => i.lineTotalMinor)).toEqual([
      '90000',
      '10000',
    ]);
    // Masked even for the owner: full values only through the audited reveal.
    expect(order.customer.phoneMasked).toBe('+20 1•• ••• •567');
    expect(order.customer.address).toEqual({
      city: 'Nasr City',
      governorate: 'Cairo',
      hasStreetLine: true,
    });
    expect(order.customer.addressFromOrder).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain('1234567');
    expect(JSON.stringify(res.body)).not.toContain('Example Street');

    const db = testDb();
    const row = await db.order.findUniqueOrThrow({ where: { id: order.id } });
    // D-5: the delivery address is saved with the order itself.
    expect(row.shippingAddressJson).toEqual({
      line1: '12 Example Street, Apt 4',
      city: 'Nasr City',
      governorate: 'Cairo',
    });
    expect(row.codAmountDueMinor).toBe(100000n);
    expect(row.itemsSubtotalMinor).toBe(100000n);
    expect(
      await db.orderStatusHistory.count({ where: { orderId: order.id, toStatus: 'DRAFT' } }),
    ).toBe(1);
    expect(
      await db.outboxEvent.count({ where: { aggregateId: order.id, eventType: 'order.created' } }),
    ).toBe(1);
    const audit = await db.auditEvent.findFirstOrThrow({
      where: { targetId: order.id, action: 'order.created' },
    });
    expect(JSON.stringify(audit)).not.toContain('Fictional Customer');
    // Order numbers are per workspace and consecutive.
    expect((await createOrder(owner, ws)).orderNumber).toBe(1002);
  });

  it('D-5: an order created before per-order addresses shows the customer’s current one, labelled', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'owner');
    const ws = await owner.createWorkspace();
    const order = await createOrder(owner, ws);
    const db = testDb();
    // As every order created before M7 is: no address of its own.
    await db.order.update({
      where: { id: order.id },
      data: { shippingAddressJson: Prisma.DbNull },
    });
    await db.customer.update({
      where: { id: order.customer.id },
      data: { addressJson: { line1: '3 Later Fictional Lane', city: 'Heliopolis' } },
    });
    const detail = await owner.get(`${base(ws)}/orders/${order.id}`);
    expect(detail.body.data.customer).toMatchObject({
      addressFromOrder: false,
      address: { city: 'Heliopolis', governorate: null, hasStreetLine: true },
    });
    const reveal = await owner.post(
      `${base(ws)}/customers/${order.customer.id}/reveal?orderId=${order.id}`,
      {},
    );
    expect(reveal.status, reveal.text).toBe(200);
    expect(reveal.body.data.address).toMatchObject({ line1: '3 Later Fictional Lane' });
    // The query is checked: not a UUID is a validation error; an unknown order is 404.
    const revealWith = (orderId: string) =>
      owner.post(`${base(ws)}/customers/${order.customer.id}/reveal?orderId=${orderId}`, {});
    expect((await revealWith('not-a-uuid')).status).toBe(422);
    expect((await revealWith(randomUUID())).status).toBe(404);
  });

  it('a double submit with one Idempotency-Key creates exactly one order (T-039)', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'idem');
    const ws = await owner.createWorkspace();
    const key = randomUUID();
    const send = () =>
      owner.post(`${base(ws)}/orders`, manualOrderBody(), { 'Idempotency-Key': key });
    const [a, b] = await Promise.all([send(), send()]);
    const statuses = [a.status, b.status].sort();
    // One creates; the concurrent twin either replays the stored response or is told it is in progress.
    expect(statuses[0]).toBe(201);
    expect([201, 409]).toContain(statuses[1]);
    const replay = await send();
    expect(replay.status).toBe(201);
    expect(replay.body.data.id).toBe((a.status === 201 ? a : b).body.data.id);
    expect(await testDb().order.count({ where: { workspaceId: ws } })).toBe(1);
    // Same key, different body: refused, still one order.
    const reused = await owner.post(
      `${base(ws)}/orders`,
      manualOrderBody({ discountMinor: '0', codAmountDueMinor: '105000' }),
      { 'Idempotency-Key': key },
    );
    expect(reused.status).toBe(422);
    expect(reused.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await testDb().order.count({ where: { workspaceId: ws } })).toBe(1);
  });

  it('rejects bad quantities, decimal money, foreign currency and impossible discounts on the server', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'valid');
    const ws = await owner.createWorkspace();
    const post = (body: object) =>
      owner.post(`${base(ws)}/orders`, body, { 'Idempotency-Key': randomUUID() });
    const item = (overrides: object) => ({
      items: [{ name: 'x', quantity: 1, unitPriceMinor: '100', ...overrides }],
    });
    expect((await post(manualOrderBody(item({ quantity: 0 })))).status).toBe(422);
    expect((await post(manualOrderBody(item({ quantity: 1.5 })))).status).toBe(422);
    expect((await post(manualOrderBody(item({ unitPriceMinor: '10.5' })))).status).toBe(422);
    expect((await post(manualOrderBody(item({ unitPriceMinor: '-100' })))).status).toBe(422);
    expect((await post(manualOrderBody(item({ unitPriceMinor: 100 })))).status).toBe(422);
    expect((await post(manualOrderBody({ currency: 'USD' }))).status).toBe(422);
    expect((await post(manualOrderBody({ items: [] }))).status).toBe(422);
    const discount = await post(manualOrderBody({ discountMinor: '200000' }));
    expect(discount.status).toBe(422);
    expect(discount.body.errors[0]).toMatchObject({
      pointer: '/discountMinor',
      code: 'DISCOUNT_TOO_LARGE',
    });
    const prepaid = await post(manualOrderBody({ paymentMethod: 'PREPAID' }));
    expect(prepaid.body.errors[0]).toMatchObject({ code: 'COD_ON_PREPAID' });
    expect((await post({ ...manualOrderBody(), workspaceId: randomUUID() })).body.code).toBe(
      'UNKNOWN_FIELD',
    );
    expect(await testDb().order.count({ where: { workspaceId: ws } })).toBe(0);
  });

  it('the database refuses what the API refuses, even without the API (constraints)', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'constraints');
    const ws = await owner.createWorkspace();
    const order = await createOrder(owner, ws);
    await withAppRole(async (client) => {
      await expect(
        client.query(`UPDATE orders SET currency = 'USD' WHERE id = $1`, [order.id]),
      ).rejects.toThrow();
      await expect(
        client.query(`UPDATE orders SET discount_minor = -1 WHERE id = $1`, [order.id]),
      ).rejects.toThrow();
      await expect(
        client.query(`UPDATE orders SET order_number = 1 WHERE id = $1`, [order.id]),
      ).rejects.toThrow(/ORDER_IDENTITY_IMMUTABLE/);
      await expect(client.query(`DELETE FROM orders WHERE id = $1`, [order.id])).rejects.toThrow(
        /permission denied/,
      );
      await expect(
        client.query(`UPDATE order_status_history SET reason = 'x' WHERE order_id = $1`, [
          order.id,
        ]),
      ).rejects.toThrow();
      await expect(
        client.query(`DELETE FROM outbox_events WHERE aggregate_id = $1`, [order.id]),
      ).rejects.toThrow(/permission denied/);
    });
  });
});

describe('order status transitions (US-015, FR-015)', () => {
  it('confirms, holds and resumes with history, outbox and reason rules', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'transitions');
    const ws = await owner.createWorkspace();
    const order = await createOrder(owner, ws);
    const confirm = await transition(owner, ws, order.id, 'CONFIRMED', 1);
    expect(confirm.status).toBe(200);
    expect(confirm.body.data).toMatchObject({
      status: 'CONFIRMED',
      version: 2,
      capabilities: { canEdit: false },
    });

    const noReason = await transition(owner, ws, order.id, 'ON_HOLD', 2);
    expect(noReason.status).toBe(422);
    const hold = await transition(
      owner,
      ws,
      order.id,
      'ON_HOLD',
      2,
      'Customer asked to wait (fictional)',
    );
    expect(hold.body.data).toMatchObject({
      status: 'ON_HOLD',
      heldFromStatus: 'CONFIRMED',
      allowedTransitions: ['CONFIRMED', 'CANCELLED'],
    });
    const wrongResume = await transition(owner, ws, order.id, 'PROCESSING', 3);
    expect(wrongResume.status).toBe(409);
    expect(wrongResume.body).toMatchObject({
      code: 'ILLEGAL_TRANSITION',
      currentState: 'ON_HOLD',
      allowedTransitions: ['CONFIRMED', 'CANCELLED'],
    });
    const resume = await transition(owner, ws, order.id, 'CONFIRMED', 3);
    expect(resume.body.data).toMatchObject({
      status: 'CONFIRMED',
      heldFromStatus: null,
      version: 4,
    });

    const db = testDb();
    const history = await db.orderStatusHistory.findMany({
      where: { orderId: order.id },
      orderBy: { occurredAt: 'asc' },
    });
    expect(history.map((h) => `${h.fromStatus ?? '-'}>${h.toStatus}`)).toEqual([
      '->DRAFT',
      'DRAFT>CONFIRMED',
      'CONFIRMED>ON_HOLD',
      'ON_HOLD>CONFIRMED',
    ]);
    const events = await db.outboxEvent.findMany({
      where: { aggregateId: order.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(events.map((e) => e.eventType)).toEqual([
      'order.created',
      'order.confirmed',
      'order.held',
      'order.resumed',
    ]);
  });

  it('refuses a stale version (409 VERSION_CONFLICT) and lets only one of two concurrent changes win', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'race');
    const ws = await owner.createWorkspace();
    const order = await createOrder(owner, ws);
    await transition(owner, ws, order.id, 'CONFIRMED', 1);
    const [a, b] = await Promise.all([
      transition(owner, ws, order.id, 'PROCESSING', 2),
      transition(owner, ws, order.id, 'CANCELLED', 2, 'Duplicate order (fictional)'),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((a.status === 409 ? a : b).body.code).toBe('VERSION_CONFLICT');
    const row = await testDb().order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row.version).toBe(3);
    expect(await testDb().orderStatusHistory.count({ where: { orderId: order.id } })).toBe(3);
  });

  it('cannot confirm a draft whose totals do not add up (O3 guard, 422)', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'guard');
    const ws = await owner.createWorkspace();
    const order = await createOrder(owner, ws, manualOrderBody({ codAmountDueMinor: '99999' }));
    const res = await transition(owner, ws, order.id, 'CONFIRMED', 1);
    expect(res.status).toBe(422);
    expect(res.body.errors[0].code).toBe('TOTALS_INCONSISTENT');
    // Shipment-dependent and terminal moves are refused in M2.
    expect((await transition(owner, ws, order.id, 'FULFILLED', 1, 'x')).body.code).toBe(
      'ILLEGAL_TRANSITION',
    );
  });
});

describe('editing drafts (M2-D3) and notes (US-017, FR-017)', () => {
  it('edits a draft with a version check and a revision row; refuses edits after confirmation', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'edit');
    const ws = await owner.createWorkspace();
    const order = await createOrder(owner, ws);
    const patch = await owner.patch(`${base(ws)}/orders/${order.id}`, {
      items: [{ name: 'Fictional lamp', quantity: 1, unitPriceMinor: '100000' }],
      expectedVersion: 1,
    });
    expect(patch.status).toBe(200);
    expect(patch.body.data).toMatchObject({
      version: 2,
      amounts: { itemsSubtotalMinor: '100000' },
    });
    expect(
      (
        await owner.patch(`${base(ws)}/orders/${order.id}`, {
          discountMinor: '0',
          expectedVersion: 1,
        })
      ).body.code,
    ).toBe('VERSION_CONFLICT');
    const revision = await testDb().orderRevision.findFirstOrThrow({
      where: { orderId: order.id },
    });
    expect(revision.diffJson).toMatchObject({ changedFields: ['items'] });
    await transition(owner, ws, order.id, 'CONFIRMED', 2);
    const late = await owner.patch(`${base(ws)}/orders/${order.id}`, {
      discountMinor: '0',
      expectedVersion: 3,
    });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('ILLEGAL_TRANSITION');
    // Items of a confirmed order are locked in the database too.
    await withAppRole(async (client) => {
      await expect(
        client.query(`UPDATE order_items SET quantity = 9 WHERE order_id = $1`, [order.id]),
      ).rejects.toThrow(/ORDER_ITEMS_LOCKED/);
    });
  });

  it('notes are plain text, append-only, and show on the timeline with history and edits', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'notes');
    const ws = await owner.createWorkspace();
    const order = await createOrder(owner, ws);
    const body = '<img src=x onerror=alert(1)> called the customer (fictional)';
    const note = await owner.post(
      `${base(ws)}/orders/${order.id}/notes`,
      { body },
      { 'Idempotency-Key': randomUUID() },
    );
    expect(note.status).toBe(201);
    expect(note.body.data.body).toBe(body); // stored verbatim; the UI renders text, never HTML
    const revision = await owner.post(
      `${base(ws)}/orders/${order.id}/notes`,
      { body: 'corrected', revisionOfNoteId: note.body.data.id },
      { 'Idempotency-Key': randomUUID() },
    );
    expect(revision.status).toBe(201);
    await owner.patch(`${base(ws)}/orders/${order.id}`, {
      discountMinor: '0',
      codAmountDueMinor: '105000',
      expectedVersion: 1,
    });
    const timeline = await owner.get(`${base(ws)}/orders/${order.id}/timeline`);
    expect(timeline.status).toBe(200);
    expect(timeline.body.data.map((e: { kind: string }) => e.kind).sort()).toEqual([
      'NOTE',
      'NOTE',
      'REVISION',
      'STATUS',
    ]);
    // A manual draft edit is not a storefront revision (M6 storeRevision is absent).
    const draftEdit = timeline.body.data.find((e: { kind: string }) => e.kind === 'REVISION');
    expect(draftEdit).toMatchObject({
      channel: 'MANUAL',
      changedFields: ['discountMinor', 'codAmountDueMinor'],
    });
    expect(draftEdit).not.toHaveProperty('storeRevision');
    await withAppRole(async (client) => {
      await expect(
        client.query(`UPDATE notes SET body = 'tampered' WHERE id = $1`, [note.body.data.id]),
      ).rejects.toThrow();
      await expect(
        client.query(`DELETE FROM notes WHERE id = $1`, [note.body.data.id]),
      ).rejects.toThrow();
    });
    const audit = await testDb().auditEvent.findFirstOrThrow({
      where: { action: 'order.note_added', targetId: order.id },
    });
    expect(JSON.stringify(audit)).not.toContain('called the customer');
  });
});

describe('roles, contact details and reveal (US-016, FR-016, T-038)', () => {
  it('no role receives full phone or street in order payloads; reveal works only for OWNER and OPERATIONS_MANAGER', async () => {
    const t = makeApp();
    const { workspaceId: ws, members } = await workspaceWithRoles(t);
    const order = await createOrder(members.OWNER, ws);
    for (const role of [
      'OWNER',
      'OPERATIONS_MANAGER',
      'SUPPORT_AGENT',
      'FINANCE',
      'VIEWER',
    ] as Role[]) {
      const client = members[role];
      for (const path of [`/orders/${order.id}`, '/orders', `/orders/${order.id}/timeline`]) {
        const res = await client.get(`${base(ws)}${path}`);
        expect(res.status, `${role} ${path}`).toBe(200);
        const text = JSON.stringify(res.body);
        expect(text, `${role} ${path}`).not.toContain('1001234567');
        expect(text, `${role} ${path}`).not.toContain('Example Street');
      }
      const reveal = await client.post(`${base(ws)}/customers/${order.customer.id}/reveal`);
      const allowed = role === 'OWNER' || role === 'OPERATIONS_MANAGER';
      expect(reveal.status, role).toBe(allowed ? 200 : 403);
      if (allowed) {
        expect(reveal.headers['cache-control']).toBe('no-store');
        expect(reveal.body.data).toEqual({
          phone: '+201001234567',
          phoneRaw: '01001234567',
          address: { line1: '12 Example Street, Apt 4', city: 'Nasr City', governorate: 'Cairo' },
        });
      } else {
        expect(JSON.stringify(reveal.body)).not.toContain('1001234567');
      }
      const detail = await client.get(`${base(ws)}/orders/${order.id}`);
      expect(detail.body.data.capabilities.canRevealPii, role).toBe(allowed);
      // Phone-digit search could leak digits one at a time: only revealing roles may use it.
      const search = await client.get(`${base(ws)}/orders?phoneLast4=4567`);
      expect(search.status, role).toBe(allowed ? 200 : 403);
    }
    const reveals = await testDb().auditEvent.findMany({
      where: { workspaceId: ws, action: 'customer.pii.revealed' },
    });
    expect(reveals).toHaveLength(2);
    expect(JSON.stringify(reveals)).not.toContain('1001234567');
  });

  it('rate-limits reveals per user, and a refused reveal is neither returned nor audited', async () => {
    const t = makeApp({ RATE_LIMIT_REVEAL_PER_15_MIN: '2' });
    const { workspaceId: ws, members } = await workspaceWithRoles(t);
    const order = await createOrder(members.OWNER, ws);
    const reveal = (client: Client) =>
      client.post(`${base(ws)}/customers/${order.customer.id}/reveal`);
    expect((await reveal(members.OWNER)).status).toBe(200);
    expect((await reveal(members.OWNER)).status).toBe(200);
    const limited = await reveal(members.OWNER);
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(JSON.stringify(limited.body)).not.toContain('1001234567');
    // Keyed per user, not per workspace or IP: another member is unaffected.
    expect((await reveal(members.OPERATIONS_MANAGER)).status).toBe(200);
    const audited = await testDb().auditEvent.count({
      where: { workspaceId: ws, action: 'customer.pii.revealed' },
    });
    expect(audited).toBe(3);
  });

  it('enforces write permissions on the server for every role (negative matrix)', async () => {
    const t = makeApp();
    const { workspaceId: ws, members } = await workspaceWithRoles(t);
    const order = await createOrder(members.OWNER, ws);
    const expectations: Record<Role, { create: number; transition: number; note: number }> = {
      OWNER: { create: 201, transition: 200, note: 201 },
      OPERATIONS_MANAGER: { create: 201, transition: 409, note: 201 },
      SUPPORT_AGENT: { create: 403, transition: 403, note: 201 },
      FINANCE: { create: 403, transition: 403, note: 403 },
      VIEWER: { create: 403, transition: 403, note: 403 },
    };
    for (const role of Object.keys(expectations) as Role[]) {
      const client = members[role];
      const created = await client.post(`${base(ws)}/orders`, manualOrderBody(), {
        'Idempotency-Key': randomUUID(),
      });
      // OWNER confirms at version 1; the next role's stale version proves the check still runs.
      const moved = await transition(client, ws, order.id, 'CONFIRMED', 1);
      const note = await client.post(
        `${base(ws)}/orders/${order.id}/notes`,
        { body: `note by ${role}` },
        { 'Idempotency-Key': randomUUID() },
      );
      expect({ create: created.status, transition: moved.status, note: note.status }, role).toEqual(
        expectations[role],
      );
    }
  });

  it('a member removed mid-session loses access at once', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'rm-owner');
    const ws = await owner.createWorkspace();
    const ops = await signedInUser(t, 'rm-ops');
    await addMember(t, owner, ws, ops, 'OPERATIONS_MANAGER');
    const order = await createOrder(ops, ws);
    const members = await owner.get(`${base(ws)}/members`);
    const membership = members.body.data.find((m: { userId: string }) => m.userId === ops.userId);
    expect((await owner.delete(`${base(ws)}/members/${membership.membershipId}`)).status).toBe(200);
    expect((await ops.get(`${base(ws)}/orders/${order.id}`)).status).toBe(404);
    expect((await transition(ops, ws, order.id, 'CONFIRMED', 1)).status).toBe(404);
  });
});

describe('workspace isolation for orders (T-034)', () => {
  it('a member of A cannot read, change, note or reveal B’s orders and customers by id', async () => {
    const t = makeApp();
    const a = await signedInUser(t, 'iso-a');
    const wsA = await a.createWorkspace('A (fictional)');
    const b = await signedInUser(t, 'iso-b');
    const wsB = await b.createWorkspace('B (fictional)');
    const orderB = await createOrder(b, wsB);
    const results = [
      (await a.get(`${base(wsA)}/orders/${orderB.id}`)).status,
      (await a.get(`${base(wsA)}/orders/${orderB.id}/timeline`)).status,
      (await transition(a, wsA, orderB.id, 'CONFIRMED', 1)).status,
      (
        await a.patch(`${base(wsA)}/orders/${orderB.id}`, {
          discountMinor: '0',
          expectedVersion: 1,
        })
      ).status,
      (
        await a.post(
          `${base(wsA)}/orders/${orderB.id}/notes`,
          { body: 'x' },
          { 'Idempotency-Key': randomUUID() },
        )
      ).status,
      (await a.post(`${base(wsA)}/customers/${orderB.customer.id}/reveal`)).status,
      (await a.get(`${base(wsB)}/orders`)).status,
    ];
    expect(results).toEqual([404, 404, 404, 404, 404, 404, 404]);
    const list = await a.get(`${base(wsA)}/orders?q=${encodeURIComponent('Fictional')}`);
    expect(list.body.data).toEqual([]);
    const row = await testDb().order.findUniqueOrThrow({ where: { id: orderB.id } });
    expect(row.status).toBe('DRAFT');
  });
});

describe('order list (US-013, FR-013)', () => {
  it('filters on the server, searches literally (LIKE wildcards escaped), and pages with a signed, filter-bound cursor', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'list');
    const ws = await owner.createWorkspace();
    const names = [
      'Store 100% Fictional',
      'Store 1000 Fictional',
      'Under_score Fictional',
      'Underxscore Fictional',
    ];
    const ids: string[] = [];
    for (const [i, name] of names.entries()) {
      const order = await createOrder(
        owner,
        ws,
        manualOrderBody({ customer: { name }, placedAt: `2026-11-0${i + 1}T10:00:00Z` }),
      );
      ids.push(order.id);
    }
    await transition(owner, ws, ids[0] as string, 'CONFIRMED', 1);

    const q = async (query: string) => (await owner.get(`${base(ws)}/orders?${query}`)).body;
    expect(
      (await q(`q=${encodeURIComponent('100%')}`)).data.map(
        (o: { customerName: string }) => o.customerName,
      ),
    ).toEqual(['Store 100% Fictional']);
    expect((await q(`q=${encodeURIComponent('Under_score')}`)).data).toHaveLength(1);
    expect((await q('q=%231002')).data.map((o: { orderNumber: number }) => o.orderNumber)).toEqual([
      1002,
    ]);
    expect((await q('status=CONFIRMED')).data).toHaveLength(1);
    expect((await q('status=DRAFT&includeCount=true')).page.totalCount).toBe(3);

    const first = await q('limit=2&includeCount=true');
    expect(first.data.map((o: { id: string }) => o.id)).toEqual([ids[3], ids[2]]);
    expect(first.page).toMatchObject({ hasMore: true, limit: 2, totalCount: 4 });
    const second = await q(`limit=2&cursor=${encodeURIComponent(first.page.nextCursor)}`);
    expect(second.data.map((o: { id: string }) => o.id)).toEqual([ids[1], ids[0]]);
    expect(second.page).toMatchObject({ hasMore: false, nextCursor: null });

    const mismatch = await owner.get(
      `${base(ws)}/orders?limit=2&status=DRAFT&cursor=${encodeURIComponent(first.page.nextCursor)}`,
    );
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.code).toBe('CURSOR_FILTER_MISMATCH');
    const tampered = first.page.nextCursor.replace(/^./, (c: string) => (c === 'A' ? 'B' : 'A'));
    expect(
      (await owner.get(`${base(ws)}/orders?limit=2&cursor=${encodeURIComponent(tampered)}`)).status,
    ).toBe(400);
    // Unknown or malformed filters are rejected, never silently ignored (M3 filters: orders-m3).
    expect((await owner.get(`${base(ws)}/orders?hasOpenException=maybe`)).status).toBe(422);
    expect((await owner.get(`${base(ws)}/orders?carrierAccountId=nope`)).status).toBe(422);
    expect((await owner.get(`${base(ws)}/orders?carrier=x`)).status).toBe(422);
    expect((await owner.get(`${base(ws)}/orders?sort=customerName`)).status).toBe(422);
  });

  it('never logs customer names, phones or addresses', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'logs');
    const ws = await owner.createWorkspace();
    const order = await createOrder(
      owner,
      ws,
      manualOrderBody({ customer: { name: 'Unique Logname Fictional', phone: '01009876543' } }),
    );
    await owner.get(`${base(ws)}/orders?q=Unique`);
    await owner.post(`${base(ws)}/customers/${order.customer.id}/reveal`);
    await owner.post(
      `${base(ws)}/orders`,
      manualOrderBody({ customer: { name: 'Unique Logname Fictional', phone: 'bad\u0000' } }),
      { 'Idempotency-Key': randomUUID() },
    );
    const logs = t.logs.join('\n');
    expect(logs).not.toContain('Logname');
    expect(logs).not.toContain('9876543');
  });
});

describe('order timeline pages (FR-014, DR-035b)', () => {
  type Entry = { id: string; kind: string };
  type Page = { data: Entry[]; page: { nextCursor: string | null; hasMore: boolean } };

  it('pages by exact time then id: entries in the same millisecond are neither skipped nor repeated', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'timeline-pages');
    const ws = await owner.createWorkspace();
    const order = await createOrder(owner, ws);
    // 120 notes inside one millisecond: 3 distinct microsecond values, 40 exact ties each.
    await withAppRole(async (client) => {
      await client.query(
        `INSERT INTO notes (id, workspace_id, target_type, target_id, body, author_user_id, created_at)
         SELECT gen_random_uuid(), $1, 'ORDER', $2, 'fictional note ' || g, $3,
                timestamptz '2026-11-09 08:00:00.123000+00' + (g % 3) * interval '1 microsecond'
           FROM generate_series(1, 120) AS g`,
        [ws, order.id, owner.userId],
      );
    });
    const expected = await withAppRole(async (client) => {
      const res = await client.query<{ id: string }>(
        `SELECT id FROM (
           SELECT id, occurred_at AS ts FROM order_status_history WHERE order_id = $1
           UNION ALL SELECT id, received_at FROM order_revisions WHERE order_id = $1
           UNION ALL SELECT id, created_at FROM notes WHERE target_id = $1
         ) t ORDER BY ts DESC, id DESC`,
        [order.id],
      );
      return res.rows.map((row) => row.id);
    });
    expect(expected).toHaveLength(121);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const q: string = cursor ? `limit=7&cursor=${encodeURIComponent(cursor)}` : 'limit=7';
      const res = await owner.get(`${base(ws)}/orders/${order.id}/timeline?${q}`);
      expect(res.status).toBe(200);
      const body = res.body as Page;
      expect(body.data.length).toBeLessThanOrEqual(7);
      seen.push(...body.data.map((e) => e.id));
      cursor = body.page.nextCursor;
      expect(body.page.hasMore).toBe(cursor !== null);
      pages += 1;
    } while (cursor && pages < 50);
    expect(pages).toBe(18);
    expect(seen).toEqual(expected);
  });

  it('rejects a tampered cursor, a list cursor, another order cursor and an oversized page', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'timeline-cursor');
    const ws = await owner.createWorkspace();
    const a = await createOrder(owner, ws);
    const b = await createOrder(owner, ws);
    for (let i = 0; i < 3; i += 1) {
      await owner.post(
        `${base(ws)}/orders/${a.id}/notes`,
        { body: `note ${i}` },
        { 'Idempotency-Key': randomUUID() },
      );
    }
    const first = await owner.get(`${base(ws)}/orders/${a.id}/timeline?limit=2`);
    const cursor = (first.body as Page).page.nextCursor ?? '';
    expect(cursor).not.toBe('');

    const foreign = await owner.get(
      `${base(ws)}/orders/${b.id}/timeline?limit=2&cursor=${encodeURIComponent(cursor)}`,
    );
    expect(foreign.status).toBe(400);
    expect(foreign.body.code).toBe('CURSOR_FILTER_MISMATCH');

    const [body, sig] = cursor.split('.');
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(body ?? '', 'base64url').toString()), o: b.id }),
    ).toString('base64url');
    for (const bad of [`${forged}.${sig}`, `${body}.x${sig}`, 'not-a-cursor']) {
      const res = await owner.get(
        `${base(ws)}/orders/${b.id}/timeline?cursor=${encodeURIComponent(bad)}`,
      );
      expect(res.status, bad).toBe(400);
      expect(res.body.code, bad).toBe('MALFORMED_REQUEST');
    }

    // A signed orders-list cursor is not a timeline cursor (separate signing domains).
    await createOrder(owner, ws);
    const list = await owner.get(`${base(ws)}/orders?limit=1`);
    const listCursor = list.body.page.nextCursor as string;
    expect(listCursor).toBeTruthy();
    const crossed = await owner.get(
      `${base(ws)}/orders/${a.id}/timeline?cursor=${encodeURIComponent(listCursor)}`,
    );
    expect(crossed.status).toBe(400);

    expect((await owner.get(`${base(ws)}/orders/${a.id}/timeline?limit=101`)).status).toBe(422);
  });
});
