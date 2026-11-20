import '../../i18n/operations';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type {
  ExceptionDetail,
  ExceptionListItem,
  ExceptionListResponse,
  ExceptionSeverity,
  ExceptionStatus,
  ExceptionView,
} from '@orderbridge/contracts';
import { ApiError } from '../../api/client';
import { api } from '../../api/client';
import { t, type MessageKey } from '../../i18n';
import { en } from '../../i18n/en';
import { enM3 } from '../../i18n/en-m3';

export interface ExceptionFilters {
  type: string;
  severity: string;
  category: string;
  carrierAccountId: string;
}

export const EMPTY_EXCEPTION_FILTERS: ExceptionFilters = {
  type: '',
  severity: '',
  category: '',
  carrierAccountId: '',
};

/** Tabs of SCR-05, in display order. */
export const ACTION_CENTER_TABS = ['mine', 'unassigned', 'breached', 'all', 'snoozed'] as const;
export type ActionCenterTab = (typeof ACTION_CENTER_TABS)[number];

export function exceptionQueryString(
  view: ExceptionView,
  filters: ExceptionFilters,
  extra: Record<string, string> = {},
): URLSearchParams {
  const q = new URLSearchParams({ view, limit: '50', ...extra });
  if (filters.type) q.set('type', filters.type);
  if (filters.severity) q.set('severity', filters.severity);
  if (filters.category) q.set('category', filters.category);
  if (filters.carrierAccountId) q.set('carrierAccountId', filters.carrierAccountId);
  return q;
}

/**
 * FR-023/FR-024: the server orders the queue (breach, due soon, severity, due time, id) and binds
 * the cursor to the view and filters. The client never re-sorts.
 */
export function useExceptionList(
  workspaceId: string,
  view: ExceptionView,
  filters: ExceptionFilters,
  extra: Record<string, string> = {},
) {
  return useInfiniteQuery({
    queryKey: ['exceptions', workspaceId, view, filters, extra],
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) => {
      const q = exceptionQueryString(view, filters, extra);
      if (pageParam) q.set('cursor', pageParam);
      return api<ExceptionListResponse>('GET', `/workspaces/${workspaceId}/exceptions?${q}`, {
        signal,
      });
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
}

export function useException(workspaceId: string, exceptionId: string) {
  return useQuery({
    queryKey: ['exception', workspaceId, exceptionId],
    queryFn: () =>
      api<{ data: ExceptionDetail }>('GET', `/workspaces/${workspaceId}/exceptions/${exceptionId}`),
  });
}

export type Meaning = 'critical' | 'attention' | 'progress' | 'done' | 'inactive';

export const SEVERITY_MEANING: Record<ExceptionSeverity, Meaning> = {
  S1: 'critical',
  S2: 'attention',
  S3: 'progress',
  S4: 'inactive',
};

export const EXCEPTION_STATUS_MEANING: Record<ExceptionStatus, Meaning> = {
  OPEN: 'attention',
  ASSIGNED: 'progress',
  IN_PROGRESS: 'progress',
  WAITING_EXTERNAL: 'inactive',
  RESOLVED: 'done',
  CLOSED: 'done',
};

/** Priority cell (SCR-05): breach and due-soon in text, never colour alone. */
export function priorityOf(item: Pick<ExceptionListItem, 'breachedAt' | 'dueSoon' | 'status'>): {
  meaning: Meaning;
  label: string;
} {
  if (item.breachedAt) return { meaning: 'critical', label: t('exc.priority.breached') };
  if (item.status === 'RESOLVED' || item.status === 'CLOSED')
    return { meaning: 'inactive', label: t('exc.priority.paused') };
  if (item.dueSoon) return { meaning: 'attention', label: t('exc.priority.dueSoon') };
  return { meaning: 'progress', label: t('exc.priority.onTrack') };
}

/** Label for a server code; an unknown code shows as-is rather than breaking the page. */
// Labels live in the eager catalogue or the lazy M3 bundle (R-031); unknown codes show as sent.
const labelOr = (prefix: string, code: string) =>
  `${prefix}${code}` in en || `${prefix}${code}` in enM3
    ? t(`${prefix}${code}` as MessageKey)
    : code;
export const typeLabel = (type: string) => labelOr('exc.type.', type);
export const severityLabel = (severity: string) => labelOr('exc.severity.', severity);
export const exceptionStatusLabel = (status: string) => labelOr('exc.status.', status);
export const categoryLabel = (category: string) => labelOr('exc.category.', category);

/**
 * Maps a command failure to a sentence. The server is authoritative; this only words its answer.
 * `claimedBy` is the assignee from the reloaded issue, when known (US-024 names who won).
 */
export function commandErrorMessage(error: unknown, claimedBy?: string | null): string {
  if (!(error instanceof ApiError)) return '';
  if (error.code === 'ALREADY_CLAIMED')
    return claimedBy
      ? t('exc.detail.alreadyClaimedBy', { name: claimedBy })
      : t('exc.detail.alreadyClaimed');
  if (error.code === 'VERSION_CONFLICT') return t('exc.detail.conflict');
  if (error.code === 'ILLEGAL_TRANSITION') return t('exc.detail.illegal');
  return error.fieldErrors[0]?.message ?? error.detail;
}

/** True when the failure means our copy is stale and the latest version should be loaded. */
export function isStale(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.status === 409 ||
      error.code === 'ILLEGAL_TRANSITION' ||
      error.code === 'ALREADY_CLAIMED')
  );
}
