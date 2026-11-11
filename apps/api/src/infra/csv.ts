import { IMPORT_LIMITS, type ImportDelimiter, type ImportEncoding } from '@orderbridge/contracts';

/**
 * CSV handling for imports and exports (FR-012, T-062 … T-064, SEC-022). The file is only ever
 * decoded and split into strings: nothing in it is evaluated, rendered as HTML, or used as a path.
 */

export interface FileIssue {
  code: string;
  message: string;
}

/** Rejects binary formats renamed to .csv (zip/xlsx, gzip, PDF, old Excel) and NUL bytes. */
export function sniffBinary(bytes: Buffer): FileIssue | null {
  const startsWith = (...sig: number[]) => sig.every((byte, i) => bytes[i] === byte);
  if (startsWith(0x50, 0x4b, 0x03, 0x04) || startsWith(0x50, 0x4b, 0x05, 0x06)) {
    return { code: 'BINARY_FILE', message: 'This is a ZIP or Excel file, not CSV text.' };
  }
  if (startsWith(0x1f, 0x8b)) return { code: 'BINARY_FILE', message: 'This is a compressed file.' };
  if (startsWith(0x25, 0x50, 0x44, 0x46)) return { code: 'BINARY_FILE', message: 'This is a PDF.' };
  if (startsWith(0xd0, 0xcf, 0x11, 0xe0)) {
    return { code: 'BINARY_FILE', message: 'This is an old Excel file. Save it as CSV first.' };
  }
  if (bytes.includes(0)) {
    return { code: 'BINARY_FILE', message: 'The file contains binary data and is not CSV text.' };
  }
  return null;
}

const UTF8_BOM = [0xef, 0xbb, 0xbf];
/** U+FEFF, written as a code point so no invisible character sits in the source. */
const BOM = 0xfeff;

function hasBom(bytes: Buffer): boolean {
  return UTF8_BOM.every((byte, i) => bytes[i] === byte);
}

/** UTF-8 with BOM, valid UTF-8, otherwise Windows-1256 (Arabic Windows). The user confirms it. */
export function detectEncoding(bytes: Buffer): ImportEncoding {
  if (hasBom(bytes)) return 'utf-8-bom';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return 'utf-8';
  } catch {
    return 'windows-1256';
  }
}

/** Decodes with the confirmed encoding; returns null when the bytes are not valid in it. */
export function decode(bytes: Buffer, encoding: ImportEncoding): string | null {
  try {
    const body = hasBom(bytes) ? bytes.subarray(3) : bytes;
    const text =
      encoding === 'windows-1256'
        ? new TextDecoder('windows-1256').decode(bytes)
        : new TextDecoder('utf-8', { fatal: true }).decode(body);
    return text.charCodeAt(0) === BOM ? text.slice(1) : text;
  } catch {
    return null;
  }
}

/** Picks the delimiter that splits the first line into the most fields (quotes respected). */
export function detectDelimiter(text: string): ImportDelimiter {
  const counts: Record<ImportDelimiter, number> = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (const char of text.slice(0, 64 * 1024)) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '\n' || char === '\r')) break;
    else if (!quoted && char in counts) counts[char as ImportDelimiter] += 1;
  }
  const best = (Object.entries(counts) as [ImportDelimiter, number][]).sort(
    (a, b) => b[1] - a[1],
  )[0];
  return best && best[1] > 0 ? best[0] : ',';
}

export interface ParsedRecord {
  /** 1-based line number where the record starts. */
  line: number;
  cells: string[];
  /** A cell longer than the limit was cut to the limit. */
  cellTooLong: boolean;
}

export interface ParseResult {
  records: ParsedRecord[];
  fileErrors: FileIssue[];
}

/**
 * RFC 4180 parser: quoted fields, doubled quotes, delimiters and line breaks inside quotes, CRLF,
 * LF or CR. Fully blank lines are skipped. Stops early when a limit is exceeded, so a huge file
 * cannot grow memory past the caps (T-064). `maxRecords` includes the header record.
 */
