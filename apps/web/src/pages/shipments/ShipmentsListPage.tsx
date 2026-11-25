import '../../i18n/operations';
import { Settings2, Upload } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  EG_GOVERNORATE_CODES,
  SHIPMENT_STATUSES,
  canReach,
  governorateLabel,
} from '@orderbridge/contracts';
import { DataTable } from '../../components/DataTable';
import { ErrorState } from '../../components/states';
import {
  Button,
  EmptyState,
  Notice,
  PageHeader,
  SelectField,
  SkeletonRows,
  StatusBadge,
  TextField,
} from '../../components/ui';
import { formatDateTime, t, zoneLabel } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import {
  EMPTY_SHIPMENT_FILTERS,
  SHIPMENT_MEANING,
  daysSince,
  shipmentStatusLabel,
  useCarrierAccounts,
  useShipmentList,
  type Shipment,
  type ShipmentFilters,
} from './api';
import { filtersFromParams } from './urlFilters';

const LINK =
  'inline-flex min-h-9 items-center gap-2 rounded-control border border-border-control bg-surface px-3 text-sm font-medium hover:bg-surface-subtle pointer-coarse:min-h-11';

/** SCR-10. No live provider: every row says how old its data is (M3_PLAN acceptance). */
export function ShipmentsListPage() {
  const { id: workspaceId, role, timezone } = useWorkspace();
  useTitle(t('shp.title'));
  const [params] = useSearchParams();
  const [initial] = useState(() => filtersFromParams(params));
  const [draft, setDraft] = useState<ShipmentFilters>(initial);
  const [filters, setFilters] = useState<ShipmentFilters>(initial);
  const list = useShipmentList(workspaceId, filters);
  const carriers = useCarrierAccounts(workspaceId);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const filtered = Object.values(filters).some(Boolean);

  const apply = (event: FormEvent) => {
    event.preventDefault();
    setFilters({ ...draft, q: draft.q.trim() });
  };

  return (
    <>
      <PageHeader
        title={t('shp.title')}
        description={t('shp.intro')}
        actions={
          <>
            {canReach(role, 'status_mapping.manage') ? (
              <Link to="carriers" className={LINK}>
                <Settings2 aria-hidden="true" className="size-4" />
                {t('shp.carriers')}
              </Link>
            ) : null}
            {canReach(role, 'shipment.import_events') ? (
              <Link to="import" className={LINK}>
                <Upload aria-hidden="true" className="size-4" />
                {t('shp.import')}
              </Link>
            ) : null}
          </>
        }
      />

      <form
        onSubmit={apply}
        aria-label={t('exc.filters')}
        className="mb-4 grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
      >
        <SelectField
          label={t('shp.filter.status')}
          value={draft.status}
          onChange={(e) => setDraft({ ...draft, status: e.target.value })}
          options={[
            { value: '', label: t('shp.filter.any') },
            ...(draft.status.includes(',')
              ? [
                  {
                    value: draft.status,
                    label: t('shp.filter.stage', { count: draft.status.split(',').length }),
                  },
                ]
              : []),
            ...SHIPMENT_STATUSES.map((s) => ({ value: s, label: shipmentStatusLabel(s) })),
          ]}
        />
        <SelectField
          label={t('shp.filter.governorate')}
          value={draft.governorate}
          onChange={(e) => setDraft({ ...draft, governorate: e.target.value })}
          options={[
            { value: '', label: t('shp.filter.any') },
            ...[...EG_GOVERNORATE_CODES]
              .map((code) => ({ value: code, label: governorateLabel(code) }))
              .sort((a, b) => a.label.localeCompare(b.label)),
          ]}
        />
        <SelectField
          label={t('shp.filter.carrier')}
          value={draft.carrierAccountId}
          onChange={(e) => setDraft({ ...draft, carrierAccountId: e.target.value })}
          options={[
            { value: '', label: t('shp.filter.any') },
            ...(carriers.data?.data ?? []).map((c) => ({ value: c.id, label: c.displayName })),
          ]}
        />
        <TextField
          label={t('shp.filter.q')}
          maxLength={64}
          value={draft.q}
          onChange={(e) => setDraft({ ...draft, q: e.target.value })}
        />
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            className="size-5"
            checked={draft.stuck}
            onChange={(e) => setDraft({ ...draft, stuck: e.target.checked })}
          />
          {t('shp.filter.stuck')}
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit">{t('shp.filter.apply')}</Button>
          {filtered ? (
            <Button
              variant="ghost"
              onClick={() => {
                setDraft(EMPTY_SHIPMENT_FILTERS);
                setFilters(EMPTY_SHIPMENT_FILTERS);
              }}
            >
              {t('shp.filter.clear')}
            </Button>
          ) : null}
        </div>
      </form>

      {filters.from ? (
        <p className="mb-3 flex flex-wrap items-center gap-2 text-helper text-text-muted">
          <span className="rounded-full bg-surface-subtle px-2.5 py-1 text-text ring-1 ring-inset ring-border-divider">
            {t('shp.filter.since', { date: formatDateTime(filters.from, timezone) })}
          </span>
          <button
            type="button"
            onClick={() => {
              setDraft({ ...draft, from: '' });
              setFilters({ ...filters, from: '' });
            }}
            className="min-h-9 font-medium text-action-text underline-offset-2 hover:underline pointer-coarse:min-h-11"
          >
            {t('shp.filter.clearSince')}
          </button>
        </p>
      ) : null}

      {list.isPending ? (
        <SkeletonRows rows={8} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState>{filtered ? t('shp.emptyFiltered') : t('shp.empty')}</EmptyState>
      ) : (
        <>
          <p role="status" className="mb-2 text-helper text-text-muted">
            {t('shp.shown', { count: rows.length })}
          </p>
          <DataTable<Shipment>
            card
            label={t('shp.tableLabel')}
            rows={rows}
            rowKey={(s) => s.id}
            minWidth="56rem"
            columns={[
              {
                key: 'tracking',
                header: t('shp.col.tracking'),
                nowrap: true,
                cell: (s) => <bdi className="font-mono">{s.trackingNumber}</bdi>,
              },
              {
                key: 'carrier',
                header: t('shp.col.carrier'),
                cell: (s) => <bdi>{s.carrierDisplayName}</bdi>,
              },
              {
                key: 'order',
                header: t('shp.col.order'),
                nowrap: true,
                cell: (s) => (
                  <Link
                    to={`../orders/${s.orderId}`}
                    relative="path"
                    className="font-medium text-action-text underline underline-offset-2"
                  >
                    {t('exc.orderRef', { number: s.orderNumber })}
                  </Link>
                ),
              },
              {
                key: 'status',
                header: t('shp.col.status'),
                cell: (s) => (
                  <>
                    <StatusBadge
                      meaning={SHIPMENT_MEANING[s.status]}
                      label={shipmentStatusLabel(s.status)}
                    />
                    {s.lostDeclaredByMerchant ? (
                      <span className="block text-helper text-text-muted">
                        {t('shp.lostByMerchant')}
                      </span>
                    ) : null}
                  </>
                ),
              },
              {
                key: 'lastEvent',
                header: t('shp.col.lastEvent', { zone: zoneLabel(timezone) }),
                nowrap: true,
                cell: (s) =>
                  s.lastEventAt ? (
                    <time dateTime={s.lastEventAt}>{formatDateTime(s.lastEventAt, timezone)}</time>
                  ) : (
                    <span className="text-text-muted">{t('shp.noEvents')}</span>
                  ),
              },
              {
                key: 'attempts',
                header: t('shp.col.attempts'),
                align: 'end',
                cell: (s) => <span className="tabular-nums">{s.deliveryAttempts}</span>,
              },
              {
                key: 'idle',
                header: t('shp.col.idle'),
                align: 'end',
                nowrap: true,
                cell: (s) => t('shp.days', { count: daysSince(s.lastProgressAt) }),
              },
              {
                key: 'exceptions',
                header: t('shp.col.exceptions'),
                align: 'end',
                cell: (s) => <span className="tabular-nums">{s.openExceptionCount}</span>,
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
                pendingLabel={t('shp.loadingMore')}
                onClick={() => void list.fetchNextPage()}
              >
                {t('shp.loadMore')}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </>
  );
}
