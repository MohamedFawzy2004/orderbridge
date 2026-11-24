import '../../i18n/operations';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type {
  CarrierAccount,
  Shipment,
  ShipmentEvent,
  ShipmentListResponse,
  ShipmentStatus,
  StatusMapping,
} from '@orderbridge/contracts';
import { api } from '../../api/client';
import { t, type MessageKey } from '../../i18n';

export interface ShipmentFilters {
  status: string;
  carrierAccountId: string;
  stuck: boolean;
  q: string;
  /** ISO 3166-2:EG code (the Overview map drills down with it). */
  governorate: string;
  /** Created at or after (ISO date-time); the map passes its window start. */
  from: string;
}

export const EMPTY_SHIPMENT_FILTERS: ShipmentFilters = {
  status: '',
  carrierAccountId: '',
  stuck: false,
  q: '',
  governorate: '',
  from: '',
};

/** SCR-10: filters run on the server; the cursor is bound to the filters it came with. */
export function useShipmentList(workspaceId: string, filters: ShipmentFilters, orderId?: string) {
  return useInfiniteQuery({
    queryKey: ['shipments', workspaceId, orderId ?? null, filters],
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) => {
      const q = new URLSearchParams({ limit: '50' });
      if (orderId) q.set('orderId', orderId);
      if (filters.status) q.set('status', filters.status);
      if (filters.carrierAccountId) q.set('carrierAccountId', filters.carrierAccountId);
      if (filters.stuck) q.set('stuck', 'true');
      if (filters.q) q.set('q', filters.q);
      if (filters.governorate) q.set('governorate', filters.governorate);
      if (filters.from) q.set('from', filters.from);
      if (pageParam) q.set('cursor', pageParam);
      return api<ShipmentListResponse>('GET', `/workspaces/${workspaceId}/shipments?${q}`, {
        signal,
      });
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
}

export function useShipmentEvents(workspaceId: string, shipmentId: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ['shipment-events', workspaceId, shipmentId],
    enabled,
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) => {
      const q = new URLSearchParams({ limit: '50' });
      if (pageParam) q.set('cursor', pageParam);
      return api<{
        data: ShipmentEvent[];
        page: { nextCursor: string | null; hasMore: boolean; limit: number };
      }>('GET', `/workspaces/${workspaceId}/shipments/${shipmentId}/events?${q}`, { signal });
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
}

/** Carrier accounts are readable by every role that reads orders (filters, shipment forms). */
export function useCarrierAccounts(workspaceId: string) {
  return useQuery({
    queryKey: ['carrier-accounts', workspaceId],
    queryFn: () =>
      api<{ data: CarrierAccount[] }>('GET', `/workspaces/${workspaceId}/carrier-accounts`),
  });
}

export function useStatusMapping(workspaceId: string, carrierAccountId: string) {
  return useQuery({
    queryKey: ['status-mapping', workspaceId, carrierAccountId],
    queryFn: () =>
      api<{ data: StatusMapping }>(
        'GET',
        `/workspaces/${workspaceId}/carrier-accounts/${carrierAccountId}/status-mappings`,
      ),
  });
}

export type { Shipment };

/** Shipment status → badge meaning (icon + text + colour, DESIGN_SYSTEM §2.2). */
export const SHIPMENT_MEANING: Record<
  ShipmentStatus,
  'critical' | 'attention' | 'progress' | 'done' | 'inactive'
> = {
  CREATED: 'inactive',
  READY_FOR_PICKUP: 'progress',
  PICKED_UP: 'progress',
  IN_TRANSIT: 'progress',
  OUT_FOR_DELIVERY: 'progress',
  DELIVERY_FAILED: 'attention',
  DELIVERED: 'done',
  RETURN_INITIATED: 'attention',
  RETURN_IN_TRANSIT: 'attention',
  RETURNED: 'inactive',
  LOST: 'critical',
  CANCELLED: 'inactive',
  UNKNOWN: 'attention',
};

export const shipmentStatusLabel = (status: string) =>
  status in SHIPMENT_MEANING ? t(`shp.status.${status}` as MessageKey) : status;

/** Whole days between two instants, never negative. */
export function daysSince(iso: string, now = Date.now()): number {
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 86_400_000));
}
