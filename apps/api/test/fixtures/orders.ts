import { ORDER_IMPORT_TEMPLATE_HEADERS } from '@orderbridge/contracts';

/** Fictional data only (CLAUDE.md §1). Names, phones and addresses are invented. */

export function manualOrderBody(overrides: Record<string, unknown> = {}) {
  return {
    customer: {
      name: 'Fictional Customer',
      phone: '01001234567',
      address: { line1: '12 Example Street, Apt 4', city: 'Nasr City', governorate: 'Cairo' },
    },
    items: [
      { sku: 'MUG-1', name: 'Fictional mug', quantity: 2, unitPriceMinor: '45000' },
      { name: 'Gift wrap', quantity: 1, unitPriceMinor: '10000' },
    ],
    paymentMethod: 'COD',
    shippingChargedToCustomerMinor: '5000',
    discountMinor: '5000',
    // 2 × 450.00 + 100.00 + 50.00 − 50.00 = EGP 1,000.00
    codAmountDueMinor: '100000',
    prepaidAmountMinor: '0',
    currency: 'EGP',
    placedAt: '2026-11-01T10:00:00+02:00',
    ...overrides,
  };
}

const HEADER = Object.values(ORDER_IMPORT_TEMPLATE_HEADERS);
const csvValue = (value: string) =>
  /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
const line = (cells: string[]) => cells.map(csvValue).join(',');

interface RowInput {
  id: string;
  date?: string;
  name?: string;
  phone?: string;
  currency?: string;
  qty?: string;
  unit?: string;
  cod?: string;
}

function rowCells(input: RowInput): string[] {
  const qty = input.qty ?? '1';
  const unit = input.unit ?? '250.00';
  return [
    input.id,
    input.date ?? '2026-11-01 09:30',
    input.name ?? 'Fictional Buyer',
    input.phone ?? '01001234567',
    '5 Sample Road',
    'Giza',
    'Giza',
    'COD',
    input.currency ?? 'EGP',
    'SKU-1',
    'Fictional item',
    qty,
    unit,
    '30.00',
    '0',
    input.cod ?? '280.00',
    '0',
  ];
}

/**
 * The reference file from the M2 brief: 200 data rows — 195 valid with unique order IDs, 3 invalid
 * (bad date, unsupported currency, missing customer name), and 2 rows that share one order ID
 * (both flagged DUPLICATE_IN_FILE; neither is chosen, per BS-01).
 */
export function referenceCsv(prefix = 'FX'): { csv: string; validIds: string[] } {
  const rows: string[][] = [];
  const validIds: string[] = [];
  for (let i = 1; i <= 195; i += 1) {
    const id = `${prefix}-${String(i).padStart(4, '0')}`;
    validIds.push(id);
    const names = ['Fictional Buyer', 'Smith, Fictional', 'مشتري تجريبي', 'O"Neil Test'];
    rows.push(
      rowCells({
        id,
        name: names[i % names.length],
        phone: `0100${String(1000000 + i).slice(-7)}`,
        date: `2026-10-${String((i % 28) + 1).padStart(2, '0')} ${String(i % 24).padStart(2, '0')}:15`,
      }),
    );
    if (i === 50) rows.push(rowCells({ id: `${prefix}-BAD-DATE`, date: '2026-02-30' }));
    if (i === 100) rows.push(rowCells({ id: `${prefix}-BAD-CUR`, currency: 'USD' }));
    if (i === 150) rows.push(rowCells({ id: `${prefix}-NO-NAME`, name: '' }));
    if (i === 120 || i === 180) rows.push(rowCells({ id: `${prefix}-DUP-1` }));
  }
  return { csv: `${[line(HEADER), ...rows.map(line)].join('\r\n')}\r\n`, validIds };
}

/** A small file with every row valid. */
export function smallCsv(prefix: string, count: number): string {
  const rows = Array.from({ length: count }, (_, i) => rowCells({ id: `${prefix}-${i + 1}` }));
  return `${[line(HEADER), ...rows.map(line)].join('\n')}\n`;
}

export const TEMPLATE_MAPPING = Object.fromEntries(
  Object.entries(ORDER_IMPORT_TEMPLATE_HEADERS).map(([field, header]) => [field, header]),
);
