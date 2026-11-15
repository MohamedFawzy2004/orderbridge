import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  COD_STATEMENT_IMPORT_FIELDS,
  COD_STATEMENT_TEMPLATE_HEADERS,
  IMPORT_LIMITS,
  REQUIRED_COD_STATEMENT_IMPORT_FIELDS,
  parseSignedMinorUnits,
  type CodStatementCommitRequest,
  type CodStatementImport,
  type CodStatementImportField,
  type CodStatementImportRow,
  type CodStatementMapping,
  type CodStatementPreviewRequest,
  type DecimalStyle,
  type ImportDelimiter,
  type ImportEncoding,
} from '@orderbridge/contracts';
import type { AuthContext, Deps, MembershipContext } from '../../http/context.js';
import { AppError, problems } from '../../http/problem.js';
import { sha256Hex } from '../../infra/crypto.js';
import {
  decode,
  detectDelimiter,
  detectEncoding,
  parseCsv,
  sniffBinary,
  stripControlCharacters,
  type FileIssue,
} from '../../infra/csv.js';
import { isUniqueViolation, type Db, type Prisma, type Tx } from '../../infra/db.js';
import { uuidv7 } from '../../infra/ids.js';
import { recordAudit } from '../audit/index.js';
import { normalizeTrackingNumber } from '../shipments/index.js';
import { confirmActorInTx, type InTx, type Meta } from '../workspaces/index.js';
import { emitCodEventInTx, parseDateOnly, requireFinanceScope } from './common.js';
import { runMatchingInTx } from './matching.js';

/**
 * Carrier COD statement import (FR-037, docs/02 §7.1). Upload → preview (exact parsing, row
 * diagnostics, duplicates, header total) → commit of the whole file. Any invalid row blocks the
 * commit: a money file is never half-imported. Duplicate lines (same line key, or same row without a
 * key, already in this file or another statement of the carrier) are stored flagged and are never
 * allocated (T-006, DR-052 f).
 */

const uuid = z.uuid();
const CHUNK = 1000;
const LONG_TX = { maxWait: 10_000, timeout: 180_000 } as const;
const TRUE_VALUES = new Set(['true', 'yes', 'y', '1', 'final', 'نعم']);
const FALSE_VALUES = new Set(['', 'false', 'no', 'n', '0', 'لا']);

type Issue = CodStatementImportRow['errors'][number];
type BatchRow = Prisma.ImportBatchGetPayload<object>;

interface StoredOptions {
  carrierAccountId: string;
  correctsStatementId: string | null;
  detectedDelimiter: ImportDelimiter;
  fileErrors: FileIssue[];
  delimiter?: ImportDelimiter;
  decimalStyle?: DecimalStyle;
  mapping?: CodStatementMapping;
  statementRef?: string | null;
  statementDate?: string | null;
  headerTotalMinor?: string | null;
  linesTotalMinor?: string;
  otherCurrency?: number;
  missingIdentifier?: number;
  statementId?: string;
}

/** What a staged row keeps: the parsed line, never other columns of the file. */
interface ParsedLine {
  trackingNumber: string | null;
  trackingNumberNormalized: string | null;
  lineKey: string | null;
  collectedMinor: string | null;
  feeMinor: string | null;
  adjustmentMinor: string | null;
  otherDeductionsMinor: string | null;
  netRemittedMinor: string;
  currency: string;
  finalSettlement: boolean;
  raw: Record<string, string>;
}

interface StagedRow {
  rowNo: number;
  rowHash: string;
  outcome: 'VALID' | 'INVALID' | 'IMPORTED';
  line: ParsedLine | null;
  errors: Issue[];
  warnings: Issue[];
  duplicateOf: string | null;
}

const readOptions = (json: unknown) => (json ?? {}) as StoredOptions;
const issue = (field: string | null, code: string, message: string): Issue => ({
  field,
  code,
  message,
});
const fileError = (issues: FileIssue[]) =>
  problems.validation(
    issues.map((item) => ({ pointer: '/file', code: item.code, message: item.message })),
  );

function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  return stripControlCharacters(base).trim().slice(0, 255) || 'cod-statement.csv';
}

