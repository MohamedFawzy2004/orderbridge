import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { IMPORT_LIMITS } from '@orderbridge/contracts';
import {
  ORIGIN,
  makeApp,
  signedInUser,
  testDb,
  workspaceWithRoles,
  type Client,
} from './harness.js';
import {
  addShipment,
  applyEvent,
  base,
  createCarrier,
  exceptionsOfType,
  getOrder,
  key,
  makeWorker,
  orderIn,
  transitionOrder,
} from './m3-harness.js';

const DAY = 24 * 60 * 60 * 1000;

function uploadEvents(
  client: Client,
  ws: string,
  carrierAccountId: string,
  csv: string | Buffer,
  contentType = 'text/csv',
) {
  return client.agent
    .post(
      `${base(ws)}/shipment-event-imports?carrierAccountId=${carrierAccountId}&fileName=events.csv`,
    )
    .set({
      Origin: ORIGIN,
      'X-OB-CSRF': client.csrf,
      'Idempotency-Key': randomUUID(),
      'Content-Type': contentType,
    })
    .send(typeof csv === 'string' ? Buffer.from(csv, 'utf8') : csv);
}

/** Upload → preview → commit (valid rows only); returns the committed batch. */
async function importEvents(client: Client, ws: string, carrierAccountId: string, csv: string) {
  const up = await uploadEvents(client, ws, carrierAccountId, csv);
  expect(up.status, up.text).toBe(201);
  const batchPath = `${base(ws)}/shipment-event-imports/${up.body.data.id}`;
  const preview = await client.post(`${batchPath}/preview`, {
    encoding: up.body.data.detectedEncoding,
    delimiter: up.body.data.detectedDelimiter,
    dateFormat: 'ISO',
    mapping: {
      trackingNumber: 'tracking_number',
      status: 'status',
      occurredAt: 'occurred_at',
      sequence: 'sequence',
    },
    expectedVersion: up.body.data.version,
  });
  expect(preview.status, preview.text).toBe(200);
  const commit = await client.post(
    `${batchPath}/commit`,
    {
      mode: 'VALID_ROWS_ONLY',
      previewRevision: preview.body.data.previewRevision,
      expectedVersion: preview.body.data.version,
    },
    key(),
  );
  expect(commit.status, commit.text).toBe(200);
  return { preview: preview.body.data, committed: commit.body.data };
}

const csv = (rows: string[][]) =>
  ['tracking_number,status,occurred_at,sequence', ...rows.map((row) => row.join(','))].join('\n');

describe('shipments and tracking numbers (FR-018, T-065)', () => {
  it('scopes tracking numbers to workspace and carrier account, and guards creation', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const carrierA = await createCarrier(owner, ws);
    const carrierB = await createCarrier(owner, ws);
    const order = await orderIn(owner, ws, 'CONFIRMED');
    await addShipment(owner, ws, order.id, carrierA, 'FX-100 200');
    // Same number, same carrier: duplicate, compared normalized.
    const clash = await owner.post(
      `${base(ws)}/orders/${order.id}/shipments`,
      { carrierAccountId: carrierA, trackingNumber: 'fx100200' },
      key(),
    );
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe('DUPLICATE');
    // Same number with another carrier, and in another workspace: allowed.
    await addShipment(owner, ws, order.id, carrierB, 'FX100200');
    const other = await signedInUser(t, 'm3-other-owner');
    const otherWs = await other.createWorkspace();
    const otherCarrier = await createCarrier(other, otherWs);
    const otherOrder = await orderIn(other, otherWs, 'CONFIRMED');
    await addShipment(other, otherWs, otherOrder.id, otherCarrier, 'FX100200');
    // Cross-tenant: another workspace's carrier answers exactly like one that does not exist.
    const foreign = await owner.post(
      `${base(ws)}/orders/${order.id}/shipments`,
      { carrierAccountId: otherCarrier, trackingNumber: 'FX999' },
      key(),
    );
    const missing = await owner.post(
      `${base(ws)}/orders/${order.id}/shipments`,
      { carrierAccountId: randomUUID(), trackingNumber: 'FX999' },
      key(),
    );
    expect(foreign.status).toBe(422);
    expect(foreign.body.errors).toEqual(missing.body.errors);
    expect(
      (
        await owner.get(
          `${base(ws)}/shipments/${(await testDb().shipment.findFirstOrThrow({ where: { workspaceId: otherWs } })).id}`,
        )
      ).status,
    ).toBe(404);
    const list = await owner.get(`${base(ws)}/shipments?q=FX100200`);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(2);
    // Roles: SUPPORT_AGENT may not add shipments; drafts cannot have one.
    const support = await members.SUPPORT_AGENT.post(
      `${base(ws)}/orders/${order.id}/shipments`,
      { carrierAccountId: carrierA, trackingNumber: 'FX555' },
      key(),
    );
    expect(support.status).toBe(403);
    const draft = await owner.post(
      `${base(ws)}/orders`,
      (await import('../fixtures/orders.js')).manualOrderBody(),
      key(),
    );
    const onDraft = await owner.post(
      `${base(ws)}/orders/${draft.body.data.id}/shipments`,
      { carrierAccountId: carrierA, trackingNumber: 'FX556' },
      key(),
    );
    expect(onDraft.status).toBe(409);
  });
});

