import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import type { ShipmentStatus } from '@orderbridge/contracts';
import { createLogger } from '../../src/infra/logger.js';
import { applyShipmentEventInTx } from '../../src/modules/shipments/index.js';
import { Worker, type WorkerOptions } from '../../src/worker/runtime.js';
import { manualOrderBody } from '../fixtures/orders.js';
import { testDb, workerTestDb, type Client } from './harness.js';

/** M3 test helpers: carriers, shipments, carrier events and a worker the test drives by hand. */

export const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}`;
export const key = () => ({ 'Idempotency-Key': randomUUID() });

/** Fictional carrier codes (no real provider mapping is claimed, DR-010). */
export const FICTIONAL_MAPPING = [
  { rawCode: 'PICKED', normalizedStatus: 'PICKED_UP' },
  { rawCode: 'TRANSIT', normalizedStatus: 'IN_TRANSIT' },
  { rawCode: 'OFD', normalizedStatus: 'OUT_FOR_DELIVERY' },
  { rawCode: 'FAILED', normalizedStatus: 'DELIVERY_FAILED' },
  { rawCode: 'DELIVERED', normalizedStatus: 'DELIVERED' },
  { rawCode: 'RTO', normalizedStatus: 'RETURN_INITIATED' },
  { rawCode: 'RETURNED', normalizedStatus: 'RETURNED' },
] as const;

export async function createCarrier(
  owner: Client,
  workspaceId: string,
  displayName = `Fictional Courier ${randomUUID().slice(0, 4)}`,
  entries: readonly { rawCode: string; normalizedStatus: string }[] = FICTIONAL_MAPPING,
): Promise<string> {
  const res = await owner.post(
    `${base(workspaceId)}/carrier-accounts`,
    { carrierCode: 'GENERIC_CSV', displayName, adapterMode: 'CSV' },
    key(),
  );
  if (res.status !== 201) throw new Error(`carrier failed ${res.status} ${res.text}`);
  const id = res.body.data.id as string;
  if (entries.length > 0) {
    const mapping = await owner.post(
      `${base(workspaceId)}/carrier-accounts/${id}/status-mappings/versions`,
      { entries, basedOnVersion: 0 },
      key(),
    );
    if (mapping.status !== 201) throw new Error(`mapping failed ${mapping.status} ${mapping.text}`);
  }
  return id;
}

export async function transitionOrder(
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
    key(),
  );
}

/** A manual order moved to `status` (CONFIRMED or PROCESSING). */
export async function orderIn(
  owner: Client,
  workspaceId: string,
  status: 'CONFIRMED' | 'PROCESSING' = 'PROCESSING',
): Promise<{ id: string; version: number; customerId: string }> {
  const created = await owner.post(`${base(workspaceId)}/orders`, manualOrderBody(), key());
  if (created.status !== 201) throw new Error(`order failed ${created.status} ${created.text}`);
  let order = created.body.data;
  for (const to of status === 'PROCESSING' ? ['CONFIRMED', 'PROCESSING'] : ['CONFIRMED']) {
    const res = await transitionOrder(owner, workspaceId, order.id, to, order.version);
    if (res.status !== 200) throw new Error(`transition failed ${res.status} ${res.text}`);
    order = res.body.data;
  }
  return { id: order.id, version: order.version, customerId: order.customer.id };
}

export async function getOrder(client: Client, workspaceId: string, orderId: string) {
  const res = await client.get(`${base(workspaceId)}/orders/${orderId}`);
  if (res.status !== 200) throw new Error(`get order failed ${res.status} ${res.text}`);
  return res.body.data;
}

export async function addShipment(
  owner: Client,
  workspaceId: string,
  orderId: string,
  carrierAccountId: string,
  trackingNumber = `FX${randomUUID().slice(0, 8).toUpperCase()}`,
) {
  const res = await owner.post(
    `${base(workspaceId)}/orders/${orderId}/shipments`,
    { carrierAccountId, trackingNumber },
    key(),
  );
  if (res.status !== 201) throw new Error(`shipment failed ${res.status} ${res.text}`);
  return res.body.data as { id: string; status: ShipmentStatus; version: number };
}

/**
 * Applies one carrier event through the FR-021 algorithm, as the (simulated) carrier adapter path
 * does: same function as an import commit, without an import batch.
 */
export async function applyEvent(
  workspaceId: string,
  shipmentId: string,
  normalizedStatus: ShipmentStatus,
  occurredAt: string,
  options: { rawStatus?: string; sequence?: bigint; receivedAt?: Date } = {},
) {
  return testDb().$transaction((tx) =>
    applyShipmentEventInTx(tx, {
      workspaceId,
      shipmentId,
      providerEventKey: null,
      rawStatus: options.rawStatus ?? normalizedStatus,
      normalizedStatus,
      mappingVersion: normalizedStatus === 'UNKNOWN' ? null : 1,
      providerSequence: options.sequence ?? null,
      providerOccurredAt: new Date(occurredAt),
      providerOccurredRaw: occurredAt,
      assumedTimezone: null,
      location: null,
      receivedAt: options.receivedAt ?? new Date(),
      source: 'ADAPTER',
      importBatchId: null,
      importRowNo: null,
      reevaluatesEventId: null,
      requestId: null,
    }),
  );
}

/** A worker with its own clock, driven tick by tick by the test (no timers). */
export function makeWorker(offsetMs = 0, extra: Pick<WorkerOptions, 'integrations'> = {}) {
  let offset = offsetMs;
  const sink = new Writable({
    write(_chunk, _enc, done) {
      done();
    },
  });
  const now = () => new Date(Date.now() + offset);
  const worker = new Worker({
    db: workerTestDb(),
    logger: createLogger('info', sink),
    now,
    workerId: `test-${randomUUID().slice(0, 8)}`,
    ...extra,
  });
  return {
    worker,
    now,
    advance: (ms: number) => {
      offset += ms;
    },
    /**
     * Ticks until this workspace has no unpublished outbox row and no due job. Other test files
     * may run their own workers on the same database; their claims are waited for, not skipped.
     */
    async settle(workspaceId: string) {
      for (let i = 0; i < 200; i += 1) {
        await worker.tick({ forceSweeps: i === 0 });
        const at = now();
        const [row] = await testDb().$queryRaw<{ pending: bigint }[]>`
          SELECT (SELECT count(*) FROM "outbox_events"
                   WHERE "workspace_id" = ${workspaceId}::uuid AND "published_at" IS NULL)
               + (SELECT count(*) FROM "jobs"
                   WHERE "workspace_id" = ${workspaceId}::uuid AND "status" IN ('QUEUED', 'RUNNING')
                     AND "run_at" <= ${at}::timestamptz) AS "pending"`;
        if (row?.pending === 0n) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error('worker did not settle');
    },
  };
}

export async function listExceptions(client: Client, workspaceId: string, query = '') {
  const res = await client.get(`${base(workspaceId)}/exceptions${query ? `?${query}` : ''}`);
  if (res.status !== 200) throw new Error(`list exceptions failed ${res.status} ${res.text}`);
  return res.body as {
    data: {
      id: string;
      type: string;
      status: string;
      severity: string;
      version: number;
      breachedAt: string | null;
      assignee: { id: string } | null;
      slaDueAt: string;
    }[];
    counts: Record<string, number>;
    page: { nextCursor: string | null; hasMore: boolean };
  };
}

export async function exceptionsOfType(workspaceId: string, type: string) {
  return testDb().exception.findMany({
    where: { workspaceId, type },
    orderBy: { createdAt: 'asc' },
  });
}
