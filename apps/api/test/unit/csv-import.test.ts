import { describe, expect, it } from 'vitest';
import { ORDER_IMPORT_TEMPLATE_HEADERS, type ImportMapping } from '@orderbridge/contracts';
import {
  csvCell,
  decode,
  detectDelimiter,
  detectEncoding,
  hasControlCharacters,
  parseCsv,
  sniffBinary,
  stripControlCharacters,
  toCsv,
} from '../../src/modules/orders/csv.js';
import {
  parseOrderDate,
  suggestMapping,
  validateRow,
} from '../../src/modules/orders/import-rows.js';

const utf8 = (text: string) => Buffer.from(text, 'utf8');

describe('file sniffing and encoding (T-062)', () => {
  it('rejects binary files renamed to .csv', () => {
    expect(sniffBinary(Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2]))?.code).toBe('BINARY_FILE');
    expect(sniffBinary(Buffer.from([0x1f, 0x8b, 8, 0]))?.code).toBe('BINARY_FILE');
    expect(sniffBinary(Buffer.from('%PDF-1.7'))?.code).toBe('BINARY_FILE');
    expect(sniffBinary(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1]))?.code).toBe('BINARY_FILE');
    expect(sniffBinary(Buffer.from('a,b\u0000c'))?.code).toBe('BINARY_FILE');
    expect(sniffBinary(utf8('external_id,placed_at\n1,2026-01-01'))).toBeNull();
  });

  it('detects UTF-8 with BOM, UTF-8 and Windows-1256, and strips the BOM', () => {
    const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8('اسم,x')]);
    expect(detectEncoding(bom)).toBe('utf-8-bom');
    expect(decode(bom, 'utf-8-bom')).toBe('اسم,x');
    expect(detectEncoding(utf8('اسم,x'))).toBe('utf-8');
    // "مصر" in Windows-1256 is E3 D5 D1: not valid UTF-8.
    const cp1256 = Buffer.from([0xe3, 0xd5, 0xd1]);
    expect(detectEncoding(cp1256)).toBe('windows-1256');
    expect(decode(cp1256, 'windows-1256')).toBe('مصر');
    expect(decode(cp1256, 'utf-8')).toBeNull();
  });

  it('detects comma, semicolon and tab delimiters, ignoring quoted ones', () => {
    expect(detectDelimiter('a,b,c\n1,2,3')).toBe(',');
    expect(detectDelimiter('a;b;c\n')).toBe(';');
    expect(detectDelimiter('a\tb\tc')).toBe('\t');
    expect(detectDelimiter('"a;b;c;d",x,y\n')).toBe(',');
  });
});

describe('RFC 4180 parsing with limits (T-062, T-064)', () => {
  it('handles quotes, doubled quotes, embedded delimiters and line breaks, CRLF and blank lines', () => {
    const text = 'id,name,note\r\n1,"Smith, A.","said ""hi""\nthen left"\r\n\r\n2,B,\n';
    const { records, fileErrors } = parseCsv(text, ',');
    expect(fileErrors).toEqual([]);
    expect(records.map((r) => r.cells)).toEqual([
      ['id', 'name', 'note'],
      ['1', 'Smith, A.', 'said "hi"\nthen left'],
      ['2', 'B', ''],
    ]);
    expect(records.map((r) => r.line)).toEqual([1, 2, 5]);
  });

  it('reports unterminated and malformed quotes as file errors', () => {
    expect(parseCsv('a,b\n1,"open', ',').fileErrors[0]?.code).toBe('UNTERMINATED_QUOTE');
    expect(parseCsv('a,b\n1,"x"y', ',').fileErrors[0]?.code).toBe('MALFORMED_QUOTES');
  });

  it('stops at the row, column and cell caps instead of growing memory', () => {
    const rows = ['h', ...Array.from({ length: 12 }, (_, i) => String(i))].join('\n');
    expect(
      parseCsv(rows, ',', { maxRecords: 11, maxColumns: 5, maxCellChars: 10 }).fileErrors[0]?.code,
    ).toBe('TOO_MANY_ROWS');
    expect(
      parseCsv('a,b,c,d,e,f', ',', { maxRecords: 5, maxColumns: 5, maxCellChars: 10 }).fileErrors[0]
        ?.code,
    ).toBe('TOO_MANY_COLUMNS');
    const long = parseCsv(`x\n${'y'.repeat(50)}`, ',', {
      maxRecords: 5,
      maxColumns: 5,
      maxCellChars: 10,
    });
    expect(long.records[1]).toMatchObject({ cellTooLong: true, cells: ['y'.repeat(10)] });
  });
});