describe('carrier status import and the FR-021 algorithm (T-023, FR-019, FR-021)', () => {
  it('applies events in event order, stores an old event as not applied, and deduplicates a re-import', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'm3-import-owner');
    const ws = await owner.createWorkspace();
    const carrier = await createCarrier(owner, ws);
    const order = await orderIn(owner, ws);
    const shipment = await addShipment(owner, ws, order.id, carrier, 'FXIMP1');
    // Rows deliberately out of file order: the commit sorts per shipment by event time.
    const file = csv([
      ['FXIMP1', 'DELIVERED', '2026-11-03T12:00:00+02:00', ''],
      ['FXIMP1', 'PICKED', '2026-11-02T09:00:00+02:00', ''],
      ['FXIMP1', 'OFD', '2026-11-03T08:00:00+02:00', ''],
      ['FXIMP1', 'TRANSIT', '2026-11-02T15:00:00+02:00', ''],
      ['NOPE-1', 'PICKED', '2026-11-02T09:00:00+02:00', ''],
    ]);
    const first = await importEvents(owner, ws, carrier, file);
    expect(first.preview.counts).toMatchObject({ rows: 5, valid: 4, invalid: 1 });
    expect(first.committed.counts.imported).toBe(4);
    expect(first.committed.counts.applied).toBe(4);
    const after = await owner.get(`${base(ws)}/shipments/${shipment.id}`);
    expect(after.body.data.status).toBe('DELIVERED');
    expect(after.body.data.deliveryAttempts).toBe(1);

    // T-023: an old IN_TRANSIT arriving after DELIVERED is stored, not applied, state unchanged.
    const late = await importEvents(
      owner,
      ws,
      carrier,
      csv([['FXIMP1', 'TRANSIT', '2026-11-02T20:00:00+02:00', '']]),
    );
    expect(late.committed.counts.notApplied.OUT_OF_ORDER).toBe(1);
    const events = await owner.get(`${base(ws)}/shipments/${shipment.id}/events`);
    const stale = events.body.data.find(
      (e: { applied: boolean; notAppliedReason: string | null }) => !e.applied,
    );
    expect(stale.notAppliedReason).toBe('OUT_OF_ORDER');
    expect((await owner.get(`${base(ws)}/shipments/${shipment.id}`)).body.data.status).toBe(
      'DELIVERED',
    );

    // The same file again is refused as a whole; the same rows in another file are skipped.
    const sameFile = await uploadEvents(owner, ws, carrier, file);
    expect(sameFile.status).toBe(201);
    const samePath = `${base(ws)}/shipment-event-imports/${sameFile.body.data.id}`;
    const samePreview = await owner.post(`${samePath}/preview`, {
      encoding: 'utf-8',
      delimiter: ',',
      dateFormat: 'ISO',
      mapping: { trackingNumber: 'tracking_number', status: 'status', occurredAt: 'occurred_at' },
      expectedVersion: sameFile.body.data.version,
    });
    const sameCommit = await owner.post(
      `${samePath}/commit`,
      {
        mode: 'VALID_ROWS_ONLY',
        previewRevision: samePreview.body.data.previewRevision,
        expectedVersion: samePreview.body.data.version,
      },
      key(),
    );
    expect(sameCommit.status).toBe(409);
    expect(sameCommit.body.code).toBe('DUPLICATE');
    const reordered = csv([
      ['FXIMP1', 'OFD', '2026-11-03T08:00:00+02:00', ''],
      ['FXIMP1', 'PICKED', '2026-11-02T09:00:00+02:00', ''],
      ['FXIMP1', 'PICKED', '2026-11-02T09:00:00+02:00', ''],
    ]);
    const up = await uploadEvents(owner, ws, carrier, reordered);
    const againPath = `${base(ws)}/shipment-event-imports/${up.body.data.id}`;
    const againPreview = await owner.post(`${againPath}/preview`, {
      encoding: 'utf-8',
      delimiter: ',',
      dateFormat: 'ISO',
      mapping: { trackingNumber: 'tracking_number', status: 'status', occurredAt: 'occurred_at' },
      expectedVersion: up.body.data.version,
    });
    expect(againPreview.body.data.counts.duplicates).toBe(3);
    const nothing = await owner.post(
      `${againPath}/commit`,
      {
        mode: 'VALID_ROWS_ONLY',
        previewRevision: againPreview.body.data.previewRevision,
        expectedVersion: againPreview.body.data.version,
      },
      key(),
    );
    expect(nothing.status).toBe(422);
    expect(nothing.body.errors[0].code).toBe('NOTHING_TO_IMPORT');
    expect(
      await testDb().shipmentEvent.count({ where: { workspaceId: ws, shipmentId: shipment.id } }),
    ).toBe(5);
  });
});

