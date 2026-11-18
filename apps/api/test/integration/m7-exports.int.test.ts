import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { parseCsv } from '../../src/infra/csv.js';
import { TEMPLATE_MAPPING, manualOrderBody, smallCsv } from '../fixtures/orders.js';
import {
  ORIGIN,
  makeApp,
  signedInUser,
  testDb,
  workspaceWithRoles,
  type Client,
} from './harness.js';
import { addShipment, applyEvent, base, createCarrier, key, orderIn } from './m3-harness.js';

/**
 * M7 slice 7 (D-6, FR-052, T-063): synchronous CSV exports of orders, exceptions and returns.
 * Fictional data only. The role matrix (FINANCE, SUPPORT_AGENT, VIEWER refused) is in access.int.
 */

function rowsOf(text: string): string[][] {
  expect(text.charCodeAt(0)).toBe(0xfeff);
  expect(text).toContain('\r\n');
  const parsed = parseCsv(text.slice(1), ',', {
    maxRecords: 10_000,
    maxColumns: 50,
    maxCellChars: 2_000,
  });
  expect(parsed.fileErrors).toEqual([]);
  return parsed.records.map((record) => record.cells);
}

/** Rows as objects keyed by the header, so a test does not depend on column positions. */
function table(text: string): { header: string[]; rows: Record<string, string>[] } {
  const [header = [], ...data] = rowsOf(text);
  return {
    header,
    rows: data.map((cells) => Object.fromEntries(header.map((name, i) => [name, cells[i] ?? '']))),
  };
}

async function createOrder(client: Client, ws: string, overrides: Record<string, unknown> = {}) {
  const res = await client.post(`${base(ws)}/orders`, manualOrderBody(overrides), key());
  if (res.status !== 201) throw new Error(`order failed ${res.status} ${res.text}`);
  return res.body.data as { id: string; orderNumber: number; customer: { id: string } };
}

async function exportsAudited(workspaceId: string) {
  return testDb().auditEvent.findMany({
    where: { workspaceId, action: 'export.created' },
    orderBy: { occurredAt: 'asc' },
  });
}

const MASKED_HEADER = [
  'order_number',
  'source',
  'external_id',
  'status',
  'payment_method',
  'placed_at_utc',
  'updated_at_utc',
  'customer_name',
  'phone_masked',
  'city',
  'governorate',
  'items',
  'currency',
  'order_total',
  'cod_amount_due',
  'open_exception',
];

