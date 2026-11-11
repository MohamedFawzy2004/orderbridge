import {
  REQUIRED_SHIPMENT_EVENT_IMPORT_FIELDS,
  SHIPMENT_EVENT_IMPORT_FIELDS,
  SHIPMENT_EVENT_TEMPLATE_HEADERS,
  type CarrierAdapterMode,
  type CarrierCode,
  type ImportDelimiter,
  type ShipmentEventImportField,
  type ShipmentEventImportMapping,
} from '@orderbridge/contracts';
import { parseCsv } from '../../infra/csv.js';

/**
 * Carrier adapter contract (docs/08 §5, ADR-0007, FR-050).
 *
 * An adapter turns a carrier's status file into rows of named values; the import service then
 * validates them, resolves tracking numbers and status mappings, and applies events with the FR-021
 * algorithm, the same way for every adapter. No adapter makes a network call, holds credentials or
 * knows a real provider format:
 *
 * - `GENERIC_CSV`: any CSV; the merchant maps its columns in the import wizard.
 * - `BOSTA_SIMULATED`: a fixed column layout **invented for tests and demos** (every header starts
 *   with `invented_`). It is not Bosta's real export format, which is UNVERIFIED (docs/08 §7.2).
 *   It exists so the adapter seam and the SIMULATED mode are exercised before any authorized access.
 *
 * Statement files (`parseStatementFile`) belong to COD reconciliation (M5) and are not part of the
 * M3 contract. A `LIVE` mode does not exist (database enum and check).
 */
export interface StatusFileIssue {
  code: string;
  message: string;
}

export interface StatusFileProfile {
  delimiter: ImportDelimiter;
  mapping: ShipmentEventImportMapping;
}

export interface StatusFileRow {
  /** 1-based position among the data rows. */
  rowNo: number;
  /** Physical line in the file where the row starts. */
  line: number;
  cells: readonly string[];
  cellTooLong: boolean;
  /** Trimmed value for each mapped field; '' when the field is not mapped. */
  values: Readonly<Record<ShipmentEventImportField, string>>;
}

export type MappingProblem = {
  field: ShipmentEventImportField | null;
  code: 'REQUIRED' | 'UNKNOWN_COLUMN' | 'LAYOUT_MISMATCH';
  message: string;
};

export type ParsedStatusFile =
  | { ok: false; fileErrors: StatusFileIssue[] }
  | { ok: false; mappingErrors: MappingProblem[] }
  | { ok: true; headers: string[]; rows: StatusFileRow[] };

export interface CarrierAdapter {
  code: 'GENERIC_CSV' | 'BOSTA_SIMULATED';
  mode: CarrierAdapterMode;
  /** Fixed column layout of the file, or null when the merchant maps the columns. */
  layout: Readonly<ShipmentEventImportMapping> | null;
  /** Mapping to offer in the wizard for a file with these headers. */
  suggestMapping(headers: readonly string[]): ShipmentEventImportMapping;
  parseStatusFile(text: string, profile: StatusFileProfile): ParsedStatusFile;
}

function suggestFrom(
  names: Readonly<Record<ShipmentEventImportField, string>>,
  headers: readonly string[],
): ShipmentEventImportMapping {
  const lower = new Map(headers.map((header) => [header.trim().toLowerCase(), header]));
  const out: ShipmentEventImportMapping = {};
  for (const field of SHIPMENT_EVENT_IMPORT_FIELDS) {
    const match = lower.get(names[field].toLowerCase());
    if (match) out[field] = match;
  }
  return out;
}

