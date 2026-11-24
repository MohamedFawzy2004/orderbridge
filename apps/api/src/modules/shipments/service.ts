import { z } from 'zod';
import {
  canReach,
  matchGovernorate,
  normalizeRawStatus,
  type CarrierAccount,
  type CreateCarrierAccountRequest,
  type CreateShipmentRequest,
  type CreateStatusMappingVersionRequest,
  type Shipment,
  type ShipmentEvent,
  type ShipmentListQuery,
  type ShipmentListResponse,
  type ShipmentStatus,
  type ShipmentTransitionRequest,
  type StatusMapping,
} from '@orderbridge/contracts';
import type { AuthContext, Deps, MembershipContext } from '../../http/context.js';
import { AppError, problems } from '../../http/problem.js';
import { hmacBase64Url, safeEqual } from '../../infra/crypto.js';
import { isUniqueViolation, type Db, type Prisma, type Tx } from '../../infra/db.js';
import { uuidv7 } from '../../infra/ids.js';
import { recordAudit } from '../audit/index.js';
import { confirmActorInTx, type InTx, type Meta } from '../workspaces/index.js';
import { enqueueJobInTx } from '../jobs/index.js';
import { eventFingerprint, lockShipment } from './apply.js';
import {
  canCancel,
  canDeclareLost,
  isBeyondPickupReadiness,
  normalizeTrackingNumber,
} from './state-machine.js';

const uuid = z.uuid();

export const REEVALUATE_JOB = 'shipments.reevaluate_unmapped';

const SHIPMENT_INCLUDE = {
  carrierAccount: { select: { displayName: true } },
  order: { select: { orderNumber: true } },
} satisfies Prisma.ShipmentInclude;
type ShipmentRow = Prisma.ShipmentGetPayload<{ include: typeof SHIPMENT_INCLUDE }>;

const ACTIVE_EXCEPTION = { notIn: ['RESOLVED', 'CLOSED'] as ('RESOLVED' | 'CLOSED')[] };

function carrierDto(row: Prisma.CarrierAccountGetPayload<object>): CarrierAccount {
  return {
    id: row.id,
    carrierCode: row.carrierCode as CarrierAccount['carrierCode'],
    displayName: row.displayName,
    adapterMode: row.adapterMode,
    statusMappingVersion: row.statusMappingVersion,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    version: row.version,
  };
}

function manualTargets(
  status: ShipmentStatus,
  membership: Pick<MembershipContext, 'role'>,
): Shipment['allowedTransitions'] {
  if (!canReach(membership.role, 'shipment.manage')) return [];
  const out: Shipment['allowedTransitions'] = [];
  if (canCancel(status)) out.push('CANCELLED');
  if (canDeclareLost(status)) out.push('LOST');
  return out;
}

function shipmentDto(
  row: ShipmentRow,
  openExceptionCount: number,
  membership: Pick<MembershipContext, 'role'>,
): Shipment {
  return {
    id: row.id,
    orderId: row.orderId,
    orderNumber: row.order.orderNumber,
    carrierAccountId: row.carrierAccountId,
    carrierDisplayName: row.carrierAccount.displayName,
    trackingNumber: row.trackingNumber,
    status: row.status,
    lastEventAt: row.lastEventAt?.toISOString() ?? null,
    lastProgressAt: row.lastProgressAt.toISOString(),
    deliveryAttempts: row.deliveryAttempts,
    lostDeclaredByMerchant: row.lostDeclaredByMerchant,
    openExceptionCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
    allowedTransitions: manualTargets(row.status, membership),
  };
}

/** Facts the order state machine needs (O8 … O13), read in the caller's transaction. */
export interface OrderShipmentFacts {
  count: number;
  /** A shipment beyond READY_FOR_PICKUP (and not cancelled) exists: O8 is blocked, O9 allowed. */
  hasActiveShipment: boolean;
  /** At least one shipment reached PICKED_UP or later at some point (O12 evidence). */
  hasPickedUpShipment: boolean;
  /** Every shipment is CANCELLED or RETURNED (O10 without a manager decision). */
  allCancelledOrReturned: boolean;
  /** Every shipment is DELIVERED, RETURNED, CANCELLED or LOST (O13). */
  allTerminal: boolean;
  /** Latest time a shipment became DELIVERED or RETURNED (O13 waiting period). */
  lastDeliveredAt: Date | null;
}

