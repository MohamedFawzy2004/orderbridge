import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  IMPORT_LIMITS,
  REQUIRED_SHIPMENT_EVENT_IMPORT_FIELDS,
  SHIPMENT_EVENT_IMPORT_FIELDS,
  SHIPMENT_EVENT_TEMPLATE_HEADERS,
  normalizeRawStatus,
  type ImportDelimiter,
  type ImportEncoding,
  type ShipmentEventImportBatch,
  type ShipmentEventImportCommitRequest,
  type ShipmentEventImportMapping,
  type ShipmentEventImportPreviewRequest,
  type ShipmentEventImportRow,
  type ShipmentStatus,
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
import type { Db, Prisma, Tx } from '../../infra/db.js';
import { parseImportDate } from '../../infra/time.js';
import { recordAudit } from '../audit/index.js';
import { confirmActorInTx, type InTx, type Meta } from '../workspaces/index.js';
import { applyShipmentEventInTx, eventFingerprint } from './apply.js';
import { normalizeTrackingNumber } from './state-machine.js';

/**
 * Carrier status import (FR-019, FR-021 via CSV, DR-010). Same staged flow as the order import
 * (upload → preview → explicit commit) and the same tables (`import_batches` kind
 * `SHIPMENT_EVENTS`), with its own routes. Every committed row goes through the event algorithm;
 * nothing writes a shipment status directly.
 */

const uuid = z.uuid();
const CHUNK = 1000;
const LONG_TX = { maxWait: 10_000, timeout: 180_000 } as const;
const HAS_OFFSET = /(?:[zZ]|[+-]\d{2}:?\d{2})$/;

type RowOutcome = ShipmentEventImportRow['outcome'];
type Issue = ShipmentEventImportRow['errors'][number];
type BatchRow = Prisma.ImportBatchGetPayload<object>;

interface StoredOptions {
  carrierAccountId: string;
  detectedDelimiter: ImportDelimiter;
  fileErrors: FileIssue[];
  headers?: string[];
  delimiter?: ImportDelimiter;
  dateFormat?: 'ISO' | 'DMY';
  mapping?: ShipmentEventImportMapping;
  assumedTimeZone?: string;
  applied?: number;
  notApplied?: { UNMAPPED: number; OUT_OF_ORDER: number; ILLEGAL_TRANSITION: number };
  unmapped?: number;
}

/** What a staged row keeps: the parsed event, never other columns of the file. */
interface ParsedEvent {
  trackingNumber: string;
  shipmentId: string;
  rawStatus: string;
  normalizedStatus: ShipmentStatus;
  mappingVersion: number | null;
  occurredAt: string;
  occurredRaw: string;
  assumedTimeZone: string | null;
  sequence: string | null;
  location: string | null;
  providerEventKey: string | null;
  fingerprint: string;
}

interface StagedRow {
  rowNo: number;
  rowHash: string;
  outcome: RowOutcome;
  trackingNumber: string | null;
  rawStatus: string | null;
  event: ParsedEvent | null;
  errors: Issue[];
  warnings: Issue[];
}

function readOptions(json: unknown): StoredOptions {
  return (json ?? {}) as StoredOptions;
}

function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  return stripControlCharacters(base).trim().slice(0, 255) || 'carrier-status.csv';
}

const fileError = (issues: FileIssue[]) =>
  problems.validation(
    issues.map((issue) => ({ pointer: '/file', code: issue.code, message: issue.message })),
  );

const issue = (field: string | null, code: string, message: string): Issue => ({
  field,
  code,
  message,
});

export function suggestEventMapping(headers: readonly string[]): ShipmentEventImportMapping {
  const lower = new Map(headers.map((header) => [header.trim().toLowerCase(), header]));
  const out: ShipmentEventImportMapping = {};
  for (const field of SHIPMENT_EVENT_IMPORT_FIELDS) {
    const match = lower.get(SHIPMENT_EVENT_TEMPLATE_HEADERS[field]);
    if (match) out[field] = match;
  }
  return out;
}

export class ShipmentEventImportService {
  constructor(private readonly deps: Deps) {}

