import { ArrowLeft } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { INBOX_STATUSES, canReach, type InboxEntry } from '@orderbridge/contracts';
import { ApiError } from '../../api/client';
import { DataTable } from '../../components/DataTable';
import { ErrorState, NotFoundState } from '../../components/states';
import {
  Button,
  EmptyState,
  Notice,
  PageHeader,
  Panel,
  SkeletonRows,
  StatusBadge,
} from '../../components/ui';
import { formatDateTime, t, zoneLabel, type MessageKey } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import { INBOX_MEANING, INTEGRATION_MEANING, useInbox, useIntegration } from './api';
import { IntegrationActions, IntegrationHealth } from './IntegrationsPage';
import { IntegrationsSubNav } from './shared';

const TABS = ['', ...INBOX_STATUSES] as const;

/** One store connection: health (FR-049) and its inbox of webhook and sync items, without payloads. */
export function IntegrationDetailPage() {
  const { id: workspaceId, role } = useWorkspace();
  const { integrationId = '' } = useParams();
  const query = useIntegration(workspaceId, integrationId);
  const integration = query.data?.data;
  useTitle(integration?.name ?? t('int.title'));

  if (query.isPending) return <SkeletonRows rows={8} />;
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) return <NotFoundState />;
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  if (!integration) return <NotFoundState />;

  return (
    <>
      <PageHeader
        eyebrow={t('int.eyebrow')}
        title={integration.name}
        description={
          <>
            {t('int.storeUrl')}: <bdi className="font-mono">{integration.storeUrl}</bdi>
          </>
        }
        actions={
          <StatusBadge
            meaning={INTEGRATION_MEANING[integration.status]}
            label={t(`int.status.${integration.status}` as MessageKey)}
          />
        }
      />
      <IntegrationsSubNav current="stores" />
      <div className="mb-4">
        <Link
          to={`/w/${workspaceId}/integrations`}
          className="inline-flex min-h-9 items-center gap-1 text-sm font-medium text-action underline underline-offset-2 pointer-coarse:min-h-11"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          {t('int.connect.back')}
        </Link>
      </div>
      <div className="grid gap-4">
        <Panel title={t('int.detail.health')} titleId="int-health">
          <IntegrationHealth integration={integration} />
          {canReach(role, 'integration.manage') && integration.status !== 'DISABLED' ? (
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border-divider pt-4">
              <IntegrationActions integration={integration} />
            </div>
          ) : null}
        </Panel>
        <Inbox integrationId={integration.id} />
      </div>
    </>
  );
}

function Inbox({ integrationId }: { integrationId: string }) {
  const { id: workspaceId, timezone } = useWorkspace();
  const [status, setStatus] = useState('');
  const list = useInbox(workspaceId, integrationId, status);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);

  return (
    <Panel
      title={t('int.detail.inbox')}
      titleId="int-inbox"
      subtitle={t('int.detail.inboxIntro')}
      flush
    >
      <div className="p-4">
        <div
          role="tablist"
          aria-label={t('int.inbox.tabsLabel')}
          className="mb-4 flex flex-wrap gap-1 border-b border-border-divider"
        >
          {TABS.map((tab) => {
            const active = tab === status;
            return (
              <button
                key={tab || 'all'}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatus(tab)}
                className={`-mb-px min-h-11 rounded-t-control border-b-2 px-3 text-sm font-medium transition-colors duration-150 ${active ? 'border-action bg-action-bg text-action-strong' : 'border-transparent text-text-muted hover:bg-surface-subtle hover:text-text'}`}
              >
                {tab ? t(`int.inboxStatus.${tab}` as MessageKey) : t('int.inbox.tab.all')}
              </button>
            );
          })}
        </div>
        {list.isPending ? (
          <SkeletonRows rows={6} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState>{status ? t('int.inbox.emptyFiltered') : t('int.inbox.empty')}</EmptyState>
        ) : (
          <>
            <DataTable<InboxEntry>
              label={t('int.inbox.tableLabel')}
              rows={rows}
              rowKey={(r) => r.id}
              minWidth="56rem"
              columns={[
                {
                  key: 'received',
                  header: t('int.inbox.col.received', { zone: zoneLabel(timezone) }),
                  nowrap: true,
                  cell: (r) => (
                    <time dateTime={r.receivedAt}>{formatDateTime(r.receivedAt, timezone)}</time>
                  ),
                },
                {
                  key: 'channel',
                  header: t('int.inbox.col.channel'),
                  cell: (r) => t(`int.channel.${r.channel}` as MessageKey),
                },
                {
                  key: 'topic',
                  header: t('int.inbox.col.topic'),
                  nowrap: true,
                  cell: (r) => <span className="font-mono text-sm">{r.topic}</span>,
                },
                {
                  key: 'resource',
                  header: t('int.inbox.col.storeOrder'),
                  align: 'end',
                  cell: (r) =>
                    r.resourceId ? (
                      <span className="font-mono tabular-nums">#{r.resourceId}</span>
                    ) : (
                      '—'
                    ),
                },
                {
                  key: 'status',
                  header: t('int.inbox.col.status'),
                  cell: (r) => (
                    <StatusBadge
                      meaning={INBOX_MEANING[r.status]}
                      label={t(`int.inboxStatus.${r.status}` as MessageKey)}
                    />
                  ),
                },
                {
                  key: 'reason',
                  header: t('int.inbox.col.reason'),
                  cell: (r) =>
                    r.reason ? <span className="font-mono text-sm">{r.reason}</span> : '—',
                },
                {
                  key: 'order',
                  header: t('int.inbox.col.order'),
                  cell: (r) =>
                    r.orderId ? (
                      <Link
                        to={`/w/${workspaceId}/orders/${r.orderId}`}
                        className="font-medium text-action underline underline-offset-2"
                      >
                        {t('int.inbox.viewOrder')}
                      </Link>
                    ) : (
                      '—'
                    ),
                },
              ]}
            />
            {list.isFetchNextPageError ? (
              <div className="mt-3">
                <Notice tone="danger">{t('state.error.title')}</Notice>
              </div>
            ) : null}
            {list.hasNextPage ? (
              <div className="mt-3">
                <Button
                  variant="secondary"
                  pending={list.isFetchingNextPage}
                  pendingLabel={t('int.loadingMore')}
                  onClick={() => void list.fetchNextPage()}
                >
                  {t('int.loadMore')}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </Panel>
  );
}