describe('orders export (FR-052, D-6)', () => {
  it('masks contact details by default, neutralizes formulas, keeps the filters and is audited', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const plain = await createOrder(owner, ws);
    const formula = await createOrder(owner, ws, {
      customer: {
        name: '=HYPERLINK("http://example.test","Fictional")',
        phone: '01001234568',
        address: { line1: '3 Sample Lane', city: 'Giza', governorate: 'Giza' },
      },
    });

    const res = await members.OPERATIONS_MANAGER.get(`${base(ws)}/orders/export`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv; charset=utf-8/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="?orders-\d{4}-\d{2}-\d{2}\.csv"?$/,
    );
    const { header, rows } = table(res.text);
    expect(header).toEqual(MASKED_HEADER);
    expect(rows).toHaveLength(2);
    const byNumber = new Map(rows.map((row) => [Number(row.order_number), row]));
    expect(byNumber.get(plain.orderNumber)).toMatchObject({
      source: 'MANUAL',
      status: 'DRAFT',
      payment_method: 'COD',
      placed_at_utc: '2026-11-01T08:00:00Z',
      customer_name: 'Fictional Customer',
      phone_masked: "'+20 1•• ••• •567",
      city: 'Nasr City',
      governorate: 'Cairo',
      items: '2',
      currency: 'EGP',
      order_total: '1000.00',
      cod_amount_due: '1000.00',
      open_exception: 'no',
    });
    // T-063: the cell starts with an apostrophe, so a spreadsheet shows text instead of a link.
    expect(byNumber.get(formula.orderNumber)?.customer_name).toBe(
      `'=HYPERLINK("http://example.test","Fictional")`,
    );
    expect(res.text).not.toContain('12 Example Street');
    expect(res.text).not.toContain('1001234567');

    // Same filters as the list: one order by number.
    const one = await members.OPERATIONS_MANAGER.get(
      `${base(ws)}/orders/export?q=${encodeURIComponent(`#${plain.orderNumber}`)}`,
    );
    expect(one.status).toBe(200);
    expect(table(one.text).rows.map((row) => Number(row.order_number))).toEqual([
      plain.orderNumber,
    ]);

    const audits = await exportsAudited(ws);
    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({
      actorUserId: members.OPERATIONS_MANAGER.userId,
      category: 'security',
      targetType: 'export',
      targetId: 'orders',
    });
    expect(audits[0]?.summaryJson).toEqual({
      kind: 'ORDERS',
      rows: 2,
      includeContact: false,
      filters: '',
    });
    // Filter names only: the search text itself (a name or number) never reaches the audit log.
    expect(audits[1]?.summaryJson).toEqual({
      kind: 'ORDERS',
      rows: 1,
      includeContact: false,
      filters: 'q',
    });
  });

  it('adds the full phone and the order’s street line only on opt-in, never for an anonymized customer', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner } = await workspaceWithRoles(t);
    const kept = await createOrder(owner, ws);
    const gone = await createOrder(owner, ws, {
      customer: {
        name: 'Fictional Leaver',
        phone: '01009876543',
        address: { line1: '9 Placeholder Road', city: 'Giza', governorate: 'Giza' },
      },
    });
    const anonymize = await owner.post(
      `${base(ws)}/customers/${gone.customer.id}/anonymize`,
      { confirm: 'ANONYMIZE' },
      key(),
    );
    expect(anonymize.status).toBe(200);

    const res = await owner.get(`${base(ws)}/orders/export?includeContact=true`);
    expect(res.status).toBe(200);
    const { header, rows } = table(res.text);
    expect(header).toEqual([
      ...MASKED_HEADER.slice(0, 8),
      'phone',
      'address_line1',
      ...MASKED_HEADER.slice(9),
    ]);
    const byNumber = new Map(rows.map((row) => [Number(row.order_number), row]));
    expect(byNumber.get(kept.orderNumber)).toMatchObject({
      // T-063: a cell starting with `+` gets a leading apostrophe; spreadsheets show it as text.
      phone: "'+201001234567",
      address_line1: '12 Example Street, Apt 4',
      city: 'Nasr City',
      governorate: 'Cairo',
    });
    expect(byNumber.get(gone.orderNumber)).toMatchObject({
      phone: '',
      address_line1: '',
      city: '',
      governorate: '',
    });
    expect(res.text).not.toContain('9876543');
    expect(res.text).not.toContain('Placeholder Road');

    const audits = await exportsAudited(ws);
    expect(audits.at(-1)?.summaryJson).toEqual({
      kind: 'ORDERS',
      rows: 2,
      includeContact: true,
      filters: '',
    });

    // Strict query: paging fields and unknown values are refused, not ignored.
    for (const query of ['includeContact=yes', 'limit=5', 'cursor=abc', 'includeCount=true']) {
      const bad = await owner.get(`${base(ws)}/orders/export?${query}`);
      expect(bad.status, query).toBe(422);
    }
    expect(await exportsAudited(ws)).toHaveLength(1);
  });

  it('never includes another workspace’s orders', async () => {
    const t = makeApp();
    const a = await signedInUser(t, 'export-a');
    const wsA = await a.createWorkspace('Fictional Store A');
    const b = await signedInUser(t, 'export-b');
    const wsB = await b.createWorkspace('Fictional Store B');
    await createOrder(a, wsA);
    await createOrder(b, wsB, {
      customer: { name: 'Workspace B Fictional', phone: '01005550000' },
    });
    const res = await a.get(`${base(wsA)}/orders/export?includeContact=true`);
    expect(res.status).toBe(200);
    expect(table(res.text).rows).toHaveLength(1);
    expect(res.text).not.toContain('Workspace B Fictional');
    // A member of A asking for B's export: not a member there.
    const cross = await a.get(`${base(wsB)}/orders/export`);
    expect([403, 404]).toContain(cross.status);
  });

  it('exports 5,000 rows, refuses 5,001 before writing a file, and a narrower filter works again', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'export-cap');
    const ws = await owner.createWorkspace();
    const up = await owner.agent
      .post(`/api/v1/workspaces/${ws}/imports?fileName=cap.csv`)
      .set({
        Origin: ORIGIN,
        'X-OB-CSRF': owner.csrf,
        'Idempotency-Key': randomUUID(),
        'Content-Type': 'text/csv',
      })
      .send(Buffer.from(smallCsv('CAP', 5_000)));
    expect(up.status).toBe(201);
    const preview = await owner.post(`${base(ws)}/imports/${up.body.data.id}/preview`, {
      encoding: 'utf-8',
      delimiter: ',',
      dateFormat: 'ISO',
      mapping: TEMPLATE_MAPPING,
      expectedVersion: 1,
    });
    expect(preview.body.data.counts.valid).toBe(5_000);
    const commit = await owner.post(
      `${base(ws)}/imports/${up.body.data.id}/commit`,
      { mode: 'ALL_OR_NOTHING', previewRevision: 1, expectedVersion: preview.body.data.version },
      key(),
    );
    expect(commit.status).toBe(200);

    const started = performance.now();
    const full = await owner.get(`${base(ws)}/orders/export`);
    const ms = Math.round(performance.now() - started);
    expect(full.status).toBe(200);
    expect(table(full.text).rows).toHaveLength(5_000);
    console.info(`[export] 5,000 orders: ${ms} ms, ${Buffer.byteLength(full.text)} bytes`);

    const manual = await createOrder(owner, ws);
    const over = await owner.get(`${base(ws)}/orders/export`);
    expect(over.status).toBe(422);
    expect(over.body).toMatchObject({ code: 'EXPORT_TOO_LARGE', limit: 5_000 });
    expect(over.headers['content-disposition']).toBeUndefined();

    const narrow = await owner.get(`${base(ws)}/orders/export?status=DRAFT`);
    expect(narrow.status).toBe(200);
    expect(table(narrow.text).rows.map((row) => Number(row.order_number))).toEqual([
      manual.orderNumber,
    ]);
    // Refused exports write no audit row: 5,000, then the narrowed one.
    expect((await exportsAudited(ws)).map((row) => row.summaryJson)).toEqual([
      { kind: 'ORDERS', rows: 5_000, includeContact: false, filters: '' },
      { kind: 'ORDERS', rows: 1, includeContact: false, filters: 'status' },
    ]);
  }, 240_000);

  it('slows down repeated exports per user (429)', async () => {
    const t = makeApp({ RATE_LIMIT_EXPORT_PER_15_MIN: '2' });
    const owner = await signedInUser(t, 'export-limit');
    const ws = await owner.createWorkspace();
    expect((await owner.get(`${base(ws)}/orders/export`)).status).toBe(200);
    expect((await owner.get(`${base(ws)}/returns/export`)).status).toBe(200);
    const third = await owner.get(`${base(ws)}/exceptions/export`);
    expect(third.status).toBe(429);
    expect(third.body.code).toBe('RATE_LIMITED');
  });
});