describe('unmapped carrier codes (T-066, FR-020)', () => {
  it('opens one exception per code, leaves past events unchanged, and re-evaluates only on request', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'm3-unmapped-owner');
    const ws = await owner.createWorkspace();
    const carrier = await createCarrier(owner, ws);
    const order = await orderIn(owner, ws);
    const shipment = await addShipment(owner, ws, order.id, carrier, 'FXUNM1');
    const { worker, settle } = makeWorker();
    await importEvents(
      owner,
      ws,
      carrier,
      csv([
        ['FXUNM1', 'PICKED', '2026-11-02T09:00:00+02:00', ''],
        ['FXUNM1', 'HUB_SCAN', '2026-11-02T11:00:00+02:00', ''],
        ['FXUNM1', 'hub_scan ', '2026-11-02T13:00:00+02:00', ''],
      ]),
    );
    await settle(ws);
    const unmapped = await exceptionsOfType(ws, 'UNMAPPED_STATUS');
    expect(unmapped).toHaveLength(1);
    expect(unmapped[0]?.incidentKey).toBe(`carrier:${carrier}:code:HUB_SCAN`);

    // A new mapping version does not touch stored events.
    const current = await owner.get(`${base(ws)}/carrier-accounts/${carrier}/status-mappings`);
    expect(current.body.data.unmappedCodes).toEqual([{ rawCode: 'HUB_SCAN', eventCount: 2 }]);
    const v2 = await owner.post(
      `${base(ws)}/carrier-accounts/${carrier}/status-mappings/versions`,
      {
        entries: [
          ...current.body.data.entries,
          { rawCode: 'HUB_SCAN', normalizedStatus: 'IN_TRANSIT' },
        ],
        basedOnVersion: current.body.data.version,
      },
      key(),
    );
    expect(v2.status).toBe(201);
    expect(
      await testDb().shipmentEvent.count({
        where: { workspaceId: ws, shipmentId: shipment.id, normalizedStatus: 'UNKNOWN' },
      }),
    ).toBe(2);
    // A stale editor (based on version 1) is refused.
    const stale = await owner.post(
      `${base(ws)}/carrier-accounts/${carrier}/status-mappings/versions`,
      { entries: current.body.data.entries, basedOnVersion: current.body.data.version },
      key(),
    );
    expect(stale.status).toBe(409);

    // Explicit re-evaluation: new REEVALUATION rows, originals unchanged, exception auto-resolved.
    const queued = await owner.post(
      `${base(ws)}/carrier-accounts/${carrier}/re-evaluate-unmapped`,
      {},
      key(),
    );
    expect(queued.status).toBe(202);
    await settle(ws);
    await settle(ws);
    const rows = await testDb().shipmentEvent.findMany({
      where: { workspaceId: ws, shipmentId: shipment.id },
      orderBy: { providerOccurredAt: 'asc' },
    });
    expect(rows.filter((r) => r.source === 'REEVALUATION')).toHaveLength(2);
    expect(rows.filter((r) => r.normalizedStatus === 'UNKNOWN')).toHaveLength(2);
    expect((await owner.get(`${base(ws)}/shipments/${shipment.id}`)).body.data.status).toBe(
      'IN_TRANSIT',
    );
    const resolved = await exceptionsOfType(ws, 'UNMAPPED_STATUS');
    expect(resolved[0]?.status).toBe('RESOLVED');
    expect(resolved[0]?.resolutionCode).toBe('AUTO_CLEARED');
    void worker;
  });
});

