import { z } from 'zod';
import {
  DUE_SOON_BUSINESS_MINUTES,
  OTHER_NOTE_MIN,
  SNOOZE_MAX_DAYS,
  categoriesVisibleTo,
  type BulkExceptionRequest,
  type BulkExceptionResponse,
  type CreateExceptionRequest,
  type EscalateExceptionRequest,
  type ExceptionAction,
  type ExceptionCategory,
  type ExceptionCommand,
  type ExceptionCounts,
  type ExceptionDetail,
  type ExceptionExportQuery,
  type ExceptionListItem,
  type ExceptionListQuery,
  type ExceptionListResponse,
  type ExceptionSeverity,
  type ExceptionStatus,
  type ExceptionTransitionRequest,
  type ResolutionCode,
  type SnoozeExceptionRequest,
} from '@orderbridge/contracts';
import type { AuthContext, Deps, MembershipContext } from '../../http/context.js';
import {
  assertOperationalExport,
  collectForExport,
  exportFileName,
  exportTime,
  filterNames,
} from '../../http/exports.js';
import { AppError, problems } from '../../http/problem.js';
import { toCsv } from '../../infra/csv.js';
import { hmacBase64Url, safeEqual } from '../../infra/crypto.js';
import { Prisma, type Db, type Tx } from '../../infra/db.js';
import { errorForLog } from '../../infra/logger.js';
import { recordAudit } from '../audit/index.js';
import { confirmActorInTx, type InTx, type Meta } from '../workspaces/index.js';
import { loadWorkspaceSla } from './calendar.js';
import {
  allowedCommands,
  assignableRoles,
  canManage,
  canSee,
  isRaise,
  mayAssignTo,
  withinReopenWindow,
} from './lifecycle.js';
import { businessMinutesBetween, addBusinessMinutes, type Calendar } from './sla.js';
import {
  appendAction,
  lockException,
  openExceptionInTx,
  stampBreachIfDue,
  writeExceptionOutbox,
  type LockedException,
} from './store.js';

const uuid = z.uuid();
const ACTIVE: readonly ExceptionStatus[] = ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_EXTERNAL'];

const ITEM_INCLUDE = {
  order: { select: { id: true, orderNumber: true } },
  shipment: {
    select: { id: true, trackingNumber: true, carrierAccount: { select: { displayName: true } } },
  },
  return: { select: { id: true, returnNumber: true } },
} satisfies Prisma.ExceptionInclude;
type ItemRow = Prisma.ExceptionGetPayload<{ include: typeof ITEM_INCLUDE }>;

interface ActiveCursor {
  b: boolean;
  s: ExceptionSeverity;
  d: string;
  c: string;
  i: string;
  f: string;
}

interface ResolvedCursor {
  r: string;
  i: string;
  f: string;
}

type CommandResult = { version: number };

function conflictClaimed(): AppError {
  return new AppError(
    409,
    'ALREADY_CLAIMED',
    'Already claimed',
    'Someone else took this exception first. Reload to see who.',
  );
}

function notAllowed(row: LockedException, command: string, allowed: ExceptionCommand[]): AppError {
  return problems.illegalTransition(
    `You cannot ${command} this exception now.`,
    row.status,
    allowed,
  );
}

export class ExceptionService {
  constructor(private readonly deps: Deps) {}

