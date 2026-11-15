import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  JOB_TYPE_LABELS,
  type InboxEntry,
  type Integration,
  type JobDetail,
  type JobSummary,
} from '@orderbridge/contracts';
import { ApiError, api } from '../../api/client';
import { registerMessages, t, type MessageKey } from '../../i18n';
import { enIntegrations } from '../../i18n/en-integrations';

/**
 * Store connections and failed jobs (M6: SCR-17, SCR-18). Secrets never come back from the API;
 * the screens show only whether they are set.
 */

registerMessages(enIntegrations);

export type Meaning = 'critical' | 'attention' | 'progress' | 'done' | 'inactive';

export function useIntegrations(workspaceId: string) {
  return useQuery({
    queryKey: ['integrations', workspaceId],
    queryFn: ({ signal }) =>
      api<{ data: Integration[] }>('GET', `/workspaces/${workspaceId}/integrations`, { signal }),
  });
}

export function useIntegration(workspaceId: string, integrationId: string) {
  return useQuery({
    queryKey: ['integration', workspaceId, integrationId],
    queryFn: ({ signal }) =>
      api<{ data: Integration }>(
        'GET',
        `/workspaces/${workspaceId}/integrations/${integrationId}`,
        { signal },
      ),
  });
}

export function useInbox(workspaceId: string, integrationId: string, status: string) {
  return useInfiniteQuery({
    queryKey: ['integration-inbox', workspaceId, integrationId, status],
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) => {
      const q = new URLSearchParams({ limit: '50' });
      if (status) q.set('status', status);
      if (pageParam) q.set('cursor', pageParam);
      return api<{ data: InboxEntry[]; page: { nextCursor: string | null } }>(
        'GET',
        `/workspaces/${workspaceId}/integrations/${integrationId}/inbox?${q}`,
        { signal },
      );
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
}

export interface JobFilters {
  status: string;
  type: string;
  q: string;
}

export function useJobs(workspaceId: string, filters: JobFilters) {
  return useInfiniteQuery({
    queryKey: ['jobs', workspaceId, filters],
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) => {
      const q = new URLSearchParams({ limit: '50' });
      if (filters.status) q.set('status', filters.status);
      if (filters.type) q.set('type', filters.type);
      if (filters.q) q.set('q', filters.q);
      if (pageParam) q.set('cursor', pageParam);
      return api<{ data: JobSummary[]; page: { nextCursor: string | null } }>(
        'GET',
        `/workspaces/${workspaceId}/jobs?${q}`,
        { signal },
      );
    },
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });
}

export function useJob(workspaceId: string, jobId: string | null) {
  return useQuery({
    queryKey: ['job', workspaceId, jobId],
    enabled: jobId !== null,
    queryFn: ({ signal }) =>
      api<{ data: JobDetail }>('GET', `/workspaces/${workspaceId}/jobs/${jobId}`, { signal }),
  });
}

export const INTEGRATION_MEANING: Record<Integration['status'], Meaning> = {
  ACTIVE: 'done',
  CREDENTIAL_ERROR: 'critical',
  DISABLED: 'inactive',
};

export const INBOX_MEANING: Record<InboxEntry['status'], Meaning> = {
  RECEIVED: 'progress',
  PROCESSED: 'done',
  IGNORED: 'inactive',
  IGNORED_STALE: 'inactive',
  CONFLICT: 'attention',
  QUARANTINED: 'critical',
};

export const JOB_MEANING: Record<JobSummary['status'], Meaning> = {
  QUEUED: 'progress',
  RUNNING: 'progress',
  SUCCEEDED: 'done',
  FAILED: 'attention',
  DEAD: 'critical',
  QUARANTINED: 'critical',
  DISCARDED: 'inactive',
};

/** A queued job that has failed before is shown as "Retrying" (it has no stored FAILED state). */
export function jobStatusLabel(job: Pick<JobSummary, 'status' | 'attempts' | 'lastError'>): {
  label: string;
  meaning: Meaning;
} {
  if (job.status === 'QUEUED' && job.attempts > 0 && job.lastError) {
    return { label: t('jobs.status.RETRYING'), meaning: 'attention' };
  }
  return { label: t(`jobs.status.${job.status}` as MessageKey), meaning: JOB_MEANING[job.status] };
}

export function jobTypeLabel(type: string): string {
  return JOB_TYPE_LABELS[type] ?? type;
}

/** A message for a failed write: permission, stale version, illegal state, else the field messages. */
export function integrationErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return '';
  if (error.status === 403) return t('int.error.forbidden');
  if (error.code === 'VERSION_CONFLICT') return t('int.error.conflict');
  if (error.code === 'ILLEGAL_TRANSITION') return error.detail || t('jobs.notActionable');
  return error.fieldErrors.map((f) => f.message).join(' ') || error.detail;
}

/** 24 random bytes as URL-safe base64 (32 characters), from the browser's CSPRNG. */
export function generateWebhookSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