describe('delivery reversal and failed delivery rules (T-068, FR-021, FR-022)', () => {
  it('applies S4 and opens DELIVERY_REVERSED (S1) and RTO; one active exception per incident key', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'm3-reversal-owner');
    const ws = await owner.createWorkspace();
    const carrier = await createCarrier(owner, ws);
    const order = await orderIn(owner, ws);
    const shipment = await addShipment(owner, ws, order.id, carrier);
    const { settle } = makeWorker();
    await applyEvent(ws, shipment.id, 'PICKED_UP', '2026-11-02T09:00:00Z');
    await applyEvent(ws, shipment.id, 'OUT_FOR_DELIVERY', '2026-11-03T09:00:00Z');
    await applyEvent(ws, shipment.id, 'DELIVERY_FAILED', '2026-11-03T12:00:00Z');
    await applyEvent(ws, shipment.id, 'OUT_FOR_DELIVERY', '2026-11-04T09:00:00Z');
    await applyEvent(ws, shipment.id, 'DELIVERY_FAILED', '2026-11-04T12:00:00Z');
    await settle(ws);
    // A repeated trigger does not open a second active exception for the same incident.
    const failed = await exceptionsOfType(ws, 'DELIVERY_FAILED');
    expect(failed).toHaveLength(1);
    expect(failed[0]?.incidentKey).toBe(`shipment:${shipment.id}:delivery_failed`);

    await applyEvent(ws, shipment.id, 'OUT_FOR_DELIVERY', '2026-11-05T09:00:00Z');
    await applyEvent(ws, shipment.id, 'DELIVERED', '2026-11-05T12:00:00Z');
    await settle(ws);
    expect((await exceptionsOfType(ws, 'DELIVERY_FAILED'))[0]?.status).toBe('RESOLVED');

    const reversal = await applyEvent(ws, shipment.id, 'RETURN_INITIATED', '2026-11-06T09:00:00Z');
    expect(reversal).toMatchObject({
      outcome: 'STORED',
      fromStatus: 'DELIVERED',
      toStatus: 'RETURN_INITIATED',
    });
    await settle(ws);
    const reversed = await exceptionsOfType(ws, 'DELIVERY_REVERSED');
    expect(reversed).toHaveLength(1);
    expect(reversed[0]).toMatchObject({ severity: 'S1', status: 'OPEN' });
    expect(await exceptionsOfType(ws, 'RETURN_TO_ORIGIN')).toHaveLength(1);
    // Duplicate delivery of the same event: no new row, no new exception.
    const dup = await applyEvent(ws, shipment.id, 'RETURN_INITIATED', '2026-11-06T09:00:00Z');
    expect(dup).toEqual({ outcome: 'DUPLICATE' });
    await settle(ws);
    expect(await exceptionsOfType(ws, 'DELIVERY_REVERSED')).toHaveLength(1);
  });

  it('flags an out-of-order terminal outcome as an ORDERING_CONFLICT for review', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'm3-conflict-owner');
    const ws = await owner.createWorkspace();
    const carrier = await createCarrier(owner, ws);
    const order = await orderIn(owner, ws);
    const shipment = await addShipment(owner, ws, order.id, carrier);
    const { settle } = makeWorker();
    await applyEvent(ws, shipment.id, 'PICKED_UP', '2026-11-02T09:00:00Z');
    await applyEvent(ws, shipment.id, 'IN_TRANSIT', '2026-11-02T10:00:00Z');
    await applyEvent(ws, shipment.id, 'RETURN_INITIATED', '2026-11-04T10:00:00Z');
    await applyEvent(ws, shipment.id, 'RETURNED', '2026-11-05T10:00:00Z');
    // Older DELIVERED claim after RETURNED: not applied, conflict for a person to review.
    await applyEvent(ws, shipment.id, 'DELIVERED', '2026-11-03T10:00:00Z');
    await settle(ws);
    expect(await exceptionsOfType(ws, 'ORDERING_CONFLICT')).toHaveLength(1);
    expect((await owner.get(`${base(ws)}/shipments/${shipment.id}`)).body.data.status).toBe(
      'RETURNED',
    );
  });
});