  private sign(payload: object): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${hmacBase64Url(this.deps.config.sessionSecret, `exceptions-cursor:${body}`)}`;
  }

  private verify(cursor: string): Record<string, unknown> {
    const [body, signature, extra] = cursor.split('.');
    if (
      !body ||
      !signature ||
      extra !== undefined ||
      !safeEqual(
        signature,
        hmacBase64Url(this.deps.config.sessionSecret, `exceptions-cursor:${body}`),
      )
    ) {
      throw problems.malformed('The cursor is not valid.');
    }
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
  }

  private async names(db: Db | Tx, ids: (string | null)[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (unique.length === 0) return new Map();
    const users = await db.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, displayName: true },
    });
    return new Map(users.map((user) => [user.id, user.displayName]));
  }

  private item(
    row: ItemRow,
    names: Map<string, string>,
    calendar: Calendar,
    now: Date,
  ): ExceptionListItem {
    const active = ACTIVE.includes(row.status);
    const overdue = row.slaDueAt.getTime() < now.getTime();
    return {
      id: row.id,
      exceptionNumber: row.exceptionNumber,
      type: row.type as ExceptionListItem['type'],
      category: row.category,
      severity: row.severity,
      status: row.status,
      title: row.title,
      assignee: row.assigneeUserId
        ? { id: row.assigneeUserId, displayName: names.get(row.assigneeUserId) ?? 'Former member' }
        : null,
      slaDueAt: row.slaDueAt.toISOString(),
      breachedAt: row.breachedAt?.toISOString() ?? null,
      dueSoon:
        active &&
        !overdue &&
        row.breachedAt === null &&
        businessMinutesBetween(now, row.slaDueAt, calendar) <= DUE_SOON_BUSINESS_MINUTES,
      snoozedUntil:
        row.snoozedUntil && row.snoozedUntil.getTime() > now.getTime()
          ? row.snoozedUntil.toISOString()
          : null,
      escalatedAt: row.escalatedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      order: row.order ? { id: row.order.id, orderNumber: row.order.orderNumber } : null,
      return: row.return ? { id: row.return.id, returnNumber: row.return.returnNumber } : null,
      shipment: row.shipment
        ? {
            id: row.shipment.id,
            trackingNumber: row.shipment.trackingNumber,
            carrierDisplayName: row.shipment.carrierAccount.displayName,
          }
        : null,
      version: row.version,
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Action Center list (FR-024, docs/02 §6.3.3)
  // ---------------------------------------------------------------------------------------------

  private filterSql(membership: MembershipContext, query: ExceptionListQuery): Prisma.Sql {
    const parts: Prisma.Sql[] = [Prisma.sql`e."workspace_id" = ${membership.workspaceId}::uuid`];
    const visible = categoriesVisibleTo(membership.role);
    parts.push(Prisma.sql`e."category"::text = ANY(${[...visible]}::text[])`);
    if (query.type) parts.push(Prisma.sql`e."type" = ${query.type}`);
    if (query.category) parts.push(Prisma.sql`e."category"::text = ${query.category}`);
    if (query.severity) parts.push(Prisma.sql`e."severity"::text = ${query.severity}`);
    if (query.assigneeUserId)
      parts.push(Prisma.sql`e."assignee_user_id" = ${query.assigneeUserId}::uuid`);
    if (query.orderId) {
      parts.push(
        Prisma.sql`(e."order_id" = ${query.orderId}::uuid OR e."shipment_id" IN (
          SELECT s."id" FROM "shipments" s WHERE s."workspace_id" = e."workspace_id" AND s."order_id" = ${query.orderId}::uuid))`,
      );
    }
    if (query.shipmentId) parts.push(Prisma.sql`e."shipment_id" = ${query.shipmentId}::uuid`);
    if (query.carrierAccountId) {
      parts.push(Prisma.sql`(e."carrier_account_id" = ${query.carrierAccountId}::uuid OR e."shipment_id" IN (
        SELECT s."id" FROM "shipments" s WHERE s."workspace_id" = e."workspace_id" AND s."carrier_account_id" = ${query.carrierAccountId}::uuid))`);
    }
    return Prisma.join(parts, ' AND ');
  }

  private viewSql(view: ExceptionListQuery['view'], userId: string, now: Date): Prisma.Sql {
    const active = Prisma.sql`e."status" NOT IN ('RESOLVED', 'CLOSED')`;
    const awake = Prisma.sql`(e."snoozed_until" IS NULL OR e."snoozed_until" <= ${now}::timestamptz)`;
    switch (view) {
      case 'mine':
        return Prisma.sql`${active} AND ${awake} AND e."assignee_user_id" = ${userId}::uuid`;
      case 'unassigned':
        return Prisma.sql`${active} AND ${awake} AND e."status" = 'OPEN'`;
      case 'breached':
        return Prisma.sql`${active} AND ${awake} AND (e."breached_at" IS NOT NULL OR e."sla_due_at" < ${now}::timestamptz)`;
      case 'snoozed':
        return Prisma.sql`${active} AND e."snoozed_until" > ${now}::timestamptz`;
      case 'resolved':
        return Prisma.sql`e."status" IN ('RESOLVED', 'CLOSED')`;
      default:
        return Prisma.sql`${active} AND ${awake}`;
    }
  }

  async counts(
    db: Db | Tx,
    membership: MembershipContext,
    userId: string,
    query: ExceptionListQuery,
    now: Date,
  ): Promise<ExceptionCounts> {
    const where = this.filterSql(membership, query);
    const awake = Prisma.sql`(e."snoozed_until" IS NULL OR e."snoozed_until" <= ${now}::timestamptz)`;
    const rows = await db.$queryRaw<
      { all: bigint; mine: bigint; unassigned: bigint; breached: bigint; snoozed: bigint }[]
    >`
      SELECT count(*) FILTER (WHERE ${awake}) AS "all",
             count(*) FILTER (WHERE ${awake} AND e."assignee_user_id" = ${userId}::uuid) AS "mine",
             count(*) FILTER (WHERE ${awake} AND e."status" = 'OPEN') AS "unassigned",
             count(*) FILTER (WHERE ${awake} AND (e."breached_at" IS NOT NULL OR e."sla_due_at" < ${now}::timestamptz)) AS "breached",
             count(*) FILTER (WHERE e."snoozed_until" > ${now}::timestamptz) AS "snoozed"
        FROM "exceptions" e
       WHERE ${where} AND e."status" NOT IN ('RESOLVED', 'CLOSED')`;
    const row = rows[0];
    return {
      all: Number(row?.all ?? 0),
      mine: Number(row?.mine ?? 0),
      unassigned: Number(row?.unassigned ?? 0),
      breached: Number(row?.breached ?? 0),
      snoozed: Number(row?.snoozed ?? 0),
    };
  }

  /**
   * FR-052 (M7 D-6): the Action Center list as a formula-safe CSV, same view, filters and category
   * scope, at most 5,000 rows, audited. No contact columns.
   */
  async exportCsv(
    membership: MembershipContext,
    auth: AuthContext,
    query: ExceptionExportQuery,
    meta: Meta,
  ): Promise<{ csv: string; fileName: string }> {
    assertOperationalExport(membership);
    const rows = await collectForExport(
      (cursor, limit) => this.list(membership, auth, { ...query, limit, cursor }),
      'exceptions',
    );
    const header = [
      'exception_number',
      'type',
      'category',
      'severity',
      'status',
      'title',
      'assignee',
      'sla_due_at_utc',
      'breached_at_utc',
      'snoozed_until_utc',
      'escalated_at_utc',
      'created_at_utc',
      'updated_at_utc',
      'order_number',
      'tracking_number',
      'carrier',
      'return_number',
    ];
    const lines = rows.map((row) => [
      String(row.exceptionNumber),
      row.type,
      row.category,
      row.severity,
      row.status,
      row.title,
      row.assignee?.displayName ?? '',
      exportTime(row.slaDueAt),
      exportTime(row.breachedAt),
      exportTime(row.snoozedUntil),
      exportTime(row.escalatedAt),
      exportTime(row.createdAt),
      exportTime(row.updatedAt),
      row.order ? String(row.order.orderNumber) : '',
      row.shipment?.trackingNumber ?? '',
      row.shipment?.carrierDisplayName ?? '',
      row.return ? String(row.return.returnNumber) : '',
    ]);
    await recordAudit(this.deps.db, {
      workspaceId: membership.workspaceId,
      actor: { type: 'USER', userId: auth.user.id },
      action: 'export.created',
      target: { type: 'export', id: 'exceptions' },
      requestId: meta.requestId,
      ipHash: meta.ipHash,
      summary: {
        kind: 'EXCEPTIONS',
        rows: rows.length,
        includeContact: false,
        filters: filterNames(query, []),
      },
    });
    return {
      csv: toCsv([header, ...lines]),
      fileName: exportFileName('exceptions', this.deps.now()),
    };
  }

  async list(
    membership: MembershipContext,
    auth: AuthContext,
    query: ExceptionListQuery,
  ): Promise<ExceptionListResponse> {
    const now = this.deps.now();
    const userId = auth.user.id;
    const filterKey = JSON.stringify([
      query.view,
      query.type ?? null,
      query.category ?? null,
      query.severity ?? null,
      query.carrierAccountId ?? null,
      query.assigneeUserId ?? null,
      query.orderId ?? null,
      query.shipmentId ?? null,
    ]);
    const parsed = query.cursor ? this.verify(query.cursor) : null;
    if (parsed && parsed.f !== filterKey) {
      throw new AppError(
        400,
        'CURSOR_FILTER_MISMATCH',
        'Cursor does not match filters',
        'Start again from the first page.',
      );
    }
    const where = Prisma.sql`${this.filterSql(membership, query)} AND ${this.viewSql(query.view, userId, now)}`;
    const take = query.limit + 1;
    let ids: { id: string }[];
    if (query.view === 'resolved') {
      const after = parsed as ResolvedCursor | null;
      if (after && (typeof after.r !== 'string' || !uuid.safeParse(after.i).success)) {
        throw problems.malformed('The cursor is not valid.');
      }
      const keyset = after
        ? Prisma.sql`AND (e."updated_at", e."id") < (${new Date(after.r)}::timestamptz, ${after.i}::uuid)`
        : Prisma.empty;
      ids = await this.deps.db.$queryRaw<{ id: string }[]>`
        SELECT e."id" FROM "exceptions" e WHERE ${where} ${keyset}
         ORDER BY e."updated_at" DESC, e."id" DESC LIMIT ${take}`;
    } else {
      const after = parsed as ActiveCursor | null;
      if (
        after &&
        (typeof after.b !== 'boolean' ||
          !['S1', 'S2', 'S3', 'S4'].includes(after.s) ||
          typeof after.d !== 'string' ||
          typeof after.c !== 'string' ||
          !uuid.safeParse(after.i).success)
      ) {
        throw problems.malformed('The cursor is not valid.');
      }
      const keyset = after
        ? Prisma.sql`AND (e."breached_at" IS NULL, e."severity", e."sla_due_at", e."created_at", e."id")
              > (${after.b}, ${after.s}::"exception_severity", ${new Date(after.d)}::timestamptz,
                 ${new Date(after.c)}::timestamptz, ${after.i}::uuid)`
        : Prisma.empty;
      ids = await this.deps.db.$queryRaw<{ id: string }[]>`
        SELECT e."id" FROM "exceptions" e WHERE ${where} ${keyset}
         ORDER BY e."breached_at" IS NULL, e."severity", e."sla_due_at", e."created_at", e."id"
         LIMIT ${take}`;
    }
    const hasMore = ids.length > query.limit;
    const pageIds = ids.slice(0, query.limit).map((row) => row.id);
    const rows = pageIds.length
      ? await this.deps.db.exception.findMany({
          where: { id: { in: pageIds }, workspaceId: membership.workspaceId },
          include: ITEM_INCLUDE,
        })
      : [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    const ordered = pageIds.map((id) => byId.get(id)).filter((row): row is ItemRow => !!row);
    const [sla, names, counts] = await Promise.all([
      loadWorkspaceSla(this.deps.db, membership.workspaceId),
      this.names(
        this.deps.db,
        ordered.map((row) => row.assigneeUserId),
      ),
      this.counts(this.deps.db, membership, userId, query, now),
    ]);
    const last = ordered[ordered.length - 1];
    let nextCursor: string | null = null;
    if (hasMore && last) {
      nextCursor =
        query.view === 'resolved'
          ? this.sign({ r: last.updatedAt.toISOString(), i: last.id, f: filterKey })
          : this.sign({
              b: last.breachedAt === null,
              s: last.severity,
              d: last.slaDueAt.toISOString(),
              c: last.createdAt.toISOString(),
              i: last.id,
              f: filterKey,
            });
    }
    return {
      data: ordered.map((row) => this.item(row, names, sla.calendar, now)),
      counts,
      page: { nextCursor, hasMore, limit: query.limit },
      asOf: now.toISOString(),
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Detail (FR-026)
  // ---------------------------------------------------------------------------------------------

  private async loadVisible(db: Db | Tx, membership: MembershipContext, exceptionId: string) {
    if (!uuid.safeParse(exceptionId).success) throw problems.notFound();
    const row = await db.exception.findFirst({
      where: { id: exceptionId, workspaceId: membership.workspaceId },
      include: ITEM_INCLUDE,
    });
    // Out-of-scope categories are not revealed (404, like another workspace's records).
    if (!row || !canSee(membership.role, row.category)) throw problems.notFound();
    return row;
  }

  async get(
    membership: MembershipContext,
    auth: AuthContext,
    exceptionId: string,
    db: Db | Tx = this.deps.db,
  ): Promise<ExceptionDetail> {
    const now = this.deps.now();
    const row = await this.loadVisible(db, membership, exceptionId);
    const actions = await db.exceptionAction.findMany({
      where: { workspaceId: membership.workspaceId, exceptionId: row.id },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    const names = await this.names(db, [
      row.assigneeUserId,
      row.createdByUserId,
      ...actions.map((action) => action.actorUserId),
    ]);
    const sla = await loadWorkspaceSla(db, membership.workspaceId);
    const snoozed = row.snoozedUntil !== null && row.snoozedUntil.getTime() > now.getTime();
    const commands = allowedCommands({
      role: membership.role,
      userId: auth.user.id,
      status: row.status,
      category: row.category,
      severity: row.severity,
      assigneeUserId: row.assigneeUserId,
      closedAt: row.closedAt,
      snoozed,
      now,
    });
    let assignable: { id: string; displayName: string }[] = [];
    if (canManage(membership.role, row.category)) {
      const members = await db.membership.findMany({
        where: {
          workspaceId: membership.workspaceId,
          status: 'ACTIVE',
          role: { in: [...assignableRoles(row.category)] },
        },
        select: { role: true, user: { select: { id: true, displayName: true } } },
        orderBy: { user: { displayName: 'asc' } },
      });
      assignable = members
        .filter((member) => mayAssignTo(membership.role, row.category, member.role))
        .map((member) => ({ id: member.user.id, displayName: member.user.displayName }));
    }
    const evidence = (row.evidenceJson ?? {}) as ExceptionDetail['evidence'];
    return {
      ...this.item(row, names, sla.calendar, now),
      incidentKey: row.incidentKey,
      evidence,
      snoozeReason: snoozed ? row.snoozeReason : null,
      followUpAt: row.followUpAt?.toISOString() ?? null,
      resolutionCode: (row.resolutionCode as ResolutionCode | null) ?? null,
      firstActionAt: row.firstActionAt?.toISOString() ?? null,
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
      closedAt: row.closedAt?.toISOString() ?? null,
      linkedFromExceptionId: row.linkedFromExceptionId,
      createdBy: row.createdByUserId
        ? {
            id: row.createdByUserId,
            displayName: names.get(row.createdByUserId) ?? 'Former member',
          }
        : null,
      actions: actions.map((action): ExceptionAction => ({
        id: action.id,
        action: action.action as ExceptionAction['action'],
        fromStatus: action.fromStatus,
        toStatus: action.toStatus,
        actorType: action.actorType === 'USER' ? 'USER' : 'SYSTEM',
        actor: action.actorUserId
          ? {
              id: action.actorUserId,
              displayName: names.get(action.actorUserId) ?? 'Former member',
            }
          : null,
        note: action.note,
        details: (action.payloadJson ?? {}) as ExceptionAction['details'],
        occurredAt: action.occurredAt.toISOString(),
      })),
      allowedCommands: commands,
      assignableMembers: assignable,
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Manual creation (FR-023, E1)
  // ---------------------------------------------------------------------------------------------

  async create(
    membership: MembershipContext,
    auth: AuthContext,
    input: CreateExceptionRequest,
    meta: Meta,
    inTx?: InTx<ExceptionDetail>,
  ): Promise<ExceptionDetail> {
    if (!input.orderId && !input.shipmentId) {
      throw problems.validation([
        {
          pointer: '/orderId',
          code: 'LINK_REQUIRED',
          message: 'Link the exception to an order or a shipment.',
        },
      ]);
    }
    const workspaceId = membership.workspaceId;
    const now = this.deps.now();
    return this.deps.db.$transaction(async (tx) => {
      const actor = await confirmActorInTx(tx, membership, 'exception.create');
      if (actor.role === 'FINANCE' && input.category !== 'COD') {
        throw problems.forbidden('Finance can create COD exceptions only.');
      }
      let orderId = input.orderId ?? null;
      let carrierAccountId: string | null = null;
      if (input.shipmentId) {
        const shipment = await tx.shipment.findFirst({
          where: { id: input.shipmentId, workspaceId },
          select: { id: true, orderId: true, carrierAccountId: true },
        });
        if (!shipment) {
          throw problems.validation([
            { pointer: '/shipmentId', code: 'NOT_FOUND', message: 'Shipment not found.' },
          ]);
        }
        if (orderId && orderId !== shipment.orderId) {
          throw problems.validation([
            {
              pointer: '/shipmentId',
              code: 'MISMATCH',
              message: 'This shipment belongs to a different order.',
            },
          ]);
        }
        orderId = shipment.orderId;
        carrierAccountId = shipment.carrierAccountId;
      }
      if (orderId) {
        const order = await tx.order.findFirst({
          where: { id: orderId, workspaceId },
          select: { id: true },
        });
        if (!order) {
          throw problems.validation([
            { pointer: '/orderId', code: 'NOT_FOUND', message: 'Order not found.' },
          ]);
        }
      }
      if (input.linkedFromExceptionId) {
        const source = await tx.exception.findFirst({
          where: { id: input.linkedFromExceptionId, workspaceId },
          select: { id: true, category: true },
        });
        if (!source || !canSee(actor.role, source.category)) {
          throw problems.validation([
            {
              pointer: '/linkedFromExceptionId',
              code: 'NOT_FOUND',
              message: 'Exception to link from not found.',
            },
          ]);
        }
      }
      const opened = await openExceptionInTx(tx, {
        workspaceId,
        type: 'MANUAL',
        category: input.category,
        severity: input.severity,
        incidentKey: `manual:${crypto.randomUUID()}`,
        title: input.title,
        evidence: {},
        orderId,
        shipmentId: input.shipmentId ?? null,
        carrierAccountId,
        linkedFromExceptionId: input.linkedFromExceptionId ?? null,
        actor: { type: 'USER', userId: auth.user.id },
        note: input.note ?? null,
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        now,
      });
      const dto = await this.get(actor, auth, opened.id, tx);
      await inTx?.(tx, dto);
      return dto;
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Commands (E2–E11, snooze, escalate, notes). Each: lock, version, scope, write, action, audit.
  // ---------------------------------------------------------------------------------------------

  private async command(
    membership: MembershipContext,
    auth: AuthContext,
    exceptionId: string,
    expectedVersion: number | null,
    meta: Meta,
    body: (ctx: {
      tx: Tx;
      actor: MembershipContext;
      row: LockedException;
      allowed: ExceptionCommand[];
      now: Date;
    }) => Promise<void>,
    permission: Parameters<typeof confirmActorInTx>[2] = 'exception.transition',
    inTx?: InTx<ExceptionDetail>,
  ): Promise<CommandResult> {
    if (!uuid.safeParse(exceptionId).success) throw problems.notFound();
    const now = this.deps.now();
    return this.deps.db.$transaction(async (tx) => {
      const actor = await confirmActorInTx(tx, membership, permission);
      const row = await lockException(tx, membership.workspaceId, exceptionId);
      if (!row || !canSee(actor.role, row.category)) throw problems.notFound();
      if (expectedVersion !== null && row.version !== expectedVersion) {
        throw problems.versionConflict();
      }
      await stampBreachIfDue(tx, row, now);
      const allowed = allowedCommands({
        role: actor.role,
        userId: auth.user.id,
        status: row.status,
        category: row.category,
        severity: row.severity,
        assigneeUserId: row.assignee_user_id,
        closedAt: row.closed_at,
        snoozed: row.snoozed_until !== null && row.snoozed_until.getTime() > now.getTime(),
        now,
      });
      await body({ tx, actor, row, allowed, now });
      const after = await tx.exception.findUnique({
        where: { id: row.id },
        select: { version: true },
      });
      void meta;
      // The response is stored with the change, so a retried request replays it (F-M8-1).
      if (inTx) await inTx(tx, await this.get(actor, auth, row.id, tx));
      return { version: after?.version ?? row.version };
    });
  }

  private async audit(
    tx: Tx,
    auth: AuthContext,
    row: LockedException,
    action:
      | 'exception.assigned'
      | 'exception.unassigned'
      | 'exception.transitioned'
      | 'exception.snoozed'
      | 'exception.unsnoozed'
      | 'exception.escalated'
      | 'exception.note_added',
    meta: Meta,
    summary: Record<string, string | number | boolean | null>,
  ): Promise<void> {
    await recordAudit(tx, {
      workspaceId: row.workspace_id,
      actor: { type: 'USER', userId: auth.user.id },
      action,
      target: { type: 'exception', id: row.id },
      requestId: meta.requestId,
      ipHash: meta.ipHash,
      summary: { exceptionNumber: row.exception_number, ...summary },
    });
  }

  private firstAction(row: LockedException, now: Date): { firstActionAt?: Date } {
    return row.first_action_at ? {} : { firstActionAt: now };
  }

  /** E2/E3 (FR-025). `assigneeUserId: null` = claim for yourself; concurrent claims → one wins. */
  async assign(
    membership: MembershipContext,
    auth: AuthContext,
    exceptionId: string,
    input: { assigneeUserId: string | null; expectedVersion: number },
    meta: Meta,
    inTx?: InTx<ExceptionDetail>,
  ): Promise<CommandResult> {
    const claiming = input.assigneeUserId === null || input.assigneeUserId === auth.user.id;
    const target = input.assigneeUserId ?? auth.user.id;
    return this.command(
      membership,
      auth,
      exceptionId,
      null,
      meta,
      async ({ tx, actor, row, allowed, now }) => {
        if (row.version !== input.expectedVersion) {
          // A claim that lost the race: someone else assigned it first.
          if (claiming && row.assignee_user_id && row.assignee_user_id !== auth.user.id) {
            throw conflictClaimed();
          }
          throw problems.versionConflict();
        }
        const command = claiming ? 'claim' : 'assign';
        if (!allowed.includes(command)) throw notAllowed(row, command, allowed);
        if (row.assignee_user_id === target) {
          throw problems.illegalTransition(
            'This exception is already assigned to that person.',
            row.status,
            allowed,
          );
        }
        const member = await tx.membership.findFirst({
          where: { workspaceId: row.workspace_id, userId: target, status: 'ACTIVE' },
          select: { role: true },
        });
        if (!member || !mayAssignTo(actor.role, row.category, member.role)) {
          throw problems.validation([
            {
              pointer: '/assigneeUserId',
              code: 'ASSIGNEE_NOT_PERMITTED',
              message: 'Choose an active member whose role can work on this exception.',
            },
          ]);
        }
        await tx.exception.update({
          where: { id: row.id },
          data: {
            status: 'ASSIGNED',
            assigneeUserId: target,
            version: { increment: 1 },
            updatedAt: now,
            ...this.firstAction(row, now),
          },
        });
        await appendAction(tx, {
          workspaceId: row.workspace_id,
          exceptionId: row.id,
          action: 'ASSIGNED',
          fromStatus: row.status,
          toStatus: 'ASSIGNED',
          actor: { type: 'USER', userId: auth.user.id },
          payload: {
            assigneeUserId: target,
            previousAssigneeUserId: row.assignee_user_id,
            claim: claiming,
          },
          requestId: meta.requestId,
          occurredAt: now,
        });
        await writeExceptionOutbox(tx, {
          workspaceId: row.workspace_id,
          exceptionId: row.id,
          eventType: 'exception.assigned',
          payload: { type: row.type, assignee: target },
          requestId: meta.requestId,
        });
        await this.audit(tx, auth, row, 'exception.assigned', meta, {
          claim: claiming,
          from: row.status,
        });
      },
      'exception.assign',
      inTx,
    );
  }

  /** Back to OPEN from ASSIGNED (D7, BS-15). */
  async unassign(
    membership: MembershipContext,
    auth: AuthContext,
    exceptionId: string,
    input: { expectedVersion: number },
    meta: Meta,
    inTx?: InTx<ExceptionDetail>,
  ): Promise<CommandResult> {
    return this.command(
      membership,
      auth,
      exceptionId,
      input.expectedVersion,
      meta,
      async ({ tx, row, allowed, now }) => {
        if (!allowed.includes('unassign')) throw notAllowed(row, 'unassign', allowed);
        await tx.exception.update({
          where: { id: row.id },
          data: { status: 'OPEN', assigneeUserId: null, version: { increment: 1 }, updatedAt: now },
        });
        await appendAction(tx, {
          workspaceId: row.workspace_id,
          exceptionId: row.id,
          action: 'UNASSIGNED',
          fromStatus: row.status,
          toStatus: 'OPEN',
          actor: { type: 'USER', userId: auth.user.id },
          payload: { previousAssigneeUserId: row.assignee_user_id },
          requestId: meta.requestId,
          occurredAt: now,
        });
        await this.audit(tx, auth, row, 'exception.unassigned', meta, {});
      },
      'exception.assign',
      inTx,
    );
  }

  /** E4–E11 (docs/02 §6.3). */
  async transition(
    membership: MembershipContext,
    auth: AuthContext,
    exceptionId: string,
    input: ExceptionTransitionRequest,
    meta: Meta,
    inTx?: InTx<ExceptionDetail>,
  ): Promise<CommandResult> {
    // E10 (RESOLVED → IN_PROGRESS) is gated by `allowedCommands` (managers only) under the lock.
    const permission =
      input.to === 'CLOSED'
        ? 'exception.close'
        : input.to === 'OPEN'
          ? 'exception.reopen'
          : 'exception.transition';
    return this.command(
      membership,
      auth,
      exceptionId,
      input.expectedVersion,
      meta,
      async ({ tx, actor, row, allowed, now }) => {
        const from = row.status;
        let command: ExceptionCommand;
        let action: string;
        let eventType: string;
        const data: Prisma.ExceptionUpdateInput = {};
        const requireNote = (message: string) => {
          if (!input.note) {
            throw problems.validation([{ pointer: '/note', code: 'REQUIRED', message }]);
          }
        };
        if (input.to === 'IN_PROGRESS' && from === 'ASSIGNED') {
          command = 'start';
          action = 'STARTED';
          eventType = 'exception.started';
          data.snoozedUntil = null;
          data.snoozeReason = null;
        } else if (input.to === 'IN_PROGRESS' && from === 'WAITING_EXTERNAL') {
          command = 'resume';
          action = 'RESUMED';
          eventType = 'exception.resumed';
          data.followUpAt = null;
        } else if (input.to === 'IN_PROGRESS' && from === 'RESOLVED') {
          // E10: reopen a resolved exception. Without an assignee it goes to the reopening actor.
          command = 'reopen';
          action = 'REOPENED';
          eventType = 'exception.reopened';
          requireNote('Say why the exception is reopened.');
          data.resolutionCode = null;
          data.resolvedAt = null;
          if (!row.assignee_user_id) data.assigneeUserId = auth.user.id;
          if (!canManage(actor.role, row.category)) throw notAllowed(row, command, allowed);
        } else if (input.to === 'WAITING_EXTERNAL') {
          command = 'wait';
          action = 'WAITING';
          eventType = 'exception.waiting';
          requireNote('Say what you are waiting for.');
          if (!input.followUpAt || new Date(input.followUpAt).getTime() <= now.getTime()) {
            throw problems.validation([
              {
                pointer: '/followUpAt',
                code: 'FOLLOW_UP_IN_FUTURE',
                message: 'Choose a follow-up time in the future.',
              },
            ]);
          }
          data.followUpAt = new Date(input.followUpAt);
        } else if (input.to === 'RESOLVED') {
          command = 'resolve';
          action = 'RESOLVED';
          eventType = 'exception.resolved';
          if (!input.resolutionCode) {
            throw problems.validation([
              {
                pointer: '/resolutionCode',
                code: 'REQUIRED',
                message: 'Choose a resolution code.',
              },
            ]);
          }
          requireNote('Add a resolution note.');
          if (input.resolutionCode === 'OTHER' && (input.note?.length ?? 0) < OTHER_NOTE_MIN) {
            throw problems.validation([
              {
                pointer: '/note',
                code: 'NOTE_TOO_SHORT',
                message: `With "Other", describe the resolution in at least ${OTHER_NOTE_MIN} characters.`,
              },
            ]);
          }
          if (input.resolutionCode === 'WRITE_OFF_APPROVED' && row.category !== 'COD') {
            throw problems.validation([
              {
                pointer: '/resolutionCode',
                code: 'COD_ONLY',
                message: 'Write-off applies to COD exceptions only.',
              },
            ]);
          }
          if (
            input.resolutionCode === 'WRITE_OFF_APPROVED' &&
            actor.role !== 'OWNER' &&
            actor.role !== 'FINANCE'
          ) {
            throw problems.forbidden('Only Finance or an owner can approve a write-off.');
          }
          // E8 from OPEN/ASSIGNED by a person: false positive only.
          if (
            (from === 'OPEN' || from === 'ASSIGNED') &&
            input.resolutionCode !== 'FALSE_POSITIVE'
          ) {
            throw problems.validation([
              {
                pointer: '/resolutionCode',
                code: 'START_FIRST',
                message: 'Start work on the exception first, or resolve it as a false positive.',
              },
            ]);
          }
          data.resolutionCode = input.resolutionCode;
          data.resolvedAt = now;
          data.snoozedUntil = null;
          data.snoozeReason = null;
          data.followUpAt = null;
        } else if (input.to === 'CLOSED') {
          command = 'close';
          action = 'CLOSED';
          eventType = 'exception.closed';
          data.closedAt = now;
        } else if (input.to === 'OPEN' && from === 'CLOSED') {
          // E11: within 30 days, and only if the incident key is not active in another exception.
          command = 'reopen';
          action = 'REOPENED';
          eventType = 'exception.reopened';
          requireNote('Say why the exception is reopened.');
          if (!withinReopenWindow(row.closed_at, now)) {
            throw problems.illegalTransition(
              'This exception was closed more than 30 days ago. Create a new exception linked to it.',
              from,
              [],
            );
          }
          const twin = await tx.exception.findFirst({
            where: {
              workspaceId: row.workspace_id,
              incidentKey: row.incident_key,
              status: { notIn: ['RESOLVED', 'CLOSED'] },
            },
            select: { exceptionNumber: true },
          });
          if (twin) {
            throw problems.illegalTransition(
              `Exception #${twin.exceptionNumber} already tracks this incident.`,
              from,
              [],
            );
          }
          data.closedAt = null;
          data.resolutionCode = null;
          data.resolvedAt = null;
          data.assigneeUserId = null;
          data.followUpAt = null;
        } else {
          throw problems.illegalTransition(
            `An exception cannot move from ${from} to ${input.to}.`,
            from,
            allowed,
          );
        }
        if (!allowed.includes(command)) throw notAllowed(row, command, allowed);
        await tx.exception.update({
          where: { id: row.id },
          data: {
            ...data,
            status: input.to,
            version: { increment: 1 },
            updatedAt: now,
            ...this.firstAction(row, now),
          },
        });
        await appendAction(tx, {
          workspaceId: row.workspace_id,
          exceptionId: row.id,
          action,
          fromStatus: from,
          toStatus: input.to,
          actor: { type: 'USER', userId: auth.user.id },
          note: input.note ?? null,
          payload: {
            ...(input.resolutionCode ? { resolutionCode: input.resolutionCode } : {}),
            ...(input.followUpAt ? { followUpAt: new Date(input.followUpAt).toISOString() } : {}),
          },
          requestId: meta.requestId,
          occurredAt: now,
        });
        await writeExceptionOutbox(tx, {
          workspaceId: row.workspace_id,
          exceptionId: row.id,
          eventType,
          payload: {
            type: row.type,
            from,
            to: input.to,
            resolutionCode: input.resolutionCode ?? null,
          },
          requestId: meta.requestId,
        });
        await this.audit(tx, auth, row, 'exception.transitioned', meta, {
          from,
          to: input.to,
          resolutionCode: input.resolutionCode ?? null,
        });
      },
      permission,
      inTx,
    );
  }

  /** DR-043: OPEN/ASSIGNED only, reason required, at most 14 days. The SLA keeps running. */
  async snooze(
    membership: MembershipContext,
    auth: AuthContext,
    exceptionId: string,
    input: SnoozeExceptionRequest,
    meta: Meta,
    inTx?: InTx<ExceptionDetail>,
  ): Promise<CommandResult> {
    return this.command(
      membership,
      auth,
      exceptionId,
      input.expectedVersion,
      meta,
      async ({ tx, row, allowed, now }) => {
        if (input.until === null) {
          if (!allowed.includes('unsnooze')) throw notAllowed(row, 'unsnooze', allowed);
          await tx.exception.update({
            where: { id: row.id },
            data: {
              snoozedUntil: null,
              snoozeReason: null,
              version: { increment: 1 },
              updatedAt: now,
            },
          });
          await appendAction(tx, {
            workspaceId: row.workspace_id,
            exceptionId: row.id,
            action: 'UNSNOOZED',
            actor: { type: 'USER', userId: auth.user.id },
            requestId: meta.requestId,
            occurredAt: now,
          });
          await this.audit(tx, auth, row, 'exception.unsnoozed', meta, {});
          return;
        }
        if (!allowed.includes('snooze')) throw notAllowed(row, 'snooze', allowed);
        const until = new Date(input.until);
        const errors = [];
        if (!input.reason) {
          errors.push({ pointer: '/reason', code: 'REQUIRED', message: 'Say why you snooze it.' });
        }
        if (until.getTime() <= now.getTime()) {
          errors.push({
            pointer: '/until',
            code: 'IN_PAST',
            message: 'Choose a time in the future.',
          });
        } else if (until.getTime() - now.getTime() > SNOOZE_MAX_DAYS * 86_400_000) {
          errors.push({
            pointer: '/until',
            code: 'TOO_LONG',
            message: `Snooze for at most ${SNOOZE_MAX_DAYS} days.`,
          });
        }
        if (errors.length > 0) throw problems.validation(errors);
        await tx.exception.update({
          where: { id: row.id },
          data: {
            snoozedUntil: until,
            snoozeReason: input.reason ?? null,
            version: { increment: 1 },
            updatedAt: now,
            ...this.firstAction(row, now),
          },
        });
        await appendAction(tx, {
          workspaceId: row.workspace_id,
          exceptionId: row.id,
          action: 'SNOOZED',
          actor: { type: 'USER', userId: auth.user.id },
          note: input.reason ?? null,
          payload: { until: until.toISOString() },
          requestId: meta.requestId,
          occurredAt: now,
        });
        await this.audit(tx, auth, row, 'exception.snoozed', meta, { until: until.toISOString() });
      },
      undefined,
      inTx,
    );
  }

  /** DR-037: raise severity; due = min(current due, created_at + new severity's hours). */
  async escalate(
    membership: MembershipContext,
    auth: AuthContext,
    exceptionId: string,
    input: EscalateExceptionRequest,
    meta: Meta,
    inTx?: InTx<ExceptionDetail>,
  ): Promise<CommandResult> {
    return this.command(
      membership,
      auth,
      exceptionId,
      input.expectedVersion,
      meta,
      async ({ tx, row, allowed, now }) => {
        if (!allowed.includes('escalate')) throw notAllowed(row, 'escalate', allowed);
        if (!isRaise(row.severity, input.severity)) {
          throw problems.validation([
            {
              pointer: '/severity',
              code: 'NOT_A_RAISE',
              message: 'Escalation raises severity; choose a more severe level.',
            },
          ]);
        }
        const sla = await loadWorkspaceSla(tx, row.workspace_id);
        const candidate = addBusinessMinutes(
          row.created_at,
          sla.slaHours[input.severity] * 60,
          sla.calendar,
        );
        const due = candidate.getTime() < row.sla_due_at.getTime() ? candidate : row.sla_due_at;
        await tx.exception.update({
          where: { id: row.id },
          data: {
            severity: input.severity,
            slaDueAt: due,
            escalatedAt: now,
            version: { increment: 1 },
            updatedAt: now,
            ...this.firstAction(row, now),
          },
        });
        await appendAction(tx, {
          workspaceId: row.workspace_id,
          exceptionId: row.id,
          action: 'ESCALATED',
          actor: { type: 'USER', userId: auth.user.id },
          note: input.reason,
          payload: { from: row.severity, to: input.severity, slaDueAt: due.toISOString() },
          requestId: meta.requestId,
          occurredAt: now,
        });
        await this.audit(tx, auth, row, 'exception.escalated', meta, {
          from: row.severity,
          to: input.severity,
        });
        row.sla_due_at = due;
        await stampBreachIfDue(tx, row, now);
      },
      undefined,
      inTx,
    );
  }

  /** FR-017 on exceptions: append-only note as an action. */
  async addNote(
    membership: MembershipContext,
    auth: AuthContext,
    exceptionId: string,
    input: { body: string },
    meta: Meta,
    inTx?: InTx<ExceptionDetail>,
  ): Promise<CommandResult> {
    return this.command(
      membership,
      auth,
      exceptionId,
      null,
      meta,
      async ({ tx, row, allowed, now }) => {
        if (!allowed.includes('addNote')) throw notAllowed(row, 'add a note to', allowed);
        await appendAction(tx, {
          workspaceId: row.workspace_id,
          exceptionId: row.id,
          action: 'NOTE_ADDED',
          actor: { type: 'USER', userId: auth.user.id },
          note: input.body,
          requestId: meta.requestId,
          occurredAt: now,
        });
        await tx.exception.update({
          where: { id: row.id },
          data: { updatedAt: now, ...this.firstAction(row, now) },
        });
        await this.audit(tx, auth, row, 'exception.note_added', meta, {
          length: input.body.length,
        });
      },
      'note.create',
      inTx,
    );
  }

  /**
   * FR-028: each item is its own transaction with its own version check, scope check and audit
   * row. The response reports every item; nothing fails silently.
   */
  async bulk(
    membership: MembershipContext,
    auth: AuthContext,
    input: BulkExceptionRequest,
    meta: Meta,
  ): Promise<BulkExceptionResponse['data']> {
    const seen = new Set<string>();
    const results: BulkExceptionResponse['data']['results'] = [];
    for (const item of input.items) {
      if (seen.has(item.id)) {
        results.push({ id: item.id, ok: false, code: 'DUPLICATE', detail: 'Listed twice.' });
        continue;
      }
      seen.add(item.id);
      try {
        let result: CommandResult;
        switch (input.action) {
          case 'assign':
            result = await this.assign(
              membership,
              auth,
              item.id,
              {
                assigneeUserId: input.assigneeUserId ?? null,
                expectedVersion: item.expectedVersion,
              },
              meta,
            );
            break;
          case 'unassign':
            result = await this.unassign(membership, auth, item.id, item, meta);
            break;
          case 'snooze':
            result = await this.snooze(
              membership,
              auth,
              item.id,
              {
                until: input.until ?? new Date(0).toISOString(),
                reason: input.reason,
                expectedVersion: item.expectedVersion,
              },
              meta,
            );
            break;
          case 'unsnooze':
            result = await this.snooze(
              membership,
              auth,
              item.id,
              { until: null, expectedVersion: item.expectedVersion },
              meta,
            );
            break;
          case 'start':
            result = await this.transition(
              membership,
              auth,
              item.id,
              { to: 'IN_PROGRESS', expectedVersion: item.expectedVersion },
              meta,
            );
            break;
          case 'resolve':
            result = await this.transition(
              membership,
              auth,
              item.id,
              {
                to: 'RESOLVED',
                resolutionCode: input.resolutionCode,
                note: input.note,
                expectedVersion: item.expectedVersion,
              },
              meta,
            );
            break;
          case 'close':
            result = await this.transition(
              membership,
              auth,
              item.id,
              { to: 'CLOSED', expectedVersion: item.expectedVersion },
              meta,
            );
            break;
        }
        results.push({ id: item.id, ok: true, version: result.version });
      } catch (error) {
        if (error instanceof AppError) {
          results.push({
            id: item.id,
            ok: false,
            code: error.code,
            detail: error.detail ?? error.title,
          });
        } else {
          this.deps.logger.error(
            { err: errorForLog(error), exceptionId: item.id },
            'bulk item failed',
          );
          results.push({ id: item.id, ok: false, code: 'INTERNAL', detail: 'Unexpected error.' });
        }
      }
    }
    return {
      results,
      succeeded: results.filter((result) => result.ok).length,
      failed: results.filter((result) => !result.ok).length,
    };
  }
}

/**
 * D6 / DR-040: SUPPORT_AGENT may reveal contact details for an order linked (directly or through a
 * shipment) to an active exception assigned to them.
 */
export async function hasAssignedActiveException(
  db: Db | Tx,
  input: { workspaceId: string; userId: string; orderId?: string; customerId?: string },
): Promise<boolean> {
  const orderFilter: Prisma.OrderWhereInput = input.orderId
    ? { id: input.orderId }
    : { customerId: input.customerId ?? '00000000-0000-0000-0000-000000000000' };
  const count = await db.exception.count({
    where: {
      workspaceId: input.workspaceId,
      assigneeUserId: input.userId,
      status: { in: ['ASSIGNED', 'IN_PROGRESS', 'WAITING_EXTERNAL'] },
      OR: [{ order: orderFilter }, { shipment: { order: orderFilter } }],
    },
  });
  return count > 0;
}

export type { ExceptionCategory };
