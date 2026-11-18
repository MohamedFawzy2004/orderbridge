import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type {
  ImportBatch,
  MappingProfile,
  Order,
  OrderListItem,
  OrderStatus,
  TimelineResponse,
} from '@orderbridge/contracts';
import { api } from '../../api/client';
import type { MessageKey } from '../../i18n';

export interface OrderFilters {
  status: string;
  paymentMethod: string;
  source: string;
  from: string;
  to: string;
  q: string;
  phoneLast4: string;
  /** M3: 'true' | 'false' | '' (any). */
  hasOpenException: string;
  carrierAccountId: string;
  sort: string;
}

export const EMPTY_FILTERS: OrderFilters = {
  status: '',
  paymentMethod: '',
  source: '',
  from: '',
  to: '',
  q: '',
  phoneLast4: '',
  hasOpenException: '',
  carrierAccountId: '',
  sort: 'placedAt:desc',
};

export interface OrderListPage {
  data: OrderListItem[];
  page: { nextCursor: string | null; hasMore: boolean; limit: number; totalCount?: number };
}

/**
 * FR-013: every filter is applied on the server; the cursor is bound to the filters it came with.
 * `from`/`to` must already be ISO instants (the caller resolves calendar days in the workspace zone).
 */
/** The list filters as query parameters, shared by the list and its CSV export (FR-052). */
export function orderQueryString(filters: OrderFilters): URLSearchParams {
  const q = new URLSearchParams();
  if (filters.status) q.set('status', filters.status);
  if (filters.paymentMethod) q.set('paymentMethod', filters.paymentMethod);
  if (filters.source) q.set('source', filters.source);
  if (filters.from) q.set('from', filters.from);
  if (filters.to) q.set('to', filters.to);
  if (filters.q) q.set('q', filters.q);
  if (filters.phoneLast4) q.set('phoneLast4', filters.phoneLast4);
  if (filters.hasOpenException) q.set('hasOpenException', filters.hasOpenException);
  if (filters.carrierAccountId) q.set('carrierAccountId', filters.carrierAccountId);
  if (filters.sort !== 'placedAt:desc') q.set('sort', filters.sort);
  return q;
}

export function useOrderList(workspaceId: string, filters: OrderFilters) {
  return useInfiniteQuery({
    queryKey: ['orders', workspaceId, filters],
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) => {
      const q = orderQueryString(filters);
      q.set('limit', '50');
      if (pageParam) q.set('cursor', pageParam);
      else q.set('includeCount', 'true');
      return api<OrderListPage>('GET', `/workspaces/${workspaceId}/orders?${q}`, { signal });
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
}

export function useOrder(workspaceId: string, orderId: string) {
  return useQuery({
    queryKey: ['order', workspaceId, orderId],
    queryFn: () => api<{ data: Order }>('GET', `/workspaces/${workspaceId}/orders/${orderId}`),
  });
}

/** FR-014: newest entries first, older pages on request (cursor by exact time, DR-035b). */
export function useTimeline(workspaceId: string, orderId: string) {
  return useInfiniteQuery({
    queryKey: ['order-timeline', workspaceId, orderId],
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) => {
      const q = new URLSearchParams({ limit: '50' });
      if (pageParam) q.set('cursor', pageParam);
      return api<TimelineResponse>(
        'GET',
        `/workspaces/${workspaceId}/orders/${orderId}/timeline?${q}`,
        { signal },
      );
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
}

/** Saved column mappings, latest version of each name (DR-034). */
export function useMappingProfiles(workspaceId: string) {
  return useQuery({
    queryKey: ['mapping-profiles', workspaceId],
    queryFn: () =>
      api<{ data: MappingProfile[] }>('GET', `/workspaces/${workspaceId}/mapping-profiles`),
  });
}

export function useImportBatch(workspaceId: string, batchId: string | null) {
  return useQuery({
    queryKey: ['import', workspaceId, batchId],
    enabled: Boolean(batchId),
    queryFn: () =>
      api<{ data: ImportBatch }>('GET', `/workspaces/${workspaceId}/imports/${batchId}`),
  });
}

/** Status → badge meaning: icon + text + colour, never colour alone (DESIGN_SYSTEM §2.2). */
export const STATUS_MEANING: Record<
  OrderStatus,
  'critical' | 'attention' | 'progress' | 'done' | 'inactive'
> = {
  DRAFT: 'inactive',
  CONFIRMED: 'progress',
  PROCESSING: 'progress',
  ON_HOLD: 'attention',
  CANCEL_REQUESTED: 'attention',
  CANCELLED: 'inactive',
  FULFILLED: 'done',
  CLOSED: 'done',
};

export const statusKey = (status: OrderStatus) => `status.${status}` as MessageKey;
