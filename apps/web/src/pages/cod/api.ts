import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type {
  CodAdjustment,
  CodLine,
  CodMatchingStatus,
  CodReviewStatus,
  CodStatement,
  CodStatementImport,
  FeeAgreement,
  ShipmentSettlement,
} from '@orderbridge/contracts';
import { ApiError, api } from '../../api/client';
import { registerMessages, t, type MessageKey } from '../../i18n';
import { enCod } from '../../i18n/en-cod';

/**
 * COD reconciliation data (M5: SCR-13 … SCR-15). Every amount is a minor-unit string from the API
 * and is shown through `formatMoney`; the client never adds money up itself.
 */

registerMessages(enCod);

type Meaning = 'critical' | 'attention' | 'progress' | 'done' | 'inactive';

export function useStatements(workspaceId: string, reviewStatus: string) {
  return useInfiniteQuery({
    queryKey: ['cod-statements', workspaceId, reviewStatus],
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) => {
      const q = new URLSearchParams({ limit: '25' });
      if (reviewStatus) q.set('reviewStatus', reviewStatus);
      if (pageParam) q.set('cursor', pageParam);
      return api<{ data: CodStatement[]; page: { nextCursor: string | null } }>(
        'GET',
        `/workspaces/${workspaceId}/cod/statements?${q}`,
        { signal },
      );
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
}

export function useStatement(workspaceId: string, statementId: string) {
  return useQuery({
    queryKey: ['cod-statement', workspaceId, statementId],
    queryFn: ({ signal }) =>
      api<{ data: CodStatement }>(
        'GET',
        `/workspaces/${workspaceId}/cod/statements/${statementId}`,
        {
          signal,
        },
      ),
  });
}

export function useLines(workspaceId: string, statementId: string, matchingStatus: string) {
  return useInfiniteQuery({
    queryKey: ['cod-lines', workspaceId, statementId, matchingStatus],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => {
      const q = new URLSearchParams({ limit: '100', after: String(pageParam) });
      if (matchingStatus) q.set('matchingStatus', matchingStatus);
      return api<{ data: CodLine[]; page: { nextAfter: number | null; hasMore: boolean } }>(
        'GET',
        `/workspaces/${workspaceId}/cod/statements/${statementId}/lines?${q}`,
        { signal },
      );
    },
    getNextPageParam: (last) =>
      last.page.hasMore ? (last.page.nextAfter ?? undefined) : undefined,
  });
}

export interface ReviewEvent {
  id: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  actorType: 'USER' | 'SYSTEM';
  actor: { id: string; displayName: string } | null;
  comment: string | null;
  occurredAt: string;
}

export function useReviewEvents(workspaceId: string, statementId: string) {
  return useQuery({
    queryKey: ['cod-review-events', workspaceId, statementId],
    queryFn: ({ signal }) =>
      api<{ data: ReviewEvent[] }>(
        'GET',
        `/workspaces/${workspaceId}/cod/statements/${statementId}/review-events`,
        { signal },
      ),
  });
}

export function useImport(workspaceId: string, importId: string | null) {
  return useQuery({
    queryKey: ['cod-import', workspaceId, importId],
    enabled: importId !== null,
    queryFn: ({ signal }) =>
      api<{ data: CodStatementImport }>(
        'GET',
        `/workspaces/${workspaceId}/cod/statement-imports/${importId}`,
        { signal },
      ),
  });
}

export function useAdjustments(workspaceId: string, status: string) {
  return useQuery({
    queryKey: ['cod-adjustments', workspaceId, status],
    queryFn: ({ signal }) => {
      const q = new URLSearchParams({ limit: '100' });
      if (status) q.set('status', status);
      return api<{ data: CodAdjustment[] }>(
        'GET',
        `/workspaces/${workspaceId}/cod/adjustments?${q}`,
        {
          signal,
        },
      );
    },
  });
}

export function useFeeAgreements(workspaceId: string, carrierAccountId: string) {
  return useQuery({
    queryKey: ['fee-agreements', workspaceId, carrierAccountId],
    enabled: carrierAccountId !== '',
    queryFn: ({ signal }) =>
      api<{ data: FeeAgreement[] }>(
        'GET',
        `/workspaces/${workspaceId}/carrier-accounts/${carrierAccountId}/fee-agreements`,
        { signal },
      ),
  });
}

export function useSettlement(workspaceId: string, shipmentId: string, enabled = true) {
  return useQuery({
    queryKey: ['cod-settlement', workspaceId, shipmentId],
    enabled,
    queryFn: ({ signal }) =>
      api<{ data: ShipmentSettlement }>(
        'GET',
        `/workspaces/${workspaceId}/shipments/${shipmentId}/settlement`,
        { signal },
      ),
  });
}

/* ---------- Meaning and labels (icon + text + colour, DESIGN_SYSTEM §2.2) ---------- */

export const REVIEW_MEANING: Record<CodReviewStatus, Meaning> = {
  DRAFT: 'attention',
  IN_REVIEW: 'progress',
  APPROVED: 'progress',
  FINALIZED: 'done',
  CORRECTED_BY_ADJUSTMENT: 'inactive',
};

export const MATCHING_MEANING: Record<CodMatchingStatus, Meaning> = {
  UNMATCHED: 'attention',
  CANDIDATE: 'attention',
  NEEDS_REVIEW: 'critical',
  MATCHED: 'done',
  REJECTED: 'inactive',
};

export const SETTLEMENT_MEANING: Record<ShipmentSettlement['settlement']['status'], Meaning> = {
  EXPECTATION_UNKNOWN: 'attention',
  NOT_RECEIVED: 'inactive',
  PARTIAL: 'progress',
  COMPLETE: 'done',
  OVERPAID: 'critical',
  SHORT_PAID: 'critical',
  REVERSED: 'critical',
};

export const ADJUSTMENT_MEANING: Record<CodAdjustment['status'], Meaning> = {
  DRAFT: 'attention',
  IN_REVIEW: 'progress',
  APPROVED: 'progress',
  FINALIZED: 'done',
  DISCARDED: 'inactive',
};

export const reviewLabel = (status: string) => t(`cod.review.${status}` as MessageKey);
export const matchingLabel = (status: string) => t(`cod.matching.${status}` as MessageKey);
export const settlementLabel = (status: string) => t(`cod.settlement.${status}` as MessageKey);
export const adjustmentLabel = (status: string) => t(`cod.adjStatus.${status}` as MessageKey);
export const reasonLabel = (code: string) => t(`cod.reason.${code}` as MessageKey);
export const statementNumber = (n: number) => t('cod.statementNumber', { number: n });
export const adjustmentNumber = (n: number) => t('cod.adjustmentNumber', { number: n });

/** One message for a failed COD command: field message first, then known codes. */
export function codErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return '';
  if (error.code === 'VERSION_CONFLICT') return t('cod.error.conflict');
  if (error.code === 'SEPARATION_OF_DUTIES') return error.detail || t('cod.error.sod');
  if (error.code === 'OVER_ALLOCATION') return error.detail || t('cod.error.overAllocation');
  if (error.code === 'ILLEGAL_TRANSITION') return error.detail || t('cod.error.illegal');
  if (error.status === 403) return t('cod.error.forbidden');
  return error.fieldErrors.map((f) => f.message).join(' ') || error.detail;
}

export function isStale(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 409 || error.code === 'VERSION_CONFLICT');
}
