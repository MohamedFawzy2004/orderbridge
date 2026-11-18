import { z } from 'zod';
import type { Role } from './roles.js';

/**
 * Exception workflow and Action Center (FR-022 … FR-028, docs/02 §6.3, docs/07 §3.5).
 * Snooze and escalation are fields, not states (docs/02 §6.3, DR-037, DR-043).
 */

export const EXCEPTION_STATUSES = [
  'OPEN',
  'ASSIGNED',
  'IN_PROGRESS',
  'WAITING_EXTERNAL',
  'RESOLVED',
  'CLOSED',
] as const;
export const ExceptionStatusSchema = z.enum(EXCEPTION_STATUSES);
export type ExceptionStatus = z.infer<typeof ExceptionStatusSchema>;
export const ACTIVE_EXCEPTION_STATUSES: readonly ExceptionStatus[] = [
  'OPEN',
  'ASSIGNED',
  'IN_PROGRESS',
  'WAITING_EXTERNAL',
];

export const EXCEPTION_SEVERITIES = ['S1', 'S2', 'S3', 'S4'] as const;
export const ExceptionSeveritySchema = z.enum(EXCEPTION_SEVERITIES);
export type ExceptionSeverity = z.infer<typeof ExceptionSeveritySchema>;

export const EXCEPTION_CATEGORIES = [
  'LOGISTICS',
  'DATA',
  'COMMERCIAL',
  'RETURNS',
  'COD',
  'INTEGRATION',
] as const;
export const ExceptionCategorySchema = z.enum(EXCEPTION_CATEGORIES);
export type ExceptionCategory = z.infer<typeof ExceptionCategorySchema>;

/** Rule catalogue (docs/02 §6.3.1). M3 rules create only the logistics, data and commercial types. */
export const EXCEPTION_TYPES = [
  'DELIVERY_FAILED',
  'STUCK_IN_TRANSIT',
  'RETURN_TO_ORIGIN',
  'DELIVERY_REVERSED',
  'LOST_PARCEL',
  'ORDERING_CONFLICT',
  'UNMAPPED_STATUS',
  'CANCEL_AFTER_HANDOVER',
  'STOREFRONT_CONFLICT',
  'RETURN_OVERDUE',
  'COD_DISCREPANCY',
  'COD_NOT_REMITTED',
  'SYNC_FAILURE',
  'MANUAL',
] as const;
export const ExceptionTypeSchema = z.enum(EXCEPTION_TYPES);
export type ExceptionType = z.infer<typeof ExceptionTypeSchema>;

export interface ExceptionTypeRule {
  category: ExceptionCategory | null;
  severity: ExceptionSeverity | null;
  autoResolvable: boolean;
}

/** `MANUAL` takes the category and severity the user chooses. */
export const EXCEPTION_TYPE_RULES: Readonly<Record<ExceptionType, ExceptionTypeRule>> = {
  DELIVERY_FAILED: { category: 'LOGISTICS', severity: 'S2', autoResolvable: true },
  STUCK_IN_TRANSIT: { category: 'LOGISTICS', severity: 'S3', autoResolvable: true },
  RETURN_TO_ORIGIN: { category: 'LOGISTICS', severity: 'S2', autoResolvable: false },
  DELIVERY_REVERSED: { category: 'LOGISTICS', severity: 'S1', autoResolvable: false },
  LOST_PARCEL: { category: 'LOGISTICS', severity: 'S1', autoResolvable: false },
  ORDERING_CONFLICT: { category: 'DATA', severity: 'S2', autoResolvable: false },
  UNMAPPED_STATUS: { category: 'DATA', severity: 'S3', autoResolvable: true },
  CANCEL_AFTER_HANDOVER: { category: 'COMMERCIAL', severity: 'S2', autoResolvable: true },
  STOREFRONT_CONFLICT: { category: 'COMMERCIAL', severity: 'S2', autoResolvable: false },
  RETURN_OVERDUE: { category: 'RETURNS', severity: 'S3', autoResolvable: true },
  COD_DISCREPANCY: { category: 'COD', severity: 'S2', autoResolvable: true },
  COD_NOT_REMITTED: { category: 'COD', severity: 'S2', autoResolvable: true },
  SYNC_FAILURE: { category: 'INTEGRATION', severity: 'S2', autoResolvable: false },
  MANUAL: { category: null, severity: null, autoResolvable: false },
};

