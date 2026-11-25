import { z } from 'zod';
import { EG_GOVERNORATE_CODES } from './geography.js';

/**
 * Shipments, carrier accounts and carrier status events (FR-018 … FR-021, docs/07 §3.4, docs/02
 * §6.2). Carrier integration is CSV-first (DR-010): there is no live adapter and no credential.
 */

export const SHIPMENT_STATUSES = [
  'CREATED',
  'READY_FOR_PICKUP',
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERY_FAILED',
  'DELIVERED',
  'RETURN_INITIATED',
  'RETURN_IN_TRANSIT',
  'RETURNED',
  'LOST',
  'CANCELLED',
  'UNKNOWN',
] as const;
export const ShipmentStatusSchema = z.enum(SHIPMENT_STATUSES);
export type ShipmentStatus = z.infer<typeof ShipmentStatusSchema>;

/** Statuses a mapping may target. `UNKNOWN` is what an unmapped code becomes, never a target. */
export const MAPPABLE_SHIPMENT_STATUSES = SHIPMENT_STATUSES.filter(
  (status) => status !== 'UNKNOWN',
) as Exclude<ShipmentStatus, 'UNKNOWN'>[];
export const MappableShipmentStatusSchema = z.enum(
  MAPPABLE_SHIPMENT_STATUSES as [ShipmentStatus, ...ShipmentStatus[]],
);

/** No carrier event moves a shipment out of these (docs/02 §6.2). `LOST` can still be found (S6). */
export const FINAL_SHIPMENT_STATUSES: readonly ShipmentStatus[] = ['CANCELLED', 'RETURNED'];
/** "Terminal" for order guards (O10, O13): the parcel's journey has ended. */
export const TERMINAL_SHIPMENT_STATUSES: readonly ShipmentStatus[] = [
  'DELIVERED',
  'RETURNED',
  'CANCELLED',
  'LOST',
];

export const CARRIER_CODES = ['GENERIC_CSV', 'BOSTA'] as const;
export const CarrierCodeSchema = z.enum(CARRIER_CODES);
export type CarrierCode = z.infer<typeof CarrierCodeSchema>;

/** `LIVE` does not exist in MVP (DR-010). `SIMULATED` reads invented fixture files only. */
export const CARRIER_ADAPTER_MODES = ['CSV', 'SIMULATED'] as const;
export const CarrierAdapterModeSchema = z.enum(CARRIER_ADAPTER_MODES);
export type CarrierAdapterMode = z.infer<typeof CarrierAdapterModeSchema>;

// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const plainText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !CONTROL.test(value), { message: 'Use visible characters only.' });

export const CarrierAccountSchema = z.object({
  id: z.uuid(),
  carrierCode: CarrierCodeSchema,
  displayName: z.string(),
  adapterMode: CarrierAdapterModeSchema,
  /** 0 until the first mapping version is saved. */
  statusMappingVersion: z.number().int(),
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
  version: z.number().int(),
});
export type CarrierAccount = z.infer<typeof CarrierAccountSchema>;
export const CarrierAccountResponseSchema = z.object({ data: CarrierAccountSchema });
export const CarrierAccountListResponseSchema = z.object({ data: z.array(CarrierAccountSchema) });

export const CreateCarrierAccountRequestSchema = z
  .object({
    carrierCode: CarrierCodeSchema,
    displayName: plainText(80),
    adapterMode: CarrierAdapterModeSchema,
  })
  .strict();
export type CreateCarrierAccountRequest = z.infer<typeof CreateCarrierAccountRequestSchema>;

/** Provider codes are compared trimmed and upper-cased. */
export function normalizeRawStatus(raw: string): string {
  return raw.trim().toUpperCase();
}

export const StatusMappingEntrySchema = z
  .object({
    rawCode: plainText(64).transform(normalizeRawStatus),
    normalizedStatus: MappableShipmentStatusSchema,
  })
  .strict();
export type StatusMappingEntry = z.infer<typeof StatusMappingEntrySchema>;

