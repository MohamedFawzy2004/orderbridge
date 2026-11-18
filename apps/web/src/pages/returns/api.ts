import '../../i18n/operations';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type {
  Return,
  ReturnListResponse,
  ReturnPolicy,
  ReturnStatus,
  ReturnView,
  Returnable,
} from '@orderbridge/contracts';
import { ApiError, api } from '../../api/client';
import { t, type MessageKey } from '../../i18n';

export interface ReturnFilters {
  status: string;
  q: string;
  outsideWindow: boolean;
  /** ISO instants built from the merchant's zone, or empty. */
  from: string;
  to: string;
}

export const EMPTY_RETURN_FILTERS: ReturnFilters = {
  status: '',
  q: '',
  outsideWindow: false,
  from: '',
  to: '',
};

/** The tab and filters as query parameters, shared by the list and its CSV export (FR-052). */
export function returnQueryString(
  view: ReturnView,
  filters: ReturnFilters,
  orderId?: string,
): URLSearchParams {
  const q = new URLSearchParams({ view });
  if (orderId) q.set('orderId', orderId);
  if (filters.status) q.set('status', filters.status);
  if (filters.q) q.set('q', filters.q);
  if (filters.outsideWindow) q.set('outsideWindow', 'true');
  if (filters.from) q.set('from', filters.from);
  if (filters.to) q.set('to', filters.to);
  return q;
}

/** SCR-11: tab and filters run on the server; the cursor is bound to the query it came with. */
export function useReturnList(
  workspaceId: string,
  view: ReturnView,
  filters: ReturnFilters,
  orderId?: string,
) {
  return useInfiniteQuery({
    queryKey: ['returns', workspaceId, orderId ?? null, view, filters],
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) => {
      const q = returnQueryString(view, filters, orderId);
      q.set('limit', '50');
      if (pageParam) q.set('cursor', pageParam);
      return api<ReturnListResponse>('GET', `/workspaces/${workspaceId}/returns?${q}`, { signal });
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
}

export function useReturn(workspaceId: string, returnId: string) {
  return useQuery({
    queryKey: ['return', workspaceId, returnId],
    queryFn: ({ signal }) =>
      api<{ data: Return }>('GET', `/workspaces/${workspaceId}/returns/${returnId}`, { signal }),
  });
}

export function useReturnable(workspaceId: string, orderId: string) {
  return useQuery({
    queryKey: ['returnable', workspaceId, orderId],
    queryFn: ({ signal }) =>
      api<{ data: Returnable }>('GET', `/workspaces/${workspaceId}/orders/${orderId}/returnable`, {
        signal,
      }),
  });
}

export function useReturnPolicy(workspaceId: string) {
  return useQuery({
    queryKey: ['return-policy', workspaceId],
    queryFn: ({ signal }) =>
      api<{ data: ReturnPolicy }>('GET', `/workspaces/${workspaceId}/return-policy`, { signal }),
  });
}

/** Return status → badge meaning (icon + text + colour, DESIGN_SYSTEM §2.2). */
export const RETURN_MEANING: Record<
  ReturnStatus,
  'critical' | 'attention' | 'progress' | 'done' | 'inactive'
> = {
  REQUESTED: 'attention',
  ELIGIBILITY_REVIEW: 'attention',
  APPROVED: 'progress',
  REJECTED: 'inactive',
  RETURN_IN_TRANSIT: 'progress',
  RECEIVED: 'attention',
  INSPECTED: 'attention',
  RESOLUTION_RECORDED: 'progress',
  CLOSED: 'done',
  CANCELLED: 'inactive',
};

export const returnStatusLabel = (status: string) =>
  status in RETURN_MEANING ? t(`ret.status.${status}` as MessageKey) : status;

/** History action code → plain words; unknown codes show as-is. */
export const returnHistoryLabel = (action: string) => {
  const key = `ret.history.${action}`;
  return key in HISTORY_KEYS ? t(key as MessageKey) : action;
};
const HISTORY_KEYS: Record<string, true> = Object.fromEntries(
  [
    'REQUESTED',
    'VALIDATED',
    'APPROVED',
    'REJECTED',
    'CANCELLED',
    'REOPENED',
    'SHIPMENT_LINKED',
    'IN_TRANSIT',
    'RECEIVED',
    'INSPECTED',
    'RESOLUTION_RECORDED',
    'CLOSED',
    'NOTE_ADDED',
  ].map((action) => [`ret.history.${action}`, true]),
);

/** One message for a failed command: the server's field message first, then known codes. */
export function returnErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return '';
  if (error.code === 'VERSION_CONFLICT') return t('ret.detail.conflict');
  if (error.code === 'ILLEGAL_TRANSITION') return error.detail || t('ret.detail.illegal');
  if (error.status === 403) return t('ret.detail.forbidden');
  return error.fieldErrors[0]?.message ?? error.detail;
}

/** The field messages of a 422, keyed by JSON pointer (`/items/0/quantity`). */
export function fieldErrorsByPointer(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) return {};
  return Object.fromEntries(error.fieldErrors.map((f) => [f.pointer, f.message]));
}

/** True when our copy is stale and the latest version should be loaded before the next try. */
export function isStaleReturn(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 409 || error.code === 'VERSION_CONFLICT');
}