export const RESOLUTION_CODES = [
  'CUSTOMER_CONTACTED_REDELIVERY',
  'RETURNED_TO_STOCK',
  'CARRIER_CLAIM_FILED',
  'ORDER_CANCELLED',
  'DATA_CORRECTED',
  'MAPPING_ADDED',
  'PAYMENT_CONFIRMED',
  'WRITE_OFF_APPROVED',
  'FALSE_POSITIVE',
  'AUTO_CLEARED',
  'OTHER',
] as const;
export const ResolutionCodeSchema = z.enum(RESOLUTION_CODES);
export type ResolutionCode = z.infer<typeof ResolutionCodeSchema>;
/** Codes a person can choose. `AUTO_CLEARED` is set only by the system. */
export const USER_RESOLUTION_CODES = RESOLUTION_CODES.filter((code) => code !== 'AUTO_CLEARED');
export const UserResolutionCodeSchema = z.enum(
  USER_RESOLUTION_CODES as [ResolutionCode, ...ResolutionCode[]],
);
/** `OTHER` needs a note of at least this many characters (docs/02 §6.3.1). */
export const OTHER_NOTE_MIN = 20;

/** Reopen of a CLOSED exception is allowed for this many days after closing (E11). */
export const REOPEN_WINDOW_DAYS = 30;
/** Snooze limit (DR-043). */
export const SNOOZE_MAX_DAYS = 14;
/** "Due soon" threshold in business minutes (docs/02 §6.3.2). */
export const DUE_SOON_BUSINESS_MINUTES = 120;
/** Bulk limit (FR-028). */
export const BULK_MAX_ITEMS = 100;

export const EXCEPTION_VIEWS = [
  'all',
  'mine',
  'unassigned',
  'breached',
  'snoozed',
  'resolved',
] as const;
export const ExceptionViewSchema = z.enum(EXCEPTION_VIEWS);
export type ExceptionView = z.infer<typeof ExceptionViewSchema>;

/**
 * Category scope per role (docs/02 §5 and §6.3): FINANCE works on `COD` exceptions only. Other roles
 * with `exception.read` see every category.
 */
export function categoriesVisibleTo(role: Role): readonly ExceptionCategory[] {
  return role === 'FINANCE' ? ['COD'] : EXCEPTION_CATEGORIES;
}

// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !CONTROL.test(value), { message: 'Use visible characters only.' });

const PersonSchema = z.object({ id: z.uuid(), displayName: z.string() });

export const ExceptionListItemSchema = z.object({
  id: z.uuid(),
  exceptionNumber: z.number().int(),
  type: ExceptionTypeSchema,
  category: ExceptionCategorySchema,
  severity: ExceptionSeveritySchema,
  status: ExceptionStatusSchema,
  title: z.string(),
  assignee: PersonSchema.nullable(),
  slaDueAt: z.iso.datetime(),
  breachedAt: z.iso.datetime().nullable(),
  /** ≤ 2 business hours left and not breached, computed by the server at response time. */
  dueSoon: z.boolean(),
  snoozedUntil: z.iso.datetime().nullable(),
  escalatedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  order: z.object({ id: z.uuid(), orderNumber: z.number().int() }).nullable(),
  shipment: z
    .object({ id: z.uuid(), trackingNumber: z.string(), carrierDisplayName: z.string() })
    .nullable(),
  /** M4: the return an issue is about (`RETURN_OVERDUE`). */
  return: z.object({ id: z.uuid(), returnNumber: z.number().int() }).nullable(),
  version: z.number().int(),
});
export type ExceptionListItem = z.infer<typeof ExceptionListItemSchema>;

export const ExceptionCountsSchema = z.object({
  all: z.number().int(),
  mine: z.number().int(),
  unassigned: z.number().int(),
  breached: z.number().int(),
  snoozed: z.number().int(),
});
export type ExceptionCounts = z.infer<typeof ExceptionCountsSchema>;

export const ExceptionListQuerySchema = z
  .object({
    view: ExceptionViewSchema.default('all'),
    type: ExceptionTypeSchema.optional(),
    category: ExceptionCategorySchema.optional(),
    severity: ExceptionSeveritySchema.optional(),
    carrierAccountId: z.uuid().optional(),
    assigneeUserId: z.uuid().optional(),
    orderId: z.uuid().optional(),
    shipmentId: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().max(512).optional(),
  })
  .strict();
export type ExceptionListQuery = z.infer<typeof ExceptionListQuerySchema>;

/** FR-052 (M7 D-6): the Action Center filters without paging. Exceptions carry no contact details. */
export const ExceptionExportQuerySchema = ExceptionListQuerySchema.omit({
  limit: true,
  cursor: true,
}).strict();
export type ExceptionExportQuery = z.infer<typeof ExceptionExportQuerySchema>;

export const ExceptionListResponseSchema = z.object({
  data: z.array(ExceptionListItemSchema),
  counts: ExceptionCountsSchema,
  page: z.object({
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    limit: z.number().int(),
  }),
  /** Server time the list was computed at; the UI counts down from here. */
  asOf: z.iso.datetime(),
});
export type ExceptionListResponse = z.infer<typeof ExceptionListResponseSchema>;