export async function orderShipmentFacts(
  db: Db | Tx,
  workspaceId: string,
  orderId: string,
): Promise<OrderShipmentFacts> {
  const rows = await db.shipment.findMany({
    where: { workspaceId, orderId },
    select: { id: true, status: true },
  });
  const pickedUp = await db.shipmentEvent.count({
    where: {
      workspaceId,
      shipment: { orderId },
      applied: true,
      toStatus: { notIn: ['CREATED', 'READY_FOR_PICKUP', 'CANCELLED', 'UNKNOWN'] },
    },
  });
  const delivered = await db.shipmentEvent.aggregate({
    where: {
      workspaceId,
      shipment: { orderId },
      applied: true,
      toStatus: { in: ['DELIVERED', 'RETURNED'] },
    },
    // The carrier's event time: an import of an old delivery does not restart the waiting period.
    _max: { providerOccurredAt: true },
  });
  const terminal: ReadonlySet<ShipmentStatus> = new Set([
    'DELIVERED',
    'RETURNED',
    'CANCELLED',
    'LOST',
  ]);
  return {
    count: rows.length,
    hasActiveShipment: rows.some((row) => isBeyondPickupReadiness(row.status)),
    hasPickedUpShipment: pickedUp > 0,
    allCancelledOrReturned:
      rows.length > 0 &&
      rows.every((row) => row.status === 'CANCELLED' || row.status === 'RETURNED'),
    allTerminal: rows.every((row) => terminal.has(row.status)),
    lastDeliveredAt: delivered._max.providerOccurredAt ?? null,
  };
}

/**
 * O8 cascade (docs/02 §6.1): cancels the order's shipments still in CREATED/READY_FOR_PICKUP in the
 * caller's transaction, through the same S2 path a user takes. Returns how many were cancelled.
 */
