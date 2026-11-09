import { z } from 'zod';

/**
 * CSV order import (FR-012, docs/07 §3.3, SCR-09). Upload → encoding and mapping → preview →
 * commit decision → result. The file itself is the raw request body of the upload (M2-D1).
 */

export const IMPORT_LIMITS = {
  maxBytes: 5 * 1024 * 1024,
  maxRows: 5000,
  maxColumns: 50,
  maxCellChars: 2000,
} as const;

export const IMPORT_ENCODINGS = ['utf-8', 'utf-8-bom', 'windows-1256'] as const;
export const ImportEncodingSchema = z.enum(IMPORT_ENCODINGS);
export type ImportEncoding = z.infer<typeof ImportEncodingSchema>;

export const IMPORT_DELIMITERS = [',', ';', '\t'] as const;
export const ImportDelimiterSchema = z.enum(IMPORT_DELIMITERS);
export type ImportDelimiter = z.infer<typeof ImportDelimiterSchema>;

/** `ISO`: 2026-11-08 or 2026-11-08T10:15[:00][Z|±hh:mm]. `DMY`: 08/11/2026 [10:15]. */
export const ImportDateFormatSchema = z.enum(['ISO', 'DMY']);
export type ImportDateFormat = z.infer<typeof ImportDateFormatSchema>;

/** Target fields of the order template, in template order. */
export const ORDER_IMPORT_FIELDS = [
  'externalId',
  'placedAt',
  'customerName',
  'customerPhone',
  'addressLine',
  'city',
  'governorate',
  'paymentMethod',
  'currency',
  'sku',
  'itemName',
  'quantity',
  'unitPrice',
  'shippingFee',
  'discount',
  'codAmountDue',
  'prepaidAmount',
] as const;
export type OrderImportField = (typeof ORDER_IMPORT_FIELDS)[number];

export const REQUIRED_ORDER_IMPORT_FIELDS: readonly OrderImportField[] = [
  'externalId',
  'placedAt',
  'customerName',
  'paymentMethod',
  'itemName',
  'quantity',
  'unitPrice',
  'codAmountDue',
];

/** Template header for each field (the download template uses these names). */
export const ORDER_IMPORT_TEMPLATE_HEADERS: Readonly<Record<OrderImportField, string>> = {
  externalId: 'external_id',
  placedAt: 'placed_at',
  customerName: 'customer_name',
  customerPhone: 'customer_phone',
  addressLine: 'address_line',
  city: 'city',
  governorate: 'governorate',
  paymentMethod: 'payment_method',
  currency: 'currency',
  sku: 'sku',
  itemName: 'item_name',
  quantity: 'quantity',
  unitPrice: 'unit_price',
  shippingFee: 'shipping_fee',
  discount: 'discount',
  codAmountDue: 'cod_amount_due',
  prepaidAmount: 'prepaid_amount',
};

const HeaderNameSchema = z.string().min(1).max(200);

export const ImportMappingSchema = z
  .object(
    Object.fromEntries(
      ORDER_IMPORT_FIELDS.map((field) => [field, HeaderNameSchema.optional()]),
    ) as {
      [K in OrderImportField]: z.ZodOptional<typeof HeaderNameSchema>;
    },
  )
  .strict();
export type ImportMapping = z.infer<typeof ImportMappingSchema>;

export const ImportUploadQuerySchema = z
  .object({
    kind: z.literal('ORDERS').default('ORDERS'),
    fileName: z.string().trim().min(1).max(255),
  })
  .strict();

