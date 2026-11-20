import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useOutletContext } from 'react-router';
import type { Role } from '@orderbridge/contracts';
import { api } from '../api/client';
import { t } from '../i18n';
import type { WorkspaceOutletContext } from './AppShell';

export interface Workspace {
  id: string;
  name: string;
  timezone: string;
  version: number;
  myRole: Role;
  /** OWNER and FINANCE must confirm a code before sensitive actions (FR-010). */
  requireMfa: boolean;
}

/** The current workspace (from the route) with its time zone; shared by every workspace page. */
export function useWorkspace() {
  const { membership } = useOutletContext<WorkspaceOutletContext>();
  const id = membership.workspaceId;
  const query = useQuery({
    queryKey: ['workspace', id],
    queryFn: () => api<{ data: Workspace }>('GET', `/workspaces/${id}`),
  });
  return {
    id,
    membership,
    role: membership.role,
    query,
    timezone: query.data?.data.timezone ?? 'Africa/Cairo',
  };
}

export function useTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · ${t('app.name')}`;
  }, [title]);
}