export function parseCsv(
  text: string,
  delimiter: ImportDelimiter,
  limits: { maxRecords: number; maxColumns: number; maxCellChars: number } = {
    maxRecords: IMPORT_LIMITS.maxRows + 1,
    maxColumns: IMPORT_LIMITS.maxColumns,
    maxCellChars: IMPORT_LIMITS.maxCellChars,
  },
): ParseResult {
  const records: ParsedRecord[] = [];
  let cells: string[] = [];
  let cell = '';
  let cellLength = 0;
  let cellTooLong = false;
  let quoted = false;
  let afterQuote = false;
  let line = 1;
  let recordLine = 1;

  const pushChar = (char: string) => {
    if (cellLength < limits.maxCellChars) {
      cell += char;
      cellLength += 1;
    } else cellTooLong = true;
  };
  const endCell = (): FileIssue | null => {
    cells.push(cell);
    cell = '';
    cellLength = 0;
    afterQuote = false;
    if (cells.length > limits.maxColumns) {
      return {
        code: 'TOO_MANY_COLUMNS',
        message: `Line ${recordLine} has more than ${limits.maxColumns} columns.`,
      };
    }
    return null;
  };
  const endRecord = (): FileIssue | null => {
    const issue = endCell();
    if (issue) return issue;
    const blank = cells.length === 1 && cells[0] === '';
    if (!blank) {
      records.push({ line: recordLine, cells, cellTooLong });
      if (records.length > limits.maxRecords) {
        return {
          code: 'TOO_MANY_ROWS',
          message: `The file has more than ${limits.maxRecords - 1} data rows. Split it into smaller files.`,
        };
      }
    }
    cells = [];
    cellTooLong = false;
    return null;
  };

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i] as string;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          pushChar('"');
          i += 1;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        if (char === '\n' || (char === '\r' && text[i + 1] !== '\n')) line += 1;
        pushChar(char);
      }
      continue;
    }
    if (char === '"' && cellLength === 0 && !afterQuote) {
      quoted = true;
      continue;
    }
    if (char === delimiter) {
      const issue = endCell();
      if (issue) return { records, fileErrors: [issue] };
      continue;
    }
    if (char === '\r' || char === '\n') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      const issue = endRecord();
      if (issue) return { records, fileErrors: [issue] };
      line += 1;
      recordLine = line;
      continue;
    }
    if (afterQuote) {
      return {
        records,
        fileErrors: [
          {
            code: 'MALFORMED_QUOTES',
            message: `Line ${line} has text after a closing quote. Check the quotes or the delimiter.`,
          },
        ],
      };
    }
    pushChar(char);
  }
  if (quoted) {
    return {
      records,
      fileErrors: [
        {
          code: 'UNTERMINATED_QUOTE',
          message: `A quoted value starting on line ${recordLine} never closes.`,
        },
      ],
    };
  }
  if (cellLength > 0 || cells.length > 0 || afterQuote) {
    const issue = endRecord();
    if (issue) return { records, fileErrors: [issue] };
  }
  return { records, fileErrors: [] };
}

/** Characters that make spreadsheet apps treat a cell as a formula (OWASP CSV injection, T-063). */
const FORMULA_START = /^[=+\-@\t\r＝＋－＠]/;

export function looksLikeFormula(value: string): boolean {
  return FORMULA_START.test(value);
}

/** Neutralizes formula-like cells with a leading apostrophe, then quotes per RFC 4180. */
export function csvCell(value: string): string {
  const safe = looksLikeFormula(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** CSV text for download: UTF-8 BOM (Excel opens Arabic correctly), CRLF line ends. */
export function toCsv(rows: readonly (readonly string[])[]): string {
  return `${String.fromCharCode(BOM)}${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/** True when the text has C0 control characters other than tab, LF and CR, or DEL. */
export function hasControlCharacters(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if ((code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f)
      return true;
  }
  return false;
}

/** Removes C0 control characters and DEL. */
export function stripControlCharacters(text: string): string {
  let out = '';
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (code >= 0x20 && code !== 0x7f) out += char;
  }
  return out;
}