export const ImportPreviewRequestSchema = z
  .object({
    /** Explicit confirmation of the detected (or chosen) encoding (FR-012). */
    encoding: ImportEncodingSchema,
    delimiter: ImportDelimiterSchema,
    dateFormat: ImportDateFormatSchema,
    mapping: ImportMappingSchema,
    /**
     * The saved mapping profile version these settings came from (DR-034). The server checks that
     * delimiter, date format and mapping equal that version; an edited mapping is sent without it.
     */
    mappingProfileId: z.uuid().optional(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type ImportPreviewRequest = z.infer<typeof ImportPreviewRequestSchema>;

export const IMPORT_COMMIT_MODES = ['ALL_OR_NOTHING', 'VALID_ROWS_ONLY'] as const;
export const ImportCommitRequestSchema = z
  .object({
    mode: z.enum(IMPORT_COMMIT_MODES),
    /** The preview the user reviewed; a newer preview makes this commit stale (409). */
    previewRevision: z.number().int().positive(),
    expectedVersion: z.number().int().positive(),
  })
  .strict();
export type ImportCommitRequest = z.infer<typeof ImportCommitRequestSchema>;

export const ImportDiscardRequestSchema = z
  .object({ expectedVersion: z.number().int().positive() })
  .strict();

export const IMPORT_STATUSES = ['UPLOADED', 'PARSED', 'COMMITTED', 'DISCARDED'] as const;
export const IMPORT_ROW_OUTCOMES = [
  'VALID',
  'INVALID',
  'DUPLICATE_IN_FILE',
  'ALREADY_EXISTS',
  'IMPORTED',
  'SKIPPED',
] as const;
export type ImportRowOutcome = (typeof IMPORT_ROW_OUTCOMES)[number];

export const ImportBatchSchema = z.object({
  id: z.uuid(),
  kind: z.literal('ORDERS'),
  status: z.enum(IMPORT_STATUSES),
  fileName: z.string(),
  fileSize: z.number().int(),
  fileSha256: z.string(),
  detectedEncoding: ImportEncodingSchema,
  detectedDelimiter: ImportDelimiterSchema,
  encoding: ImportEncodingSchema.nullable(),
  options: z
    .object({
      delimiter: ImportDelimiterSchema,
      dateFormat: ImportDateFormatSchema,
      mapping: ImportMappingSchema,
    })
    .nullable(),
  /** Header row and up to 3 sample rows, decoded with the confirmed or detected encoding. */
  headers: z.array(z.string()),
  sampleRows: z.array(z.array(z.string())),
  /** Suggested mapping from header names (template names and close matches). */
  suggestedMapping: ImportMappingSchema,
  previewRevision: z.number().int(),
  counts: z.object({
    rows: z.number().int(),
    valid: z.number().int(),
    invalid: z.number().int(),
    duplicates: z.number().int(),
    imported: z.number().int(),
  }),
  /** Columns in the file that the confirmed mapping does not use (they are ignored, not imported). */
  ignoredColumns: z.array(z.string()),
  /** File-level problems found at upload or preview (nothing can be committed while present). */
  fileErrors: z.array(z.object({ code: z.string(), message: z.string() })),
  /** Set when the same file was already committed in this workspace. */
  alreadyCommittedBatchId: z.uuid().nullable(),
  /** The saved mapping profile version the latest preview used, if any (DR-034). */
  mappingProfile: z
    .object({ id: z.uuid(), name: z.string(), version: z.number().int() })
    .nullable(),
  commitMode: z.enum(IMPORT_COMMIT_MODES).nullable(),
  createdAt: z.iso.datetime(),
  committedAt: z.iso.datetime().nullable(),
  version: z.number().int(),
});
export type ImportBatch = z.infer<typeof ImportBatchSchema>;
export const ImportBatchResponseSchema = z.object({ data: ImportBatchSchema });

export const ImportRowIssueSchema = z.object({
  field: z.string().nullable(),
  code: z.string(),
  message: z.string(),
});

export const ImportRowSchema = z.object({
  rowNo: z.number().int(),
  outcome: z.enum(IMPORT_ROW_OUTCOMES),
  externalId: z.string().nullable(),
  errors: z.array(ImportRowIssueSchema),
  warnings: z.array(ImportRowIssueSchema),
  /**
   * Mapped columns only, keyed by header (SR-1). The phone is masked like an order's and the street
   * line is replaced by `•••` (FR-016); unmapped columns are never returned. Full original cells are
   * only in the audited error report.
   */
  values: z.record(z.string(), z.string()),
  orderId: z.uuid().nullable(),
});
export type ImportRow = z.infer<typeof ImportRowSchema>;

export const ImportRowsQuerySchema = z
  .object({
    filter: z.enum(['ALL', 'PROBLEMS', ...IMPORT_ROW_OUTCOMES]).default('PROBLEMS'),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    /** Row number to continue after. */
    after: z.coerce.number().int().min(0).default(0),
  })
  .strict();

export const ImportRowsResponseSchema = z.object({
  data: z.array(ImportRowSchema),
  page: z.object({
    nextAfter: z.number().int().nullable(),
    hasMore: z.boolean(),
    limit: z.number().int(),
  }),
});

/**
 * Saved column mappings (DR-034, docs/07 §3.3, docs/04 SCR-09). Profiles are versioned and
 * append-only: saving under an existing name creates the next version, never an edit. Encoding is
 * not part of a profile; it stays an explicit confirmation for each file (FR-012).
 */
export const MAPPING_PROFILE_NAME_MAX = 80;
export const MappingProfileConfigSchema = z
  .object({
    delimiter: ImportDelimiterSchema,
    dateFormat: ImportDateFormatSchema,
    mapping: ImportMappingSchema,
  })
  .strict();
export type MappingProfileConfig = z.infer<typeof MappingProfileConfigSchema>;

export const MappingProfileSchema = z.object({
  id: z.uuid(),
  kind: z.literal('ORDERS'),
  name: z.string(),
  version: z.number().int(),
  config: MappingProfileConfigSchema,
  createdAt: z.iso.datetime(),
});
export type MappingProfile = z.infer<typeof MappingProfileSchema>;

export const MappingProfileListQuerySchema = z
  .object({ kind: z.literal('ORDERS').default('ORDERS') })
  .strict();

/** Latest version of each named profile, sorted by name. */
export const MappingProfileListResponseSchema = z.object({ data: z.array(MappingProfileSchema) });
export const MappingProfileResponseSchema = z.object({ data: MappingProfileSchema });

export const CreateMappingProfileRequestSchema = z
  .object({
    kind: z.literal('ORDERS'),
    name: z
      .string()
      .trim()
      .min(1)
      .max(MAPPING_PROFILE_NAME_MAX)
      // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
      .refine((name) => !/[\u0000-\u001f\u007f-\u009f]/.test(name), {
        message: 'Use letters, numbers and punctuation only.',
      }),
    config: MappingProfileConfigSchema,
  })
  .strict();
export type CreateMappingProfileRequest = z.infer<typeof CreateMappingProfileRequestSchema>;

/** True when two configs import the same way. A missing field and an empty header are equal. */
export function sameMappingConfig(a: MappingProfileConfig, b: MappingProfileConfig): boolean {
  return (
    a.delimiter === b.delimiter &&
    a.dateFormat === b.dateFormat &&
    ORDER_IMPORT_FIELDS.every((field) => (a.mapping[field] || null) === (b.mapping[field] || null))
  );
}
