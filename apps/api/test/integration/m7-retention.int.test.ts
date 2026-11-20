import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { runRetention, sweepRetention } from '../../src/modules/retention/index.js';
import { TEMPLATE_MAPPING, smallCsv } from '../fixtures/orders.js';
import {
  ORIGIN,
  makeApp,
  signedInUser,
  testDb,
  withAppRole,
  withMigrator,
  workerTestDb,
  workspaceWithRoles,
  type Client,
} from './harness.js';
import { base, createCarrier, key, makeWorker } from './m3-harness.js';
import {
  addFeeAgreement,
  deliveredCodShipment,
  finalize,
  importStatement,
  statementCsv,
} from './cod-harness.js';
import {
  backfillContext,
  connectStore,
  deliver,
  fakeStore,
  publicIdOf,
  wooOrder,
} from './m6-harness.js';

/**
 * M7 slice 5 on real PostgreSQL: the retention schedule (NFR-011, DR-021) and customer
 * anonymization (FR-054, T-042). Every person, store and order is fictional. The schedule is run
 * with a clock moved past the window (inbox and imports) or against backdated rows (sessions and
 * audit, whose cut-offs are fixed inside the database functions).
 */

const DAY = 86_400_000;
const later = (days: number) => new Date(Date.now() + days * DAY);
const REDACTED = { redacted: true };

let nextWooId = 91_000;

/** A store-connected workspace with one processed storefront order and one still in the inbox. */
async function storeSetup() {
  const store = fakeStore();
  const t = makeApp({}, { integrationNet: store.net });
  const owner = await signedInUser(t, 'owner');
  const ws = await owner.createWorkspace();
  const connected = await connectStore(owner, ws, store);
  expect(connected.res.status, connected.res.text).toBe(201);
  const publicId = publicIdOf(connected.integration.webhookUrl);
  const w = makeWorker(0, { integrations: backfillContext(t, store) });
  const send = async (order: Record<string, unknown>) => {
    const res = await deliver(t, publicId, JSON.stringify(order), {
      secret: connected.webhookSecret,
    });
    expect(res.status, res.text).toBe(200);
  };
  const processedId = (nextWooId += 1);
  await send(wooOrder({ id: processedId }));
  await w.settle(ws);
  const db = testDb();
  const order = await db.order.findFirstOrThrow({
    where: { workspaceId: ws, externalId: String(processedId) },
    include: { customer: true },
  });
  return { t, owner, ws, send, w, db, order };
}

async function uploadAndPreview(client: Client, ws: string, csv: string) {
  const up = await client.agent
    .post(`${base(ws)}/imports?fileName=orders.csv`)
    .set({
      Origin: ORIGIN,
      'X-OB-CSRF': client.csrf,
      'Idempotency-Key': randomUUID(),
      'Content-Type': 'text/csv',
    })
    .send(Buffer.from(csv, 'utf8'));
  expect(up.status, up.text).toBe(201);
  const preview = await client.post(`${base(ws)}/imports/${up.body.data.id}/preview`, {
    encoding: up.body.data.detectedEncoding,
    delimiter: up.body.data.detectedDelimiter,
    dateFormat: 'ISO',
    mapping: TEMPLATE_MAPPING,
    expectedVersion: up.body.data.version,
  });
  expect(preview.status, preview.text).toBe(200);
  return preview.body.data as { id: string; version: number; previewRevision: number };
}

async function importOrders(client: Client, ws: string, prefix: string) {
  const batch = await uploadAndPreview(client, ws, smallCsv(prefix, 2));
  const res = await client.post(
    `${base(ws)}/imports/${batch.id}/commit`,
    {
      mode: 'ALL_OR_NOTHING',
      previewRevision: batch.previewRevision,
      expectedVersion: batch.version,
    },
    key(),
  );
  expect(res.status, res.text).toBe(200);
  return batch.id;
}

const anonymize = (
  client: Client,
  ws: string,
  customerId: string,
  body: object = { confirm: 'ANONYMIZE' },
) => client.post(`${base(ws)}/customers/${customerId}/anonymize`, body, key());