describe('order guards that depend on shipments (docs/02 §6.1 O8–O13)', () => {
  it('O8 cancels pre-handover shipments with the order in one transaction', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'm3-o8-owner');
    const ws = await owner.createWorkspace();
    const carrier = await createCarrier(owner, ws);
    const order = await orderIn(owner, ws, 'CONFIRMED');
    const shipment = await addShipment(owner, ws, order.id, carrier);
    const cancelled = await transitionOrder(
      owner,
      ws,
      order.id,
      'CANCELLED',
      order.version,
      'Customer changed their mind',
    );
    expect(cancelled.status, cancelled.text).toBe(200);
    const after = await owner.get(`${base(ws)}/shipments/${shipment.id}`);
    expect(after.body.data.status).toBe('CANCELLED');
    const audit = await testDb().auditEvent.findFirst({
      where: { workspaceId: ws, action: 'order.transitioned', targetId: order.id },
      orderBy: { occurredAt: 'desc' },
    });
    expect(audit?.summaryJson).toMatchObject({ to: 'CANCELLED', shipmentsCancelled: 1 });
  });

  it('T-067: after handover, O8 is refused, O9 requests cancellation and opens CANCEL_AFTER_HANDOVER; O11 withdraws it', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'm3-o9-owner');
    const ws = await owner.createWorkspace();
    const carrier = await createCarrier(owner, ws);
    const order = await orderIn(owner, ws, 'CONFIRMED');
    const shipment = await addShipment(owner, ws, order.id, carrier);
    await applyEvent(ws, shipment.id, 'PICKED_UP', '2026-11-02T09:00:00Z');
    const direct = await transitionOrder(
      owner,
      ws,
      order.id,
      'CANCELLED',
      order.version,
      'Too late',
    );
    expect(direct.status).toBe(409);
    expect(direct.body.code).toBe('ILLEGAL_TRANSITION');

    const processing = await transitionOrder(owner, ws, order.id, 'PROCESSING', order.version);
    expect(processing.body.data.allowedTransitions).toContain('CANCEL_REQUESTED');
    expect(processing.body.data.reasonRequiredFor).not.toContain('FULFILLED');
    const requested = await transitionOrder(
      owner,
      ws,
      order.id,
      'CANCEL_REQUESTED',
      processing.body.data.version,
      'Storefront cancelled after pickup',
    );
    expect(requested.status, requested.text).toBe(200);
    const { settle } = makeWorker();
    await settle(ws);
    const opened = await exceptionsOfType(ws, 'CANCEL_AFTER_HANDOVER');
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ status: 'OPEN', orderId: order.id });
    // The shipment is untouched: the carrier still has it.
    expect((await owner.get(`${base(ws)}/shipments/${shipment.id}`)).body.data.status).toBe(
      'PICKED_UP',
    );
    // O10 without all shipments cancelled/returned needs the manager's reason.
    expect(requested.body.data.reasonRequiredFor).toContain('CANCELLED');
    const noReason = await transitionOrder(
      owner,
      ws,
      order.id,
      'CANCELLED',
      requested.body.data.version,
    );
    expect(noReason.status).toBe(422);
    const withdrawn = await transitionOrder(
      owner,
      ws,
      order.id,
      'PROCESSING',
      requested.body.data.version,
      'Customer kept the order',
    );
    expect(withdrawn.status, withdrawn.text).toBe(200);
    await settle(ws);
    expect((await exceptionsOfType(ws, 'CANCEL_AFTER_HANDOVER'))[0]?.status).toBe('RESOLVED');
  });

  it('O10 needs no reason once every shipment is returned; O12 and O13 follow the shipments', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'm3-o13-owner');
    const ws = await owner.createWorkspace();
    const carrier = await createCarrier(owner, ws);
    const { settle } = makeWorker();

    // O10: shipment returned → cancel without a reason.
    const returned = await orderIn(owner, ws);
    const s1 = await addShipment(owner, ws, returned.id, carrier);
    await applyEvent(ws, s1.id, 'PICKED_UP', '2026-11-02T09:00:00Z');
    const req = await transitionOrder(
      owner,
      ws,
      returned.id,
      'CANCEL_REQUESTED',
      returned.version,
      'Refused',
    );
    await applyEvent(ws, s1.id, 'IN_TRANSIT', '2026-11-02T10:00:00Z');
    await applyEvent(ws, s1.id, 'RETURN_INITIATED', '2026-11-03T10:00:00Z');
    await applyEvent(ws, s1.id, 'RETURNED', '2026-11-04T10:00:00Z');
    const fresh = await getOrder(owner, ws, returned.id);
    expect(fresh.reasonRequiredFor).not.toContain('CANCELLED');
    const cancel = await transitionOrder(
      owner,
      ws,
      returned.id,
      'CANCELLED',
      req.body.data.version,
    );
    expect(cancel.status, cancel.text).toBe(200);

    // O12 with a picked-up shipment needs no evidence note; O13 waits 14 days after delivery.
    const delivered = await orderIn(owner, ws);
    const s2 = await addShipment(owner, ws, delivered.id, carrier);
    await applyEvent(ws, s2.id, 'PICKED_UP', '2026-11-02T09:00:00Z');
    const fulfilled = await transitionOrder(
      owner,
      ws,
      delivered.id,
      'FULFILLED',
      delivered.version,
    );
    expect(fulfilled.status, fulfilled.text).toBe(200);
    expect(fulfilled.body.data.allowedTransitions).not.toContain('CLOSED');
    const early = await transitionOrder(
      owner,
      ws,
      delivered.id,
      'CLOSED',
      fulfilled.body.data.version,
    );
    expect(early.status).toBe(409);
    expect(early.body.detail).toMatch(/still with the carrier/);

    const deliveredAt = new Date(Date.now() - 2 * DAY).toISOString();
    await applyEvent(ws, s2.id, 'OUT_FOR_DELIVERY', new Date(Date.now() - 3 * DAY).toISOString());
    await applyEvent(ws, s2.id, 'DELIVERED', deliveredAt);
    await settle(ws);
    const waiting = await transitionOrder(
      owner,
      ws,
      delivered.id,
      'CLOSED',
      fulfilled.body.data.version,
    );
    expect(waiting.status).toBe(409);
    expect(waiting.body.detail).toMatch(/14 days/);
    // Delivered 20 days ago: an exception that is not CLOSED still blocks O13.
    const old = await orderIn(owner, ws);
    const s3 = await addShipment(owner, ws, old.id, carrier);
    const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
    await applyEvent(ws, s3.id, 'PICKED_UP', ago(22));
    await applyEvent(ws, s3.id, 'OUT_FOR_DELIVERY', ago(21));
    await applyEvent(ws, s3.id, 'DELIVERED', ago(20));
    const oldFulfilled = await transitionOrder(owner, ws, old.id, 'FULFILLED', old.version);
    expect(oldFulfilled.body.data.allowedTransitions).toContain('CLOSED');
    const manual = await owner.post(
      `${base(ws)}/exceptions`,
      {
        title: 'Customer asked about a missing gift wrap',
        category: 'LOGISTICS',
        severity: 'S3',
        orderId: old.id,
      },
      key(),
    );
    expect(manual.status, manual.text).toBe(201);
    const blocked = await transitionOrder(
      owner,
      ws,
      old.id,
      'CLOSED',
      oldFulfilled.body.data.version,
    );
    expect(blocked.status).toBe(409);
    expect(blocked.body.detail).toMatch(/not closed/);
    const resolved = await owner.post(
      `${base(ws)}/exceptions/${manual.body.data.id}/transitions`,
      {
        to: 'RESOLVED',
        resolutionCode: 'FALSE_POSITIVE',
        note: 'Gift wrap was in the parcel.',
        expectedVersion: manual.body.data.version,
      },
      key(),
    );
    expect(resolved.status, resolved.text).toBe(200);
    // RESOLVED can still be reopened, so it blocks too; CLOSED does not.
    expect(
      (await transitionOrder(owner, ws, old.id, 'CLOSED', oldFulfilled.body.data.version)).status,
    ).toBe(409);
    const closedException = await owner.post(
      `${base(ws)}/exceptions/${manual.body.data.id}/transitions`,
      { to: 'CLOSED', expectedVersion: resolved.body.data.version },
      key(),
    );
    expect(closedException.status, closedException.text).toBe(200);
    const closed = await transitionOrder(
      owner,
      ws,
      old.id,
      'CLOSED',
      oldFulfilled.body.data.version,
    );
    expect(closed.status, closed.text).toBe(200);
  });
});

