import { z } from 'zod';
import {
  COD_REASON_CODES,
  SETTLEMENT_STATUSES,
  type CodReasonCode,
  type SettlementStatus,
} from './cod-rules.js';

/**
 * COD reconciliation API (FR-037…FR-044, docs/07 §3.7, docs/02 §6.5 and §7, DR-052). Amounts are
 * decimal strings of integer piasters, signed where a carrier line or an adjustment can be negative.
 * Nothing here moves money: no payment, transfer, refund or write-off exists in OrderBridge.
 */

/** Signed integer minor units as a decimal string, at most 15 digits (no floats, NFR-019). */
export const SignedMinorUnitsSchema = z
  .string()
  .regex(/^(0|-?[1-9][0-9]{0,14})$/, 'Must be a whole number of piasters');
const UnsignedMinorSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,14})$/, 'Must be a whole number of piasters (no decimals or signs)');
const DateOnlySchema = z.iso.date();
const PersonSchema = z.object({ id: z.uuid(), displayName: z.string() });
const reasonText = z.string().trim().min(3).max(1000);

export const CodReasonCodeSchema = z.enum(COD_REASON_CODES);
export const SettlementStatusSchema = z.enum(SETTLEMENT_STATUSES);
export type { CodReasonCode, SettlementStatus };

// ------------------------------------------------------------------------------------------------
// Fee agreements (FR-038)
// ------------------------------------------------------------------------------------------------

export const FEE_MODELS = ['COLLECT_FULL_DEDUCT_FEES'] as const;

export const FeeAgreementSchema = z.object({
  id: z.uuid(),
  carrierAccountId: z.uuid(),
  version: z.number().int(),
  model: z.enum(FEE_MODELS),
  fixedFeeMinor: UnsignedMinorSchema,
  percentFeeBps: z.number().int(),
  /** Recorded for reference; a failed-delivery fee on a statement line is `UNCONFIGURED_DEDUCTION`. */
  failedDeliveryFeeMinor: UnsignedMinorSchema.nullable(),
  feesBorneBy: z.literal('MERCHANT'),
  settlementWindowDays: z.number().int(),
  effectiveFrom: DateOnlySchema,
  /** The day before the next version starts, or null while this is the latest version. */
  effectiveTo: DateOnlySchema.nullable(),
  currency: z.literal('EGP'),
  note: z.string().nullable(),
  /** Set when a finalized statement used this version; it can then never be superseded backwards. */
  lockedAt: z.iso.datetime().nullable(),
  createdBy: PersonSchema.nullable(),
  createdAt: z.iso.datetime(),
});
export type FeeAgreement = z.infer<typeof FeeAgreementSchema>;
export const FeeAgreementListResponseSchema = z.object({ data: z.array(FeeAgreementSchema) });
export const FeeAgreementResponseSchema = z.object({ data: FeeAgreementSchema });

export const CreateFeeAgreementRequestSchema = z
  .object({
    model: z.enum(FEE_MODELS).default('COLLECT_FULL_DEDUCT_FEES'),
    fixedFeeMinor: UnsignedMinorSchema,
    percentFeeBps: z.number().int().min(0).max(10_000),
    failedDeliveryFeeMinor: UnsignedMinorSchema.optional(),
    settlementWindowDays: z.number().int().min(1).max(365).default(14),
    effectiveFrom: DateOnlySchema,
    note: z.string().trim().min(1).max(500).optional(),
    /** The latest version the user saw (0 when none exists); a newer one makes this a 409. */
    basedOnVersion: z.number().int().min(0),
  })
  .strict();
export type CreateFeeAgreementRequest = z.infer<typeof CreateFeeAgreementRequestSchema>;

// ------------------------------------------------------------------------------------------------
// Statement import (FR-037): upload → preview → commit, kind COD_STATEMENT
// ------------------------------------------------------------------------------------------------

