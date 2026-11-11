import {
  DEFAULT_BUSINESS_HOURS,
  DEFAULT_SLA_HOURS,
  DEFAULT_STUCK_AFTER_BUSINESS_DAYS,
  WEEKDAYS,
  type BusinessCalendar,
  type BusinessHours,
  type ExceptionSeverity,
  type SlaPolicies,
  type UpdateBusinessCalendarRequest,
  type UpdateSlaPoliciesRequest,
} from '@orderbridge/contracts';
import type { AuthContext, Deps, MembershipContext } from '../../http/context.js';
import { problems } from '../../http/problem.js';
import type { Db, Prisma, Tx } from '../../infra/db.js';
import { recordAudit } from '../audit/index.js';
import { confirmActorInTx, type InTx, type Meta } from '../workspaces/index.js';
import { calendarFrom, type Calendar } from './sla.js';

/**
 * Business calendar and SLA policies per workspace (FR-009 business-hours part, FR-027, DR-020).
 * No row means the approved defaults. Edits apply to due times computed after the edit; existing
 * due times are not moved (DR-020).
 */

export interface WorkspaceSla {
  calendar: Calendar;
  slaHours: Record<ExceptionSeverity, number>;
  stuckAfterBusinessDays: number;
}

function minuteOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}
function hhmmOf(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** Stored as {"SAT":[600,1080],...}; a missing day is closed. */
function hoursFromJson(json: unknown): BusinessHours {
  const value = (json ?? {}) as Record<string, unknown>;
  const out = {} as BusinessHours;
  for (const day of WEEKDAYS) {
    const window = value[day];
    out[day] =
      Array.isArray(window) && window.length === 2
        ? { open: hhmmOf(Number(window[0])), close: hhmmOf(Number(window[1])) }
        : null;
  }
  return out;
}

function hoursToJson(hours: BusinessHours): Prisma.InputJsonValue {
  const out: Record<string, [number, number]> = {};
  for (const day of WEEKDAYS) {
    const window = hours[day];
    if (window) out[day] = [minuteOf(window.open), minuteOf(window.close)];
  }
  return out;
}

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

export async function loadWorkspaceSla(db: Db | Tx, workspaceId: string): Promise<WorkspaceSla> {
  // Sequential on purpose: `db` may be a transaction, which has one connection, and pg refuses
  // overlapping queries on one client from pg 9 (it only warns in pg 8).
  const workspace = await db.workspace.findUnique({
    where: { id: workspaceId },
    select: { timezone: true },
  });
  const row = await db.businessCalendar.findUnique({ where: { workspaceId } });
  const holidays = await db.businessHoliday.findMany({
    where: { workspaceId },
    select: { holidayDate: true },
  });
  const policies = await db.slaPolicy.findMany({ where: { workspaceId } });
  const hours = row ? hoursFromJson(row.hoursJson) : DEFAULT_BUSINESS_HOURS;
  const slaHours: Record<ExceptionSeverity, number> = { ...DEFAULT_SLA_HOURS };
  for (const policy of policies) slaHours[policy.severity] = policy.hours;
  return {
    calendar: calendarFrom(
      workspace?.timezone ?? 'Africa/Cairo',
      hours,
      holidays.map((holiday) => isoDate(holiday.holidayDate)),
    ),
    slaHours,
    stuckAfterBusinessDays: row?.stuckAfterBusinessDays ?? DEFAULT_STUCK_AFTER_BUSINESS_DAYS,
  };
}

export class CalendarService {
  constructor(private readonly deps: Deps) {}

  async getCalendar(
    membership: MembershipContext,
    db: Db | Tx = this.deps.db,
  ): Promise<BusinessCalendar> {
    // Sequential: `db` may be a transaction (see loadWorkspaceSla).
    const workspace = await db.workspace.findUnique({
      where: { id: membership.workspaceId },
      select: { timezone: true },
    });
    const row = await db.businessCalendar.findUnique({
      where: { workspaceId: membership.workspaceId },
    });
    const holidays = await db.businessHoliday.findMany({
      where: { workspaceId: membership.workspaceId },
      orderBy: { holidayDate: 'asc' },
    });
    return {
      timeZone: workspace?.timezone ?? 'Africa/Cairo',
      hours: row ? hoursFromJson(row.hoursJson) : DEFAULT_BUSINESS_HOURS,
      holidays: holidays.map((holiday) => ({
        date: isoDate(holiday.holidayDate),
        name: holiday.name,
      })),
      stuckAfterBusinessDays: row?.stuckAfterBusinessDays ?? DEFAULT_STUCK_AFTER_BUSINESS_DAYS,
      isDefault: !row,
      version: row?.version ?? 0,
    };
  }

  async updateCalendar(
    membership: MembershipContext,
    auth: AuthContext,
    input: UpdateBusinessCalendarRequest,
    meta: Meta,
    inTx?: InTx<BusinessCalendar>,
  ): Promise<BusinessCalendar> {
    if (!WEEKDAYS.some((day) => input.hours[day] !== null)) {
      throw problems.validation([
        { pointer: '/hours', code: 'NO_OPEN_DAY', message: 'Open at least one day a week.' },
      ]);
    }
    const dates = new Set<string>();
    const errors = [];
    for (const [index, holiday] of input.holidays.entries()) {
      if (dates.has(holiday.date)) {
        errors.push({
          pointer: `/holidays/${index}/date`,
          code: 'DUPLICATE_DATE',
          message: 'This date is listed twice.',
        });
      }
      dates.add(holiday.date);
    }
    if (errors.length > 0) throw problems.validation(errors);
    const workspaceId = membership.workspaceId;
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'workspace.settings.manage');
      const current = await tx.$queryRaw<{ version: number }[]>`
        SELECT "version" FROM "business_calendars" WHERE "workspace_id" = ${workspaceId}::uuid FOR UPDATE`;
      const version = current[0]?.version ?? 0;
      if (version !== input.expectedVersion) throw problems.versionConflict();
      if (current.length === 0) {
        await tx.businessCalendar.create({
          data: {
            workspaceId,
            hoursJson: hoursToJson(input.hours),
            stuckAfterBusinessDays: input.stuckAfterBusinessDays,
            updatedByUserId: auth.user.id,
          },
        });
      } else {
        await tx.businessCalendar.update({
          where: { workspaceId },
          data: {
            hoursJson: hoursToJson(input.hours),
            stuckAfterBusinessDays: input.stuckAfterBusinessDays,
            updatedByUserId: auth.user.id,
            version: { increment: 1 },
          },
        });
      }
      await tx.businessHoliday.deleteMany({ where: { workspaceId } });
      if (input.holidays.length > 0) {
        await tx.businessHoliday.createMany({
          data: input.holidays.map((holiday) => ({
            workspaceId,
            holidayDate: new Date(`${holiday.date}T00:00:00Z`),
            name: holiday.name,
            createdByUserId: auth.user.id,
          })),
        });
      }
      await recordAudit(tx, {
        workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'business_calendar.updated',
        target: { type: 'workspace', id: workspaceId },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: {
          openDays: WEEKDAYS.filter((day) => input.hours[day] !== null).length,
          holidays: input.holidays.length,
          stuckAfterBusinessDays: input.stuckAfterBusinessDays,
        },
      });
      const dto = await this.getCalendar(membership, tx);
      await inTx?.(tx, dto);
      return dto;
    });
  }

  async getSlaPolicies(
    membership: MembershipContext,
    db: Db | Tx = this.deps.db,
  ): Promise<SlaPolicies> {
    const rows = await db.slaPolicy.findMany({ where: { workspaceId: membership.workspaceId } });
    const hours = { ...DEFAULT_SLA_HOURS } as SlaPolicies['hours'];
    for (const row of rows) hours[row.severity] = row.hours;
    return { hours, isDefault: rows.length === 0 };
  }

  async updateSlaPolicies(
    membership: MembershipContext,
    auth: AuthContext,
    input: UpdateSlaPoliciesRequest,
    meta: Meta,
    inTx?: InTx<SlaPolicies>,
  ): Promise<SlaPolicies> {
    const workspaceId = membership.workspaceId;
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'workspace.settings.manage');
      for (const severity of ['S1', 'S2', 'S3', 'S4'] as const) {
        await tx.slaPolicy.upsert({
          where: { workspaceId_severity: { workspaceId, severity } },
          create: {
            workspaceId,
            severity,
            hours: input.hours[severity],
            updatedByUserId: auth.user.id,
          },
          update: { hours: input.hours[severity], updatedByUserId: auth.user.id },
        });
      }
      await recordAudit(tx, {
        workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'sla_policies.updated',
        target: { type: 'workspace', id: workspaceId },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { ...input.hours },
      });
      const dto = await this.getSlaPolicies(membership, tx);
      await inTx?.(tx, dto);
      return dto;
    });
  }
}
