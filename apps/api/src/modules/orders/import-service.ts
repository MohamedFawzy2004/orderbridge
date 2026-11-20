import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  IMPORT_LIMITS,
  REQUIRED_ORDER_IMPORT_FIELDS,
  ORDER_IMPORT_FIELDS,
  sameMappingConfig,
  type ImportBatch,
  type ImportCommitRequest,
  type ImportDateFormat,
  type ImportDelimiter,
  type ImportEncoding,
  type ImportMapping,
  type ImportPreviewRequest,
  type ImportRow,
  type ImportRowOutcome,
} from '@orderbridge/contracts';
import type { AuthContext, Deps, MembershipContext } from '../../http/context.js';
import { AppError, problems } from '../../http/problem.js';
import { sha256Hex } from '../../infra/crypto.js';
import { isUniqueViolation, type Prisma, type Tx } from '../../infra/db.js';
import { uuidv7 } from '../../infra/ids.js';
import { recordAudit } from '../audit/index.js';
import {
  canRevealNow,
  customerColumns,
  maskPhone,
  normalizePhone,
  orderAddressSnapshot,
} from '../customers/index.js';
import { confirmActorInTx, type InTx, type Meta } from '../workspaces/index.js';
import {
  decode,
  detectDelimiter,
  detectEncoding,
  parseCsv,
  sniffBinary,
  stripControlCharacters,
  toCsv,
  type FileIssue,
} from '../../infra/csv.js';
import { suggestMapping, validateRow, type ParsedOrderRow, type RowIssue } from './import-rows.js';
import { loadProfileForPreview } from './mapping-profiles.js';
import { allocateOrderNumbers } from './service.js';

const uuid = z.uuid();
const CHUNK = 1000;
/** Large previews and commits run longer than Prisma's 5 s default; still bounded (E-1 tracks DB timeouts). */
const LONG_TX = { maxWait: 10_000, timeout: 120_000 } as const;

interface StoredOptions {
  detectedDelimiter: ImportDelimiter;
  fileErrors: FileIssue[];
  headers?: string[];
  ignoredColumns?: string[];
  delimiter?: ImportDelimiter;
  dateFormat?: ImportDateFormat;
  mapping?: ImportMapping;
}

type BatchRow = Prisma.ImportBatchGetPayload<object>;

function readOptions(json: unknown): StoredOptions {
  const value = (json ?? {}) as Partial<StoredOptions>;
  return {
    detectedDelimiter: value.detectedDelimiter ?? ',',
    fileErrors: Array.isArray(value.fileErrors) ? value.fileErrors : [],
    ...(value.headers ? { headers: value.headers } : {}),
    ...(value.ignoredColumns ? { ignoredColumns: value.ignoredColumns } : {}),
    ...(value.delimiter ? { delimiter: value.delimiter } : {}),
    ...(value.dateFormat ? { dateFormat: value.dateFormat } : {}),
    ...(value.mapping ? { mapping: value.mapping } : {}),
  };
}

/**
 * SR-1 (FR-016, SEC-009, SEC-029): what the review list may show of an uploaded row. Only mapped
 * columns; the phone is masked like an order's and the street line is never shown. Unmapped columns
 * can hold anything the merchant exported, so they are not returned at all.
 */
export function reviewValues(
  raw: Record<string, string>,
  mapping: ImportMapping | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!mapping) return out;
  const masked = new Set<string>();
  for (const field of ORDER_IMPORT_FIELDS) {
    const header = mapping[field];
    if (!header || !Object.hasOwn(raw, header)) continue;
    const value = raw[header] ?? '';
    if (field === 'customerPhone') {
      const phone = normalizePhone(value);
      out[header] = value.trim() ? (maskPhone(phone.e164, phone.raw) ?? '•••') : '';
      masked.add(header);
    } else if (field === 'addressLine') {
      out[header] = value.trim() ? '•••' : '';
      masked.add(header);
    } else if (!masked.has(header)) {
      out[header] = value;
    }
  }
  return out;
}

/** Keeps a display-safe base name: no path, no control characters. */
function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = stripControlCharacters(base).trim().slice(0, 255);
  return cleaned || 'upload.csv';
}

const fileError = (issues: FileIssue[]) =>
  problems.validation(
    issues.map((issue) => ({ pointer: '/file', code: issue.code, message: issue.message })),
  );

