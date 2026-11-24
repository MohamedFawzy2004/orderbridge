import {
  EG_GOVERNORATE_CODES,
  SHIPMENT_STATUSES,
  type ShipmentStatus,
} from '@orderbridge/contracts';
import { EMPTY_SHIPMENT_FILTERS, type ShipmentFilters } from './api';

const isStatus = (value: string): value is ShipmentStatus =>
  (SHIPMENT_STATUSES as readonly string[]).includes(value);

/**
 * Filters from the URL, so a drill-down (Overview map: governorate, carrier, stage, window) opens
 * this list already filtered. Anything that does not validate is dropped, never guessed.
 */
export function filtersFromParams(params: URLSearchParams): ShipmentFilters {
  const status = (params.get('status') ?? '').split(',').filter(isStatus);
  const governorate = params.get('governorate') ?? '';
  const from = params.get('from') ?? '';
  const carrier = params.get('carrierAccountId') ?? '';
  return {
    ...EMPTY_SHIPMENT_FILTERS,
    status: status.join(','),
    carrierAccountId: /^[0-9a-f-]{36}$/i.test(carrier) ? carrier : '',
    governorate: (EG_GOVERNORATE_CODES as readonly string[]).includes(governorate)
      ? governorate
      : '',
    from: from && !Number.isNaN(Date.parse(from)) ? new Date(from).toISOString() : '',
    stuck: params.get('stuck') === 'true',
  };
}
