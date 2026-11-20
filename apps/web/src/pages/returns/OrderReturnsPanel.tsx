import '../../i18n/operations';
import { RotateCcw } from 'lucide-react';
import { useId } from 'react';
import { Link } from 'react-router';
import type { Order } from '@orderbridge/contracts';
import { ErrorState } from '../../components/states';
import { Button, Panel, SkeletonRows } from '../../components/ui';
import { t } from '../../i18n';
import { EMPTY_RETURN_FILTERS, useReturnList } from './api';
import { ReturnsTable } from './ReturnsListPage';

const LINK =
  'inline-flex min-h-9 items-center gap-2 rounded-control border border-border-control bg-surface px-3 text-sm font-medium hover:bg-surface-subtle pointer-coarse:min-h-11';

/** Order detail: the order's returns and the entry to SCR-12 (FR-029). */
export function OrderReturnsPanel({
  order,
  workspaceId,
  timezone,
}: {
  order: Order;
  workspaceId: string;
  timezone: string;
}) {
  const titleId = useId();
  const list = useReturnList(workspaceId, 'all', EMPTY_RETURN_FILTERS, order.id);
  const rows = list.data?.pages.flatMap((p) => p.data) ?? [];
  return (
    <Panel
      title={t('order.returns')}
      titleId={titleId}
      actions={
        order.capabilities.canCreateReturn ? (
          <Link to={`/w/${workspaceId}/orders/${order.id}/returns/new`} className={LINK}>
            <RotateCcw aria-hidden="true" className="size-4" />
            {t('order.startReturn')}
          </Link>
        ) : null
      }
    >
      {list.isPending ? (
        <SkeletonRows rows={2} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <p className="text-text-muted">{t('order.returnsEmpty')}</p>
      ) : (
        <>
          <ReturnsTable rows={rows} timezone={timezone} showOrder={false} />
          {list.hasNextPage ? (
            <div className="mt-3">
              <Button
                variant="secondary"
                pending={list.isFetchingNextPage}
                pendingLabel={t('ret.loadingMore')}
                onClick={() => void list.fetchNextPage()}
              >
                {t('ret.loadMore')}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Panel>
  );
}