describe('order list filters and timeline (FR-013, FR-014 in M3)', () => {
  it('filters by open exception and carrier, and shows shipment and exception entries scoped by role', async () => {
    const t = makeApp();
    const { workspaceId: ws, owner, members } = await workspaceWithRoles(t);
    const carrier = await createCarrier(owner, ws);
    const other = await createCarrier(owner, ws);
    const withShipment = await orderIn(owner, ws);
    const plain = await orderIn(owner, ws);
    const shipment = await addShipment(owner, ws, withShipment.id, carrier);
    await applyEvent(ws, shipment.id, 'PICKED_UP', '2026-11-02T09:00:00Z');
    await applyEvent(ws, shipment.id, 'IN_TRANSIT', '2026-11-02T10:00:00Z');
    await applyEvent(ws, shipment.id, 'RETURN_INITIATED', '2026-11-03T10:00:00Z');
    const { settle } = makeWorker();
    await settle(ws);

    const open = await owner.get(`${base(ws)}/orders?hasOpenException=true`);
    expect(open.body.data.map((o: { id: string }) => o.id)).toEqual([withShipment.id]);
    expect(open.body.data[0].hasOpenException).toBe(true);
    const none = await owner.get(`${base(ws)}/orders?hasOpenException=false`);
    expect(none.body.data.map((o: { id: string }) => o.id)).toContain(plain.id);
    expect(none.body.data.map((o: { id: string }) => o.id)).not.toContain(withShipment.id);
    const byCarrier = await owner.get(`${base(ws)}/orders?carrierAccountId=${carrier}`);
    expect(byCarrier.body.data.map((o: { id: string }) => o.id)).toEqual([withShipment.id]);
    expect((await owner.get(`${base(ws)}/orders?carrierAccountId=${other}`)).body.data).toEqual([]);
    // FINANCE sees no non-COD exception: the order is not flagged for them.
    const finance = await members.FINANCE.get(`${base(ws)}/orders?hasOpenException=true`);
    expect(finance.body.data).toEqual([]);

    const timeline = await owner.get(`${base(ws)}/orders/${withShipment.id}/timeline?limit=100`);
    const kinds = timeline.body.data.map((e: { kind: string }) => e.kind);
    expect(kinds).toContain('SHIPMENT');
    expect(kinds).toContain('EXCEPTION');
    const rto = timeline.body.data.find(
      (e: { kind: string; shipmentEvent?: { toStatus: string } }) =>
        e.kind === 'SHIPMENT' && e.shipmentEvent?.toStatus === 'RETURN_INITIATED',
    );
    expect(rto).toMatchObject({ source: 'CARRIER', shipmentEvent: { eventSource: 'ADAPTER' } });
    const financeTimeline = await members.FINANCE.get(
      `${base(ws)}/orders/${withShipment.id}/timeline?limit=100`,
    );
    expect(financeTimeline.body.data.map((e: { kind: string }) => e.kind)).not.toContain(
      'EXCEPTION',
    );
    // Paging walks every entry once.
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { body: { data: { id: string }[]; page: { nextCursor: string | null } } } =
        await owner.get(
          `${base(ws)}/orders/${withShipment.id}/timeline?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        );
      seen.push(...page.body.data.map((e) => e.id));
      cursor = page.body.page.nextCursor;
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBe(timeline.body.data.length);
  });
});

describe('simulated carrier adapter through the import (FR-050, DR-010)', () => {
  it('imports an INVENTED fixed-layout file for a SIMULATED carrier and refuses another layout', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'm3-simulated');
    const ws = await owner.createWorkspace();
    const created = await owner.post(
      `${base(ws)}/carrier-accounts`,
      {
        carrierCode: 'BOSTA',
        displayName: 'Simulated courier (invented data)',
        adapterMode: 'SIMULATED',
      },
      key(),
    );
    expect(created.status, created.text).toBe(201);
    const carrier = created.body.data.id as string;
    const mapped = await owner.post(
      `${base(ws)}/carrier-accounts/${carrier}/status-mappings/versions`,
      {
        entries: [
          { rawCode: 'INV_PICKED', normalizedStatus: 'PICKED_UP' },
          { rawCode: 'INV_OUT', normalizedStatus: 'OUT_FOR_DELIVERY' },
        ],
        basedOnVersion: 0,
      },
      key(),
    );
    expect(mapped.status, mapped.text).toBe(201);
    const order = await orderIn(owner, ws);
    const shipment = await addShipment(owner, ws, order.id, carrier, 'FXSIM0001');

    // Invented layout only (adapters.ts): not a real carrier export.
    const file = [
      'invented_awb,invented_state_code,invented_event_time,invented_event_ref,invented_hub',
      'FXSIM0001,INV_PICKED,2026-11-02T09:00:00+02:00,inv-1,Invented Hub A',
      'FXSIM0001,INV_OUT,2026-11-03T08:00:00+02:00,inv-2,',
    ].join('\n');
    const up = await uploadEvents(owner, ws, carrier, file);
    expect(up.status, up.text).toBe(201);
    expect(up.body.data.suggestedMapping).toEqual({
      trackingNumber: 'invented_awb',
      status: 'invented_state_code',
      occurredAt: 'invented_event_time',
      eventId: 'invented_event_ref',
      location: 'invented_hub',
    });
    const path = `${base(ws)}/shipment-event-imports/${up.body.data.id}`;
    const previewBody = {
      encoding: up.body.data.detectedEncoding,
      delimiter: up.body.data.detectedDelimiter,
      dateFormat: 'ISO',
      expectedVersion: up.body.data.version,
    };
    const remapped = await owner.post(`${path}/preview`, {
      ...previewBody,
      mapping: { ...up.body.data.suggestedMapping, location: 'invented_event_ref' },
    });
    expect(remapped.status).toBe(422);
    expect(remapped.body.errors[0]).toMatchObject({
      pointer: '/mapping/location',
      code: 'LAYOUT_MISMATCH',
    });

    const preview = await owner.post(`${path}/preview`, {
      ...previewBody,
      mapping: up.body.data.suggestedMapping,
    });
    expect(preview.status, preview.text).toBe(200);
    const commit = await owner.post(
      `${path}/commit`,
      {
        mode: 'VALID_ROWS_ONLY',
        previewRevision: preview.body.data.previewRevision,
        expectedVersion: preview.body.data.version,
      },
      key(),
    );
    expect(commit.status, commit.text).toBe(200);
    expect(commit.body.data.counts).toMatchObject({ imported: 2, applied: 2 });
    const after = await testDb().shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    expect(after.status).toBe('OUT_FOR_DELIVERY');
  });
});

describe('hostile carrier status files on the event-import route (SEC-022, T-062, T-064)', () => {
  it('refuses unsafe uploads, reports file problems and stores formula-like text as inert text', async () => {
    const t = makeApp();
    const owner = await signedInUser(t, 'm3-hostile');
    const ws = await owner.createWorkspace();
    const carrier = await createCarrier(owner, ws);

    // Refused before parsing; nothing is stored.
    const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]);
    expect((await uploadEvents(owner, ws, carrier, zip)).status).toBe(415);
    expect((await uploadEvents(owner, ws, carrier, 'a,b\n1,2', 'application/json')).status).toBe(
      415,
    );
    const huge = Buffer.alloc(IMPORT_LIMITS.maxBytes + 1, 0x61);
    expect((await uploadEvents(owner, ws, carrier, huge)).status).toBe(413);
    expect((await uploadEvents(owner, ws, carrier, '')).status).toBe(422);
    expect(await testDb().importBatch.count({ where: { workspaceId: ws } })).toBe(0);

    // Too many rows is a file problem reported on the batch, not a crash.
    const header = 'tracking_number,status,occurred_at,sequence';
    const rows = Array.from(
      { length: IMPORT_LIMITS.maxRows + 1 },
      (_, i) => `FXMANY${i},OFD,2026-11-02T09:00:00+02:00,`,
    );
    const tooMany = await uploadEvents(owner, ws, carrier, [header, ...rows].join('\n'));
    expect(tooMany.status, tooMany.text).toBe(201);
    expect(tooMany.body.data.fileErrors[0].code).toBe('TOO_MANY_ROWS');

    // Formula-like and control characters are stored as text; an over-long cell fails its row.
    const order = await orderIn(owner, ws);
    const shipment = await addShipment(owner, ws, order.id, carrier, 'FXHOST0001');
    const formula = '=HYPERLINK("http://example.invalid","x")';
    const file = [
      'tracking_number,status,occurred_at,location',
      `FXHOST0001,PICKED,2026-11-02T09:00:00+02:00,"${formula.replace(/"/g, '""')}"`,
      `FXHOST0001,TRANSIT,2026-11-02T12:00:00+02:00,Hub\u0007 B`,
      `FXHOST0001,OFD,2026-11-03T08:00:00+02:00,${'x'.repeat(IMPORT_LIMITS.maxCellChars + 1)}`,
    ].join('\n');
    const up = await uploadEvents(owner, ws, carrier, file);
    expect(up.status, up.text).toBe(201);
    const path = `${base(ws)}/shipment-event-imports/${up.body.data.id}`;
    const preview = await owner.post(`${path}/preview`, {
      encoding: up.body.data.detectedEncoding,
      delimiter: up.body.data.detectedDelimiter,
      dateFormat: 'ISO',
      mapping: {
        trackingNumber: 'tracking_number',
        status: 'status',
        occurredAt: 'occurred_at',
        location: 'location',
      },
      expectedVersion: up.body.data.version,
    });
    expect(preview.status, preview.text).toBe(200);
    const rowsRes = await owner.get(`${path}/rows`);
    expect(rowsRes.status, rowsRes.text).toBe(200);
    const invalid = rowsRes.body.data.filter((r: { outcome: string }) => r.outcome === 'INVALID');
    expect(invalid).toHaveLength(1);
    expect(JSON.stringify(invalid[0])).toContain('CELL_TOO_LONG');

    const commit = await owner.post(
      `${path}/commit`,
      {
        mode: 'VALID_ROWS_ONLY',
        previewRevision: preview.body.data.previewRevision,
        expectedVersion: preview.body.data.version,
      },
      key(),
    );
    expect(commit.status, commit.text).toBe(200);
    expect(commit.body.data.counts).toMatchObject({ imported: 2 });
    const stored = await testDb().shipmentEvent.findMany({
      where: { workspaceId: ws, shipmentId: shipment.id, source: { not: 'MANUAL' } },
      orderBy: { providerOccurredAt: 'asc' },
      select: { rawStatus: true, location: true },
    });
    expect(stored).toEqual([
      { rawStatus: 'PICKED', location: formula },
      { rawStatus: 'TRANSIT', location: 'Hub B' },
    ]);
  });
});