export async function cancelPreHandoverShipmentsInTx(
  tx: Tx,
  input: {
    workspaceId: string;
    orderId: string;
    actorUserId: string;
    reason: string;
    requestId: string;
  },
  now: Date,
): Promise<number> {
  const rows = await tx.shipment.findMany({
    where: {
      workspaceId: input.workspaceId,
      orderId: input.orderId,
      status: { in: ['CREATED', 'READY_FOR_PICKUP'] },
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  let cancelled = 0;
  for (const row of rows) {
    const locked = await lockShipment(tx, input.workspaceId, row.id);
    if (!locked || !canCancel(locked.status)) continue;
    cancelled += 1;
    await writeManualTransition(tx, {
      workspaceId: input.workspaceId,
      shipment: locked,
      to: 'CANCELLED',
      note: `Order cancelled: ${input.reason}`,
      actorUserId: input.actorUserId,
      requestId: input.requestId,
      now,
    });
  }
  return cancelled;
}

/**
 * Locks every shipment of the order (id order, so concurrent callers cannot deadlock) before the
 * order service reads shipment facts for O8–O13. Carrier events apply under the same row lock, so
 * a pickup cannot land between the guard and the cascade.
 */
export async function lockOrderShipmentsInTx(
  tx: Tx,
  workspaceId: string,
  orderId: string,
): Promise<void> {
  await tx.$queryRaw`
    SELECT "id" FROM "shipments"
     WHERE "workspace_id" = ${workspaceId}::uuid AND "order_id" = ${orderId}::uuid
     ORDER BY "id" FOR UPDATE`;
}

async function writeManualTransition(
  tx: Tx,
  input: {
    workspaceId: string;
    shipment: { id: string; order_id: string; carrier_account_id: string; status: ShipmentStatus };
    to: 'CANCELLED' | 'LOST';
    note: string;
    actorUserId: string;
    requestId: string;
    now: Date;
  },
): Promise<void> {
  const manualId = uuidv7(input.now.getTime());
  await tx.shipmentEvent.create({
    data: {
      id: manualId,
      workspaceId: input.workspaceId,
      shipmentId: input.shipment.id,
      carrierAccountId: input.shipment.carrier_account_id,
      fingerprint: eventFingerprint({
        shipmentId: input.shipment.id,
        rawStatus: input.to,
        providerOccurredAt: input.now,
        providerSequence: null,
        location: null,
        providerEventKey: null,
        manualId,
      }),
      rawStatus: input.to === 'CANCELLED' ? 'MANUAL_CANCEL' : 'MANUAL_DECLARE_LOST',
      normalizedStatus: input.to,
      providerOccurredAt: input.now,
      providerOccurredRaw: input.now.toISOString(),
      receivedAt: input.now,
      source: 'MANUAL',
      applied: true,
      fromStatus: input.shipment.status,
      toStatus: input.to,
      note: input.note,
      actorUserId: input.actorUserId,
      requestId: input.requestId,
    },
  });
  await tx.shipment.update({
    where: { id: input.shipment.id },
    data: {
      status: input.to,
      lostDeclaredByMerchant: input.to === 'LOST' ? true : undefined,
      lastEventAt: input.now,
      lastProgressAt: input.now,
      version: { increment: 1 },
      updatedAt: input.now,
    },
  });
  await tx.outboxEvent.create({
    data: {
      workspaceId: input.workspaceId,
      aggregateType: 'shipment',
      aggregateId: input.shipment.id,
      eventType: input.to === 'CANCELLED' ? 'shipment.cancelled' : 'shipment.status_changed',
      payloadJson: {
        eventId: manualId,
        orderId: input.shipment.order_id,
        carrierAccountId: input.shipment.carrier_account_id,
        from: input.shipment.status,
        to: input.to,
        applied: true,
        reason: null,
        orderingConflict: false,
        source: 'MANUAL',
        declaredByMerchant: input.to === 'LOST',
      },
      requestId: input.requestId,
    },
  });
}

interface ListCursor {
  c: string;
  i: string;
  f: string;
}

export class ShipmentService {
  constructor(private readonly deps: Deps) {}

  private sign(domain: string, payload: object): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${hmacBase64Url(this.deps.config.sessionSecret, `${domain}:${body}`)}`;
  }

  private verify(domain: string, cursor: string): Record<string, unknown> {
    const [body, signature, extra] = cursor.split('.');
    if (
      !body ||
      !signature ||
      extra !== undefined ||
      !safeEqual(signature, hmacBase64Url(this.deps.config.sessionSecret, `${domain}:${body}`))
    ) {
      throw problems.malformed('The cursor is not valid.');
    }
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
  }

  // ---------------------------------------------------------------------------------------------
  // Carrier accounts and status mappings (FR-050 subset, FR-020)
  // ---------------------------------------------------------------------------------------------

  async listCarrierAccounts(membership: MembershipContext): Promise<CarrierAccount[]> {
    const rows = await this.deps.db.carrierAccount.findMany({
      where: { workspaceId: membership.workspaceId },
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
    });
    return rows.map(carrierDto);
  }

  async createCarrierAccount(
    membership: MembershipContext,
    auth: AuthContext,
    input: CreateCarrierAccountRequest,
    meta: Meta,
    inTx?: InTx<CarrierAccount>,
  ): Promise<CarrierAccount> {
    if (input.carrierCode === 'GENERIC_CSV' && input.adapterMode !== 'CSV') {
      throw problems.validation([
        {
          pointer: '/adapterMode',
          code: 'MODE_NOT_SUPPORTED',
          message: 'A generic carrier supports CSV files only.',
        },
      ]);
    }
    const existing = await this.deps.db.carrierAccount.findFirst({
      where: { workspaceId: membership.workspaceId, displayName: input.displayName },
      select: { id: true },
    });
    if (existing) throw problems.duplicate('A carrier account with this name already exists.');
    try {
      return await this.deps.db.$transaction(async (tx) => {
        await confirmActorInTx(tx, membership, 'shipment.manage');
        const row = await tx.carrierAccount.create({
          data: {
            workspaceId: membership.workspaceId,
            carrierCode: input.carrierCode,
            displayName: input.displayName,
            adapterMode: input.adapterMode,
            createdByUserId: auth.user.id,
          },
        });
        await recordAudit(tx, {
          workspaceId: membership.workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action: 'carrier_account.created',
          target: { type: 'carrier_account', id: row.id },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: { carrierCode: input.carrierCode, adapterMode: input.adapterMode },
        });
        const dto = carrierDto(row);
        await inTx?.(tx, dto);
        return dto;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw problems.duplicate('A carrier account with this name already exists.');
      }
      throw error;
    }
  }

  private async loadCarrier(db: Db | Tx, membership: MembershipContext, carrierAccountId: string) {
    if (!uuid.safeParse(carrierAccountId).success) throw problems.notFound();
    const row = await db.carrierAccount.findFirst({
      where: { id: carrierAccountId, workspaceId: membership.workspaceId },
    });
    if (!row) throw problems.notFound();
    return row;
  }

  async getStatusMapping(
    membership: MembershipContext,
    carrierAccountId: string,
    db: Db | Tx = this.deps.db,
  ): Promise<StatusMapping> {
    const carrier = await this.loadCarrier(db, membership, carrierAccountId);
    const entries = await db.statusMapping.findMany({
      where: {
        workspaceId: membership.workspaceId,
        carrierAccountId: carrier.id,
        version: carrier.statusMappingVersion,
      },
      orderBy: { rawCode: 'asc' },
    });
    const unmapped = await db.$queryRaw<{ raw: string; n: bigint }[]>`
      SELECT upper(btrim(e."raw_status")) AS "raw", count(*) AS "n"
        FROM "shipment_events" e
       WHERE e."workspace_id" = ${membership.workspaceId}::uuid
         AND e."carrier_account_id" = ${carrier.id}::uuid
         AND e."normalized_status" = 'UNKNOWN'
         AND NOT EXISTS (SELECT 1 FROM "shipment_events" r
                          WHERE r."workspace_id" = e."workspace_id" AND r."reevaluates_event_id" = e."id")
         AND NOT EXISTS (SELECT 1 FROM "status_mappings" m
                          WHERE m."carrier_account_id" = e."carrier_account_id"
                            AND m."version" = ${carrier.statusMappingVersion}
                            AND m."raw_code" = upper(btrim(e."raw_status")))
       GROUP BY 1 ORDER BY 2 DESC, 1 ASC LIMIT 200`;
    return {
      carrierAccountId: carrier.id,
      version: carrier.statusMappingVersion,
      entries: entries.map((entry) => ({
        rawCode: entry.rawCode,
        normalizedStatus:
          entry.normalizedStatus as StatusMapping['entries'][number]['normalizedStatus'],
      })),
      createdAt: entries[0]?.createdAt.toISOString() ?? null,
      unmappedCodes: unmapped.map((row) => ({ rawCode: row.raw, eventCount: Number(row.n) })),
    };
  }

  /** FR-020: a new version with the full set. Past events keep their stored normalized value. */
  async createStatusMappingVersion(
    membership: MembershipContext,
    auth: AuthContext,
    carrierAccountId: string,
    input: CreateStatusMappingVersionRequest,
    meta: Meta,
    inTx?: InTx<StatusMapping>,
  ): Promise<StatusMapping> {
    const seen = new Set<string>();
    const errors = [];
    for (const [index, entry] of input.entries.entries()) {
      if (seen.has(entry.rawCode)) {
        errors.push({
          pointer: `/entries/${index}/rawCode`,
          code: 'DUPLICATE_CODE',
          message: `${entry.rawCode} is mapped twice.`,
        });
      }
      seen.add(entry.rawCode);
    }
    if (errors.length > 0) throw problems.validation(errors);
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'status_mapping.manage');
      const locked = await tx.$queryRaw<{ status_mapping_version: number }[]>`
        SELECT "status_mapping_version" FROM "carrier_accounts"
         WHERE "workspace_id" = ${membership.workspaceId}::uuid AND "id" = ${carrierAccountId}::uuid
           FOR UPDATE`;
      if (!uuid.safeParse(carrierAccountId).success || locked.length === 0)
        throw problems.notFound();
      const current = locked[0]?.status_mapping_version ?? 0;
      if (current !== input.basedOnVersion) throw problems.versionConflict();
      const version = current + 1;
      await tx.statusMapping.createMany({
        data: input.entries.map((entry) => ({
          workspaceId: membership.workspaceId,
          carrierAccountId,
          version,
          rawCode: normalizeRawStatus(entry.rawCode),
          normalizedStatus: entry.normalizedStatus,
          createdByUserId: auth.user.id,
          requestId: meta.requestId,
        })),
      });
      await tx.carrierAccount.update({
        where: { id: carrierAccountId },
        data: { statusMappingVersion: version, version: { increment: 1 } },
      });
      await recordAudit(tx, {
        workspaceId: membership.workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'status_mapping.version_created',
        target: { type: 'carrier_account', id: carrierAccountId },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { version, entries: input.entries.length },
      });
      const dto = await this.getStatusMapping(membership, carrierAccountId, tx);
      await inTx?.(tx, dto);
      return dto;
    });
  }

  /**
   * FR-020 "explicit re-evaluation": queues one job that re-reads every unmapped event of this
   * carrier against the current mapping. A second request while one is queued returns that job.
   */
  async requestReevaluation(
    membership: MembershipContext,
    auth: AuthContext,
    carrierAccountId: string,
    meta: Meta,
    inTx?: InTx<{ jobId: string; alreadyQueued: boolean }>,
  ): Promise<{ jobId: string; alreadyQueued: boolean }> {
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'status_mapping.manage');
      const carrier = await this.loadCarrier(tx, membership, carrierAccountId);
      const job = await enqueueJobInTx(tx, {
        workspaceId: membership.workspaceId,
        type: REEVALUATE_JOB,
        payload: { carrierAccountId: carrier.id, mappingVersion: carrier.statusMappingVersion },
        idempotencyKey: `${carrier.id}:v${carrier.statusMappingVersion}`,
        now: this.deps.now(),
      });
      await recordAudit(tx, {
        workspaceId: membership.workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'status_mapping.reevaluation_requested',
        target: { type: 'carrier_account', id: carrier.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { mappingVersion: carrier.statusMappingVersion, alreadyQueued: !job.created },
      });
      const dto = { jobId: job.id, alreadyQueued: !job.created };
      await inTx?.(tx, dto);
      return dto;
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Shipments (FR-018, S1, S2, S5)
  // ---------------------------------------------------------------------------------------------

  private async openExceptionCounts(
    db: Db | Tx,
    workspaceId: string,
    shipmentIds: string[],
  ): Promise<Map<string, number>> {
    if (shipmentIds.length === 0) return new Map();
    const rows = await db.$queryRaw<{ shipment_id: string; n: bigint }[]>`
      SELECT "shipment_id", count(*) AS "n" FROM "exceptions"
       WHERE "workspace_id" = ${workspaceId}::uuid
         AND "shipment_id" = ANY(${shipmentIds}::uuid[])
         AND "status" NOT IN ('RESOLVED', 'CLOSED')
       GROUP BY "shipment_id"`;
    return new Map(rows.map((row) => [row.shipment_id, Number(row.n)]));
  }

  private async loadDto(db: Db | Tx, membership: MembershipContext, shipmentId: string) {
    if (!uuid.safeParse(shipmentId).success) throw problems.notFound();
    const row = await db.shipment.findFirst({
      where: { id: shipmentId, workspaceId: membership.workspaceId },
      include: SHIPMENT_INCLUDE,
    });
    if (!row) throw problems.notFound();
    const counts = await this.openExceptionCounts(db, membership.workspaceId, [row.id]);
    return shipmentDto(row, counts.get(row.id) ?? 0, membership);
  }

  async get(membership: MembershipContext, shipmentId: string): Promise<Shipment> {
    return this.loadDto(this.deps.db, membership, shipmentId);
  }

  /** S1: tracking number unique per (workspace, carrier account) among non-cancelled shipments. */
  async create(
    membership: MembershipContext,
    auth: AuthContext,
    orderId: string,
    input: CreateShipmentRequest,
    meta: Meta,
    inTx?: InTx<Shipment>,
  ): Promise<Shipment> {
    const normalized = normalizeTrackingNumber(input.trackingNumber);
    if (!normalized) {
      throw problems.validation([
        {
          pointer: '/trackingNumber',
          code: 'TRACKING_INVALID',
          message:
            'Use letters, digits, dots, slashes or underscores (spaces and dashes are ignored).',
        },
      ]);
    }
    if (!uuid.safeParse(orderId).success) throw problems.notFound();
    const workspaceId = membership.workspaceId;
    const now = this.deps.now();
    try {
      return await this.deps.db.$transaction(async (tx) => {
        const actor = await confirmActorInTx(tx, membership, 'shipment.manage');
        const locked = await tx.$queryRaw<{ id: string; status: string; order_number: number }[]>`
          SELECT "id", "status"::text AS "status", "order_number" FROM "orders"
           WHERE "workspace_id" = ${workspaceId}::uuid AND "id" = ${orderId}::uuid FOR SHARE`;
        const order = locked[0];
        if (!order) throw problems.notFound();
        if (order.status === 'CANCELLED' || order.status === 'CLOSED' || order.status === 'DRAFT') {
          throw problems.illegalTransition(
            order.status === 'DRAFT'
              ? 'Confirm the order before adding a shipment.'
              : `A shipment cannot be added to a ${order.status.toLowerCase()} order.`,
            order.status,
            [],
          );
        }
        const carrier = await tx.carrierAccount.findFirst({
          where: { id: input.carrierAccountId, workspaceId, isActive: true },
          select: { id: true },
        });
        if (!carrier) {
          throw problems.validation([
            {
              pointer: '/carrierAccountId',
              code: 'CARRIER_NOT_FOUND',
              message: 'Choose an active carrier account.',
            },
          ]);
        }
        const clash = await tx.shipment.findFirst({
          where: {
            workspaceId,
            carrierAccountId: carrier.id,
            trackingNumberNormalized: normalized,
            status: { not: 'CANCELLED' },
          },
          select: { id: true },
        });
        if (clash)
          throw problems.duplicate('This tracking number is already used with this carrier.');
        const row = await tx.shipment.create({
          data: {
            workspaceId,
            orderId: order.id,
            carrierAccountId: carrier.id,
            trackingNumber: input.trackingNumber,
            trackingNumberNormalized: normalized,
            status: 'CREATED',
            lastProgressAt: now,
            createdByUserId: auth.user.id,
            createdAt: now,
            updatedAt: now,
          },
          include: SHIPMENT_INCLUDE,
        });
        await tx.outboxEvent.create({
          data: {
            workspaceId,
            aggregateType: 'shipment',
            aggregateId: row.id,
            eventType: 'shipment.created',
            payloadJson: { orderId: order.id, carrierAccountId: carrier.id, to: 'CREATED' },
            requestId: meta.requestId,
          },
        });
        await recordAudit(tx, {
          workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action: 'shipment.created',
          target: { type: 'shipment', id: row.id },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: { orderNumber: order.order_number, carrierAccountId: carrier.id },
        });
        const dto = shipmentDto(row, 0, actor);
        await inTx?.(tx, dto);
        return dto;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw problems.duplicate('This tracking number is already used with this carrier.');
      }
      throw error;
    }
  }

  /** S2 (cancel) and S5 (declare lost) are the only manual transitions (docs/02 §6.2). */
  async transition(
    membership: MembershipContext,
    auth: AuthContext,
    shipmentId: string,
    input: ShipmentTransitionRequest,
    meta: Meta,
    inTx?: InTx<Shipment>,
  ): Promise<Shipment> {
    if (!uuid.safeParse(shipmentId).success) throw problems.notFound();
    const workspaceId = membership.workspaceId;
    const now = this.deps.now();
    return this.deps.db.$transaction(async (tx) => {
      const actor = await confirmActorInTx(tx, membership, 'shipment.manage');
      const locked = await lockShipment(tx, workspaceId, shipmentId);
      if (!locked) throw problems.notFound();
      if (locked.version !== input.expectedVersion) throw problems.versionConflict();
      const allowed = manualTargets(locked.status, actor);
      if (!allowed.includes(input.to)) {
        throw problems.illegalTransition(
          input.to === 'CANCELLED'
            ? 'A shipment can be cancelled only before the carrier has it.'
            : `A ${locked.status.toLowerCase()} shipment cannot be declared lost.`,
          locked.status,
          allowed,
        );
      }
      await writeManualTransition(tx, {
        workspaceId,
        shipment: locked,
        to: input.to,
        note: input.reason,
        actorUserId: auth.user.id,
        requestId: meta.requestId,
        now,
      });
      await recordAudit(tx, {
        workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'shipment.transitioned',
        target: { type: 'shipment', id: locked.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { from: locked.status, to: input.to },
      });
      const dto = await this.loadDto(tx, actor, locked.id);
      await inTx?.(tx, dto);
      return dto;
    });
  }

  /** Newest first, keyset on (created_at, id). Cursor is signed and bound to the filters. */
  async list(
    membership: MembershipContext,
    query: ShipmentListQuery,
  ): Promise<ShipmentListResponse> {
    const workspaceId = membership.workspaceId;
    const filterKey = JSON.stringify([
      query.status ?? null,
      query.carrierAccountId ?? null,
      query.orderId ?? null,
      query.stuck ?? null,
      query.q ?? null,
      query.from ?? null,
      query.to ?? null,
      query.governorate ?? null,
    ]);
    let after: ListCursor | null = null;
    if (query.cursor) {
      const parsed = this.verify('shipments-cursor', query.cursor) as unknown as ListCursor;
      if (typeof parsed.c !== 'string' || !uuid.safeParse(parsed.i).success) {
        throw problems.malformed('The cursor is not valid.');
      }
      if (parsed.f !== filterKey) {
        throw new AppError(
          400,
          'CURSOR_FILTER_MISMATCH',
          'Cursor does not match filters',
          'Start again from the first page.',
        );
      }
      after = parsed;
    }
    const where: Prisma.ShipmentWhereInput = { workspaceId };
    const and: Prisma.ShipmentWhereInput[] = [];
    if (query.status) where.status = { in: query.status };
    if (query.carrierAccountId) where.carrierAccountId = query.carrierAccountId;
    if (query.orderId) where.orderId = query.orderId;
    if (query.q) {
      const prefix = normalizeTrackingNumber(query.q);
      where.trackingNumberNormalized = prefix ? { startsWith: prefix } : { equals: '\u0000' };
    }
    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lt: new Date(query.to) } : {}),
      };
    }
    if (query.governorate) {
      // The address governorate is free text; match its distinct spellings with the same rule as
      // the Overview aggregate (shipment-aggregates.ts), then filter on those exact texts.
      const spellings = await this.deps.db.$queryRaw<{ governorate: string }[]>`
        SELECT DISTINCT o."shipping_address_json"->>'governorate' AS "governorate"
          FROM "orders" o
         WHERE o."workspace_id" = ${workspaceId}::uuid
           AND nullif(btrim(o."shipping_address_json"->>'governorate'), '') IS NOT NULL`;
      const matching = spellings
        .map((row) => row.governorate)
        .filter((text) => matchGovernorate(text.trim()) === query.governorate);
      and.push(
        matching.length > 0
          ? {
              order: {
                OR: matching.map((text) => ({
                  shippingAddressJson: { path: ['governorate'], equals: text },
                })),
              },
            }
          : { id: { in: [] } },
      );
    }
    if (query.stuck === 'true') {
      and.push({ exceptions: { some: { type: 'STUCK_IN_TRANSIT', status: ACTIVE_EXCEPTION } } });
    } else if (query.stuck === 'false') {
      and.push({ exceptions: { none: { type: 'STUCK_IN_TRANSIT', status: ACTIVE_EXCEPTION } } });
    }
    if (after) {
      const at = new Date(after.c);
      and.push({ OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: after.i } }] });
    }
    if (and.length > 0) where.AND = and;
    const rows = await this.deps.db.shipment.findMany({
      where,
      include: SHIPMENT_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);
    const counts = await this.openExceptionCounts(
      this.deps.db,
      workspaceId,
      page.map((row) => row.id),
    );
    const last = page[page.length - 1];
    return {
      data: page.map((row) => shipmentDto(row, counts.get(row.id) ?? 0, membership)),
      page: {
        nextCursor:
          hasMore && last
            ? this.sign('shipments-cursor', {
                c: last.createdAt.toISOString(),
                i: last.id,
                f: filterKey,
              })
            : null,
        hasMore,
        limit: query.limit,
      },
    };
  }

  /** FR-014: raw carrier history, newest received first; not-applied events stay visible. */
  async events(
    membership: MembershipContext,
    shipmentId: string,
    query: { limit: number; cursor?: string | undefined },
  ): Promise<{ data: ShipmentEvent[]; page: ShipmentListResponse['page'] }> {
    await this.loadDto(this.deps.db, membership, shipmentId);
    let after: { r: string; i: string } | null = null;
    if (query.cursor) {
      const parsed = this.verify('shipment-events-cursor', query.cursor);
      if (
        typeof parsed.r !== 'string' ||
        typeof parsed.i !== 'string' ||
        !uuid.safeParse(parsed.i).success ||
        parsed.s !== shipmentId
      ) {
        throw problems.malformed('The cursor is not valid.');
      }
      after = { r: parsed.r, i: parsed.i };
    }
    const rows = await this.deps.db.shipmentEvent.findMany({
      where: {
        workspaceId: membership.workspaceId,
        shipmentId,
        ...(after
          ? {
              OR: [
                { receivedAt: { lt: new Date(after.r) } },
                { receivedAt: new Date(after.r), id: { lt: after.i } },
              ],
            }
          : {}),
      },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);
    const actorIds = [...new Set(page.map((row) => row.actorUserId).filter(Boolean))] as string[];
    const users = actorIds.length
      ? await this.deps.db.user.findMany({
          where: { id: { in: actorIds } },
          select: { id: true, displayName: true },
        })
      : [];
    const names = new Map(users.map((user) => [user.id, user.displayName]));
    const last = page[page.length - 1];
    return {
      data: page.map((row) => ({
        id: row.id,
        rawStatus: row.rawStatus,
        normalizedStatus: row.normalizedStatus,
        mappingVersion: row.mappingVersion,
        providerOccurredAt: row.providerOccurredAt.toISOString(),
        receivedAt: row.receivedAt.toISOString(),
        source: row.source,
        applied: row.applied,
        notAppliedReason: (row.notAppliedReason as ShipmentEvent['notAppliedReason']) ?? null,
        fromStatus: row.fromStatus,
        toStatus: row.toStatus,
        location: row.location,
        note: row.note,
        importBatchId: row.importBatchId,
        reevaluatesEventId: row.reevaluatesEventId,
        actorDisplayName: row.actorUserId ? (names.get(row.actorUserId) ?? null) : null,
      })),
      page: {
        nextCursor:
          hasMore && last
            ? this.sign('shipment-events-cursor', {
                r: last.receivedAt.toISOString(),
                i: last.id,
                s: shipmentId,
              })
            : null,
        hasMore,
        limit: query.limit,
      },
    };
  }
}
