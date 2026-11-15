import { Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { COD_REVIEW_STATUSES, canReach, type CodStatement } from '@orderbridge/contracts';
import { DataTable } from '../../components/DataTable';
import { ErrorState } from '../../components/states';
import {
  Button,
  EmptyState,
  Notice,
  PageHeader,
  SkeletonRows,
  StatusBadge,
} from '../../components/ui';
import { formatDateTime, t, zoneLabel } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import { formatMoney } from '../orders/money';
import { REVIEW_MEANING, reviewLabel, statementNumber, useStatements } from './api';
import { CodSubNav } from './CodSubNav';

const TABS = ['', ...COD_REVIEW_STATUSES] as const;

/** SCR-13: carrier COD statements, newest first. OWNER and FINANCE only (docs/02 §5). */
export function CodStatementsPage() {
  const { id: workspaceId, role, timezone } = useWorkspace();
  useTitle(t('cod.title'));
  const [status, setStatus] = useState<string>('');
  const list = useStatements(workspaceId, status);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);

  return (
    <>
      <PageHeader
        eyebrow={t('cod.eyebrow')}
        title={t('cod.title')}
        description={t('cod.intro')}
        actions={
          canReach(role, 'cod.statement.import') ? (
            <Link
              to={`/w/${workspaceId}/cod/import`}
              className="inline-flex min-h-9 items-center gap-2 rounded-control bg-action px-3 text-sm font-medium text-white hover:bg-action-strong pointer-coarse:min-h-11"
            >
              <Upload aria-hidden="true" className="size-4" />
              {t('cod.importAction')}
            </Link>
          ) : null
        }
      />
      <CodSubNav current="statements" />

      <div
        role="tablist"
        aria-label={t('cod.tabsLabel')}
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
              {tab ? reviewLabel(tab) : t('cod.tab.all')}
            </button>
          );
        })}
      </div>

      {list.isPending ? (
        <SkeletonRows rows={6} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState>{status ? t('cod.emptyFiltered') : t('cod.empty')}</EmptyState>
      ) : (
        <>
          <StatementsTable rows={rows} workspaceId={workspaceId} timezone={timezone} />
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
                pendingLabel={t('cod.loadingMore')}
                onClick={() => void list.fetchNextPage()}
              >
                {t('cod.loadMore')}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </>
  );
}

function StatementsTable({
  rows,
  workspaceId,
  timezone,
}: {
  rows: CodStatement[];
  workspaceId: string;
  timezone: string;
}) {
  return (
    <DataTable<CodStatement>
      card
      label={t('cod.tableLabel')}
      rows={rows}
      rowKey={(r) => r.id}
      minWidth="60rem"
      columns={[
        {
          key: 'number',
          header: t('cod.col.statement'),
          nowrap: true,
          cell: (r) => (
            <Link
              to={`/w/${workspaceId}/cod/statements/${r.id}`}
              className="font-mono font-medium text-action underline underline-offset-2"
            >
              {statementNumber(r.statementNumber)}
            </Link>
          ),
        },
        {
          key: 'carrier',
          header: t('cod.col.carrier'),
          cell: (r) => <bdi>{r.carrierDisplayName}</bdi>,
        },
        {
          key: 'status',
          header: t('cod.col.status'),
          cell: (r) => (
            <StatusBadge
              meaning={REVIEW_MEANING[r.reviewStatus]}
              label={reviewLabel(r.reviewStatus)}
            />
          ),
        },
        {
          key: 'lines',
          header: t('cod.col.lines'),
          align: 'end',
          cell: (r) => <span className="tabular-nums">{r.lineCount}</span>,
        },
        {
          key: 'review',
          header: t('cod.col.needsReview'),
          align: 'end',
          cell: (r) => {
            const open = r.totals.NEEDS_REVIEW.count + r.totals.UNMATCHED.count;
            return open > 0 ? (
              <StatusBadge meaning="critical" label={t('cod.openLines', { count: open })} />
            ) : (
              <span className="tabular-nums text-text-muted">0</span>
            );
          },
        },
        {
          key: 'total',
          header: t('cod.col.total'),
          align: 'end',
          nowrap: true,
          cell: (r) => <span className="tabular-nums">{formatMoney(r.linesTotalMinor)}</span>,
        },
        {
          key: 'allocated',
          header: t('cod.col.allocated'),
          align: 'end',
          nowrap: true,
          cell: (r) => <span className="tabular-nums">{formatMoney(r.allocatedMinor)}</span>,
        },
        {
          key: 'imported',
          header: t('cod.col.imported', { zone: zoneLabel(timezone) }),
          nowrap: true,
          cell: (r) => <time dateTime={r.createdAt}>{formatDateTime(r.createdAt, timezone)}</time>,
        },
      ]}
    />
  );
}