export const StatusMappingSchema = z.object({
  carrierAccountId: z.uuid(),
  /** 0 when no version exists yet. */
  version: z.number().int(),
  entries: z.array(
    z.object({ rawCode: z.string(), normalizedStatus: MappableShipmentStatusSchema }),
  ),
  createdAt: z.iso.datetime().nullable(),
  /** Codes seen in stored events with no mapping in this version, with how many events used them. */
  unmappedCodes: z.array(z.object({ rawCode: z.string(), eventCount: z.number().int() })),
});
export type StatusMapping = z.infer<typeof StatusMappingSchema>;
export const StatusMappingResponseSchema = z.object({ data: StatusMappingSchema });

/** A new version holds the complete set; it never edits an old one (FR-020). */
export const CreateStatusMappingVersionRequestSchema = z
  .object({
    entries: z.array(StatusMappingEntrySchema).min(1).max(300),
    /** The version the editor started from; a newer one makes this request stale (409). */
    basedOnVersion: z.number().int().min(0),
  })
  .strict();
export type CreateStatusMappingVersionRequest = z.infer<
  typeof CreateStatusMappingVersionRequestSchema
>;

export const ReevaluationResponseSchema = z.object({
  data: z.object({ jobId: z.uuid(), alreadyQueued: z.boolean() }),
});

export const SHIPMENT_MANUAL_TARGETS = ['CANCELLED', 'LOST'] as const;
export const ShipmentManualTargetSchema = z.enum(SHIPMENT_MANUAL_TARGETS);

export const ShipmentSchema = z.object({
  id: z.uuid(),
  orderId: z.uuid(),
  orderNumber: z.number().int(),
  carrierAccountId: z.uuid(),
  carrierDisplayName: z.string(),
  trackingNumber: z.string(),
  status: ShipmentStatusSchema,
  /** Last stored event of any kind: the "data as of" time. */
  lastEventAt: z.iso.datetime().nullable(),
  lastProgressAt: z.iso.datetime(),
  deliveryAttempts: z.number().int(),
  lostDeclaredByMerchant: z.boolean(),
  openExceptionCount: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  version: z.number().int(),
  /** Manual transitions this caller may request now (S2 cancel, S5 declare lost). */
  allowedTransitions: z.array(ShipmentManualTargetSchema),
});
export type Shipment = z.infer<typeof ShipmentSchema>;
export const ShipmentResponseSchema = z.object({ data: ShipmentSchema });

export const CreateShipmentRequestSchema = z
  .object({
    carrierAccountId: z.uuid(),
    trackingNumber: plainText(64),
  })
  .strict();
export type CreateShipmentRequest = z.infer<typeof CreateShipmentRequestSchema>;

