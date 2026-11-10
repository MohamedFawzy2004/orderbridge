import { SHIPMENT_EVENT_TEMPLATE_HEADERS } from '@orderbridge/contracts';
import { describe, expect, it } from 'vitest';
import {
  BOSTA_SIMULATED_ADAPTER,
  BOSTA_SIMULATED_HEADERS,
  GENERIC_CSV_ADAPTER,
  adapterFor,
  type CarrierAdapter,
} from '../../src/modules/shipments/adapters.js';

/**
 * Carrier adapter contract tests (FR-050, docs/08 §5): every adapter reads the same shared events
 * into the same values. The events and the simulated layout are INVENTED; neither describes a real
 * carrier's data or file format.
 */
const SHARED_EVENTS = [
  {
    trackingNumber: 'FXINV0001',
    status: 'INV_PICKED',
    occurredAt: '2026-11-02T09:00:00+02:00',
    eventId: 'inv-ev-1',
    sequence: '1',
    location: 'Invented Hub A',
  },
  {
    trackingNumber: 'FXINV0001',
    status: 'INV_OUT',
    occurredAt: '2026-11-03T08:00:00+02:00',
    eventId: 'inv-ev-2',
    sequence: '2',
    location: '',
  },
  {
    trackingNumber: 'FXINV0002',
    status: 'INV_FAILED',
    occurredAt: '2026-11-03T15:30:00+02:00',
    eventId: '',
    sequence: '',
    location: 'Invented Hub "B", Gate 2',
  },
] as const;

type Field = keyof (typeof SHARED_EVENTS)[number];
const FIELDS = Object.keys(SHARED_EVENTS[0]) as Field[];

const quote = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** Writes the shared events as a CSV with the given header names, in a shuffled column order. */
function render(headers: Readonly<Record<Field, string>>): string {
  const order: Field[] = [
    'status',
    'location',
    'trackingNumber',
    'eventId',
    'occurredAt',
    'sequence',
  ];
  return [
    order.map((field) => headers[field]).join(','),
    ...SHARED_EVENTS.map((event) => order.map((field) => quote(event[field])).join(',')),
  ].join('\r\n');
}

function readWith(adapter: CarrierAdapter, text: string) {
  const headers = text.split('\r\n')[0]?.split(',') ?? [];
  return adapter.parseStatusFile(text, {
    delimiter: ',',
    mapping: adapter.suggestMapping(headers),
  });
}

describe('carrier adapter contract (FR-050)', () => {
  const cases: [string, CarrierAdapter, Readonly<Record<Field, string>>][] = [
    ['GENERIC_CSV', GENERIC_CSV_ADAPTER, SHIPMENT_EVENT_TEMPLATE_HEADERS],
    ['BOSTA_SIMULATED', BOSTA_SIMULATED_ADAPTER, BOSTA_SIMULATED_HEADERS],
  ];

  it.each(cases)('%s reads the shared events into the same values', (_name, adapter, headers) => {
    const parsed = readWith(adapter, render(headers));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.rows.map((row) => row.rowNo)).toEqual([1, 2, 3]);
    expect(
      parsed.rows.map((row) => Object.fromEntries(FIELDS.map((f) => [f, row.values[f]]))),
    ).toEqual(SHARED_EVENTS.map((event) => ({ ...event })));
    expect(parsed.rows.every((row) => !row.cellTooLong)).toBe(true);
  });

  it.each(cases)('%s refuses a file without data rows', (_name, adapter, headers) => {
    const parsed = readWith(adapter, render(headers).split('\r\n')[0] ?? '');
    expect(parsed).toMatchObject({ ok: false, fileErrors: [{ code: 'NO_DATA_ROWS' }] });
  });

  it.each(cases)('%s reports a required column that is not mapped', (_name, adapter, headers) => {
    const parsed = adapter.parseStatusFile(render(headers), {
      delimiter: ',',
      mapping: { status: headers.status, occurredAt: headers.occurredAt },
    });
    expect(parsed).toMatchObject({
      ok: false,
      mappingErrors: [{ field: 'trackingNumber', code: 'REQUIRED' }],
    });
  });

  it('keeps the simulated layout fixed and labels it as invented', () => {
    expect(Object.values(BOSTA_SIMULATED_HEADERS).every((h) => h.startsWith('invented_'))).toBe(
      true,
    );
    const text = render(BOSTA_SIMULATED_HEADERS);
    const remapped = BOSTA_SIMULATED_ADAPTER.parseStatusFile(text, {
      delimiter: ',',
      mapping: {
        ...BOSTA_SIMULATED_ADAPTER.suggestMapping(Object.values(BOSTA_SIMULATED_HEADERS)),
        location: BOSTA_SIMULATED_HEADERS.eventId,
      },
    });
    expect(remapped).toMatchObject({
      ok: false,
      mappingErrors: [{ field: 'location', code: 'LAYOUT_MISMATCH' }],
    });
    // A generic file does not fit the simulated layout: nothing is suggested for it.
    expect(
      BOSTA_SIMULATED_ADAPTER.suggestMapping(Object.values(SHIPMENT_EVENT_TEMPLATE_HEADERS)),
    ).toEqual({});
  });

  it('picks the adapter from the carrier account; CSV mode is always generic', () => {
    expect(adapterFor({ carrierCode: 'BOSTA', adapterMode: 'SIMULATED' })).toBe(
      BOSTA_SIMULATED_ADAPTER,
    );
    expect(adapterFor({ carrierCode: 'BOSTA', adapterMode: 'CSV' })).toBe(GENERIC_CSV_ADAPTER);
    expect(adapterFor({ carrierCode: 'GENERIC_CSV', adapterMode: 'CSV' })).toBe(
      GENERIC_CSV_ADAPTER,
    );
    expect(new Set([GENERIC_CSV_ADAPTER.mode, BOSTA_SIMULATED_ADAPTER.mode])).toEqual(
      new Set(['CSV', 'SIMULATED']),
    );
  });
});