export const COD_STATEMENT_IMPORT_FIELDS = [
  'trackingNumber',
  'lineKey',
  'collected',
  'fee',
  'adjustment',
  'otherDeductions',
  'netRemitted',
  'currency',
  'finalSettlement',
] as const;
export type CodStatementImportField = (typeof COD_STATEMENT_IMPORT_FIELDS)[number];
export const REQUIRED_COD_STATEMENT_IMPORT_FIELDS: readonly CodStatementImportField[] = [
  'trackingNumber',
  'netRemitted',
];
export const COD_STATEMENT_TEMPLATE_HEADERS: Readonly<Record<CodStatementImportField, string>> = {
  trackingNumber: 'tracking_number',
  lineKey: 'statement_line_id',
  collected: 'collected_amount',
  fee: 'fee',
  adjustment: 'adjustment',
  otherDeductions: 'other_deductions',
  netRemitted: 'net_remitted',
  currency: 'currency',
  finalSettlement: 'final_settlement',
};

const HeaderNameSchema = z.string().min(1).max(200);
export const CodStatementMappingSchema = z
  .object(
    Object.fromEntries(
      COD_STATEMENT_IMPORT_FIELDS.map((field) => [field, HeaderNameSchema.optional()]),
    ) as { [K in CodStatementImportField]: z.ZodOptional<typeof HeaderNameSchema> },
  )
  .strict();
export type CodStatementMapping = z.infer<typeof CodStatementMappingSchema>;

export const DecimalStyleSchema = z.enum(['DOT', 'COMMA']);

export const CodStatementUploadQuerySchema = z
  .object({
    carrierAccountId: z.uuid(),
    fileName: z.string().trim().min(1).max(255),
    /** Declares the file a corrected version of a committed statement (the same file may then repeat). */
    correctsStatementId: z.uuid().optional(),
  })
  .strict();

