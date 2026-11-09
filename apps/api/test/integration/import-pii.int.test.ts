import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ORDER_IMPORT_TEMPLATE_HEADERS,
  PERMISSION_MATRIX,
  type Grant,
  type Role,
} from '@orderbridge/contracts';
import { TEMPLATE_MAPPING } from '../fixtures/orders.js';
import {
  ORIGIN,
  makeApp,
  signedInUser,
  testDb,
  workspaceWithRoles,
  type Client,
} from './harness.js';

/**
 * SR-1 / R-028 (owner decision 2026-11-09): uploaded rows hold full customer contact details.
 * The review list shows mapped columns only, with the phone and street line masked (FR-016,
 * SEC-009, SEC-029). The error report keeps the original cells, so it is treated as a contact
 * reveal: reveal permission, per-user reveal limit, audit without values (SEC-021), no-store.
 * Fictional data only.
 */

const base = (ws: string) => `/api/v1/workspaces/${ws}/imports`;
const PHONE = '01007654321';
const STREET = '77 Fictional Lane, Flat 9';
const EMAIL = 'buyer-sr1@example.test';
const H = ORDER_IMPORT_TEMPLATE_HEADERS;

/** Two rows: one valid, one refused (unsupported currency) whose name looks like a formula. */
function piiCsv(prefix: string): string {
  const header = [...Object.values(H), 'customer_email'];
  const row = (id: string, name: string, currency: string) =>
    [
      id,
      '2026-11-01 09:30',
      name,
      PHONE,
      `"${STREET}"`,
      'Giza',
      'Giza',
      'COD',
      currency,
      'SKU-1',
      'Fictional item',
      '1',
      '250.00',
      '30.00',
      '0',
      '280.00',
      '0',
      EMAIL,
    ].join(',');
  return [
    header.join(','),
    row(`${prefix}-OK`, 'Fictional Buyer', 'EGP'),
    row(`${prefix}-BAD`, '=1+1 Fictional', 'USD'),
  ].join('\n');
}

async function previewed(client: Client, ws: string, prefix: string) {
  const up = await client.agent
    .post(`${base(ws)}?fileName=pii.csv`)
    .set({
      Origin: ORIGIN,
      'X-OB-CSRF': client.csrf,
      'Idempotency-Key': randomUUID(),
      'Content-Type': 'text/csv',
    })
    .send(Buffer.from(piiCsv(prefix), 'utf8'));
  if (up.status !== 201) throw new Error(`upload ${up.status} ${up.text}`);
  const preview = await client.post(`${base(ws)}/${up.body.data.id}/preview`, {
    encoding: up.body.data.detectedEncoding,
    delimiter: ',',
    dateFormat: 'ISO',
    mapping: TEMPLATE_MAPPING,
    expectedVersion: up.body.data.version,
  });
  if (preview.status !== 200) throw new Error(`preview ${preview.status} ${preview.text}`);
  return preview.body.data as { id: string };
}

const downloads = (ws: string) =>
  testDb().auditEvent.findMany({
    where: { workspaceId: ws, action: 'import.error_report.downloaded' },
  });

describe('import review never shows full contact details (SR-1, FR-016)', () => {
  it('rows: mapped columns only, phone masked, street hidden, unmapped columns dropped, not cached', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const batch = await previewed(owner, ws, 'SR1A');

    for (const client of [owner, members.OPERATIONS_MANAGER]) {
      const res = await client.get(`${base(ws)}/${batch.id}/rows?filter=ALL`);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const body = JSON.stringify(res.body);
      expect(body).not.toContain('7654321');
      expect(body).not.toContain('Fictional Lane');
      expect(body).not.toContain(EMAIL);
      const ok = res.body.data.find((r: { externalId: string }) => r.externalId === 'SR1A-OK');
      expect(ok.values[H.customerPhone]).toBe('+20 1•• ••• •321');
      expect(ok.values[H.addressLine]).toBe('•••');
      expect(ok.values).not.toHaveProperty('customer_email');
      // Non-contact columns stay readable for fixing rows.
      expect(ok.values[H.externalId]).toBe('SR1A-OK');
      expect(ok.values[H.city]).toBe('Giza');
      expect(ok.values[H.currency]).toBe('EGP');
      // Reasons still explain each refused row.
      const bad = res.body.data.find((r: { externalId: string }) => r.externalId === 'SR1A-BAD');
      expect(bad.errors.map((e: { field: string }) => e.field)).toContain('currency');
    }
    // The batch itself (3 sample rows for mapping) is never stored by the browser either.
    const batchRes = await owner.get(`${base(ws)}/${batch.id}`);
    expect(batchRes.headers['cache-control']).toBe('no-store');
    // Reading the masked list is not a reveal.
    expect(await downloads(ws)).toHaveLength(0);
  });
});

