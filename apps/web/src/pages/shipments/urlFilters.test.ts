import { describe, expect, it } from 'vitest';
import { EMPTY_SHIPMENT_FILTERS } from './api';
import { filtersFromParams } from './urlFilters';

const CARRIER = '0b5f3c1e-2d4a-4c8b-9e7f-1a2b3c4d5e6f';
const parse = (query: string) => filtersFromParams(new URLSearchParams(query));

describe('shipment filters from the URL (Overview drill-down)', () => {
  it('reads a drill-down link from the map', () => {
    expect(
      parse(
        `governorate=EG-C&carrierAccountId=${CARRIER}&status=RETURN_INITIATED,RETURNED&from=2026-10-25T00:00:00.000Z`,
      ),
    ).toEqual({
      ...EMPTY_SHIPMENT_FILTERS,
      governorate: 'EG-C',
      carrierAccountId: CARRIER,
      status: 'RETURN_INITIATED,RETURNED',
      from: '2026-10-25T00:00:00.000Z',
    });
  });

  it('drops anything that does not validate instead of guessing', () => {
    expect(
      parse(
        'governorate=Cairo&carrierAccountId=1;drop&status=DELIVERED,NOPE&from=yesterday&stuck=yes',
      ),
    ).toEqual({ ...EMPTY_SHIPMENT_FILTERS, status: 'DELIVERED' });
    expect(parse('')).toEqual(EMPTY_SHIPMENT_FILTERS);
  });

  it('keeps the stuck filter only when it is exactly true', () => {
    expect(parse('stuck=true').stuck).toBe(true);
  });
});