export const EXCEPTION_ACTION_KINDS = [
  'OPENED',
  'ASSIGNED',
  'UNASSIGNED',
  'STARTED',
  'WAITING',
  'RESUMED',
  'RESOLVED',
  'CLOSED',
  'REOPENED',
  'SNOOZED',
  'UNSNOOZED',
  'ESCALATED',
  'BREACHED',
  'NOTE_ADDED',
  'LINKED',
] as const;

export const ExceptionActionSchema = z.object({
  id: z.uuid(),
  action: z.enum(EXCEPTION_ACTION_KINDS),
  fromStatus: ExceptionStatusSchema.nullable(),
  toStatus: ExceptionStatusSchema.nullable(),
  actorType: z.enum(['USER', 'SYSTEM']),
  actor: PersonSchema.nullable(),
  note: z.string().nullable(),
  details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  occurredAt: z.iso.datetime(),
});
export type ExceptionAction = z.infer<typeof ExceptionActionSchema>;

export const EXCEPTION_COMMANDS = [
  'claim',
  'assign',
  'unassign',
  'start',
  'wait',
  'resume',
  'resolve',
  'close',
  'reopen',
  'snooze',
  'unsnooze',
  'escalate',
  'addNote',
] as const;
export type ExceptionCommand = (typeof EXCEPTION_COMMANDS)[number];

export const ExceptionDetailSchema = ExceptionListItemSchema.extend({
  incidentKey: z.string(),
  evidence: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  snoozeReason: z.string().nullable(),
  followUpAt: z.iso.datetime().nullable(),
  resolutionCode: ResolutionCodeSchema.nullable(),
  firstActionAt: z.iso.datetime().nullable(),
  resolvedAt: z.iso.datetime().nullable(),
  closedAt: z.iso.datetime().nullable(),
  linkedFromExceptionId: z.uuid().nullable(),
  createdBy: PersonSchema.nullable(),
  actions: z.array(ExceptionActionSchema),
  /** Commands this caller may run now (role, scope and state applied). */
  allowedCommands: z.array(z.enum(EXCEPTION_COMMANDS)),
  /** Members who may be assigned this exception (category permission applied). */
  assignableMembers: z.array(PersonSchema),
});
export type ExceptionDetail = z.infer<typeof ExceptionDetailSchema>;
export const ExceptionDetailResponseSchema = z.object({ data: ExceptionDetailSchema });

export const CreateExceptionRequestSchema = z
  .object({
    title: text(200),
    category: ExceptionCategorySchema,
    severity: ExceptionSeveritySchema,
    orderId: z.uuid().optional(),
    shipmentId: z.uuid().optional(),
    /** Set when this exception continues a CLOSED one that can no longer be reopened (E11). */
    linkedFromExceptionId: z.uuid().optional(),
    note: text(4000).optional(),
  })
  .strict();
export type CreateExceptionRequest = z.infer<typeof CreateExceptionRequestSchema>;

const Version = z.number().int().positive();

/** `assigneeUserId: null` claims the exception for the caller (docs/07 §3.5). */
export const AssignExceptionRequestSchema = z
  .object({ assigneeUserId: z.uuid().nullable(), expectedVersion: Version })
  .strict();
export const UnassignExceptionRequestSchema = z.object({ expectedVersion: Version }).strict();

export const EXCEPTION_TRANSITION_TARGETS = [
  'IN_PROGRESS',
  'WAITING_EXTERNAL',
  'RESOLVED',
  'CLOSED',
  'OPEN',
] as const;
export const ExceptionTransitionRequestSchema = z
  .object({
    to: z.enum(EXCEPTION_TRANSITION_TARGETS),
    resolutionCode: UserResolutionCodeSchema.optional(),
    note: text(4000).optional(),
    followUpAt: z.iso.datetime({ offset: true }).optional(),
    expectedVersion: Version,
  })
  .strict();
export type ExceptionTransitionRequest = z.infer<typeof ExceptionTransitionRequestSchema>;

/** `until: null` ends a snooze. */
export const SnoozeExceptionRequestSchema = z
  .object({
    until: z.iso.datetime({ offset: true }).nullable(),
    reason: text(500).optional(),
    expectedVersion: Version,
  })
  .strict();
export type SnoozeExceptionRequest = z.infer<typeof SnoozeExceptionRequestSchema>;

/** DR-037: raises severity only; the due time never moves later. */
export const EscalateExceptionRequestSchema = z
  .object({ severity: ExceptionSeveritySchema, reason: text(500), expectedVersion: Version })
  .strict();
export type EscalateExceptionRequest = z.infer<typeof EscalateExceptionRequestSchema>;

export const ExceptionNoteRequestSchema = z.object({ body: text(4000) }).strict();