function suggestMapping(headers: readonly string[]): CodStatementMapping {
  const lower = new Map(headers.map((header) => [header.trim().toLowerCase(), header]));
  const out: CodStatementMapping = {};
  for (const field of COD_STATEMENT_IMPORT_FIELDS) {
    const match = lower.get(COD_STATEMENT_TEMPLATE_HEADERS[field].toLowerCase());
    if (match) out[field] = match;
  }
  return out;
}

export class CodStatementImportService {
  constructor(private readonly deps: Deps) {}

  private async loadBatch(db: Db | Tx, membership: MembershipContext, id: string, lock = false) {
    requireFinanceScope(membership);
    if (!uuid.safeParse(id).success) throw problems.notFound();
    if (lock) {
      const locked = await (db as Tx).$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "import_batches"
         WHERE "workspace_id" = ${membership.workspaceId}::uuid AND "id" = ${id}::uuid
           AND "kind" = 'COD_STATEMENT' FOR UPDATE`;
      if (locked.length === 0) throw problems.notFound();
    }
    const batch = await db.importBatch.findFirst({
      where: { id, workspaceId: membership.workspaceId, kind: 'COD_STATEMENT' },
    });
    if (!batch) throw problems.notFound();
    return batch;
  }

  private async twinStatement(db: Db | Tx, batch: BatchRow) {
    const options = readOptions(batch.optionsJson);
    return db.codStatement.findFirst({
      where: {
        workspaceId: batch.workspaceId,
        carrierAccountId: options.carrierAccountId,
        fileSha256: batch.fileSha256,
        correctsStatementId: null,
        NOT: { importBatchId: batch.id },
      },
      select: { id: true },
    });
  }

  private async toDto(db: Db | Tx, batch: BatchRow): Promise<CodStatementImport> {
    const options = readOptions(batch.optionsJson);
    const encoding = (batch.encoding ?? batch.detectedEncoding) as ImportEncoding;
    const delimiter = options.delimiter ?? options.detectedDelimiter;
    const text = decode(Buffer.from(batch.fileBytes), encoding) ?? '';
    const head = parseCsv(text, delimiter, {
      maxRecords: 4,
      maxColumns: IMPORT_LIMITS.maxColumns,
      maxCellChars: 200,
    }).records;
    const headers = (head[0]?.cells ?? []).map((cell) => cell.trim());
    const carrier = await db.carrierAccount.findFirst({
      where: { id: options.carrierAccountId, workspaceId: batch.workspaceId },
      select: { displayName: true },
    });
    const twin = await this.twinStatement(db, batch);
    const parsed = batch.status === 'PARSED' || batch.status === 'COMMITTED';
    const linesTotal = options.linesTotalMinor ?? '0';
    const header = options.headerTotalMinor ?? null;
    return {
      id: batch.id,
      kind: 'COD_STATEMENT',
      carrierAccountId: options.carrierAccountId,
      carrierDisplayName: carrier?.displayName ?? '',
      correctsStatementId: options.correctsStatementId ?? null,
      status: batch.status,
      fileName: batch.fileName,
      fileSize: batch.fileSize,
      detectedEncoding: batch.detectedEncoding as ImportEncoding,
      detectedDelimiter: options.detectedDelimiter,
      options:
        parsed && batch.encoding && options.delimiter && options.decimalStyle && options.mapping
          ? {
              encoding: batch.encoding as ImportEncoding,
              delimiter: options.delimiter,
              decimalStyle: options.decimalStyle,
              mapping: options.mapping,
              statementRef: options.statementRef ?? null,
              statementDate: options.statementDate ?? null,
              headerTotalMinor: header,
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
        missingIdentifier: options.missingIdentifier ?? 0,
        otherCurrency: options.otherCurrency ?? 0,
      },
      linesTotalMinor: linesTotal,
      totalMismatch:
        parsed && header !== null && (header !== linesTotal || (options.otherCurrency ?? 0) > 0),
      fileErrors: options.fileErrors ?? [],
      alreadyCommittedStatementId: options.correctsStatementId ? null : (twin?.id ?? null),
      statementId: options.statementId ?? null,
      createdAt: batch.createdAt.toISOString(),
      committedAt: batch.committedAt?.toISOString() ?? null,
      version: batch.version,
    };
  }

  async get(membership: MembershipContext, id: string): Promise<CodStatementImport> {
    return this.toDto(this.deps.db, await this.loadBatch(this.deps.db, membership, id));
  }

  async upload(
    membership: MembershipContext,
    auth: AuthContext,
    input: {
      carrierAccountId: string;
      fileName: string;
      correctsStatementId: string | undefined;
      bytes: Buffer;
    },
    meta: Meta,
    inTx?: InTx<CodStatementImport>,
  ): Promise<CodStatementImport> {
    requireFinanceScope(membership);
    const { bytes } = input;
    if (bytes.length === 0) {
      throw fileError([{ code: 'EMPTY_FILE', message: 'The file is empty.' }]);
    }
    const binary = sniffBinary(bytes);
    if (binary) {
      throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported file', binary.message);
    }
    const detectedEncoding = detectEncoding(bytes);
    const text = decode(bytes, detectedEncoding) ?? '';
    const detectedDelimiter = detectDelimiter(text);
    const parsed = parseCsv(text, detectedDelimiter);
    const fileErrors = [...parsed.fileErrors];
    if (fileErrors.length === 0 && parsed.records.length < 2) {
      fileErrors.push({
        code: 'NO_DATA_ROWS',
        message: 'The file needs a header row and at least one statement line.',
      });
    }
    const fileSha256 = createHash('sha256').update(bytes).digest('hex');
    const now = this.deps.now();
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'cod.statement.import');
      const carrier = await tx.carrierAccount.findFirst({
        where: { id: input.carrierAccountId, workspaceId: membership.workspaceId },
        select: { id: true, isActive: true },
      });
      if (!carrier || !carrier.isActive) {
        throw problems.validation([
          {
            pointer: '/carrierAccountId',
            code: 'CARRIER_NOT_FOUND',
            message: 'Carrier account not found.',
          },
        ]);
      }
      if (input.correctsStatementId) {
        const original = await tx.codStatement.findFirst({
          where: {
            id: input.correctsStatementId,
            workspaceId: membership.workspaceId,
            carrierAccountId: carrier.id,
          },
          select: { id: true },
        });
        if (!original) {
          throw problems.validation([
            {
              pointer: '/correctsStatementId',
              code: 'STATEMENT_NOT_FOUND',
              message: 'The statement being corrected was not found for this carrier.',
            },
          ]);
        }
      }
      const options: StoredOptions = {
        carrierAccountId: carrier.id,
        correctsStatementId: input.correctsStatementId ?? null,
        detectedDelimiter,
        fileErrors,
      };
      const batch = await tx.importBatch.create({
        data: {
          workspaceId: membership.workspaceId,
          kind: 'COD_STATEMENT',
          fileName: safeFileName(input.fileName),
          fileSha256,
          fileSize: bytes.length,
          fileBytes: new Uint8Array(bytes),
          detectedEncoding,
          optionsJson: options as unknown as Prisma.InputJsonValue,
          createdByUserId: auth.user.id,
          createdAt: now,
          updatedAt: now,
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
          kind: 'COD_STATEMENT',
          fileSize: bytes.length,
          fileSha256Prefix: fileSha256.slice(0, 12),
          detectedEncoding,
          correction: input.correctsStatementId !== undefined,
        },
      });
      const dto = await this.toDto(tx, batch);
      await inTx?.(tx, dto);
      return dto;
    });
  }

  /** Reads and validates every row exactly (docs/02 §7.1); no database lookups except duplicates. */
  private parse(batch: BatchRow, req: CodStatementPreviewRequest) {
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
        { code: 'NO_DATA_ROWS', message: 'The file needs a header row and at least one line.' },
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
      ...REQUIRED_COD_STATEMENT_IMPORT_FIELDS.filter((field) => !req.mapping[field]).map(
        (field) => ({
          pointer: `/mapping/${field}`,
          code: 'REQUIRED',
          message: `Choose the column for ${field}.`,
        }),
      ),
      ...COD_STATEMENT_IMPORT_FIELDS.filter(
        (field) => req.mapping[field] && !seen.has(req.mapping[field] ?? ''),
      ).map((field) => ({
        pointer: `/mapping/${field}`,
        code: 'UNKNOWN_COLUMN',
        message: 'This column is not in the file.',
      })),
    ];
    if (mappingErrors.length > 0) throw problems.validation(mappingErrors);
    const index = new Map(headers.map((header, i) => [header, i]));
    const keyRow = new Map<string, number>();
    const rows: StagedRow[] = dataRecords.map((record, i): StagedRow => {
      const rowNo = i + 1;
      const rowHash = sha256Hex(JSON.stringify(record.cells.map((cell) => cell.trim())));
      const base = { rowNo, rowHash, duplicateOf: null, warnings: [] as Issue[] };
      if (record.cells.length !== headers.length) {
        return {
          ...base,
          outcome: 'INVALID',
          line: null,
          errors: [
            issue(
              null,
              'COLUMN_COUNT_MISMATCH',
              `This row has ${record.cells.length} values but the header has ${headers.length}. Check quotes and delimiters (line ${record.line}).`,
            ),
          ],
        };
      }
      const value = (field: CodStatementImportField) => {
        const header = req.mapping[field];
        return header ? (record.cells[index.get(header) ?? -1] ?? '').trim() : '';
      };
      const mapped = (field: CodStatementImportField) => req.mapping[field] !== undefined;
      const errors: Issue[] = [];
      const warnings: Issue[] = [];
      const amount = (field: CodStatementImportField, required: boolean): bigint | null => {
        const raw = value(field);
        if (!raw) {
          if (required) errors.push(issue(field, 'REQUIRED', 'The amount is missing.'));
          return null;
        }
        const result = parseSignedMinorUnits(raw, req.decimalStyle);
        if (result.ok) return result.minor;
        errors.push(
          issue(
            field,
            result.code,
            result.code === 'TOO_MANY_DECIMALS'
              ? 'More than 2 decimals. Amounts are never rounded; fix the file.'
              : `"${raw.slice(0, 40)}" is not an amount in the chosen number format.`,
          ),
        );
        return null;
      };
      const trackingRaw = stripControlCharacters(value('trackingNumber')).slice(0, 64);
      const tracking = trackingRaw ? normalizeTrackingNumber(trackingRaw) : null;
      if (!trackingRaw) {
        warnings.push(
          issue(
            'trackingNumber',
            'MISSING_IDENTIFIER',
            'No tracking number. The line is stored and needs a finance decision.',
          ),
        );
      } else if (!tracking) {
        warnings.push(
          issue(
            'trackingNumber',
            'INVALID_TRACKING',
            'The tracking number has characters that are not allowed; it cannot be matched.',
          ),
        );
      }
      const lineKey = stripControlCharacters(value('lineKey')).slice(0, 200) || null;
      if (lineKey) {
        const first = keyRow.get(lineKey);
        if (first !== undefined) {
          errors.push(
            issue(
              'lineKey',
              'DUPLICATE_KEY_IN_FILE',
              `Same statement line id as row ${first}. A line id must be unique in the file.`,
            ),
          );
        } else keyRow.set(lineKey, rowNo);
      }
      const collected = amount('collected', false);
      const fee = amount('fee', false);
      const adjustment = amount('adjustment', false);
      const other = amount('otherDeductions', false);
      const net = amount('netRemitted', true);
      let currency = 'EGP';
      if (mapped('currency')) {
        const raw = value('currency').toUpperCase();
        if (!raw) {
          currency = 'XXX';
          warnings.push(
            issue(
              'currency',
              'CURRENCY_MISSING',
              'No currency. The line needs a finance decision.',
            ),
          );
        } else if (/^[A-Z]{3}$/.test(raw)) currency = raw;
        else errors.push(issue('currency', 'INVALID_CURRENCY', 'Use a 3-letter currency code.'));
      }
      const finalRaw = value('finalSettlement').toLowerCase();
      let finalSettlement = false;
      if (TRUE_VALUES.has(finalRaw)) finalSettlement = true;
      else if (!FALSE_VALUES.has(finalRaw)) {
        errors.push(issue('finalSettlement', 'INVALID_FLAG', 'Use yes or no.'));
      }
      if (
        net !== null &&
        collected !== null &&
        fee !== null &&
        collected - fee + (adjustment ?? 0n) - (other ?? 0n) !== net
      ) {
        warnings.push(
          issue(
            'netRemitted',
            'ARITHMETIC_MISMATCH',
            'Collected − fee + adjustment − other deductions does not equal the net amount on this line.',
          ),
        );
      }
      if (record.cellTooLong) {
        errors.push(
          issue(
            null,
            'CELL_TOO_LONG',
            `A value is longer than ${IMPORT_LIMITS.maxCellChars} characters.`,
          ),
        );
      }
      const raw: Record<string, string> = {};
      for (const field of COD_STATEMENT_IMPORT_FIELDS) {
        if (mapped(field)) raw[field] = value(field).slice(0, 200);
      }
      return {
        ...base,
        warnings,
        errors,
        outcome: errors.length > 0 || net === null ? 'INVALID' : 'VALID',
        line:
          errors.length > 0 || net === null
            ? null
            : {
                trackingNumber: trackingRaw || null,
                trackingNumberNormalized: tracking,
                lineKey,
                collectedMinor: collected?.toString() ?? null,
                feeMinor: fee?.toString() ?? null,
                adjustmentMinor: adjustment?.toString() ?? null,
                otherDeductionsMinor: other?.toString() ?? null,
                netRemittedMinor: net.toString(),
                currency,
                finalSettlement,
                raw,
              },
      };
    });
    return { headers, rows };
  }

  /**
   * T-006: a line already counted in another statement of this carrier (same key; or, without a key,
   * the same row) is a duplicate of that line. Within the file, a repeated keyless row duplicates
   * its first occurrence. Returns the original line ids (existing lines) or `row:<n>` (in file).
   */
  private async markDuplicates(
    db: Db | Tx,
    workspaceId: string,
    carrierAccountId: string,
    rows: StagedRow[],
  ): Promise<void> {
    const valid = rows.filter((row) => row.outcome === 'VALID' && row.line);
    const keys = valid.map((row) => row.line?.lineKey).filter((k): k is string => !!k);
    const hashes = valid.filter((row) => !row.line?.lineKey).map((row) => row.rowHash);
    const byKey = new Map<string, string>();
    const byHash = new Map<string, string>();
    for (let i = 0; i < keys.length; i += CHUNK) {
      const found = await db.codStatementLine.findMany({
        where: {
          workspaceId,
          carrierAccountId,
          duplicateOfLineId: null,
          statementLineKey: { in: keys.slice(i, i + CHUNK) },
        },
        select: { id: true, statementLineKey: true },
      });
      for (const line of found)
        if (line.statementLineKey) byKey.set(line.statementLineKey, line.id);
    }
    for (let i = 0; i < hashes.length; i += CHUNK) {
      const found = await db.codStatementLine.findMany({
        where: {
          workspaceId,
          carrierAccountId,
          duplicateOfLineId: null,
          statementLineKey: null,
          rowHash: { in: hashes.slice(i, i + CHUNK) },
        },
        select: { id: true, rowHash: true },
        orderBy: { createdAt: 'asc' },
      });
      for (const line of found) if (!byHash.has(line.rowHash)) byHash.set(line.rowHash, line.id);
    }
    const firstInFile = new Map<string, number>();
    for (const row of valid) {
      row.duplicateOf = null;
      const key = row.line?.lineKey;
      const existing = key ? byKey.get(key) : byHash.get(row.rowHash);
      if (existing) {
        row.duplicateOf = existing;
        continue;
      }
      if (!key) {
        const first = firstInFile.get(row.rowHash);
        if (first !== undefined) row.duplicateOf = `row:${first}`;
        else firstInFile.set(row.rowHash, row.rowNo);
      }
    }
  }

  private static summarize(rows: StagedRow[]) {
    const valid = rows.filter((row) => row.outcome === 'VALID' && row.line);
    let total = 0n;
    for (const row of valid) {
      if (row.line?.currency === 'EGP') total += BigInt(row.line.netRemittedMinor);
    }
    return {
      rows: rows.length,
      valid: valid.length,
      invalid: rows.length - valid.length,
      duplicates: valid.filter((row) => row.duplicateOf !== null).length,
      missingIdentifier: valid.filter((row) => !row.line?.trackingNumberNormalized).length,
      otherCurrency: valid.filter((row) => row.line?.currency !== 'EGP').length,
      linesTotalMinor: total.toString(),
    };
  }

  async preview(
    membership: MembershipContext,
    auth: AuthContext,
    id: string,
    req: CodStatementPreviewRequest,
    meta: Meta,
  ): Promise<CodStatementImport> {
    const batch = await this.loadBatch(this.deps.db, membership, id);
    if (batch.status !== 'UPLOADED' && batch.status !== 'PARSED') {
      throw problems.illegalTransition('This import is already finished.', batch.status, []);
    }
    if (batch.version !== req.expectedVersion) throw problems.versionConflict();
    const { rows } = this.parse(batch, req);
    const options = readOptions(batch.optionsJson);
    await this.markDuplicates(this.deps.db, membership.workspaceId, options.carrierAccountId, rows);
    const summary = CodStatementImportService.summarize(rows);
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'cod.statement.import');
      const current = await this.loadBatch(tx, membership, id, true);
      if (current.status !== 'UPLOADED' && current.status !== 'PARSED') {
        throw problems.illegalTransition('This import is already finished.', current.status, []);
      }
      if (current.version !== req.expectedVersion) throw problems.versionConflict();
      const revision = current.previewRevision + 1;
      for (let i = 0; i < rows.length; i += CHUNK) {
        await tx.importRow.createMany({
          data: rows.slice(i, i + CHUNK).map((row) => ({
            workspaceId: membership.workspaceId,
            batchId: id,
            previewRevision: revision,
            rowNo: row.rowNo,
            rowHash: row.rowHash,
            externalId: row.line?.trackingNumber ?? null,
            rawJson: { line: row.line } as unknown as Prisma.InputJsonValue,
            errorsJson: row.errors as unknown as Prisma.InputJsonValue,
            warningsJson: [
              ...row.warnings,
              ...(row.duplicateOf
                ? [
                    issue(
                      null,
                      'DUPLICATE_LINE',
                      row.duplicateOf.startsWith('row:')
                        ? `Same line as ${row.duplicateOf.replace('row:', 'row ')}. It is stored once as a duplicate and never counted.`
                        : 'Already in another statement of this carrier. It is stored as a duplicate and never counted.',
                    ),
                  ]
                : []),
            ] as unknown as Prisma.InputJsonValue,
            outcome: row.outcome,
          })),
        });
      }
      const updated = await tx.importBatch.update({
        where: { id },
        data: {
          status: 'PARSED',
          encoding: req.encoding,
          optionsJson: {
            ...readOptions(current.optionsJson),
            fileErrors: [],
            delimiter: req.delimiter,
            decimalStyle: req.decimalStyle,
            mapping: req.mapping,
            statementRef: req.statementRef ?? null,
            statementDate: req.statementDate ?? null,
            headerTotalMinor: req.headerTotalMinor ?? null,
            linesTotalMinor: summary.linesTotalMinor,
            otherCurrency: summary.otherCurrency,
            missingIdentifier: summary.missingIdentifier,
          } satisfies StoredOptions as unknown as Prisma.InputJsonValue,
          previewRevision: revision,
          rowCount: summary.rows,
          validCount: summary.valid,
          errorCount: summary.invalid,
          duplicateCount: summary.duplicates,
          version: { increment: 1 },
          updatedAt: this.deps.now(),
        },
      });
      await recordAudit(tx, {
        workspaceId: membership.workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'import.previewed',
        target: { type: 'import_batch', id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: {
          kind: 'COD_STATEMENT',
          previewRevision: revision,
          rows: summary.rows,
          valid: summary.valid,
          invalid: summary.invalid,
          duplicates: summary.duplicates,
        },
      });
      return this.toDto(tx, updated);
    }, LONG_TX);
  }

  async rows(
    membership: MembershipContext,
    id: string,
    query: { filter: string; limit: number; after: number },
  ) {
    const batch = await this.loadBatch(this.deps.db, membership, id);
    const outcome =
      query.filter === 'ALL'
        ? undefined
        : query.filter === 'PROBLEMS'
          ? { equals: 'INVALID' as const }
          : { equals: query.filter as 'VALID' | 'INVALID' | 'IMPORTED' };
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
      data: page.map((row): CodStatementImportRow => {
        const line = ((row.rawJson ?? {}) as { line?: ParsedLine | null }).line ?? null;
        return {
          rowNo: row.rowNo,
          outcome: row.outcome as CodStatementImportRow['outcome'],
          trackingNumber: line?.trackingNumber ?? row.externalId,
          lineKey: line?.lineKey ?? null,
          collectedMinor: line?.collectedMinor ?? null,
          feeMinor: line?.feeMinor ?? null,
          netRemittedMinor: line?.netRemittedMinor ?? null,
          currency: line?.currency ?? null,
          errors: row.errorsJson as unknown as Issue[],
          warnings: row.warningsJson as unknown as Issue[],
        };
      }),
      page: {
        nextAfter: hasMore ? (page.at(-1)?.rowNo ?? null) : null,
        hasMore,
        limit: query.limit,
      },
    };
  }

  /** Commit of the whole file: statement, lines, first matching run, in one transaction. */
  async commit(
    membership: MembershipContext,
    auth: AuthContext,
    id: string,
    req: CodStatementCommitRequest,
    meta: Meta,
    inTx?: InTx<CodStatementImport>,
  ): Promise<CodStatementImport> {
    const workspaceId = membership.workspaceId;
    try {
      return await this.deps.db.$transaction(async (tx) => {
        await confirmActorInTx(tx, membership, 'cod.statement.import');
        const batch = await this.loadBatch(tx, membership, id, true);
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
        const options = readOptions(batch.optionsJson);
        if (!options.correctsStatementId && (await this.twinStatement(tx, batch))) {
          throw problems.duplicate(
            'This exact file was already imported for this carrier. Import it as a corrected statement if the carrier reissued it.',
          );
        }
        // Serialize commits per carrier account, so duplicate detection below is authoritative.
        await tx.$queryRaw`
          SELECT "id" FROM "carrier_accounts"
           WHERE "workspace_id" = ${workspaceId}::uuid AND "id" = ${options.carrierAccountId}::uuid
             FOR UPDATE`;
        const stored = await tx.importRow.findMany({
          where: { workspaceId, batchId: id, previewRevision: batch.previewRevision },
          orderBy: { rowNo: 'asc' },
        });
        const staged: StagedRow[] = stored.map((row) => ({
          rowNo: row.rowNo,
          rowHash: row.rowHash,
          outcome: row.outcome as StagedRow['outcome'],
          line: ((row.rawJson ?? {}) as { line?: ParsedLine | null }).line ?? null,
          errors: [],
          warnings: [],
          duplicateOf: null,
        }));
        const invalid = staged.filter((row) => row.outcome !== 'VALID' || !row.line).length;
        if (invalid > 0) {
          throw problems.validation([
            {
              pointer: '/previewRevision',
              code: 'IMPORT_HAS_PROBLEMS',
              message: `${invalid} of ${staged.length} rows have problems, so nothing was imported. A statement is imported whole; fix the file and upload it again.`,
            },
          ]);
        }
        await this.markDuplicates(tx, workspaceId, options.carrierAccountId, staged);
        const summary = CodStatementImportService.summarize(staged);
        const now = this.deps.now();
        const counter = await tx.$queryRaw<{ last_statement: number }[]>`
          INSERT INTO "cod_number_counters" ("workspace_id", "last_statement")
          VALUES (${workspaceId}::uuid, 1)
          ON CONFLICT ("workspace_id")
          DO UPDATE SET "last_statement" = "cod_number_counters"."last_statement" + 1
          RETURNING "last_statement"`;
        const statementNumber = counter[0]?.last_statement ?? 1;
        const statement = await tx.codStatement.create({
          data: {
            workspaceId,
            statementNumber,
            carrierAccountId: options.carrierAccountId,
            importBatchId: id,
            statementRef: options.statementRef ?? null,
            statementDate: options.statementDate ? parseDateOnly(options.statementDate) : null,
            headerTotalMinor:
              options.headerTotalMinor === null || options.headerTotalMinor === undefined
                ? null
                : BigInt(options.headerTotalMinor),
            linesTotalMinor: BigInt(summary.linesTotalMinor),
            fileSha256: batch.fileSha256,
            correctsStatementId: options.correctsStatementId ?? null,
            lineCount: staged.length,
            importedByUserId: auth.user.id,
            createdAt: now,
            updatedAt: now,
          },
        });
        const ids = new Map(staged.map((row) => [row.rowNo, uuidv7(now.getTime())]));
        const lines = staged.map((row): Prisma.CodStatementLineCreateManyInput => {
          const line = row.line as ParsedLine;
          const duplicateOf = row.duplicateOf?.startsWith('row:')
            ? (ids.get(Number(row.duplicateOf.slice(4))) ?? null)
            : row.duplicateOf;
          return {
            id: ids.get(row.rowNo) as string,
            workspaceId,
            statementId: statement.id,
            carrierAccountId: options.carrierAccountId,
            lineNo: row.rowNo,
            statementLineKey: line.lineKey,
            rowHash: row.rowHash,
            duplicateOfLineId: duplicateOf,
            trackingNumber: line.trackingNumber,
            trackingNumberNormalized: line.trackingNumberNormalized,
            collectedMinor: line.collectedMinor === null ? null : BigInt(line.collectedMinor),
            feeMinor: line.feeMinor === null ? null : BigInt(line.feeMinor),
            adjustmentMinor: line.adjustmentMinor === null ? null : BigInt(line.adjustmentMinor),
            unconfiguredDeductionMinor:
              line.otherDeductionsMinor === null ? null : BigInt(line.otherDeductionsMinor),
            netRemittedMinor: BigInt(line.netRemittedMinor),
            currency: line.currency,
            carrierFinalFlag: line.finalSettlement,
            rawJson: line.raw as Prisma.InputJsonValue,
            createdAt: now,
            updatedAt: now,
          };
        });
        // Keys and originals first, so in-file duplicates can point at their first row.
        const originals = lines.filter((line) => !line.duplicateOfLineId);
        const copies = lines.filter((line) => line.duplicateOfLineId);
        for (let i = 0; i < originals.length; i += CHUNK) {
          await tx.codStatementLine.createMany({ data: originals.slice(i, i + CHUNK) });
        }
        for (let i = 0; i < copies.length; i += CHUNK) {
          await tx.codStatementLine.createMany({ data: copies.slice(i, i + CHUNK) });
        }
        await tx.importRow.updateMany({
          where: { workspaceId, batchId: id, previewRevision: batch.previewRevision },
          data: { outcome: 'IMPORTED' },
        });
        const updated = await tx.importBatch.update({
          where: { id },
          data: {
            status: 'COMMITTED',
            commitMode: 'ALL_OR_NOTHING',
            committedAt: now,
            committedByUserId: auth.user.id,
            importedCount: staged.length,
            duplicateCount: summary.duplicates,
            optionsJson: {
              ...options,
              linesTotalMinor: summary.linesTotalMinor,
              statementId: statement.id,
            } satisfies StoredOptions as unknown as Prisma.InputJsonValue,
            version: { increment: 1 },
            updatedAt: now,
          },
        });
        await recordAudit(tx, {
          workspaceId,
          actor: { type: 'USER', userId: auth.user.id },
          action: 'cod_statement.committed',
          target: { type: 'cod_statement', id: statement.id },
          requestId: meta.requestId,
          ipHash: meta.ipHash,
          summary: {
            statementNumber,
            lines: staged.length,
            duplicates: summary.duplicates,
            linesTotalMinor: summary.linesTotalMinor,
            correction: options.correctsStatementId !== null,
          },
        });
        await emitCodEventInTx(tx, {
          workspaceId,
          aggregateType: 'cod_statement',
          aggregateId: statement.id,
          eventType: 'cod.statement.committed',
          payload: { statementNumber, lines: staged.length },
          requestId: meta.requestId,
        });
        await runMatchingInTx(tx, {
          workspaceId,
          statementId: statement.id,
          actorUserId: auth.user.id,
          now,
          requestId: meta.requestId,
        });
        const dto = await this.toDto(tx, updated);
        await inTx?.(tx, dto);
        return dto;
      }, LONG_TX);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw problems.duplicate(
          'Another statement with the same file or line ids was committed at the same time. Preview the file again.',
        );
      }
      throw error;
    }
  }

  async discard(
    membership: MembershipContext,
    auth: AuthContext,
    id: string,
    expectedVersion: number,
    meta: Meta,
  ): Promise<CodStatementImport> {
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'cod.statement.import');
      const batch = await this.loadBatch(tx, membership, id, true);
      if (batch.status !== 'UPLOADED' && batch.status !== 'PARSED') {
        throw problems.illegalTransition(
          'Only an import that was not committed can be discarded.',
          batch.status,
          [],
        );
      }
      if (batch.version !== expectedVersion) throw problems.versionConflict();
      const updated = await tx.importBatch.update({
        where: { id },
        data: { status: 'DISCARDED', version: { increment: 1 }, updatedAt: this.deps.now() },
      });
      await recordAudit(tx, {
        workspaceId: membership.workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'import.discarded',
        target: { type: 'import_batch', id },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
      });
      return this.toDto(tx, updated);
    });
  }
}