export const ShipmentTransitionRequestSchema = z
  .object({
    to: ShipmentManualTargetSchema,
    reason: plainText(500),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type ShipmentTransitionRequest = z.infer<typeof ShipmentTransitionRequestSchema>;

/** Comma-separated statuses, for example `status=IN_TRANSIT,DELIVERY_FAILED`. */
const ShipmentStatusListSchema = z
  .string()
  .max(300)
  .transform((value, ctx) => {
    const parts = [...new Set(value.split(',').map((part) => part.trim()))].filter(Boolean);
    for (const part of parts) {
      if (!(SHIPMENT_STATUSES as readonly string[]).includes(part)) {
        ctx.addIssue({ code: 'custom', message: `Unknown status ${part.slice(0, 32)}` });
        return z.NEVER;
      }
    }
    return parts as ShipmentStatus[];
  });

export const ShipmentListQuerySchema = z
  .object({
    status: ShipmentStatusListSchema.optional(),
    carrierAccountId: z.uuid().optional(),
    orderId: z.uuid().optional(),
    /** Only shipments with an active `STUCK_IN_TRANSIT` exception. */
    stuck: z.enum(['true', 'false']).optional(),
    /** Tracking-number prefix (normalized like stored numbers). */
    q: z.string().trim().min(1).max(64).optional(),
    /**
     * Governorate of the order's shipping address (ISO 3166-2:EG), matched with the same rule as
     * the Overview map aggregate, so a map drill-down lists exactly the shipments it counted.
     */
    governorate: z.enum(EG_GOVERNORATE_CODES).optional(),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().max(512).optional(),
  })
  .strict();
export type ShipmentListQuery = z.infer<typeof ShipmentListQuerySchema>;

const PageSchema = z.object({
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
  limit: z.number().int(),
});

export const ShipmentListResponseSchema = z.object({
  data: z.array(ShipmentSchema),
  page: PageSchema,
});
export type ShipmentListResponse = z.infer<typeof ShipmentListResponseSchema>;

export const SHIPMENT_EVENT_SOURCES = ['CSV', 'ADAPTER', 'MANUAL', 'REEVALUATION'] as const;
export const NOT_APPLIED_REASONS = ['UNMAPPED', 'OUT_OF_ORDER', 'ILLEGAL_TRANSITION'] as const;
export const NotAppliedReasonSchema = z.enum(NOT_APPLIED_REASONS);
export type NotAppliedReason = z.infer<typeof NotAppliedReasonSchema>;

export const ShipmentEventSchema = z.object({
  id: z.uuid(),
  rawStatus: z.string(),
  normalizedStatus: ShipmentStatusSchema,
  mappingVersion: z.number().int().nullable(),
  providerOccurredAt: z.iso.datetime(),
  receivedAt: z.iso.datetime(),
  source: z.enum(SHIPMENT_EVENT_SOURCES),
  applied: z.boolean(),
  notAppliedReason: NotAppliedReasonSchema.nullable(),
  fromStatus: ShipmentStatusSchema,
  toStatus: ShipmentStatusSchema,
  location: z.string().nullable(),
  note: z.string().nullable(),
  importBatchId: z.uuid().nullable(),
  reevaluatesEventId: z.uuid().nullable(),
  actorDisplayName: z.string().nullable(),
});
export type ShipmentEvent = z.infer<typeof ShipmentEventSchema>;

export const ShipmentEventsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().max(512).optional(),
  })
  .strict();
export const ShipmentEventsResponseSchema = z.object({
  data: z.array(ShipmentEventSchema),
  page: PageSchema,
});

// ------------------------------------------------------------------------------------------------
// Carrier status CSV import (FR-019, SCR-09 carrier-status kind)
// ------------------------------------------------------------------------------------------------

export const SHIPMENT_EVENT_IMPORT_FIELDS = [
  'trackingNumber',
  'status',
  'occurredAt',
  'eventId',
  'sequence',
  'location',
] as const;
export type ShipmentEventImportField = (typeof SHIPMENT_EVENT_IMPORT_FIELDS)[number];
export const REQUIRED_SHIPMENT_EVENT_IMPORT_FIELDS: readonly ShipmentEventImportField[] = [
  'trackingNumber',
  'status',
  'occurredAt',
];
export const SHIPMENT_EVENT_TEMPLATE_HEADERS: Readonly<Record<ShipmentEventImportField, string>> = {
  trackingNumber: 'tracking_number',
  status: 'status',
  occurredAt: 'occurred_at',
  eventId: 'event_id',
  sequence: 'sequence',
  location: 'location',
};

const HeaderNameSchema = z.string().min(1).max(200);
export const ShipmentEventImportMappingSchema = z
  .object(
    Object.fromEntries(
      SHIPMENT_EVENT_IMPORT_FIELDS.map((field) => [field, HeaderNameSchema.optional()]),
    ) as { [K in ShipmentEventImportField]: z.ZodOptional<typeof HeaderNameSchema> },
  )
  .strict();
export type ShipmentEventImportMapping = z.infer<typeof ShipmentEventImportMappingSchema>;

export const ShipmentEventImportUploadQuerySchema = z
  .object({
    carrierAccountId: z.uuid(),
    fileName: z.string().trim().min(1).max(255),
  })
  .strict();