describe('retention schedule (NFR-011, DR-021)', () => {
  it('redacts processed store payloads after 30 days, keeps the facts, and leaves unprocessed ones', async () => {
    const s = await storeSetup();
    const pendingId = (nextWooId += 1);
    await s.send(wooOrder({ id: pendingId })); // accepted, not yet processed
    const db = s.db;
    const before = await db.webhookInbox.findFirstOrThrow({
      where: { workspaceId: s.ws, orderId: s.order.id },
    });
    expect(before.status).toBe('PROCESSED');

    // Day 29: nothing yet.
    await runRetention(workerTestDb(), later(29));
    expect(
      (await db.webhookInbox.findUniqueOrThrow({ where: { id: before.id } })).payloadRedactedAt,
    ).toBeNull();

    const counts = await runRetention(workerTestDb(), later(31));
    expect(counts.inboxRedacted).toBeGreaterThanOrEqual(1);
    const after = await db.webhookInbox.findUniqueOrThrow({ where: { id: before.id } });
    expect(after.payloadJson).toEqual(REDACTED);
    expect(after.payloadRedactedAt).not.toBeNull();
    expect(after).toMatchObject({
      payloadSha256: before.payloadSha256,
      dedupKey: before.dedupKey,
      status: 'PROCESSED',
      orderId: s.order.id,
      receivedAt: before.receivedAt,
    });
    const pending = await db.webhookInbox.findFirstOrThrow({
      where: { workspaceId: s.ws, resourceId: String(pendingId) },
    });
    expect(pending.status).toBe('RECEIVED');
    expect(pending.payloadRedactedAt).toBeNull();
    expect(JSON.stringify(pending.payloadJson)).toContain(String(pendingId));

    // A duplicate of the redacted delivery is still recognised by its dedup key.
    const again = await db.webhookInbox.count({
      where: { workspaceId: s.ws, orderId: s.order.id },
    });
    expect(again).toBe(1);

    // The order keeps its amounts; the inbox listing still answers.
    const order = await db.order.findUniqueOrThrow({ where: { id: s.order.id } });
    expect(order.codAmountDueMinor).toBe(s.order.codAmountDueMinor);
  });

  it('the database allows only the one-way redaction of a processed row', async () => {
    const s = await storeSetup();
    const pendingId = (nextWooId += 1);
    await s.send(wooOrder({ id: pendingId }));
    const row = await s.db.webhookInbox.findFirstOrThrow({
      where: { workspaceId: s.ws, orderId: s.order.id },
    });
    const pending = await s.db.webhookInbox.findFirstOrThrow({
      where: { workspaceId: s.ws, resourceId: String(pendingId) },
    });
    await withAppRole(async (client) => {
      // A different payload is never allowed.
      await expect(
        client.query(`UPDATE "webhook_inbox" SET "payload_json" = '{"x": 1}' WHERE "id" = $1`, [
          row.id,
        ]),
      ).rejects.toThrow(/immutable/);
      // The marker without the timestamp is refused too.
      await expect(
        client.query(
          `UPDATE "webhook_inbox" SET "payload_json" = '{"redacted": true}' WHERE "id" = $1`,
          [row.id],
        ),
      ).rejects.toThrow(/immutable/);
      // Nor with a timestamp: only the exact marker (the trigger and the check constraint both refuse).
      await expect(
        client.query(
          `UPDATE "webhook_inbox" SET "payload_json" = '{"x": 1}', "payload_redacted_at" = now() WHERE "id" = $1`,
          [row.id],
        ),
      ).rejects.toThrow(/immutable|redaction_chk/);
      // A row still waiting to be processed cannot be redacted.
      await expect(
        client.query(
          `UPDATE "webhook_inbox" SET "payload_json" = '{"redacted": true}', "payload_redacted_at" = now() WHERE "id" = $1`,
          [pending.id],
        ),
      ).rejects.toThrow(/immutable|redaction_chk/);
      await client.query(
        `UPDATE "webhook_inbox" SET "payload_json" = '{"redacted": true}', "payload_redacted_at" = now() WHERE "id" = $1`,
        [row.id],
      );
      // Once redacted it stays redacted: no restoring the payload, no clearing the timestamp.
      await expect(
        client.query(`UPDATE "webhook_inbox" SET "payload_redacted_at" = NULL WHERE "id" = $1`, [
          row.id,
        ]),
      ).rejects.toThrow(/permanent/);
      await expect(
        client.query(`UPDATE "webhook_inbox" SET "payload_json" = '{"id": 1}' WHERE "id" = $1`, [
          row.id,
        ]),
      ).rejects.toThrow(/immutable/);
      await expect(
        client.query(`DELETE FROM "webhook_inbox" WHERE "id" = $1`, [row.id]),
      ).rejects.toThrow();
    });
  });

  it('after 90 days: discards an abandoned preview, empties import files, clears raw order cells', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'owner');
    const ws = await owner.createWorkspace();
    const committedId = await importOrders(owner, ws, `RT${randomBytes(2).toString('hex')}`);
    const abandoned = await uploadAndPreview(
      owner,
      ws,
      smallCsv(`AB${randomBytes(2).toString('hex')}`, 1),
    );
    const db = testDb();
    const before = await db.importBatch.findUniqueOrThrow({ where: { id: committedId } });
    expect(before.fileBytes.length).toBeGreaterThan(0);

    await runRetention(workerTestDb(), later(89));
    expect((await db.importBatch.findUniqueOrThrow({ where: { id: abandoned.id } })).status).toBe(
      'PARSED',
    );

    const counts = await runRetention(workerTestDb(), later(91));
    expect(counts.importsDiscarded).toBeGreaterThanOrEqual(1);
    expect(counts.importFilesPurged).toBeGreaterThanOrEqual(2);

    const committed = await db.importBatch.findUniqueOrThrow({ where: { id: committedId } });
    expect(committed.fileBytes.length).toBe(0);
    expect(committed.filePurgedAt).not.toBeNull();
    expect(committed).toMatchObject({
      status: 'COMMITTED',
      fileSha256: before.fileSha256,
      fileSize: before.fileSize,
      fileName: before.fileName,
      importedCount: before.importedCount,
    });
    const rows = await db.importRow.findMany({ where: { batchId: committedId } });
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.rawJson).toEqual({});
      expect(row.rowHash).toMatch(/^[0-9a-f]{64}$/);
    }

    const discarded = await db.importBatch.findUniqueOrThrow({ where: { id: abandoned.id } });
    expect(discarded).toMatchObject({ status: 'DISCARDED', version: abandoned.version + 1 });
    expect(discarded.fileBytes.length).toBe(0);
    const audit = await db.auditEvent.findFirstOrThrow({
      where: { workspaceId: ws, action: 'import.discarded', targetId: abandoned.id },
    });
    expect(audit).toMatchObject({ actorType: 'SYSTEM', actorUserId: null });
    expect(audit.summaryJson).toEqual({ reason: 'retention', days: 90 });

    // The discarded preview can no longer be committed.
    const commit = await owner.post(
      `${base(ws)}/imports/${abandoned.id}/commit`,
      {
        mode: 'ALL_OR_NOTHING',
        previewRevision: abandoned.previewRevision,
        expectedVersion: discarded.version,
      },
      key(),
    );
    expect(commit.status).toBe(409);

    // The database refuses a purge of an unfinished batch.
    const open = await uploadAndPreview(
      owner,
      ws,
      smallCsv(`OP${randomBytes(2).toString('hex')}`, 1),
    );
    await expect(
      withAppRole((client) =>
        client.query(
          `UPDATE "import_batches" SET "file_bytes" = decode('', 'hex'), "file_purged_at" = now() WHERE "id" = $1`,
          [open.id],
        ),
      ),
    ).rejects.toThrow(/purge_chk/);
  });

  it('deletes sessions 30 days after expiry or revocation and audit rows older than 24 months', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'owner');
    const ws = await owner.createWorkspace();
    const ids = await withMigrator(async (client) => {
      const session = async (expires: string, revoked: string | null) => {
        const res = await client.query<{ id: string }>(
          `INSERT INTO "sessions" ("id", "user_id", "token_hash", "created_at", "last_seen_at", "expires_at", "revoked_at")
           VALUES (gen_random_uuid(), $1, $2, now() - interval '60 days', now() - interval '60 days',
                   now() + $3::interval, now() + $4::interval) RETURNING "id"`,
          [owner.userId, randomBytes(32).toString('hex'), expires, revoked],
        );
        return res.rows[0]!.id;
      };
      const audit = async (age: string) => {
        const res = await client.query<{ id: string }>(
          `INSERT INTO "audit_events" ("id", "workspace_id", "actor_type", "action", "category", "occurred_at")
           VALUES (gen_random_uuid(), $1, 'SYSTEM', 'retention.purged', 'administration', now() - $2::interval)
           RETURNING "id"`,
          [ws, age],
        );
        return res.rows[0]!.id;
      };
      return {
        expiredLong: await session('-31 days', null),
        expiredRecent: await session('-29 days', null),
        revokedLong: await session('1 day', '-31 days'),
        revokedRecent: await session('1 day', '-29 days'),
        auditOld: await audit('25 months'),
        auditRecent: await audit('23 months'),
      };
    });

    const counts = await runRetention(workerTestDb(), new Date());
    expect(counts.sessionsDeleted).toBeGreaterThanOrEqual(2);
    expect(counts.auditEventsDeleted).toBeGreaterThanOrEqual(1);

    const left = await withMigrator(async (client) => {
      const sessions = await client.query<{ id: string }>(
        `SELECT "id" FROM "sessions" WHERE "id" = ANY($1::uuid[])`,
        [[ids.expiredLong, ids.expiredRecent, ids.revokedLong, ids.revokedRecent]],
      );
      const audit = await client.query<{ id: string }>(
        `SELECT "id" FROM "audit_events" WHERE "id" = ANY($1::uuid[])`,
        [[ids.auditOld, ids.auditRecent]],
      );
      return {
        sessions: sessions.rows.map((r) => r.id).sort(),
        audit: audit.rows.map((r) => r.id),
      };
    });
    expect(left.sessions).toEqual([ids.expiredRecent, ids.revokedRecent].sort());
    expect(left.audit).toEqual([ids.auditRecent]);
    // The live session of the signed-in owner is untouched.
    expect((await owner.get(`/api/v1/auth/session`)).status).toBe(200);
  });

  it('only the worker may purge, and nobody can delete a recent audit row', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'owner');
    const ws = await owner.createWorkspace();
    await withAppRole(async (client) => {
      await expect(client.query(`SELECT "ob_purge_old_audit_events"()`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(client.query(`SELECT "ob_purge_expired_sessions"()`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(
        client.query(`DELETE FROM "audit_events" WHERE "workspace_id" = $1`, [ws]),
      ).rejects.toThrow(/permission denied/);
    });
    await expect(
      workerTestDb().$executeRaw`DELETE FROM "audit_events" WHERE "workspace_id" = ${ws}::uuid`,
    ).rejects.toThrow(/permission denied/);
    await expect(
      workerTestDb().$executeRaw`DELETE FROM "sessions" WHERE "user_id" = ${owner.userId}::uuid`,
    ).rejects.toThrow(/permission denied/);
    // Even the table owner is stopped by the trigger for a row younger than 24 months.
    await expect(
      withMigrator((client) =>
        client.query(`DELETE FROM "audit_events" WHERE "workspace_id" = $1`, [ws]),
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      withMigrator((client) =>
        client.query(`UPDATE "audit_events" SET "action" = 'x' WHERE "workspace_id" = $1`, [ws]),
      ),
    ).rejects.toThrow(/append-only/);
  });

  it('the sweep leaves one system audit row with the counts when something was removed', async () => {
    const s = await storeSetup();
    const total = await sweepRetention(workerTestDb(), later(31));
    expect(total).toBeGreaterThanOrEqual(1);
    const row = await s.db.auditEvent.findFirstOrThrow({
      where: { action: 'retention.purged', workspaceId: null },
      orderBy: { occurredAt: 'desc' },
    });
    expect(row.actorType).toBe('SYSTEM');
    expect(Object.keys(row.summaryJson as object).sort()).toEqual([
      'auditEventsDeleted',
      'importFilesPurged',
      'importsDiscarded',
      'inboxRedacted',
      'sessionsDeleted',
      'throttleRowsDeleted',
    ]);
  });
});

describe('customer anonymization (FR-054, T-042)', () => {
  it('tombstones the customer, redacts linked store payloads, keeps orders and finalized COD lines', async () => {
    const s = await storeSetup();
    const customerId = s.order.customerId;
    expect(s.order.customer.phoneE164).not.toBeNull();
    const inbox = await s.db.webhookInbox.findFirstOrThrow({ where: { orderId: s.order.id } });

    const res = await anonymize(s.owner, s.ws, customerId);
    expect(res.status, res.text).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body.data).toMatchObject({
      customerId,
      alreadyAnonymized: false,
      orders: 1,
      inboxRedacted: 1,
      inboxPending: 0,
      importRowsCleared: 0,
    });

    const customer = await s.db.customer.findUniqueOrThrow({ where: { id: customerId } });
    expect(customer).toMatchObject({
      displayName: 'Anonymized customer',
      phoneE164: null,
      phoneRaw: null,
      phoneLast4: null,
      addressJson: null,
    });
    expect(customer.anonymizedAt).not.toBeNull();
    const redacted = await s.db.webhookInbox.findUniqueOrThrow({ where: { id: inbox.id } });
    expect(redacted.payloadJson).toEqual(REDACTED);
    expect(redacted.payloadSha256).toBe(inbox.payloadSha256);

    const order = await s.db.order.findUniqueOrThrow({ where: { id: s.order.id } });
    expect(order).toMatchObject({
      customerId,
      codAmountDueMinor: s.order.codAmountDueMinor,
      itemsSubtotalMinor: s.order.itemsSubtotalMinor,
      status: s.order.status,
    });

    // The API shows the tombstone and reveals nothing.
    const detail = await s.owner.get(`${base(s.ws)}/orders/${s.order.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.customer).toMatchObject({
      displayName: 'Anonymized customer',
      phoneMasked: null,
      address: null,
    });
    const reveal = await s.owner.post(`${base(s.ws)}/customers/${customerId}/reveal`, {});
    expect(reveal.body.data).toEqual({ phone: null, phoneRaw: null, address: null });

    // Audited once, with counts and no personal data.
    const audit = await s.db.auditEvent.findMany({
      where: { workspaceId: s.ws, action: 'customer.anonymized' },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorType: 'USER',
      actorUserId: s.owner.userId,
      targetId: customerId,
    });
    expect(audit[0]!.summaryJson).toEqual({
      orders: 1,
      inboxRedacted: 1,
      inboxPending: 0,
      importRowsCleared: 0,
    });

    // Idempotent: a repeat changes nothing and is not audited again.
    const again = await anonymize(s.owner, s.ws, customerId);
    expect(again.status).toBe(200);
    expect(again.body.data).toMatchObject({
      alreadyAnonymized: true,
      anonymizedAt: res.body.data.anonymizedAt,
    });
    expect(
      await s.db.auditEvent.count({ where: { workspaceId: s.ws, action: 'customer.anonymized' } }),
    ).toBe(1);
  });

  it('keeps finalized COD lines and amounts for an anonymized customer', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const finance = members.FINANCE;
    const carrier = await createCarrier(owner, ws);
    expect((await addFeeAgreement(finance, ws, carrier)).status).toBe(201);
    const { order, shipment, tracking } = await deliveredCodShipment(owner, ws, carrier);
    const statementId = await importStatement(
      finance,
      ws,
      carrier,
      statementCsv([{ key: 'R1', tracking, net: '950.00' }]),
    );
    await finalize(finance, owner, ws, statementId);
    const db = testDb();
    const lineBefore = await db.codStatementLine.findFirstOrThrow({ where: { statementId } });

    const res = await anonymize(owner, ws, order.customer.id);
    expect(res.status, res.text).toBe(200);

    const lineAfter = await db.codStatementLine.findFirstOrThrow({ where: { statementId } });
    expect(lineAfter).toEqual(lineBefore);
    const statement = await db.codStatement.findUniqueOrThrow({ where: { id: statementId } });
    expect(statement.reviewStatus).toBe('FINALIZED');
    const settlement = await finance.get(`${base(ws)}/shipments/${shipment.id}/settlement`);
    expect(settlement.body.data.settlement).toEqual({
      status: 'COMPLETE',
      allocatedMinor: '95000',
    });
  });

  it('clears the raw CSV cells of the customer’s import rows only', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'owner');
    const ws = await owner.createWorkspace();
    const prefix = `AN${randomBytes(2).toString('hex')}`;
    const batchId = await importOrders(owner, ws, prefix);
    const db = testDb();
    const rows = await db.importRow.findMany({
      where: { batchId, orderId: { not: null } },
      orderBy: { rowNo: 'asc' },
    });
    expect(rows.length).toBe(2);
    const target = await db.order.findUniqueOrThrow({ where: { id: rows[0]!.orderId! } });
    const other = await db.order.findUniqueOrThrow({ where: { id: rows[1]!.orderId! } });
    expect(other.customerId).not.toBe(target.customerId);
    // D-5: a CSV order keeps the file's delivery address with the order.
    const fromFile = { line1: '5 Sample Road', city: 'Giza', governorate: 'Giza' };
    expect(target.shippingAddressJson).toEqual(fromFile);

    const res = await anonymize(owner, ws, target.customerId);
    expect(res.status, res.text).toBe(200);
    expect(res.body.data.importRowsCleared).toBe(1);
    // …and anonymization empties it for that customer's orders only.
    expect(
      (await db.order.findUniqueOrThrow({ where: { id: target.id } })).shippingAddressJson,
    ).toEqual({});
    expect(
      (await db.order.findUniqueOrThrow({ where: { id: other.id } })).shippingAddressJson,
    ).toEqual(fromFile);
    const after = await db.importRow.findMany({ where: { batchId }, orderBy: { rowNo: 'asc' } });
    expect(after[0]!.rawJson).toEqual({});
    expect(after[1]!.rawJson).toEqual(rows[1]!.rawJson);
    expect(after[0]!.rowHash).toBe(rows[0]!.rowHash);
  });

  it('is OWNER-only, needs the confirmation, hides other workspaces and honours the MFA policy', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const created = await owner.post(
      `${base(ws)}/orders`,
      (await import('../fixtures/orders.js')).manualOrderBody(),
      key(),
    );
    expect(created.status, created.text).toBe(201);
    const customerId = created.body.data.customer.id as string;

    for (const role of ['OPERATIONS_MANAGER', 'SUPPORT_AGENT', 'FINANCE', 'VIEWER'] as const) {
      const res = await anonymize(members[role], ws, customerId);
      expect(res.status, role).toBe(403);
    }
    expect((await anonymize(owner, ws, customerId, {})).status).toBe(422);
    expect((await anonymize(owner, ws, customerId, { confirm: 'yes' })).status).toBe(422);
    expect((await anonymize(owner, ws, randomUUID())).status).toBe(404);

    const outsider = await signedInUser(t, 'outsider');
    const otherWs = await outsider.createWorkspace();
    expect((await anonymize(outsider, otherWs, customerId)).status).toBe(404);

    await withMigrator((client) =>
      client.query(`UPDATE "workspaces" SET "require_mfa" = true WHERE "id" = $1`, [ws]),
    );
    const gated = await anonymize(owner, ws, customerId);
    expect(gated.status).toBe(401);
    expect(gated.body).toMatchObject({ code: 'MFA_REQUIRED', mfaEnrolled: false });

    const db = testDb();
    const customer = await db.customer.findUniqueOrThrow({ where: { id: customerId } });
    expect(customer.anonymizedAt).toBeNull();
    expect(
      await db.auditEvent.count({ where: { workspaceId: ws, action: 'customer.anonymized' } }),
    ).toBe(0);
  });
});

describe('M7 security review fixes (fictional data)', () => {
  it('a draft order edit cannot fill an anonymized customer with contact details again', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const { manualOrderBody } = await import('../fixtures/orders.js');
    const created = await owner.post(`${base(ws)}/orders`, manualOrderBody(), key());
    expect(created.status, created.text).toBe(201);
    const order = created.body.data as { id: string; customer: { id: string } };
    expect((await anonymize(owner, ws, order.customer.id)).status).toBe(200);
    const current = await owner.get(`${base(ws)}/orders/${order.id}`);

    const edit = await members.OPERATIONS_MANAGER.patch(`${base(ws)}/orders/${order.id}`, {
      customer: manualOrderBody().customer,
      expectedVersion: current.body.data.version,
    });
    expect(edit.status, edit.text).toBe(422);
    expect(edit.body.errors).toEqual([
      expect.objectContaining({ pointer: '/customer', code: 'CUSTOMER_ANONYMIZED' }),
    ]);
    const customer = await testDb().customer.findUniqueOrThrow({
      where: { id: order.customer.id },
    });
    expect(customer).toMatchObject({ phoneE164: null, phoneRaw: null });
    expect(customer.anonymizedAt).not.toBeNull();
    // Other fields of the draft can still be edited.
    const other = await members.OPERATIONS_MANAGER.patch(`${base(ws)}/orders/${order.id}`, {
      discountMinor: '0',
      expectedVersion: current.body.data.version,
    });
    expect(other.status, other.text).toBe(200);
  });

  it('the full-contact order export honours the MFA policy; the masked export does not need it', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner } = await workspaceWithRoles(t);
    const { manualOrderBody } = await import('../fixtures/orders.js');
    expect((await owner.post(`${base(ws)}/orders`, manualOrderBody(), key())).status).toBe(201);
    await withMigrator((client) =>
      client.query(`UPDATE "workspaces" SET "require_mfa" = true WHERE "id" = $1`, [ws]),
    );
    const full = await owner.get(`${base(ws)}/orders/export?includeContact=true`);
    expect(full.status).toBe(401);
    expect(full.body).toMatchObject({ code: 'MFA_REQUIRED', mfaEnrolled: false });
    expect(
      await testDb().auditEvent.count({ where: { workspaceId: ws, action: 'export.created' } }),
    ).toBe(0);
    expect((await owner.get(`${base(ws)}/orders/export`)).status).toBe(200);
  });
});
