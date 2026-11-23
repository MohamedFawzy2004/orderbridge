import { useQuery } from '@tanstack/react-query';
import type {
  CodStatement,
  ExceptionListResponse,
  OrderListItem,
  ReturnListResponse,
  ShipmentListResponse,
} from '@orderbridge/contracts';
import { api } from '../../api/client';
import type { OrderListPage } from '../orders/api';
import { startOfLocalDay } from './model';

/**
 * Overview data: existing list endpoints only (no new API). One query per module so a failure or a
 * role refusal (403) affects that card alone. Query keys start with the module key so mutations that
 * already invalidate `['exceptions', ws]`, `['shipments', ws]`, `['orders', ws]` and `['returns', ws]`
 * refresh the overview too.
 */
const STALE = 30_000;

/** Default Action Center tab, first 100 (the maximum page), with the exact tab counts. */
export function useOpenIssues(workspaceId: string) {
  return useQuery({
    queryKey: ['exceptions', workspaceId, 'overview'],
    queryFn: ({ signal }) =>
      api<ExceptionListResponse>(
        'GET',
        `/workspaces/${workspaceId}/exceptions?view=all&limit=100`,
        {
          signal,
        },
      ),
    staleTime: STALE,
    retry: false,
  });
}

/** The 100 most recently created shipments (the list is ordered `createdAt` desc). */
export function useRecentShipments(workspaceId: string) {
  return useQuery({
    queryKey: ['shipments', workspaceId, 'overview'],
    queryFn: ({ signal }) =>
      api<ShipmentListResponse>('GET', `/workspaces/${workspaceId}/shipments?limit=100`, {
        signal,
      }),
    staleTime: STALE,
    retry: false,
  });
}

/** Exact return counts per tab (one row requested; only `counts` is used). */
export function useReturnCounts(workspaceId: string) {
  return useQuery({
    queryKey: ['returns', workspaceId, 'overview'],
    queryFn: ({ signal }) =>
      api<ReturnListResponse>('GET', `/workspaces/${workspaceId}/returns?view=all&limit=1`, {
        signal,
      }),
    staleTime: STALE,
    retry: false,
  });
}

export interface RecentOrders {
  orders: OrderListItem[];
  /** Exact number of orders placed in the window (server count). */
  totalCount: number;
  /** All orders in the window were loaded. */
  complete: boolean;
  from: string;
}

/** Orders loaded per overview visit, at most (3 pages of 100). */
const MAX_PAGES = 3;

/** Orders placed since local midnight six days ago (7 local days including today). */
export function useRecentOrders(workspaceId: string, timeZone: string) {
  return useQuery({
    queryKey: ['orders', workspaceId, 'overview', timeZone],
    queryFn: async ({ signal }): Promise<RecentOrders> => {
      const from = startOfLocalDay(new Date(), timeZone, 6).toISOString();
      const orders: OrderListItem[] = [];
      let cursor: string | null = null;
      let totalCount = 0;
      let hasMore = false;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const q = new URLSearchParams({ limit: '100', from });
        if (cursor) q.set('cursor', cursor);
        else q.set('includeCount', 'true');
        const res: OrderListPage = await api<OrderListPage>(
          'GET',
          `/workspaces/${workspaceId}/orders?${q}`,
          { signal },
        );
        if (page === 0) totalCount = res.page.totalCount ?? res.data.length;
        orders.push(...res.data);
        hasMore = res.page.hasMore;
        cursor = res.page.nextCursor;
        if (!hasMore || !cursor) break;
      }
      return { orders, totalCount, complete: !hasMore, from };
    },
    staleTime: STALE,
    retry: false,
  });
}

/** The 6 most recent COD statements with their per-status line totals (COD roles only). */
export function useRecentStatements(workspaceId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['cod', workspaceId, 'overview'],
    queryFn: ({ signal }) =>
      api<{ data: CodStatement[]; page: { nextCursor: string | null } }>(
        'GET',
        `/workspaces/${workspaceId}/cod/statements?limit=6`,
        {
          signal,
        },
      ),
    staleTime: STALE,
    retry: false,
    enabled,
  });
}