  private async loadBatch(
    db: Db | Tx,
    membership: MembershipContext,
    batchId: string,
    lock = false,
  ) {
    if (!uuid.safeParse(batchId).success) throw problems.notFound();
    if (lock) {
      const locked = await (db as Tx).$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "import_batches"
         WHERE "workspace_id" = ${membership.workspaceId}::uuid AND "id" = ${batchId}::uuid
           AND "kind" = 'SHIPMENT_EVENTS' FOR UPDATE`;
      if (locked.length === 0) throw problems.notFound();
    }
    const batch = await db.importBatch.findFirst({
      where: { id: batchId, workspaceId: membership.workspaceId, kind: 'SHIPMENT_EVENTS' },
    });
    if (!batch) throw problems.notFound();
    return batch;
  }

  private async loadCarrier(db: Db | Tx, workspaceId: string, carrierAccountId: string) {
    const carrier = await db.carrierAccount.findFirst({
      where: { id: carrierAccountId, workspaceId },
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
    return carrier;
  }

  private async toDto(db: Db | Tx, batch: BatchRow): Promise<ShipmentEventImportBatch> {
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
    // Sequential: `db` is usually the command's transaction (one connection).
    const carrier = await db.carrierAccount.findFirst({
      where: { id: options.carrierAccountId, workspaceId: batch.workspaceId },
      select: { displayName: true },
    });
    const workspace = await db.workspace.findUnique({
      where: { id: batch.workspaceId },
      select: { timezone: true },
    });
    const twin = await db.importBatch.findFirst({
      where: {
        workspaceId: batch.workspaceId,
        kind: 'SHIPMENT_EVENTS',
        fileSha256: batch.fileSha256,
        status: 'COMMITTED',
        NOT: { id: batch.id },
      },
      select: { id: true },
    });
    const parsed = batch.status === 'PARSED' || batch.status === 'COMMITTED';
    return {
      id: batch.id,
      kind: 'SHIPMENT_EVENTS',
      carrierAccountId: options.carrierAccountId,
      carrierDisplayName: carrier?.displayName ?? '',
      status: batch.status,
      fileName: batch.fileName,
      fileSize: batch.fileSize,
      detectedEncoding: batch.detectedEncoding as ImportEncoding,
      detectedDelimiter: options.detectedDelimiter,
      options:
        parsed && batch.encoding && options.delimiter && options.dateFormat && options.mapping
          ? {
              encoding: batch.encoding as ImportEncoding,
              delimiter: options.delimiter,
              dateFormat: options.dateFormat,
              mapping: options.mapping,
            }
          : null,
      headers,
      sampleRows: head.slice(1, 4).map((record) => record.cells),
      suggestedMapping: suggestEventMapping(headers),
      assumedTimeZone: options.assumedTimeZone ?? workspace?.timezone ?? 'Africa/Cairo',
      previewRevision: batch.previewRevision,
      counts: {
        rows: batch.rowCount,
        valid: batch.validCount,
        invalid: batch.errorCount,
        duplicates: batch.duplicateCount,
        imported: batch.importedCount,
        applied: options.applied ?? 0,
        notApplied: options.notApplied ?? { UNMAPPED: 0, OUT_OF_ORDER: 0, ILLEGAL_TRANSITION: 0 },
        unmapped: options.unmapped ?? 0,
      },
      fileErrors: options.fileErrors ?? [],
      alreadyCommittedBatchId: twin?.id ?? null,
      commitMode: batch.commitMode,
      createdAt: batch.createdAt.toISOString(),
      committedAt: batch.committedAt?.toISOString() ?? null,
      version: batch.version,
    };
  }

  async get(membership: MembershipContext, batchId: string): Promise<ShipmentEventImportBatch> {
    return this.toDto(this.deps.db, await this.loadBatch(this.deps.db, membership, batchId));
  }

  async upload(
    membership: MembershipContext,
    auth: AuthContext,
    input: { carrierAccountId: string; fileName: string; bytes: Buffer },
    meta: Meta,
    inTx?: InTx<ShipmentEventImportBatch>,
  ): Promise<ShipmentEventImportBatch> {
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
        message: 'The file needs a header row and at least one status row.',
      });
    }
    const fileSha256 = createHash('sha256').update(bytes).digest('hex');
    const now = this.deps.now();
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'shipment.import_events');
      const carrier = await this.loadCarrier(tx, membership.workspaceId, input.carrierAccountId);
      const options: StoredOptions = {
        carrierAccountId: carrier.id,
        detectedDelimiter,
        fileErrors,
      };
      const batch = await tx.importBatch.create({
        data: {
          workspaceId: membership.workspaceId,
          kind: 'SHIPMENT_EVENTS',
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
          kind: 'SHIPMENT_EVENTS',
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

  /** Parses and validates every row; resolves tracking numbers and status mappings; flags duplicates. */
  private async analyse(
    db: Db | Tx,
    batch: BatchRow,
    req: Pick<
      ShipmentEventImportPreviewRequest,
      'encoding' | 'delimiter' | 'dateFormat' | 'mapping'
    >,
    timeZone: string,
  ): Promise<{ headers: string[]; rows: StagedRow[]; mappingVersion: number }> {
    const options = readOptions(batch.optionsJson);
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
          message: 'The file needs a header row and at least one status row.',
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
      ...REQUIRED_SHIPMENT_EVENT_IMPORT_FIELDS.filter((field) => !req.mapping[field]).map(
        (field) => ({
          pointer: `/mapping/${field}`,
          code: 'REQUIRED',
          message: `Choose the column for ${field}.`,
        }),
      ),
      ...SHIPMENT_EVENT_IMPORT_FIELDS.filter(
        (field) => req.mapping[field] && !seen.has(req.mapping[field] ?? ''),
      ).map((field) => ({
        pointer: `/mapping/${field}`,
        code: 'UNKNOWN_COLUMN',
        message: 'This column is not in the file.',
      })),
    ];
    if (mappingErrors.length > 0) throw problems.validation(mappingErrors);
    const index = new Map(headers.map((header, i) => [header, i]));
    const cell = (
      cells: readonly string[],
      field: (typeof SHIPMENT_EVENT_IMPORT_FIELDS)[number],
    ) => {
      const header = req.mapping[field];
      if (!header) return '';
      return (cells[index.get(header) ?? -1] ?? '').trim();
    };

    const carrier = await db.carrierAccount.findFirst({
      where: { id: options.carrierAccountId, workspaceId: batch.workspaceId },
      select: { id: true, statusMappingVersion: true },
    });
    if (!carrier) throw problems.notFound();
    const mappingRows = await db.statusMapping.findMany({
      where: { carrierAccountId: carrier.id, version: carrier.statusMappingVersion },
      select: { rawCode: true, normalizedStatus: true },
    });
    const mapping = new Map(mappingRows.map((row) => [row.rawCode, row.normalizedStatus]));

    // Tracking numbers → shipments of this carrier: the active one, else the latest cancelled one.
    const normalizedAll = new Set<string>();
    for (const record of dataRecords) {
      const tracking = normalizeTrackingNumber(cell(record.cells, 'trackingNumber'));
      if (tracking) normalizedAll.add(tracking);
    }
    const shipmentByTracking = new Map<string, string>();
    const pickedActive = new Set<string>();
    const trackingList = [...normalizedAll];
    for (let i = 0; i < trackingList.length; i += CHUNK) {
      const found = await db.shipment.findMany({
        where: {
          workspaceId: batch.workspaceId,
          carrierAccountId: carrier.id,
          trackingNumberNormalized: { in: trackingList.slice(i, i + CHUNK) },
        },
        select: { id: true, trackingNumberNormalized: true, status: true },
        orderBy: { createdAt: 'asc' },
      });
      for (const shipment of found) {
        const key = shipment.trackingNumberNormalized;
        // At most one is active (partial unique index); it wins. Otherwise the newest cancelled.
        if (pickedActive.has(key)) continue;
        shipmentByTracking.set(key, shipment.id);
        if (shipment.status !== 'CANCELLED') pickedActive.add(key);
      }
    }

    const rows: StagedRow[] = dataRecords.map((record, i) => {
      const rowNo = i + 1;
      const base = {
        rowNo,
        rowHash: sha256Hex(JSON.stringify(record.cells)),
        warnings: [] as Issue[],
      };
      if (record.cells.length !== headers.length) {
        return {
          ...base,
          outcome: 'INVALID' as const,
          trackingNumber: null,
          rawStatus: null,
          event: null,
          errors: [
            issue(
              null,
              'COLUMN_COUNT_MISMATCH',
              `This row has ${record.cells.length} values but the header has ${headers.length}. Check quotes and delimiters (line ${record.line}).`,
            ),
          ],
        };
      }
      const errors: Issue[] = [];
      const warnings: Issue[] = [];
      const trackingRaw = cell(record.cells, 'trackingNumber');
      const tracking = normalizeTrackingNumber(trackingRaw);
      if (!trackingRaw)
        errors.push(issue('trackingNumber', 'REQUIRED', 'Tracking number is missing.'));
      else if (!tracking) {
        errors.push(
          issue(
            'trackingNumber',
            'INVALID_TRACKING',
            'Tracking number has characters that are not allowed.',
          ),
        );
      }
      const shipmentId = tracking ? shipmentByTracking.get(tracking) : undefined;
      if (tracking && !shipmentId) {
        errors.push(
          issue(
            'trackingNumber',
            'TRACKING_NOT_FOUND',
            'No shipment of this carrier has this tracking number. Add the shipment to its order first.',
          ),
        );
      }
      const statusRaw = stripControlCharacters(cell(record.cells, 'status')).slice(0, 100);
      if (!statusRaw) errors.push(issue('status', 'REQUIRED', 'Status is missing.'));
      const code = normalizeRawStatus(statusRaw);
      const mapped = code ? mapping.get(code) : undefined;
      if (statusRaw && !mapped) {
        warnings.push(
          issue(
            'status',
            'UNMAPPED_STATUS',
            `"${code}" has no mapping yet. The event is stored but does not change the shipment until the status is mapped and re-evaluated.`,
          ),
        );
      }
      const occurredRaw = cell(record.cells, 'occurredAt');
      const occurred = occurredRaw ? parseImportDate(occurredRaw, req.dateFormat, timeZone) : null;
      if (!occurredRaw) errors.push(issue('occurredAt', 'REQUIRED', 'Event time is missing.'));
      else if (!occurred) {
        errors.push(
          issue(
            'occurredAt',
            'INVALID_DATE',
            `Not a valid ${req.dateFormat === 'ISO' ? 'YYYY-MM-DD HH:MM' : 'DD/MM/YYYY HH:MM'} time.`,
          ),
        );
      } else if (occurred.getTime() > this.deps.now().getTime() + 24 * 3_600_000) {
        errors.push(
          issue('occurredAt', 'IN_FUTURE', 'The event time is more than a day in the future.'),
        );
      }
      const sequenceRaw = cell(record.cells, 'sequence');
      let sequence: string | null = null;
      if (sequenceRaw) {
        if (/^\d{1,18}$/.test(sequenceRaw)) sequence = sequenceRaw;
        else errors.push(issue('sequence', 'INVALID_SEQUENCE', 'Sequence must be a whole number.'));
      }
      const location = stripControlCharacters(cell(record.cells, 'location')).slice(0, 200) || null;
      const eventKey = stripControlCharacters(cell(record.cells, 'eventId')).slice(0, 128) || null;
      if (record.cellTooLong) {
        errors.push(
          issue(
            null,
            'CELL_TOO_LONG',
            `A value is longer than ${IMPORT_LIMITS.maxCellChars} characters.`,
          ),
        );
      }
      let event: ParsedEvent | null = null;
      if (errors.length === 0 && shipmentId && occurred && tracking) {
        const assumed = req.dateFormat === 'ISO' && HAS_OFFSET.test(occurredRaw) ? null : timeZone;
        event = {
          trackingNumber: tracking,
          shipmentId,
          rawStatus: statusRaw,
          normalizedStatus: mapped ?? 'UNKNOWN',
          mappingVersion: mapped ? carrier.statusMappingVersion : null,
          occurredAt: occurred.toISOString(),
          occurredRaw: occurredRaw.slice(0, 64),
          assumedTimeZone: assumed,
          sequence,
          location,
          providerEventKey: eventKey,
          fingerprint: eventFingerprint({
            shipmentId,
            rawStatus: statusRaw,
            providerOccurredAt: occurred,
            providerSequence: sequence === null ? null : BigInt(sequence),
            location,
            providerEventKey: eventKey,
          }),
        };
      }
      return {
        ...base,
        warnings,
        outcome: errors.length > 0 ? ('INVALID' as const) : ('VALID' as const),
        trackingNumber: tracking ?? (trackingRaw.slice(0, 64) || null),
        rawStatus: statusRaw || null,
        event,
        errors,
      };
    });

    // The same observation twice in the file: every copy after the first is a duplicate (BS-01).
    const firstRow = new Map<string, number>();
    for (const row of rows) {
      if (!row.event) continue;
      const first = firstRow.get(row.event.fingerprint);
      if (first === undefined) {
        firstRow.set(row.event.fingerprint, row.rowNo);
      } else {
        row.outcome = 'DUPLICATE_IN_FILE';
        row.errors.push(
          issue(null, 'DUPLICATE_IN_FILE', `Same event as row ${first}. It is imported once.`),
        );
      }
    }
    await this.markExisting(db, batch.workspaceId, carrier.id, rows);
    return { headers, rows, mappingVersion: carrier.statusMappingVersion };
  }

  /** Events already stored (an earlier import of overlapping data): skipped, never applied twice. */
  private async markExisting(
    db: Db | Tx,
    workspaceId: string,
    carrierAccountId: string,
    rows: StagedRow[],
  ) {
    const candidates = rows.filter((row) => row.outcome === 'VALID' && row.event);
    for (let i = 0; i < candidates.length; i += CHUNK) {
      const chunk = candidates.slice(i, i + CHUNK);
      const existing = await db.shipmentEvent.findMany({
        where: {
          workspaceId,
          carrierAccountId,
          fingerprint: { in: chunk.map((row) => row.event?.fingerprint ?? '') },
        },
        select: { fingerprint: true },
      });
      const known = new Set(existing.map((row) => row.fingerprint));
      for (const row of chunk) {
        if (row.event && known.has(row.event.fingerprint)) {
          row.outcome = 'ALREADY_EXISTS';
          row.errors.push(
            issue(null, 'ALREADY_EXISTS', 'This event was already imported. It is skipped.'),
          );
        }
      }
    }
  }

  private static counts(rows: StagedRow[]) {
    return {
      rows: rows.length,
      valid: rows.filter((row) => row.outcome === 'VALID').length,
      invalid: rows.filter((row) => row.outcome === 'INVALID').length,
      duplicates: rows.filter(
        (row) => row.outcome === 'DUPLICATE_IN_FILE' || row.outcome === 'ALREADY_EXISTS',
      ).length,
      unmapped: rows.filter(
        (row) => row.outcome === 'VALID' && row.event?.normalizedStatus === 'UNKNOWN',
      ).length,
    };
  }

  async preview(
    membership: MembershipContext,
    auth: AuthContext,
    batchId: string,
    req: ShipmentEventImportPreviewRequest,
    meta: Meta,
  ): Promise<ShipmentEventImportBatch> {
    const batch = await this.loadBatch(this.deps.db, membership, batchId);
    if (batch.status !== 'UPLOADED' && batch.status !== 'PARSED') {
      throw problems.illegalTransition('This import is already finished.', batch.status, []);
    }
    if (batch.version !== req.expectedVersion) throw problems.versionConflict();
    const workspace = await this.deps.db.workspace.findUnique({
      where: { id: membership.workspaceId },
      select: { timezone: true },
    });
    const timeZone = workspace?.timezone ?? 'Africa/Cairo';
    const analysis = await this.analyse(this.deps.db, batch, req, timeZone);
    const counts = ShipmentEventImportService.counts(analysis.rows);
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'shipment.import_events');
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
            externalId: row.trackingNumber,
            rawJson: {
              rawStatus: row.rawStatus,
              event: row.event,
            } as unknown as Prisma.InputJsonValue,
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
        delimiter: req.delimiter,
        dateFormat: req.dateFormat,
        mapping: req.mapping,
        assumedTimeZone: timeZone,
        unmapped: counts.unmapped,
      };
      const updated = await tx.importBatch.update({
        where: { id: batchId },
        data: {
          status: 'PARSED',
          encoding: req.encoding,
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
        summary: { kind: 'SHIPMENT_EVENTS', previewRevision: revision, ...counts },
      });
      return this.toDto(tx, updated);
    }, LONG_TX);
  }

  async rows(
    membership: MembershipContext,
    batchId: string,
    query: { filter: string; limit: number; after: number },
  ) {
    const batch = await this.loadBatch(this.deps.db, membership, batchId);
    const problemsOnly: RowOutcome[] = ['INVALID', 'DUPLICATE_IN_FILE', 'ALREADY_EXISTS'];
    const outcome =
      query.filter === 'ALL'
        ? undefined
        : query.filter === 'PROBLEMS'
          ? { in: problemsOnly }
          : { equals: query.filter as RowOutcome };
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
      data: page.map((row): ShipmentEventImportRow => {
        const raw = (row.rawJson ?? {}) as {
          rawStatus?: string | null;
          event?: ParsedEvent | null;
        };
        return {
          rowNo: row.rowNo,
          outcome: row.outcome,
          trackingNumber: row.externalId,
          rawStatus: raw.rawStatus ?? null,
          normalizedStatus: raw.event?.normalizedStatus ?? null,
          occurredAt: raw.event?.occurredAt ?? null,
          errors: row.errorsJson as unknown as Issue[],
          warnings: row.warningsJson as unknown as Issue[],
          shipmentId: raw.event?.shipmentId ?? null,
        };
      }),
      page: {
        nextAfter: hasMore ? (page.at(-1)?.rowNo ?? null) : null,
        hasMore,
        limit: query.limit,
      },
    };
  }

  /**
   * Explicit commit (FR-012 policy reused). Rows are applied in event order per shipment (provider
   * time, then sequence, then row number), each through the FR-021 algorithm in this transaction.
   */
  async commit(
    membership: MembershipContext,
    auth: AuthContext,
    batchId: string,
    req: ShipmentEventImportCommitRequest,
    meta: Meta,
    inTx?: InTx<ShipmentEventImportBatch>,
  ): Promise<ShipmentEventImportBatch> {
    const workspaceId = membership.workspaceId;
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'shipment.import_events');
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
      if (batch.version !== req.expectedVersion || batch.previewRevision !== req.previewRevision) {
        throw problems.versionConflict();
      }
      const twin = await tx.importBatch.findFirst({
        where: {
          workspaceId,
          kind: 'SHIPMENT_EVENTS',
          fileSha256: batch.fileSha256,
          status: 'COMMITTED',
        },
        select: { id: true },
      });
      if (twin)
        throw problems.duplicate(
          'This exact file was already imported. Nothing was imported again.',
        );
      const options = readOptions(batch.optionsJson);
      const stored = await tx.importRow.findMany({
        where: { workspaceId, batchId, previewRevision: batch.previewRevision },
        orderBy: { rowNo: 'asc' },
      });
      const staged: StagedRow[] = stored.map((row) => {
        const raw = (row.rawJson ?? {}) as {
          rawStatus?: string | null;
          event?: ParsedEvent | null;
        };
        return {
          rowNo: row.rowNo,
          rowHash: row.rowHash,
          outcome: row.outcome,
          trackingNumber: row.externalId,
          rawStatus: raw.rawStatus ?? null,
          event: raw.event ?? null,
          errors: [...((row.errorsJson as unknown as Issue[]) ?? [])],
          warnings: [],
        };
      });
      // Events stored since the preview (another import) are skipped here as well.
      await this.markExisting(tx, workspaceId, options.carrierAccountId, staged);
      const ready = staged.filter((row) => row.outcome === 'VALID' && row.event);
      const problemsCount = staged.length - ready.length;
      if (req.mode === 'ALL_OR_NOTHING' && problemsCount > 0) {
        throw problems.validation([
          {
            pointer: '/mode',
            code: 'IMPORT_HAS_PROBLEMS',
            message: `${problemsCount} of ${staged.length} rows have problems, so nothing was imported. Fix the file, or import valid rows only.`,
          },
        ]);
      }
      if (ready.length === 0) {
        throw problems.validation([
          { pointer: '/mode', code: 'NOTHING_TO_IMPORT', message: 'No row is ready to import.' },
        ]);
      }
      ready.sort((a, b) => {
        const ea = a.event as ParsedEvent;
        const eb = b.event as ParsedEvent;
        if (ea.shipmentId !== eb.shipmentId) return ea.shipmentId < eb.shipmentId ? -1 : 1;
        if (ea.occurredAt !== eb.occurredAt) return ea.occurredAt < eb.occurredAt ? -1 : 1;
        const sa = ea.sequence === null ? -1n : BigInt(ea.sequence);
        const sb = eb.sequence === null ? -1n : BigInt(eb.sequence);
        if (sa !== sb) return sa < sb ? -1 : 1;
        return a.rowNo - b.rowNo;
      });
      const now = this.deps.now();
      let applied = 0;
      let imported = 0;
      const notApplied = { UNMAPPED: 0, OUT_OF_ORDER: 0, ILLEGAL_TRANSITION: 0 };
      const importedRows: number[] = [];
      const lateDuplicates: number[] = [];
      for (const row of ready) {
        const event = row.event as ParsedEvent;
        const result = await applyShipmentEventInTx(tx, {
          workspaceId,
          shipmentId: event.shipmentId,
          providerEventKey: event.providerEventKey,
          rawStatus: event.rawStatus,
          normalizedStatus: event.normalizedStatus,
          mappingVersion: event.mappingVersion,
          providerSequence: event.sequence === null ? null : BigInt(event.sequence),
          providerOccurredAt: new Date(event.occurredAt),
          providerOccurredRaw: event.occurredRaw,
          assumedTimezone: event.assumedTimeZone,
          location: event.location,
          receivedAt: now,
          source: 'CSV',
          importBatchId: batchId,
          importRowNo: row.rowNo,
          reevaluatesEventId: null,
          requestId: meta.requestId,
        });
        if (result.outcome === 'DUPLICATE') {
          lateDuplicates.push(row.rowNo);
          continue;
        }
        imported += 1;
        importedRows.push(row.rowNo);
        if (result.decision.applied) applied += 1;
        else notApplied[result.decision.reason] += 1;
      }
      if (importedRows.length > 0) {
        await tx.$executeRaw`
          UPDATE "import_rows" SET "outcome" = 'IMPORTED'
           WHERE "workspace_id" = ${workspaceId}::uuid AND "batch_id" = ${batchId}::uuid
             AND "preview_revision" = ${batch.previewRevision} AND "row_no" = ANY(${importedRows}::int[])`;
      }
      const nowExisting = staged.filter(
        (row, index) =>
          (row.outcome === 'ALREADY_EXISTS' && stored[index]?.outcome === 'VALID') ||
          lateDuplicates.includes(row.rowNo),
      );
      for (const row of nowExisting) {
        await tx.importRow.updateMany({
          where: { workspaceId, batchId, previewRevision: batch.previewRevision, rowNo: row.rowNo },
          data: {
            outcome: 'ALREADY_EXISTS',
            errorsJson: [
              issue(null, 'ALREADY_EXISTS', 'This event was already imported. It is skipped.'),
            ] as unknown as Prisma.InputJsonValue,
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
          importedCount: imported,
          validCount: imported,
          duplicateCount: batch.duplicateCount + nowExisting.length,
          optionsJson: { ...options, applied, notApplied } as unknown as Prisma.InputJsonValue,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await recordAudit(tx, {
        workspaceId,
        actor: { type: 'USER', userId: auth.user.id },
        action: 'shipment_events.imported',
        target: { type: 'import_batch', id: batchId },
        requestId: meta.requestId,
        ipHash: meta.ipHash,
        summary: {
          mode: req.mode,
          imported,
          applied,
          notApplied: notApplied.UNMAPPED + notApplied.OUT_OF_ORDER + notApplied.ILLEGAL_TRANSITION,
          notImported: problemsCount + lateDuplicates.length,
        },
      });
      const dto = await this.toDto(tx, updated);
      await inTx?.(tx, dto);
      return dto;
    }, LONG_TX);
  }

  async discard(
    membership: MembershipContext,
    auth: AuthContext,
    batchId: string,
    expectedVersion: number,
    meta: Meta,
  ): Promise<ShipmentEventImportBatch> {
    return this.deps.db.$transaction(async (tx) => {
      await confirmActorInTx(tx, membership, 'shipment.import_events');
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
}