describe('exceptions and returns exports (FR-052, D-6)', () => {
  it('exports the Action Center list with formula-safe titles and no contact columns', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const order = await orderIn(owner, ws);
    const created = await owner.post(
      `${base(ws)}/exceptions`,
      {
        title: '@SUM(1+1) fictional box dented',
        category: 'LOGISTICS',
        severity: 'S2',
        orderId: order.id,
      },
      key(),
    );
    expect(created.status).toBe(201);

    const res = await members.OPERATIONS_MANAGER.get(`${base(ws)}/exceptions/export?view=all`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/filename="?exceptions-/);
    const { header, rows } = table(res.text);
    expect(header).not.toContain('phone');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      exception_number: String(created.body.data.exceptionNumber),
      type: 'MANUAL',
      category: 'LOGISTICS',
      severity: 'S2',
      status: 'OPEN',
      title: "'@SUM(1+1) fictional box dented",
      order_number: String(created.body.data.order.orderNumber),
    });
    expect(res.text).not.toContain('1001234567');

    const contact = await owner.get(`${base(ws)}/exceptions/export?includeContact=true`);
    expect(contact.status).toBe(422);
    expect((await exportsAudited(ws)).map((row) => row.summaryJson)).toEqual([
      { kind: 'EXCEPTIONS', rows: 1, includeContact: false, filters: 'view' },
    ]);
  });

  it('exports the Return Center list', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const carrier = await createCarrier(owner, ws);
    const order = await orderIn(owner, ws);
    const shipment = await addShipment(owner, ws, order.id, carrier);
    const day = 24 * 60 * 60 * 1000;
    const ago = (days: number) => new Date(Date.now() - days * day).toISOString();
    await applyEvent(ws, shipment.id, 'PICKED_UP', ago(3));
    await applyEvent(ws, shipment.id, 'OUT_FOR_DELIVERY', ago(2));
    await applyEvent(ws, shipment.id, 'DELIVERED', ago(1));
    const detail = await owner.get(`${base(ws)}/orders/${order.id}`);
    const mug = (detail.body.data.items as { id: string; sku: string | null }[]).find(
      (item) => item.sku === 'MUG-1',
    );
    const ret = await owner.post(
      `${base(ws)}/orders/${order.id}/returns`,
      { items: [{ orderItemId: mug?.id, quantity: 1, reasonCode: 'CHANGED_MIND' }] },
      key(),
    );
    expect(ret.status).toBe(201);

    const res = await members.OPERATIONS_MANAGER.get(`${base(ws)}/returns/export`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/filename="?returns-/);
    const { header, rows } = table(res.text);
    expect(header).toEqual([
      'return_number',
      'order_number',
      'status',
      'customer_name',
      'items',
      'outside_window',
      'delivery_basis',
      'created_at_utc',
      'updated_at_utc',
    ]);
    expect(rows).toEqual([
      expect.objectContaining({
        return_number: String(ret.body.data.returnNumber),
        order_number: String(detail.body.data.orderNumber),
        customer_name: 'Fictional Customer',
        items: '1',
        outside_window: 'no',
        delivery_basis: 'DELIVERED_SHIPMENT',
      }),
    ]);
    const statusFiltered = await owner.get(`${base(ws)}/returns/export?status=CLOSED`);
    expect(table(statusFiltered.text).rows).toEqual([]);
    // The tab is honoured: the new request sits in "needs review", not in "closed".
    const closedTab = await owner.get(`${base(ws)}/returns/export?view=closed`);
    expect(table(closedTab.text).rows).toEqual([]);
    const reviewTab = await owner.get(`${base(ws)}/returns/export?view=needs_review`);
    expect(table(reviewTab.text).rows.map((row) => row.return_number)).toEqual([
      String(ret.body.data.returnNumber),
    ]);
    expect((await exportsAudited(ws)).map((row) => row.summaryJson)).toEqual([
      { kind: 'RETURNS', rows: 1, includeContact: false, filters: 'view' },
      { kind: 'RETURNS', rows: 0, includeContact: false, filters: 'status,view' },
      { kind: 'RETURNS', rows: 0, includeContact: false, filters: 'view' },
      { kind: 'RETURNS', rows: 1, includeContact: false, filters: 'view' },
    ]);
  });
});