describe('formula-injection-safe export (T-063)', () => {
  it('prefixes formula-like cells with an apostrophe and quotes per RFC 4180', () => {
    for (const value of ['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\tx', '＝1']) {
      expect(csvCell(value).replace(/^"/, ''), value).toMatch(/^'/);
    }
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
  });

  it('writes a UTF-8 BOM and CRLF line ends', () => {
    const out = toCsv([
      ['a', 'b'],
      ['=1', 'c'],
    ]);
    expect(out.charCodeAt(0)).toBe(0xfeff);
    expect(out.slice(1)).toBe("a,b\r\n'=1,c\r\n");
  });

  it('detects and strips control characters', () => {
    expect(hasControlCharacters('ok\ttab\nline')).toBe(false);
    expect(hasControlCharacters('bell\u0007')).toBe(true);
    expect(stripControlCharacters('..\u0000/evil\u001f.csv')).toBe('../evil.csv');
  });
});

const HEADERS = Object.values(ORDER_IMPORT_TEMPLATE_HEADERS);
const mapping = suggestMapping(HEADERS) as ImportMapping;
const ctx = {
  headerIndex: new Map(HEADERS.map((header, index) => [header, index])),
  mapping,
  dateFormat: 'ISO' as const,
  timeZone: 'Africa/Cairo',
};
const row = (
  overrides: Partial<Record<keyof typeof ORDER_IMPORT_TEMPLATE_HEADERS, string>> = {},
) => {
  const values: Record<string, string> = {
    externalId: 'WC-1001',
    placedAt: '2026-11-01 10:00',
    customerName: 'Fictional Customer',
    customerPhone: '01001234567',
    addressLine: '1 Example St',
    city: 'Cairo',
    governorate: 'Cairo',
    paymentMethod: 'COD',
    currency: 'EGP',
    sku: 'SKU-1',
    itemName: 'Fictional mug',
    quantity: '2',
    unitPrice: '500.00',
    shippingFee: '50',
    discount: '0',
    codAmountDue: '1050.00',
    prepaidAmount: '0',
    ...overrides,
  };
  return (
    Object.keys(ORDER_IMPORT_TEMPLATE_HEADERS) as (keyof typeof ORDER_IMPORT_TEMPLATE_HEADERS)[]
  ).map((field) => values[field] ?? '');
};

describe('import row validation (FR-012)', () => {
  it('suggests the template mapping from template headers', () => {
    expect(mapping.externalId).toBe('external_id');
    expect(mapping.codAmountDue).toBe('cod_amount_due');
    expect(suggestMapping(['Order ID', 'ExternalId'])).toMatchObject({ externalId: 'ExternalId' });
  });

  it('accepts a valid row and computes exact minor units', () => {
    const result = validateRow(row(), ctx);
    expect(result.errors).toEqual([]);
    expect(result.order).toMatchObject({
      externalId: 'WC-1001',
      quantity: 2,
      unitPriceMinor: 50000n,
      itemsSubtotalMinor: 100000n,
      codAmountDueMinor: 105000n,
    });
    // Cairo is UTC+2 on 1 Nov 2026 (no DST in November).
    expect(result.order?.placedAt.toISOString()).toBe('2026-11-01T08:00:00.000Z');
  });

  it('reports each problem with a field and a code', () => {
    const codes = (overrides: Parameters<typeof row>[0]) =>
      validateRow(row(overrides), ctx).errors.map((e) => `${e.field}:${e.code}`);
    expect(codes({ customerName: '' })).toEqual(['customerName:REQUIRED']);
    expect(codes({ placedAt: '2026-02-30' })).toEqual(['placedAt:INVALID_DATE']);
    expect(codes({ currency: 'USD' })).toEqual(['currency:UNSUPPORTED_CURRENCY']);
    expect(codes({ paymentMethod: 'card' })).toEqual(['paymentMethod:INVALID_VALUE']);
    expect(codes({ quantity: '1.5' })).toEqual(['quantity:INVALID_QUANTITY']);
    expect(codes({ quantity: '0' })).toEqual(['quantity:INVALID_QUANTITY']);
    expect(codes({ unitPrice: '500.005' })).toEqual(['unitPrice:TOO_MANY_DECIMALS']);
    expect(codes({ codAmountDue: '1000' })).toEqual(['codAmountDue:TOTAL_MISMATCH']);
    expect(codes({ paymentMethod: 'PREPAID', prepaidAmount: '1050' })).toEqual([
      'codAmountDue:COD_ON_PREPAID',
    ]);
    expect(codes({ customerName: 'a\u0007b' })).toEqual(['customerName:CONTROL_CHARACTERS']);
  });

  it('warns, without rejecting, on formula-like text, Arabic digits and unknown phones', () => {
    const result = validateRow(
      row({ itemName: '=cmd|/c calc', quantity: '٢', customerPhone: 'n/a' }),
      ctx,
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings.map((w) => w.code).sort()).toEqual([
      'FORMULA_LIKE_TEXT',
      'PHONE_UNRECOGNIZED',
    ]);
    expect(result.order?.quantity).toBe(2);
    const arabic = validateRow(row({ unitPrice: '٥٠٠' }), ctx);
    expect(arabic.warnings.map((w) => w.code)).toEqual(['ARABIC_DIGITS']);
  });

  it('parses dates: offsets, Z, DMY, and rejects impossible ones', () => {
    expect(parseOrderDate('2026-11-01T10:00:00Z', 'ISO', 'Africa/Cairo')?.toISOString()).toBe(
      '2026-11-01T10:00:00.000Z',
    );
    expect(parseOrderDate('2026-11-01T10:00+03:00', 'ISO', 'Africa/Cairo')?.toISOString()).toBe(
      '2026-11-01T07:00:00.000Z',
    );
    expect(parseOrderDate('01/11/2026 10:00', 'DMY', 'Africa/Cairo')?.toISOString()).toBe(
      '2026-11-01T08:00:00.000Z',
    );
    // Egypt observes DST in summer (UTC+3) since 2023, per the runtime tz database.
    expect(parseOrderDate('2026-07-01 12:00', 'ISO', 'Africa/Cairo')?.toISOString()).toBe(
      '2026-07-01T09:00:00.000Z',
    );
    for (const bad of [
      '2026-13-01',
      '2026-02-29',
      '1999-01-01',
      '2026-01-01T24:00',
      '01/11/2026',
    ]) {
      expect(parseOrderDate(bad, 'ISO', 'Africa/Cairo'), bad).toBeNull();
    }
  });
});