export const CodStatementPreviewRequestSchema = z
  .object({
    encoding: z.enum(['utf-8', 'utf-8-bom', 'windows-1256']),
    delimiter: z.enum([',', ';', '\t']),
    /** `DOT`: 1,234.50 · `COMMA`: 1.234,50. Read exactly; more than 2 decimals is a row error. */
    decimalStyle: DecimalStyleSchema,
    mapping: CodStatementMappingSchema,
    statementRef: z.string().trim().min(1).max(100).optional(),
    statementDate: DateOnlySchema.optional(),
    /** Total printed on the carrier's statement, if any; compared with Σ net remitted (DR-052 j). */
    headerTotalMinor: SignedMinorUnitsSchema.optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type CodStatementPreviewRequest = z.infer<typeof CodStatementPreviewRequestSchema>;

/** A statement is committed whole: any invalid row blocks the commit (no partial money files). */
export const CodStatementCommitRequestSchema = z
  .object({
    previewRevision: z.number().int().positive(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type CodStatementCommitRequest = z.infer<typeof CodStatementCommitRequestSchema>;

export const COD_IMPORT_ROW_OUTCOMES = ['VALID', 'INVALID', 'IMPORTED'] as const;

export const CodStatementImportSchema = z.object({
  id: z.uuid(),
  kind: z.literal('COD_STATEMENT'),
  carrierAccountId: z.uuid(),
  carrierDisplayName: z.string(),
  correctsStatementId: z.uuid().nullable(),
  status: z.enum(['UPLOADED', 'PARSED', 'COMMITTED', 'DISCARDED']),
  fileName: z.string(),
  fileSize: z.number().int(),
  detectedEncoding: z.enum(['utf-8', 'utf-8-bom', 'windows-1256']),
  detectedDelimiter: z.enum([',', ';', '\t']),
  options: z
    .object({
      encoding: z.enum(['utf-8', 'utf-8-bom', 'windows-1256']),
      delimiter: z.enum([',', ';', '\t']),
      decimalStyle: DecimalStyleSchema,
      mapping: CodStatementMappingSchema,
      statementRef: z.string().nullable(),
      statementDate: DateOnlySchema.nullable(),
      headerTotalMinor: SignedMinorUnitsSchema.nullable(),
    })
    .nullable(),
  headers: z.array(z.string()),
  sampleRows: z.array(z.array(z.string())),
  suggestedMapping: CodStatementMappingSchema,
  previewRevision: z.number().int(),
  counts: z.object({
    rows: z.number().int(),
    valid: z.number().int(),
    invalid: z.number().int(),
    /** Valid rows already counted in another committed statement (stored flagged, never allocated). */
    duplicates: z.number().int(),
    /** Valid rows without a tracking number (stored, need a decision). */
    missingIdentifier: z.number().int(),
    /** Rows in a currency other than EGP (stored, `CURRENCY_MISMATCH`, never converted). */
    otherCurrency: z.number().int(),
  }),
  /** Σ net remitted of the valid EGP rows. */
  linesTotalMinor: SignedMinorUnitsSchema,
  totalMismatch: z.boolean(),
  fileErrors: z.array(z.object({ code: z.string(), message: z.string() })),
  /** Set when the same file was already committed for this carrier (blocked unless a correction). */
  alreadyCommittedStatementId: z.uuid().nullable(),
  statementId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  committedAt: z.iso.datetime().nullable(),
  version: z.number().int(),
});
export type CodStatementImport = z.infer<typeof CodStatementImportSchema>;
export const CodStatementImportResponseSchema = z.object({ data: CodStatementImportSchema });

const IssueSchema = z.object({
  field: z.string().nullable(),
  code: z.string(),
  message: z.string(),
});
export const CodStatementImportRowSchema = z.object({
  rowNo: z.number().int(),
  outcome: z.enum(COD_IMPORT_ROW_OUTCOMES),
  trackingNumber: z.string().nullable(),
  lineKey: z.string().nullable(),
  collectedMinor: SignedMinorUnitsSchema.nullable(),
  feeMinor: SignedMinorUnitsSchema.nullable(),
  netRemittedMinor: SignedMinorUnitsSchema.nullable(),
  currency: z.string().nullable(),
  errors: z.array(IssueSchema),
  warnings: z.array(IssueSchema),
});
export type CodStatementImportRow = z.infer<typeof CodStatementImportRowSchema>;
export const CodStatementImportRowsQuerySchema = z
  .object({
    filter: z.enum(['ALL', 'PROBLEMS', ...COD_IMPORT_ROW_OUTCOMES]).default('ALL'),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    after: z.coerce.number().int().min(0).default(0),
  })
  .strict();
export const CodStatementImportRowsResponseSchema = z.object({
  data: z.array(CodStatementImportRowSchema),
  page: z.object({
    nextAfter: z.number().int().nullable(),
    hasMore: z.boolean(),
    limit: z.number().int(),
  }),
});

// ------------------------------------------------------------------------------------------------
// Statements, lines, runs (FR-039, FR-041, FR-043)
// ------------------------------------------------------------------------------------------------

export const COD_REVIEW_STATUSES = [
  'DRAFT',
  'IN_REVIEW',
  'APPROVED',
  'FINALIZED',
  'CORRECTED_BY_ADJUSTMENT',
] as const;
export const CodReviewStatusSchema = z.enum(COD_REVIEW_STATUSES);
export type CodReviewStatus = z.infer<typeof CodReviewStatusSchema>;

export const COD_MATCHING_STATUSES = [
  'UNMATCHED',
  'CANDIDATE',
  'NEEDS_REVIEW',
  'MATCHED',
  'REJECTED',
] as const;
export const CodMatchingStatusSchema = z.enum(COD_MATCHING_STATUSES);
export type CodMatchingStatus = z.infer<typeof CodMatchingStatusSchema>;

export const COD_LINE_DECISIONS = [
  'ACCEPT_DISCREPANCY',
  'MARK_FINAL_SETTLEMENT',
  'MANUAL_MATCH',
  'REJECT',
] as const;

/** Why a statement cannot be submitted yet (C1). */
export const COD_SUBMIT_BLOCKERS = ['LINES_UNMATCHED', 'LINES_UNDECIDED', 'NO_LINES'] as const;

const StatusTotalSchema = z.object({
  count: z.number().int(),
  amountMinor: SignedMinorUnitsSchema,
});

export const CodStatementSchema = z.object({
  id: z.uuid(),
  statementNumber: z.number().int(),
  carrierAccountId: z.uuid(),
  carrierDisplayName: z.string(),
  importBatchId: z.uuid(),
  fileName: z.string(),
  statementRef: z.string().nullable(),
  statementDate: DateOnlySchema.nullable(),
  headerTotalMinor: SignedMinorUnitsSchema.nullable(),
  linesTotalMinor: SignedMinorUnitsSchema,
  currency: z.literal('EGP'),
  correctsStatementId: z.uuid().nullable(),
  reviewStatus: CodReviewStatusSchema,
  lineCount: z.number().int(),
  totals: z.object(
    Object.fromEntries(COD_MATCHING_STATUSES.map((status) => [status, StatusTotalSchema])) as {
      [K in CodMatchingStatus]: typeof StatusTotalSchema;
    },
  ),
  allocatedMinor: SignedMinorUnitsSchema,
  duplicateLines: z.number().int(),
  disputedLines: z.number().int(),
  submitBlockers: z.array(z.enum(COD_SUBMIT_BLOCKERS)),
  importedBy: PersonSchema.nullable(),
  submittedBy: PersonSchema.nullable(),
  approvedBy: PersonSchema.nullable(),
  approvedAt: z.iso.datetime().nullable(),
  finalizedBy: PersonSchema.nullable(),
  finalizedAt: z.iso.datetime().nullable(),
  snapshotSha256: z.string().nullable(),
  lastRun: z
    .object({ id: z.uuid(), algorithmVersion: z.string(), finishedAt: z.iso.datetime() })
    .nullable(),
  createdAt: z.iso.datetime(),
  version: z.number().int(),
});
export type CodStatement = z.infer<typeof CodStatementSchema>;
export const CodStatementResponseSchema = z.object({ data: CodStatementSchema });

export const CodStatementListQuerySchema = z
  .object({
    reviewStatus: CodReviewStatusSchema.optional(),
    carrierAccountId: z.uuid().optional(),
    from: DateOnlySchema.optional(),
    to: DateOnlySchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().max(500).optional(),
  })
  .strict();
export const CodStatementListResponseSchema = z.object({
  data: z.array(CodStatementSchema),
  page: z.object({ nextCursor: z.string().nullable(), limit: z.number().int() }),
});

export const CodLineSchema = z.object({
  id: z.uuid(),
  statementId: z.uuid(),
  lineNo: z.number().int(),
  statementLineKey: z.string().nullable(),
  trackingNumber: z.string().nullable(),
  shipment: z
    .object({
      id: z.uuid(),
      trackingNumber: z.string(),
      status: z.string(),
      orderId: z.uuid(),
      orderNumber: z.number().int(),
    })
    .nullable(),
  collectedMinor: SignedMinorUnitsSchema.nullable(),
  feeMinor: SignedMinorUnitsSchema.nullable(),
  adjustmentMinor: SignedMinorUnitsSchema.nullable(),
  unconfiguredDeductionMinor: SignedMinorUnitsSchema.nullable(),
  netRemittedMinor: SignedMinorUnitsSchema,
  currency: z.string(),
  carrierFinalFlag: z.boolean(),
  matchingStatus: CodMatchingStatusSchema,
  reasonCodes: z.array(CodReasonCodeSchema),
  expected: z
    .object({
      collectMinor: SignedMinorUnitsSchema,
      feeMinor: SignedMinorUnitsSchema,
      remittanceMinor: SignedMinorUnitsSchema,
      remainingBeforeMinor: SignedMinorUnitsSchema.nullable(),
      feeAgreementVersion: z.number().int().nullable(),
    })
    .nullable(),
  allocatedMinor: SignedMinorUnitsSchema,
  duplicateOfLineId: z.uuid().nullable(),
  decision: z.enum(COD_LINE_DECISIONS).nullable(),
  decisionReason: z.string().nullable(),
  decidedBy: PersonSchema.nullable(),
  decidedAt: z.iso.datetime().nullable(),
  disputedAt: z.iso.datetime().nullable(),
  version: z.number().int(),
});
export type CodLine = z.infer<typeof CodLineSchema>;
export const CodLineResponseSchema = z.object({ data: CodLineSchema });

export const CodLinesQuerySchema = z
  .object({
    matchingStatus: CodMatchingStatusSchema.optional(),
    reasonCode: CodReasonCodeSchema.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    after: z.coerce.number().int().min(0).default(0),
  })
  .strict();
export const CodLinesResponseSchema = z.object({
  data: z.array(CodLineSchema),
  page: z.object({
    nextAfter: z.number().int().nullable(),
    hasMore: z.boolean(),
    limit: z.number().int(),
  }),
});

export const CodRunRequestSchema = z
  .object({ expectedVersion: z.number().int().positive() })
  .strict();

/**
 * FR-041. `MATCH` allocates a line (or part of it) to a shipment with a reason; `ACCEPT_DISCREPANCY`
 * allocates a NEEDS_REVIEW line to its identified shipment as reported; `MARK_FINAL_SETTLEMENT`
 * does that and declares the shipment fully settled (SHORT_PAID if under); `REJECT` excludes the
 * line; `UNMATCH` undoes any of these before approval. `DISPUTE`/`UNDISPUTE` flag a line (F-29) at
 * any review status. Unknown expectations can only be rejected (DR-052 e).
 */
export const COD_LINE_ACTIONS = [
  'MATCH',
  'ACCEPT_DISCREPANCY',
  'MARK_FINAL_SETTLEMENT',
  'REJECT',
  'UNMATCH',
  'DISPUTE',
  'UNDISPUTE',
] as const;
export const CodLineDecisionRequestSchema = z
  .object({
    action: z.enum(COD_LINE_ACTIONS),
    shipmentId: z.uuid().optional(),
    amountMinor: SignedMinorUnitsSchema.optional(),
    reason: reasonText,
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type CodLineDecisionRequest = z.infer<typeof CodLineDecisionRequestSchema>;

export const COD_REVIEW_ACTIONS = ['SUBMIT', 'RETURN', 'APPROVE', 'FINALIZE'] as const;
export const CodReviewRequestSchema = z
  .object({
    action: z.enum(COD_REVIEW_ACTIONS),
    comment: z.string().trim().min(1).max(1000).optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type CodReviewRequest = z.infer<typeof CodReviewRequestSchema>;

export const CodReviewEventSchema = z.object({
  id: z.uuid(),
  action: z.string(),
  fromStatus: z.string().nullable(),
  toStatus: z.string().nullable(),
  actorType: z.enum(['USER', 'SYSTEM']),
  actor: PersonSchema.nullable(),
  comment: z.string().nullable(),
  occurredAt: z.iso.datetime(),
});
export const CodReviewEventsResponseSchema = z.object({ data: z.array(CodReviewEventSchema) });

// ------------------------------------------------------------------------------------------------
// Adjustments (FR-042)
// ------------------------------------------------------------------------------------------------

export const COD_ADJUSTMENT_STATUSES = [
  'DRAFT',
  'IN_REVIEW',
  'APPROVED',
  'FINALIZED',
  'DISCARDED',
] as const;
export const COD_ADJUSTMENT_SOURCES = [
  'RETURN_REFUND_DECISION',
  'CARRIER_CORRECTION',
  'MANUAL',
] as const;

export const CodAdjustmentSchema = z.object({
  id: z.uuid(),
  adjustmentNumber: z.number().int(),
  carrierAccountId: z.uuid(),
  shipment: z.object({ id: z.uuid(), trackingNumber: z.string(), orderNumber: z.number().int() }),
  originalLineId: z.uuid().nullable(),
  originalStatementId: z.uuid().nullable(),
  returnId: z.uuid().nullable(),
  amountMinor: SignedMinorUnitsSchema,
  currency: z.literal('EGP'),
  reasonCode: z.string(),
  note: z.string(),
  source: z.enum(COD_ADJUSTMENT_SOURCES),
  status: z.enum(COD_ADJUSTMENT_STATUSES),
  createdBy: PersonSchema.nullable(),
  /** Who submitted it for review; approves for a system proposal must come from someone else. */
  submittedBy: PersonSchema.nullable(),
  approvedBy: PersonSchema.nullable(),
  approvedAt: z.iso.datetime().nullable(),
  finalizedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  version: z.number().int(),
});
export type CodAdjustment = z.infer<typeof CodAdjustmentSchema>;
export const CodAdjustmentResponseSchema = z.object({ data: CodAdjustmentSchema });
export const CodAdjustmentListQuerySchema = z
  .object({
    status: z.enum(COD_ADJUSTMENT_STATUSES).optional(),
    shipmentId: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export const CodAdjustmentListResponseSchema = z.object({ data: z.array(CodAdjustmentSchema) });

export const CreateCodAdjustmentRequestSchema = z
  .object({
    shipmentId: z.uuid(),
    originalLineId: z.uuid().optional(),
    amountMinor: SignedMinorUnitsSchema.refine((value) => value !== '0', 'Must not be zero'),
    reasonCode: z
      .string()
      .trim()
      .regex(/^[A-Z][A-Z0-9_]{0,49}$/, 'Use an UPPER_CASE reason code'),
    note: reasonText,
  })
  .strict();
export type CreateCodAdjustmentRequest = z.infer<typeof CreateCodAdjustmentRequestSchema>;

/** Adjustments add `DISCARD` (DRAFT only) to the statement review actions. */
export const CodAdjustmentReviewRequestSchema = z
  .object({
    action: z.enum([...COD_REVIEW_ACTIONS, 'DISCARD']),
    comment: z.string().trim().min(1).max(1000).optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type CodAdjustmentReviewRequest = z.infer<typeof CodAdjustmentReviewRequestSchema>;

// ------------------------------------------------------------------------------------------------
// Settlement read model (FR-040, F-04, F-05)
// ------------------------------------------------------------------------------------------------

export const ShipmentSettlementSchema = z.object({
  shipmentId: z.uuid(),
  orderId: z.uuid(),
  isCod: z.boolean(),
  expected: z
    .object({
      collectMinor: SignedMinorUnitsSchema,
      feeMinor: SignedMinorUnitsSchema,
      remittanceMinor: SignedMinorUnitsSchema,
      feeAgreementVersion: z.number().int(),
    })
    .nullable(),
  /** Why the expectation is unknown (F-05), when it is. */
  expectationReasons: z.array(CodReasonCodeSchema),
  /** Counts finalized statements and finalized adjustments only (F-04). */
  settlement: z.object({ status: SettlementStatusSchema, allocatedMinor: SignedMinorUnitsSchema }),
  /** Also counts committed statements and open adjustments; labelled provisional in the UI. */
  provisional: z.object({
    status: SettlementStatusSchema,
    allocatedMinor: SignedMinorUnitsSchema,
  }),
  finalSettlement: z.boolean(),
  windowElapsed: z.boolean(),
  deliveredOn: DateOnlySchema.nullable(),
  entries: z.array(
    z.object({
      kind: z.enum(['ALLOCATION', 'ADJUSTMENT']),
      id: z.uuid(),
      amountMinor: SignedMinorUnitsSchema,
      statementId: z.uuid().nullable(),
      statementNumber: z.number().int().nullable(),
      adjustmentNumber: z.number().int().nullable(),
      reviewStatus: z.string(),
      /**
       * FINAL: in the settlement figure. PROVISIONAL: a committed, not yet finalized statement
       * (provisional figure only). NOT_COUNTED: an adjustment not yet finalized (F-04).
       */
      counted: z.enum(['FINAL', 'PROVISIONAL', 'NOT_COUNTED']),
      createdAt: z.iso.datetime(),
    }),
  ),
});
export type ShipmentSettlement = z.infer<typeof ShipmentSettlementSchema>;
export const ShipmentSettlementResponseSchema = z.object({ data: ShipmentSettlementSchema });