/** Shared CSV reading: header checks, mapping checks, one value per field per row. */
function readMappedCsv(text: string, profile: StatusFileProfile): ParsedStatusFile {
  const parsed = parseCsv(text, profile.delimiter);
  if (parsed.fileErrors.length > 0) return { ok: false, fileErrors: parsed.fileErrors };
  const [headerRecord, ...dataRecords] = parsed.records;
  if (!headerRecord || dataRecords.length === 0) {
    return {
      ok: false,
      fileErrors: [
        {
          code: 'NO_DATA_ROWS',
          message: 'The file needs a header row and at least one status row.',
        },
      ],
    };
  }
  const headers = headerRecord.cells.map((cell) => cell.trim());
  const seen = new Set<string>();
  for (const header of headers) {
    if (header && seen.has(header)) {
      return {
        ok: false,
        fileErrors: [
          {
            code: 'DUPLICATE_HEADER',
            message: `The column "${header.slice(0, 60)}" appears twice. Rename one of them.`,
          },
        ],
      };
    }
    seen.add(header);
  }
  const mappingErrors: MappingProblem[] = [
    ...REQUIRED_SHIPMENT_EVENT_IMPORT_FIELDS.filter((field) => !profile.mapping[field]).map(
      (field) => ({
        field,
        code: 'REQUIRED' as const,
        message: `Choose the column for ${field}.`,
      }),
    ),
    ...SHIPMENT_EVENT_IMPORT_FIELDS.filter(
      (field) => profile.mapping[field] && !seen.has(profile.mapping[field] ?? ''),
    ).map((field) => ({
      field,
      code: 'UNKNOWN_COLUMN' as const,
      message: 'This column is not in the file.',
    })),
  ];
  if (mappingErrors.length > 0) return { ok: false, mappingErrors };
  const index = new Map(headers.map((header, i) => [header, i]));
  const rows = dataRecords.map((record, i): StatusFileRow => {
    const values = {} as Record<ShipmentEventImportField, string>;
    for (const field of SHIPMENT_EVENT_IMPORT_FIELDS) {
      const header = profile.mapping[field];
      values[field] = header ? (record.cells[index.get(header) ?? -1] ?? '').trim() : '';
    }
    return {
      rowNo: i + 1,
      line: record.line,
      cells: record.cells,
      cellTooLong: record.cellTooLong,
      values,
    };
  });
  return { ok: true, headers, rows };
}

export const GENERIC_CSV_ADAPTER: CarrierAdapter = {
  code: 'GENERIC_CSV',
  mode: 'CSV',
  layout: null,
  suggestMapping: (headers) => suggestFrom(SHIPMENT_EVENT_TEMPLATE_HEADERS, headers),
  parseStatusFile: readMappedCsv,
};

/** INVENTED column names (see the module comment). Not a description of any real carrier file. */
export const BOSTA_SIMULATED_HEADERS: Readonly<Record<ShipmentEventImportField, string>> = {
  trackingNumber: 'invented_awb',
  status: 'invented_state_code',
  occurredAt: 'invented_event_time',
  eventId: 'invented_event_ref',
  sequence: 'invented_seq',
  location: 'invented_hub',
};

export const BOSTA_SIMULATED_ADAPTER: CarrierAdapter = {
  code: 'BOSTA_SIMULATED',
  mode: 'SIMULATED',
  layout: BOSTA_SIMULATED_HEADERS,
  suggestMapping: (headers) => suggestFrom(BOSTA_SIMULATED_HEADERS, headers),
  parseStatusFile(text, profile) {
    // The layout is fixed: a mapping that points any field elsewhere is refused.
    const wrong = SHIPMENT_EVENT_IMPORT_FIELDS.filter(
      (field) =>
        profile.mapping[field] !== undefined &&
        profile.mapping[field] !== BOSTA_SIMULATED_HEADERS[field],
    );
    if (wrong.length > 0) {
      return {
        ok: false,
        mappingErrors: wrong.map((field) => ({
          field,
          code: 'LAYOUT_MISMATCH' as const,
          message: `A simulated carrier file uses the column "${BOSTA_SIMULATED_HEADERS[field]}" for ${field}.`,
        })),
      };
    }
    return readMappedCsv(text, profile);
  },
};

/** The adapter for a carrier account. CSV mode always uses the generic adapter (DR-010). */
export function adapterFor(carrier: {
  carrierCode: CarrierCode | string;
  adapterMode: CarrierAdapterMode | string;
}): CarrierAdapter {
  if (carrier.adapterMode === 'SIMULATED' && carrier.carrierCode === 'BOSTA') {
    return BOSTA_SIMULATED_ADAPTER;
  }
  return GENERIC_CSV_ADAPTER;
}