export const ShipmentEventImportPreviewRequestSchema = z
  .object({
    encoding: z.enum(['utf-8', 'utf-8-bom', 'windows-1256']),
    delimiter: z.enum([',', ';', '\t']),
    dateFormat: z.enum(['ISO', 'DMY']),
    mapping: ShipmentEventImportMappingSchema,
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type ShipmentEventImportPreviewRequest = z.infer<
  typeof ShipmentEventImportPreviewRequestSchema
>;

export const ShipmentEventImportCommitRequestSchema = z
  .object({
    mode: z.enum(['ALL_OR_NOTHING', 'VALID_ROWS_ONLY']),
    previewRevision: z.number().int().positive(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type ShipmentEventImportCommitRequest = z.infer<
  typeof ShipmentEventImportCommitRequestSchema
>;

export const ShipmentEventImportBatchSchema = z.object({
  id: z.uuid(),
  kind: z.literal('SHIPMENT_EVENTS'),
  carrierAccountId: z.uuid(),
  carrierDisplayName: z.string(),
  status: z.enum(['UPLOADED', 'PARSED', 'COMMITTED', 'DISCARDED']),
  fileName: z.string(),
  fileSize: z.number().int(),
  detectedEncoding: z.enum(['utf-8', 'utf-8-bom', 'windows-1256']),
  detectedDelimiter: z.enum([',', ';', '\t']),
  options: z
    .object({
      encoding: z.enum(['utf-8', 'utf-8-bom', 'windows-1256']),
      delimiter: z.enum([',', ';', '\t']),
      dateFormat: z.enum(['ISO', 'DMY']),
      mapping: ShipmentEventImportMappingSchema,
    })
    .nullable(),
  headers: z.array(z.string()),
  sampleRows: z.array(z.array(z.string())),
  suggestedMapping: ShipmentEventImportMappingSchema,
  /** Times without an offset are read in this zone (the workspace time zone). */
  assumedTimeZone: z.string(),
  previewRevision: z.number().int(),
  counts: z.object({
    rows: z.number().int(),
    valid: z.number().int(),
    invalid: z.number().int(),
    duplicates: z.number().int(),
    imported: z.number().int(),
    /** Of the imported events: applied, and not applied by reason (FR-021). */
    applied: z.number().int(),
    notApplied: z.object({
      UNMAPPED: z.number().int(),
      OUT_OF_ORDER: z.number().int(),
      ILLEGAL_TRANSITION: z.number().int(),
    }),
    /** Valid rows whose status has no mapping yet: they are stored as UNKNOWN and not applied. */
    unmapped: z.number().int(),
  }),
  fileErrors: z.array(z.object({ code: z.string(), message: z.string() })),
  alreadyCommittedBatchId: z.uuid().nullable(),
  commitMode: z.enum(['ALL_OR_NOTHING', 'VALID_ROWS_ONLY']).nullable(),
  createdAt: z.iso.datetime(),
  committedAt: z.iso.datetime().nullable(),
  version: z.number().int(),
});
export type ShipmentEventImportBatch = z.infer<typeof ShipmentEventImportBatchSchema>;
export const ShipmentEventImportBatchResponseSchema = z.object({
  data: ShipmentEventImportBatchSchema,
});

export const SHIPMENT_EVENT_ROW_OUTCOMES = [
  'VALID',
  'INVALID',
  'DUPLICATE_IN_FILE',
  'ALREADY_EXISTS',
  'IMPORTED',
  'SKIPPED',
] as const;

export const ShipmentEventImportRowSchema = z.object({
  rowNo: z.number().int(),
  outcome: z.enum(SHIPMENT_EVENT_ROW_OUTCOMES),
  trackingNumber: z.string().nullable(),
  rawStatus: z.string().nullable(),
  normalizedStatus: ShipmentStatusSchema.nullable(),
  occurredAt: z.iso.datetime().nullable(),
  errors: z.array(
    z.object({ field: z.string().nullable(), code: z.string(), message: z.string() }),
  ),
  warnings: z.array(
    z.object({ field: z.string().nullable(), code: z.string(), message: z.string() }),
  ),
  shipmentId: z.uuid().nullable(),
});
export type ShipmentEventImportRow = z.infer<typeof ShipmentEventImportRowSchema>;

export const ShipmentEventImportRowsQuerySchema = z
  .object({
    filter: z.enum(['ALL', 'PROBLEMS', ...SHIPMENT_EVENT_ROW_OUTCOMES]).default('ALL'),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    after: z.coerce.number().int().min(0).default(0),
  })
  .strict();
export const ShipmentEventImportRowsResponseSchema = z.object({
  data: z.array(ShipmentEventImportRowSchema),
  page: z.object({
    nextAfter: z.number().int().nullable(),
    hasMore: z.boolean(),
    limit: z.number().int(),
  }),
});