interface PreviewRowRecord {
  rowNo: number;
  rowHash: string;
  externalId: string | null;
  values: Record<string, string>;
  errors: RowIssue[];
  warnings: RowIssue[];
  outcome: ImportRowOutcome;
}

export class ImportService {
  constructor(private readonly deps: Deps) {}

  private async loadBatch(
    tx: Tx | Deps['db'],
    membership: MembershipContext,
    batchId: string,
    lock = false,
  ): Promise<BatchRow> {
    if (!uuid.safeParse(batchId).success) throw problems.notFound();
    if (lock) {
      const locked = await (tx as Tx).$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "import_batches"
         WHERE "workspace_id" = ${membership.workspaceId}::uuid AND "id" = ${batchId}::uuid FOR UPDATE`;
      if (locked.length === 0) throw problems.notFound();
    }
    const batch = await tx.importBatch.findFirst({
      where: { id: batchId, workspaceId: membership.workspaceId, kind: 'ORDERS' },
    });
    if (!batch) throw problems.notFound();
    return batch;
  }

  private async toDto(db: Tx | Deps['db'], batch: BatchRow): Promise<ImportBatch> {
    const options = readOptions(batch.optionsJson);
    const encoding = (batch.encoding ?? batch.detectedEncoding) as ImportEncoding;
    const delimiter = options.delimiter ?? options.detectedDelimiter;
    const text = decode(Buffer.from(batch.fileBytes), encoding) ?? '';
    const head = parseCsv(text, delimiter, {
      maxRecords: 3,
      maxColumns: IMPORT_LIMITS.maxColumns,
      maxCellChars: 200,
    }).records;
    const headers = (head[0]?.cells ?? []).map((cell) => cell.trim());
    const committedTwin = await db.importBatch.findFirst({
      where: {
        workspaceId: batch.workspaceId,
        kind: 'ORDERS',
        fileSha256: batch.fileSha256,
        status: 'COMMITTED',
        NOT: { id: batch.id },
      },
      select: { id: true },
    });
    const parsed = batch.status === 'PARSED' || batch.status === 'COMMITTED';
    const profile = batch.mappingProfileId
      ? await db.mappingProfile.findFirst({
          where: { id: batch.mappingProfileId, workspaceId: batch.workspaceId },
          select: { id: true, name: true, version: true },
        })
      : null;
    return {
      id: batch.id,
      kind: 'ORDERS',
      status: batch.status,
      fileName: batch.fileName,
      fileSize: batch.fileSize,
      fileSha256: batch.fileSha256,
      detectedEncoding: batch.detectedEncoding as ImportEncoding,
      detectedDelimiter: options.detectedDelimiter,
      encoding: (batch.encoding as ImportEncoding | null) ?? null,
      options:
        parsed && options.delimiter && options.dateFormat && options.mapping
          ? {
              delimiter: options.delimiter,
              dateFormat: options.dateFormat,
              mapping: options.mapping,
            }
          : null,
      headers,
      sampleRows: head.slice(1, 4).map((record) => record.cells),
      suggestedMapping: suggestMapping(headers),
      previewRevision: batch.previewRevision,
      counts: {
        rows: batch.rowCount,
        valid: batch.validCount,
        invalid: batch.errorCount,
        duplicates: batch.duplicateCount,
        imported: batch.importedCount,
      },
      ignoredColumns: options.ignoredColumns ?? [],
      fileErrors: options.fileErrors,
      alreadyCommittedBatchId: committedTwin?.id ?? null,
      mappingProfile: profile,
      commitMode: batch.commitMode,
      createdAt: batch.createdAt.toISOString(),
      committedAt: batch.committedAt?.toISOString() ?? null,
      version: batch.version,
    };
  }

  async get(membership: MembershipContext, batchId: string): Promise<ImportBatch> {
    return this.toDto(this.deps.db, await this.loadBatch(this.deps.db, membership, batchId));
  }

  /** Step 1: store the file and report what was detected. Nothing is parsed into orders. */
  async upload(
    membership: MembershipContext,
    auth: AuthContext,
    input: { fileName: string; bytes: Buffer },
    meta: Meta,
    inTx?: InTx<ImportBatch>,
  ): Promise<ImportBatch> {
    const { bytes } = input;
    if (bytes.length === 0)
      throw fileError([{ code: 'EMPTY_FILE', message: 'The file is empty.' }]);
    const binary = sniffBinary(bytes);
    if (binary)
      throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported file', binary.message);

    const detectedEncoding = detectEncoding(bytes);
    const text = decode(bytes, detectedEncoding) ?? '';
    const detectedDelimiter = detectDelimiter(text);
    const parsed = parseCsv(text, detectedDelimiter);
    const fileErrors = [...parsed.fileErrors];
    if (fileErrors.length === 0 && parsed.records.length < 2) {
      fileErrors.push({
        code: 'NO_DATA_ROWS',
        message: 'The file needs a header row and at least one order row.',
      });
    }
    const fileSha256 = createHash('sha256').update(bytes).digest('hex');
    const fileName = safeFileName(input.fileName);

    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'order.import');
      const batch = await tx.importBatch.create({
        data: {
          workspaceId: membership.workspaceId,
          kind: 'ORDERS',
          fileName,
          fileSha256,
          fileSize: bytes.length,
          fileBytes: new Uint8Array(bytes),
          detectedEncoding,
          optionsJson: { detectedDelimiter, fileErrors } as unknown as Prisma.InputJsonValue,
          createdByUserId: auth.user.id,
          createdAt: this.deps.now(),
          updatedAt: this.deps.now(),
        },
      });
      await recordAudit(tx, {
        workspaceId: membership.workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'import.uploaded',
        target: { type: 'import_batch', id: batch.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: {
          fileSize: bytes.length,
          fileSha256Prefix: fileSha256.slice(0, 12),
          detectedEncoding,
        },
      });
      const dto = await this.toDto(tx, batch);
      await inTx?.(tx, dto);
      return dto;
    });
  }

  /** Decodes, parses and validates with the confirmed options. Throws 422 for file-level problems. */
  private analyse(
    batch: BatchRow,
    req: Pick<ImportPreviewRequest, 'encoding' | 'delimiter' | 'dateFormat' | 'mapping'>,
    timeZone: string,
  ): {
    headers: string[];
    ignoredColumns: string[];
    rows: PreviewRowRecord[];
    parsedOrders: Map<number, ParsedOrderRow>;
  } {
    const text = decode(Buffer.from(batch.fileBytes), req.encoding);
    if (text === null) {
      throw fileError([
        {
          code: 'ENCODING_MISMATCH',
          message:
            'The file is not valid UTF-8. If it was saved by Excel in Arabic, choose Windows-1256.',
        },
      ]);
    }
    const parsed = parseCsv(text, req.delimiter);
    if (parsed.fileErrors.length > 0) throw fileError(parsed.fileErrors);
    const [headerRecord, ...dataRecords] = parsed.records;
    if (!headerRecord || dataRecords.length === 0) {
      throw fileError([
        {
          code: 'NO_DATA_ROWS',
          message: 'The file needs a header row and at least one order row.',
        },
      ]);
    }
    const headers = headerRecord.cells.map((cell) => cell.trim());
    const seen = new Set<string>();
    for (const header of headers) {
      if (header && seen.has(header)) {
        throw fileError([
          {
            code: 'DUPLICATE_HEADER',
            message: `The column "${header.slice(0, 60)}" appears twice. Rename one of them.`,
          },
        ]);
      }
      seen.add(header);
    }
    const mappingErrors = [
      ...REQUIRED_ORDER_IMPORT_FIELDS.filter((field) => !req.mapping[field]).map((field) => ({
        pointer: `/mapping/${field}`,
        code: 'REQUIRED',
        message: `Choose the column for ${field}.`,
      })),
      ...ORDER_IMPORT_FIELDS.filter(
        (field) => req.mapping[field] && !seen.has(req.mapping[field] ?? ''),
      ).map((field) => ({
        pointer: `/mapping/${field}`,
        code: 'UNKNOWN_COLUMN',
        message: 'This column is not in the file.',
      })),
    ];
    if (mappingErrors.length > 0) throw problems.validation(mappingErrors);

    const used = new Set(Object.values(req.mapping).filter(Boolean));
    const ignoredColumns = headers.filter((header) => header && !used.has(header));
    const headerIndex = new Map(headers.map((header, index) => [header, index]));
    const ctx = { headerIndex, mapping: req.mapping, dateFormat: req.dateFormat, timeZone };

    const parsedOrders = new Map<number, ParsedOrderRow>();
    const rows: PreviewRowRecord[] = dataRecords.map((record, index) => {
      const rowNo = index + 1;
      const values: Record<string, string> = {};
      headers.forEach((header, i) => {
        values[header || `column_${i + 1}`] = record.cells[i] ?? '';
      });
      const base = { rowNo, rowHash: sha256Hex(JSON.stringify(record.cells)), values };
      if (record.cells.length !== headers.length) {
        return {
          ...base,
          externalId: null,
          errors: [
            {
              field: null,
              code: 'COLUMN_COUNT_MISMATCH',
              message: `This row has ${record.cells.length} values but the header has ${headers.length}. Check quotes and delimiters (line ${record.line}).`,
            },
          ],
          warnings: [],
          outcome: 'INVALID' as const,
        };
      }
      const result = validateRow(record.cells, ctx);
      if (record.cellTooLong) {
        result.errors.push({
          field: null,
          code: 'CELL_TOO_LONG',
          message: `A value is longer than ${IMPORT_LIMITS.maxCellChars} characters.`,
        });
      }
      if (result.order && result.errors.length === 0) parsedOrders.set(rowNo, result.order);
      return {
        ...base,
        externalId: result.externalId,
        errors: result.errors,
        warnings: result.warnings,
        outcome: result.errors.length > 0 ? ('INVALID' as const) : ('VALID' as const),
      };
    });

    // BS-01: every row sharing an external ID is flagged; none is chosen silently.
    const byExternalId = new Map<string, number[]>();
    for (const row of rows) {
      if (row.externalId)
        byExternalId.set(row.externalId, [...(byExternalId.get(row.externalId) ?? []), row.rowNo]);
    }
    for (const row of rows) {
      const same = row.externalId ? (byExternalId.get(row.externalId) ?? []) : [];
      if (same.length > 1) {
        row.errors.push({
          field: 'externalId',
          code: 'DUPLICATE_IN_FILE',
          message: `Order ID appears on rows ${same.slice(0, 5).join(', ')}${same.length > 5 ? '…' : ''}. Keep one row per order.`,
        });
        if (row.outcome === 'VALID') row.outcome = 'DUPLICATE_IN_FILE';
        parsedOrders.delete(row.rowNo);
      }
    }
    return { headers, ignoredColumns, rows, parsedOrders };
  }

  /** BS-02: rows whose external ID already exists as a CSV order in this workspace. */
  private async markExisting(
    tx: Tx | Deps['db'],
    workspaceId: string,
    rows: PreviewRowRecord[],
  ): Promise<void> {
    const candidates = rows.filter((row) => row.outcome === 'VALID' && row.externalId);
    for (let i = 0; i < candidates.length; i += CHUNK) {
      const chunk = candidates.slice(i, i + CHUNK);
      const existing = await tx.order.findMany({
        where: {
          workspaceId,
          source: 'CSV',
          integrationId: null,
          externalId: { in: chunk.map((row) => row.externalId as string) },
        },
        select: { externalId: true, orderNumber: true },
      });
      const numberOf = new Map(existing.map((order) => [order.externalId, order.orderNumber]));
      for (const row of chunk) {
        const number = numberOf.get(row.externalId);
        if (number !== undefined) {
          row.outcome = 'ALREADY_EXISTS';
          row.errors.push({
            field: 'externalId',
            code: 'ALREADY_EXISTS',
            message: `Already imported as order #${number}. It will be skipped; existing orders are never overwritten.`,
          });
        }
      }
    }
  }

  /** Step 2–3: confirm encoding and mapping, validate every row. Writes staging rows only. */
  async preview(
    membership: MembershipContext,
    auth: AuthContext,
    batchId: string,
    req: ImportPreviewRequest,
    meta: Meta,
  ): Promise<ImportBatch> {
    const batch = await this.loadBatch(this.deps.db, membership, batchId);
    if (batch.status !== 'UPLOADED' && batch.status !== 'PARSED') {
      throw problems.illegalTransition('This import is already finished.', batch.status, []);
    }
    if (batch.version !== req.expectedVersion) throw problems.versionConflict();
    if (req.mappingProfileId) {
      // The batch records which saved mapping it used only when the settings really are that
      // version (DR-034); an edited mapping must be sent without the profile id.
      const profile = await loadProfileForPreview(
        this.deps.db,
        membership.workspaceId,
        req.mappingProfileId,
      );
      if (!sameMappingConfig(profile.config, req)) {
        throw problems.validation([
          {
            pointer: '/mappingProfileId',
            code: 'MAPPING_PROFILE_MISMATCH',
            message: `The settings differ from the saved mapping "${profile.name}" (version ${profile.version}).`,
          },
        ]);
      }
    }
    const workspace = await this.deps.db.workspace.findUnique({
      where: { id: membership.workspaceId },
      select: { timezone: true },
    });
    const timeZone = workspace?.timezone ?? 'Africa/Cairo';
    const analysis = this.analyse(batch, req, timeZone);
    await this.markExisting(this.deps.db, membership.workspaceId, analysis.rows);

    const counts = {
      rows: analysis.rows.length,
      valid: analysis.rows.filter((row) => row.outcome === 'VALID').length,
      invalid: analysis.rows.filter((row) => row.outcome === 'INVALID').length,
      duplicates: analysis.rows.filter(
        (row) => row.outcome === 'DUPLICATE_IN_FILE' || row.outcome === 'ALREADY_EXISTS',
      ).length,
    };
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'order.import');
      const current = await this.loadBatch(tx, membership, batchId, true);
      if (current.status !== 'UPLOADED' && current.status !== 'PARSED') {
        throw problems.illegalTransition('This import is already finished.', current.status, []);
      }
      if (current.version !== req.expectedVersion) throw problems.versionConflict();
      const revision = current.previewRevision + 1;
      for (let i = 0; i < analysis.rows.length; i += CHUNK) {
        await tx.importRow.createMany({
          data: analysis.rows.slice(i, i + CHUNK).map((row) => ({
            workspaceId: membership.workspaceId,
            batchId,
            previewRevision: revision,
            rowNo: row.rowNo,
            rowHash: row.rowHash,
            externalId: row.externalId ? row.externalId.slice(0, 128) : null,
            rawJson: row.values,
            errorsJson: row.errors as unknown as Prisma.InputJsonValue,
            warningsJson: row.warnings as unknown as Prisma.InputJsonValue,
            outcome: row.outcome,
          })),
        });
      }
      const options: StoredOptions = {
        ...readOptions(current.optionsJson),
        fileErrors: [],
        headers: analysis.headers,
        ignoredColumns: analysis.ignoredColumns,
        delimiter: req.delimiter,
        dateFormat: req.dateFormat,
        mapping: req.mapping,
      };
      const updated = await tx.importBatch.update({
        where: { id: batchId },
        data: {
          status: 'PARSED',
          encoding: req.encoding,
          mappingProfileId: req.mappingProfileId ?? null,
          optionsJson: options as unknown as Prisma.InputJsonValue,
          previewRevision: revision,
          rowCount: counts.rows,
          validCount: counts.valid,
          errorCount: counts.invalid,
          duplicateCount: counts.duplicates,
          version: { increment: 1 },
          updatedAt: this.deps.now(),
        },
      });
      await recordAudit(tx, {
        workspaceId: membership.workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'import.previewed',
        target: { type: 'import_batch', id: batchId },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { previewRevision: revision, ...counts },
      });
      return this.toDto(tx, updated);
    }, LONG_TX);
  }

  async rows(
    membership: MembershipContext,
    batchId: string,
    query: { filter: string; limit: number; after: number },
  ): Promise<{
    data: ImportRow[];
    page: { nextAfter: number | null; hasMore: boolean; limit: number };
  }> {
    const batch = await this.loadBatch(this.deps.db, membership, batchId);
    const { mapping } = readOptions(batch.optionsJson);
    const problemsOnly: ImportRowOutcome[] = ['INVALID', 'DUPLICATE_IN_FILE', 'ALREADY_EXISTS'];
    const outcome =
      query.filter === 'ALL'
        ? undefined
        : query.filter === 'PROBLEMS'
          ? { in: problemsOnly }
          : { equals: query.filter as ImportRowOutcome };
    const rows = await this.deps.db.importRow.findMany({
      where: {
        workspaceId: membership.workspaceId,
        batchId: batch.id,
        previewRevision: batch.previewRevision,
        rowNo: { gt: query.after },
        ...(outcome ? { outcome } : {}),
      },
      orderBy: { rowNo: 'asc' },
      take: query.limit + 1,
    });
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);
    return {
      data: page.map((row) => ({
        rowNo: row.rowNo,
        outcome: row.outcome,
        externalId: row.externalId,
        errors: row.errorsJson as unknown as ImportRow['errors'],
        warnings: row.warningsJson as unknown as ImportRow['warnings'],
        values: reviewValues(row.rawJson as Record<string, string>, mapping),
        orderId: row.orderId,
      })),
      page: {
        nextAfter: hasMore ? (page.at(-1)?.rowNo ?? null) : null,
        hasMore,
        limit: query.limit,
      },
    };
  }

  /**
   * Step 4–5: the user's explicit commit decision (FR-012). One transaction: batch row lock, stale
   * preview check, duplicate re-check, then every order with its items, history and outbox event.
   */
  async commit(
    membership: MembershipContext,
    auth: AuthContext,
    batchId: string,
    req: ImportCommitRequest,
    meta: Meta,
    inTx?: InTx<ImportBatch>,
  ): Promise<ImportBatch> {
    const workspaceId = membership.workspaceId;
    try {
      return await this.deps.db.$transaction(async (tx) => {
        await confirmActorInTx(tx, membership, 'order.import');
        const batch = await this.loadBatch(tx, membership, batchId, true);
        if (batch.status === 'COMMITTED') {
          throw problems.illegalTransition('This file was already imported.', batch.status, []);
        }
        if (batch.status !== 'PARSED') {
          throw problems.illegalTransition(
            batch.status === 'DISCARDED'
              ? 'This import was discarded.'
              : 'Preview the file before importing it.',
            batch.status,
            [],
          );
        }
        if (
          batch.version !== req.expectedVersion ||
          batch.previewRevision !== req.previewRevision
        ) {
          throw problems.versionConflict();
        }
        const twin = await tx.importBatch.findFirst({
          where: { workspaceId, kind: 'ORDERS', fileSha256: batch.fileSha256, status: 'COMMITTED' },
          select: { id: true },
        });
        if (twin)
          throw problems.duplicate(
            'This exact file was already imported. Nothing was imported again.',
          );

        const options = readOptions(batch.optionsJson);
        if (!options.headers || !options.mapping || !options.dateFormat) {
          throw problems.illegalTransition(
            'Preview the file before importing it.',
            batch.status,
            [],
          );
        }
        const workspace = await tx.workspace.findUnique({
          where: { id: workspaceId },
          select: { timezone: true },
        });
        const stored = await tx.importRow.findMany({
          where: { workspaceId, batchId, previewRevision: batch.previewRevision },
          orderBy: { rowNo: 'asc' },
        });
        // Re-validate from the stored cells so the committed data is exactly what was previewed.
        const headerIndex = new Map(options.headers.map((header, index) => [header, index]));
        const ctx = {
          headerIndex,
          mapping: options.mapping,
          dateFormat: options.dateFormat,
          timeZone: workspace?.timezone ?? 'Africa/Cairo',
        };
        const records: PreviewRowRecord[] = stored.map((row) => ({
          rowNo: row.rowNo,
          rowHash: row.rowHash,
          externalId: row.externalId,
          values: row.rawJson as Record<string, string>,
          errors: [...((row.errorsJson as unknown as RowIssue[]) ?? [])],
          warnings: [],
          outcome: row.outcome,
        }));
        // Orders created since the preview (another import, a retry elsewhere) are skipped, not doubled.
        await this.markExisting(tx, workspaceId, records);
        const ready: { record: PreviewRowRecord; order: ParsedOrderRow; rowId: string }[] = [];
        records.forEach((record, index) => {
          if (record.outcome !== 'VALID') return;
          const cells =
            options.headers?.map((header, i) => record.values[header || `column_${i + 1}`] ?? '') ??
            [];
          const result = validateRow(cells, ctx);
          const rowId = stored[index]?.id;
          if (!result.order || result.errors.length > 0 || !rowId) {
            throw new Error('a previewed valid row no longer validates');
          }
          ready.push({ record, order: result.order, rowId });
        });
        const problemsCount = records.length - ready.length;
        if (req.mode === 'ALL_OR_NOTHING' && problemsCount > 0) {
          throw problems.validation([
            {
              pointer: '/mode',
              code: 'IMPORT_HAS_PROBLEMS',
              message: `${problemsCount} of ${records.length} rows have problems, so nothing was imported. Fix the file, or import valid rows only.`,
            },
          ]);
        }
        if (ready.length === 0) {
          throw problems.validation([
            { pointer: '/mode', code: 'NOTHING_TO_IMPORT', message: 'No row is ready to import.' },
          ]);
        }

        const now = this.deps.now();
        const firstNumber = await allocateOrderNumbers(tx, workspaceId, ready.length);
        const created = ready.map((entry, index) => ({
          ...entry,
          orderId: uuidv7(now.getTime()),
          customerId: uuidv7(now.getTime()),
          orderNumber: firstNumber + index,
        }));
        for (let i = 0; i < created.length; i += CHUNK) {
          const chunk = created.slice(i, i + CHUNK);
          await tx.customer.createMany({
            data: chunk.map(({ order, customerId }) => ({
              id: customerId,
              workspaceId,
              ...customerColumns({
                name: order.customerName,
                phone: order.phone?.raw,
                address: order.address ?? undefined,
              }),
              createdAt: now,
              updatedAt: now,
            })),
          });
          await tx.order.createMany({
            data: chunk.map(({ order, orderId, customerId, orderNumber }) => ({
              id: orderId,
              workspaceId,
              orderNumber,
              source: 'CSV' as const,
              externalId: order.externalId,
              customerId,
              shippingAddressJson: orderAddressSnapshot(order.address ?? undefined),
              status: 'CONFIRMED' as const,
              paymentMethod: order.paymentMethod,
              itemsSubtotalMinor: order.itemsSubtotalMinor,
              shippingChargedToCustomerMinor: order.shippingChargedToCustomerMinor,
              discountMinor: order.discountMinor,
              codAmountDueMinor: order.codAmountDueMinor,
              prepaidAmountMinor: order.prepaidAmountMinor,
              currency: 'EGP',
              placedAt: order.placedAt,
              importBatchId: batchId,
              createdByUserId: auth.user.id,
              updatedByUserId: auth.user.id,
              createdAt: now,
              updatedAt: now,
            })),
          });
          await tx.orderItem.createMany({
            data: chunk.map(({ order, orderId }) => ({
              workspaceId,
              orderId,
              lineNo: 1,
              sku: order.sku,
              name: order.itemName,
              quantity: order.quantity,
              unitPriceMinor: order.unitPriceMinor,
            })),
          });
          await tx.orderStatusHistory.createMany({
            data: chunk.map(({ orderId }) => ({
              workspaceId,
              orderId,
              fromStatus: null,
              toStatus: 'CONFIRMED' as const,
              actorType: 'USER' as const,
              actorUserId: auth.user.id,
              source: 'CSV' as const,
              importBatchId: batchId,
              requestId: meta.requestId,
              occurredAt: now,
            })),
          });
          await tx.outboxEvent.createMany({
            data: chunk.map(({ orderId }) => ({
              workspaceId,
              aggregateType: 'order',
              aggregateId: orderId,
              eventType: 'order.ingested',
              payloadJson: {
                to: 'CONFIRMED',
                source: 'CSV',
                importBatchId: batchId,
                aggregateVersion: 1,
              },
              requestId: meta.requestId,
            })),
          });
          await tx.$executeRaw`
            UPDATE "import_rows" AS r
               SET "outcome" = 'IMPORTED', "order_id" = v."order_id"
              FROM unnest(${chunk.map((c) => c.rowId)}::uuid[], ${chunk.map((c) => c.orderId)}::uuid[]) AS v("row_id", "order_id")
             WHERE r."id" = v."row_id" AND r."workspace_id" = ${workspaceId}::uuid`;
        }
        const nowExisting = records.filter(
          (record, index) =>
            record.outcome === 'ALREADY_EXISTS' && stored[index]?.outcome === 'VALID',
        );
        for (const record of nowExisting) {
          await tx.importRow.updateMany({
            where: {
              workspaceId,
              batchId,
              previewRevision: batch.previewRevision,
              rowNo: record.rowNo,
            },
            data: {
              outcome: 'ALREADY_EXISTS',
              errorsJson: record.errors as unknown as Prisma.InputJsonValue,
            },
          });
        }
        const updated = await tx.importBatch.update({
          where: { id: batchId },
          data: {
            status: 'COMMITTED',
            commitMode: req.mode,
            committedAt: now,
            committedByUserId: auth.user.id,
            importedCount: created.length,
            validCount: created.length,
            duplicateCount: batch.duplicateCount + nowExisting.length,
            version: { increment: 1 },
            updatedAt: now,
          },
        });
        await recordAudit(tx, {
          workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action: 'import.committed',
          target: { type: 'import_batch', id: batchId },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: {
            mode: req.mode,
            imported: created.length,
            notImported: problemsCount,
            rows: records.length,
          },
        });
        const dto = await this.toDto(tx, updated);
        await inTx?.(tx, dto);
        return dto;
      }, LONG_TX);
    } catch (error) {
      // A concurrent commit of the same file, or another import creating the same order IDs.
      if (isUniqueViolation(error)) {
        throw problems.duplicate(
          'Some of these orders were imported at the same time by another upload. Preview the file again.',
        );
      }
      throw error;
    }
  }

  async discard(
    membership: MembershipContext,
    auth: AuthContext,
    batchId: string,
    expectedVersion: number,
    meta: Meta,
  ): Promise<ImportBatch> {
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'order.import');
      const batch = await this.loadBatch(tx, membership, batchId, true);
      if (batch.status !== 'UPLOADED' && batch.status !== 'PARSED') {
        throw problems.illegalTransition(
          'Only an import that was not committed can be discarded.',
          batch.status,
          [],
        );
      }
      if (batch.version !== expectedVersion) throw problems.versionConflict();
      const updated = await tx.importBatch.update({
        where: { id: batchId },
        data: { status: 'DISCARDED', version: { increment: 1 }, updatedAt: this.deps.now() },
      });
      await recordAudit(tx, {
        workspaceId: membership.workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'import.discarded',
        target: { type: 'import_batch', id: batchId },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
      });
      return this.toDto(tx, updated);
    });
  }

  /**
   * Rows that were not imported, with reasons and the original cells, formula-neutralized (T-063).
   * The cells include full contact details, so this is a contact reveal (SR-1): it needs the
   * reveal permission as well as `order.import`, counts against the per-user reveal limit (route),
   * and is audited without values in the same transaction that reads the rows.
   */
  async errorReport(
    membership: MembershipContext,
    auth: AuthContext,
    batchId: string,
    meta: Meta,
  ): Promise<{ fileName: string; csv: string }> {
    const { batch, rows } = await this.deps.db.$transaction(async (tx: Tx) => {
      const actor = await confirmActorInTx(tx, membership, 'customer.pii.reveal');
      if (!canRevealNow(actor)) throw problems.forbidden();
      const found = await this.loadBatch(tx, membership, batchId);
      if (found.previewRevision === 0) {
        throw problems.illegalTransition('Preview the file first.', found.status, []);
      }
      const notImported = await tx.importRow.findMany({
        where: {
          workspaceId: membership.workspaceId,
          batchId: found.id,
          previewRevision: found.previewRevision,
          outcome: { in: ['INVALID', 'DUPLICATE_IN_FILE', 'ALREADY_EXISTS'] },
        },
        orderBy: { rowNo: 'asc' },
      });
      await recordAudit(tx, {
        workspaceId: membership.workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'import.error_report.downloaded',
        target: { type: 'import_batch', id: found.id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: { previewRevision: found.previewRevision, rows: notImported.length },
      });
      return { batch: found, rows: notImported };
    });
    const options = readOptions(batch.optionsJson);
    const headers = options.headers ?? [];
    const table: string[][] = [
      ['row_number', 'outcome', 'problems', ...headers],
      ...rows.map((row) => {
        const issues = (row.errorsJson as unknown as RowIssue[]) ?? [];
        const values = row.rawJson as Record<string, string>;
        return [
          String(row.rowNo),
          row.outcome,
          issues.map((issue) => `${issue.field ?? 'row'}: ${issue.message}`).join(' | '),
          ...headers.map((header, i) => values[header || `column_${i + 1}`] ?? ''),
        ];
      }),
    ];
    return { fileName: `import-${batch.id.slice(0, 8)}-not-imported.csv`, csv: toCsv(table) };
  }
}