describe('import error report is an audited contact reveal (SR-1)', () => {
  it('OWNER and OPERATIONS_MANAGER get the original cells, formula-safe; each download is audited without values', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const batch = await previewed(owner, ws, 'SR1B');

    for (const client of [owner, members.OPERATIONS_MANAGER]) {
      const res = await client.get(`${base(ws)}/${batch.id}/error-report`);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.text).toContain(PHONE);
      expect(res.text).toContain(STREET);
      expect(res.text).toContain("'=1+1 Fictional");
      expect(res.text).not.toMatch(/(^|,)=1\+1/m);
      expect(res.text).not.toContain('SR1B-OK');
    }
    const audit = await downloads(ws);
    expect(audit).toHaveLength(2);
    expect(new Set(audit.map((a) => a.actorUserId))).toEqual(
      new Set([owner.userId, members.OPERATIONS_MANAGER.userId]),
    );
    for (const event of audit) {
      expect(event).toMatchObject({ targetType: 'import_batch', targetId: batch.id });
      expect(event.summaryJson).toMatchObject({ rows: 1 });
      const stored = JSON.stringify(event);
      expect(stored).not.toContain('7654321');
      expect(stored).not.toContain('Fictional Lane');
    }
    // The audit log shows it as a security event.
    const log = await owner.get(
      `/api/v1/workspaces/${ws}/audit-events?action=import.error_report.downloaded`,
    );
    expect(log.status).toBe(200);
    expect(log.body.data[0]).toMatchObject({ category: 'security' });
  });

  it('other roles and other workspaces get nothing, and refusals are not audited', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const batch = await previewed(owner, ws, 'SR1C');
    for (const role of ['SUPPORT_AGENT', 'FINANCE', 'VIEWER'] as const) {
      for (const path of ['rows', 'error-report']) {
        const res = await members[role].get(`${base(ws)}/${batch.id}/${path}`);
        expect(res.status, `${role} ${path}`).toBe(403);
        expect(res.text).not.toContain('7654321');
      }
    }
    const outsider = await signedInUser(t, 'sr1-outsider');
    const otherWs = await outsider.createWorkspace();
    for (const path of ['rows', 'error-report']) {
      expect((await outsider.get(`${base(ws)}/${batch.id}/${path}`)).status).toBe(404);
      expect((await outsider.get(`${base(otherWs)}/${batch.id}/${path}`)).status).toBe(404);
    }
    expect(await downloads(ws)).toHaveLength(0);
    expect(await downloads(otherWs)).toHaveLength(0);
  });

  it('needs the reveal permission too: a role with import but without reveal could not download it', async () => {
    // Guards against a future matrix change granting order.import without customer.pii.reveal.
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const batch = await previewed(owner, ws, 'SR1D');
    const row = PERMISSION_MATRIX['customer.pii.reveal'] as Record<Role, Grant>;
    const before = row.OPERATIONS_MANAGER;
    row.OPERATIONS_MANAGER = 'N';
    try {
      const ops = members.OPERATIONS_MANAGER;
      const report = await ops.get(`${base(ws)}/${batch.id}/error-report`);
      expect(report.status).toBe(403);
      expect(report.text).not.toContain('7654321');
      // The masked review list is still available for the import itself.
      expect((await ops.get(`${base(ws)}/${batch.id}/rows`)).status).toBe(200);
    } finally {
      row.OPERATIONS_MANAGER = before;
    }
    expect(await downloads(ws)).toHaveLength(0);
  });

  it('shares the per-user reveal limit with contact reveals; a refused download is neither sent nor audited', async () => {
    const t = makeApp({ RATE_LIMIT_REVEAL_PER_15_MIN: '2' });
    const owner = await signedInUser(t, 'sr1-limit');
    const ws = await owner.createWorkspace();
    const batch = await previewed(owner, ws, 'SR1E');
    const get = () => owner.get(`${base(ws)}/${batch.id}/error-report`);
    expect((await get()).status).toBe(200);
    expect((await get()).status).toBe(200);
    const limited = await get();
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('RATE_LIMITED');
    expect(limited.text).not.toContain('7654321');
    expect(await downloads(ws)).toHaveLength(2);
  });

  it('never logs the contact details it reads or sends', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'sr1-logs');
    const ws = await owner.createWorkspace();
    const batch = await previewed(owner, ws, 'SR1F');
    await owner.get(`${base(ws)}/${batch.id}/rows?filter=ALL`);
    await owner.get(`${base(ws)}/${batch.id}/error-report`);
    const logs = t.logs.join('\n');
    expect(logs).not.toContain('7654321');
    expect(logs).not.toContain('Fictional Lane');
    expect(logs).not.toContain(EMAIL);
  });
});