export const BULK_EXCEPTION_ACTIONS = [
  'assign',
  'unassign',
  'snooze',
  'unsnooze',
  'start',
  'resolve',
  'close',
] as const;
export const BulkExceptionRequestSchema = z
  .object({
    action: z.enum(BULK_EXCEPTION_ACTIONS),
    items: z
      .array(z.object({ id: z.uuid(), expectedVersion: Version }).strict())
      .min(1)
      .max(BULK_MAX_ITEMS),
    assigneeUserId: z.uuid().nullable().optional(),
    until: z.iso.datetime({ offset: true }).optional(),
    reason: text(500).optional(),
    resolutionCode: UserResolutionCodeSchema.optional(),
    note: text(4000).optional(),
  })
  .strict();
export type BulkExceptionRequest = z.infer<typeof BulkExceptionRequestSchema>;

export const BulkItemResultSchema = z.union([
  z.object({ id: z.uuid(), ok: z.literal(true), version: z.number().int() }),
  z.object({ id: z.uuid(), ok: z.literal(false), code: z.string(), detail: z.string() }),
]);
export const BulkExceptionResponseSchema = z.object({
  data: z.object({
    results: z.array(BulkItemResultSchema),
    succeeded: z.number().int(),
    failed: z.number().int(),
  }),
});
export type BulkExceptionResponse = z.infer<typeof BulkExceptionResponseSchema>;

// ------------------------------------------------------------------------------------------------
// Business calendar and SLA policies (FR-009 business hours, FR-027, DR-020)
// ------------------------------------------------------------------------------------------------

export const WEEKDAYS = ['SAT', 'SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

const HHMM = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$|^24:00$/, 'Use HH:MM (24-hour).');
export const DayHoursSchema = z
  .object({ open: HHMM, close: HHMM })
  .strict()
  .refine((value) => value.open < value.close, { message: 'Closing time must be after opening.' });

export const BusinessHoursSchema = z
  .object(
    Object.fromEntries(WEEKDAYS.map((day) => [day, DayHoursSchema.nullable()])) as {
      [K in Weekday]: z.ZodNullable<typeof DayHoursSchema>;
    },
  )
  .strict();
export type BusinessHours = z.infer<typeof BusinessHoursSchema>;

export const HolidaySchema = z.object({ date: z.iso.date(), name: text(80) }).strict();

export const BusinessCalendarSchema = z.object({
  timeZone: z.string(),
  hours: BusinessHoursSchema,
  holidays: z.array(z.object({ date: z.iso.date(), name: z.string() })),
  stuckAfterBusinessDays: z.number().int(),
  /** True while the approved defaults apply (no saved row yet). */
  isDefault: z.boolean(),
  version: z.number().int(),
});
export type BusinessCalendar = z.infer<typeof BusinessCalendarSchema>;
export const BusinessCalendarResponseSchema = z.object({ data: BusinessCalendarSchema });

export const UpdateBusinessCalendarRequestSchema = z
  .object({
    hours: BusinessHoursSchema,
    holidays: z.array(HolidaySchema).max(200),
    stuckAfterBusinessDays: z.number().int().min(1).max(30),
    /** 0 while the defaults apply. */
    expectedVersion: z.number().int().min(0),
  })
  .strict();
export type UpdateBusinessCalendarRequest = z.infer<typeof UpdateBusinessCalendarRequestSchema>;

export const SlaPoliciesSchema = z.object({
  hours: z.object({
    S1: z.number().int(),
    S2: z.number().int(),
    S3: z.number().int(),
    S4: z.number().int(),
  }),
  isDefault: z.boolean(),
});
export type SlaPolicies = z.infer<typeof SlaPoliciesSchema>;
export const SlaPoliciesResponseSchema = z.object({ data: SlaPoliciesSchema });

const SlaHours = z.number().int().min(1).max(1000);
export const UpdateSlaPoliciesRequestSchema = z
  .object({ hours: z.object({ S1: SlaHours, S2: SlaHours, S3: SlaHours, S4: SlaHours }).strict() })
  .strict();
export type UpdateSlaPoliciesRequest = z.infer<typeof UpdateSlaPoliciesRequestSchema>;

/** DR-020 defaults: Saturday–Thursday 10:00–18:00, Friday closed; S1 4 h, S2 8 h, S3 16 h, S4 40 h. */
export const DEFAULT_BUSINESS_HOURS: BusinessHours = {
  SAT: { open: '10:00', close: '18:00' },
  SUN: { open: '10:00', close: '18:00' },
  MON: { open: '10:00', close: '18:00' },
  TUE: { open: '10:00', close: '18:00' },
  WED: { open: '10:00', close: '18:00' },
  THU: { open: '10:00', close: '18:00' },
  FRI: null,
};
export const DEFAULT_SLA_HOURS = { S1: 4, S2: 8, S3: 16, S4: 40 } as const;
export const DEFAULT_STUCK_AFTER_BUSINESS_DAYS = 3;
