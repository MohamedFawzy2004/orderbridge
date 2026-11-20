import '../../i18n/operations';
import { useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  RETURN_STATUSES,
  RETURN_VIEWS,
  type ReturnListItem,
  type ReturnView,
} from '@orderbridge/contracts';
import { DataTable } from '../../components/DataTable';
import { ExportCsv, mayExportLists } from '../../components/ExportCsv';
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
import { formatDateTime, t, zoneLabel, type MessageKey } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import { zonedLocalToIso } from '../orders/zoned';
import {
  returnQueryString,
  EMPTY_RETURN_FILTERS,
  RETURN_MEANING,
  returnStatusLabel,
  useReturnList,
  type ReturnFilters,
} from './api';

interface Draft {
  status: string;
  q: string;
  outsideWindow: boolean;
  from: string;
  to: string;
}
const EMPTY_DRAFT: Draft = { status: '', q: '', outsideWindow: false, from: '', to: '' };

/** `2026-11-30` → `2026-12-01` (calendar arithmetic in UTC, no zone involved). */
function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** SCR-11. Every role reads returns; creating one starts from a delivered order (SCR-12). */
export function ReturnsListPage() {
  const { id: workspaceId, role, timezone } = useWorkspace();
  useTitle(t('ret.title'));
  // `?view=` opens a tab directly (deep links from the Operations overview); default unchanged.
  const [search] = useSearchParams();
  const [view, setView] = useState<ReturnView>(() => {
    const requested = search.get('view');
    return (RETURN_VIEWS as readonly string[]).includes(requested ?? '')
      ? (requested as ReturnView)
      : 'needs_review';
  });
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [filters, setFilters] = useState<ReturnFilters>(EMPTY_RETURN_FILTERS);
  const [rangeError, setRangeError] = useState<string | undefined>();
  const list = useReturnList(workspaceId, view, filters);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const counts = list.data?.pages[0]?.counts;
  const filtered = Object.entries(filters).some(
    ([key, value]) => value !== EMPTY_RETURN_FILTERS[key as keyof ReturnFilters],
  );
  const zone = zoneLabel(timezone);

  // Calendar days are read in the workspace zone; "to" is inclusive, so it becomes the next midnight.
  const toIso = (date: string, end = false) =>
    zonedLocalToIso(`${end ? nextDay(date) : date}T00:00`, timezone) ?? `${date}T00:00:00Z`;

  const apply = (event: FormEvent) => {
    event.preventDefault();
    if (draft.from && draft.to && draft.from > draft.to) {
      setRangeError(t('ret.filter.badRange'));
      return;
    }
    setRangeError(undefined);
    setFilters({
      status: draft.status,
      q: draft.q.trim(),
      outsideWindow: draft.outsideWindow,
      from: draft.from ? toIso(draft.from) : '',
      to: draft.to ? toIso(draft.to, true) : '',
    });
  };

  return (
    <>
      <PageHeader
        eyebrow={t('shell.group.operate')}
        title={t('ret.title')}
        description={t('ret.intro', { zone })}
        actions={
          mayExportLists(role) ? (
            <ExportCsv
              path={`/workspaces/${workspaceId}/returns/export`}
              query={returnQueryString(view, filters)}
              fallbackName="returns.csv"
            />
          ) : null
        }
      />

      <div
        role="tablist"
        aria-label={t('ret.tabsLabel')}
        className="mb-4 flex flex-wrap gap-1 border-b border-border-divider"
      >
        {RETURN_VIEWS.map((tab) => {
          const active = tab === view;
          const label = t(`ret.tab.${tab}` as MessageKey);
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setView(tab)}
              className={`-mb-px min-h-11 rounded-t-control border-b-2 px-3 text-sm font-medium transition-colors duration-150 ${active ? 'border-action bg-action-bg text-action-strong' : 'border-transparent text-text-muted hover:bg-surface-subtle hover:text-text'}`}
            >
              {counts ? t('ret.tabCount', { label, count: counts[tab] ?? 0 }) : label}
            </button>
          );
        })}
      </div>

      <form
        onSubmit={apply}
        aria-label={t('ret.filters')}
        noValidate
        className="mb-4 grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
      >
        <SelectField
          label={t('ret.filter.status')}
          value={draft.status}
          onChange={(e) => setDraft({ ...draft, status: e.target.value })}
          options={[
            { value: '', label: t('ret.filter.any') },
            ...RETURN_STATUSES.map((s) => ({ value: s, label: returnStatusLabel(s) })),
          ]}
        />
        <TextField
          label={t('ret.filter.q')}
          help={t('ret.filter.qHelp')}
          maxLength={32}
          value={draft.q}
          onChange={(e) => setDraft({ ...draft, q: e.target.value })}
        />
        <TextField
          type="date"
          label={t('ret.filter.from', { zone })}
          value={draft.from}
          error={rangeError}
          onChange={(e) => setDraft({ ...draft, from: e.target.value })}
        />
        <TextField
          type="date"
          label={t('ret.filter.to', { zone })}
          value={draft.to}
          onChange={(e) => setDraft({ ...draft, to: e.target.value })}
        />
        {/* M4 F-12: top-aligned row; a label-height spacer puts the checkbox and buttons on the
            same line as the inputs, so the search help text no longer lifts its label. */}
        <div className="flex flex-col gap-1">
          <span aria-hidden="true" className="hidden text-label sm:block">
            &nbsp;
          </span>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              className="size-5"
              checked={draft.outsideWindow}
              onChange={(e) => setDraft({ ...draft, outsideWindow: e.target.checked })}
            />
            {t('ret.filter.outsideWindow')}
          </label>
        </div>
        <div className="flex flex-col gap-1">
          <span aria-hidden="true" className="hidden text-label sm:block">
            &nbsp;
          </span>
          <div className="flex flex-wrap gap-2">
            <Button type="submit">{t('ret.filter.apply')}</Button>
            {filtered ? (
              <Button
                variant="ghost"
                onClick={() => {
                  setDraft(EMPTY_DRAFT);
                  setFilters(EMPTY_RETURN_FILTERS);
                  setRangeError(undefined);
                }}
              >
                {t('ret.filter.clear')}
              </Button>
            ) : null}
          </div>
        </div>
      </form>

      {list.isPending ? (
        <SkeletonRows rows={8} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState>
          {filtered
            ? t('ret.emptyFiltered')
            : // M7 slice 12: other tabs hold returns, so "No returns yet" would be wrong here.
              (counts?.all ?? 0) > 0
              ? t('ret.emptyView', { count: counts?.all ?? 0 })
              : t('ret.empty')}
        </EmptyState>
      ) : (
        <>
          <p role="status" className="mb-2 text-helper text-text-muted">
            {t('ret.shown', { count: rows.length })}
          </p>
          <ReturnsTable rows={rows} timezone={timezone} />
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
                pendingLabel={t('ret.loadingMore')}
                onClick={() => void list.fetchNextPage()}
              >
                {t('ret.loadMore')}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </>
  );
}

/** Shared by the returns list and the order's returns panel; links are workspace-absolute. */
export function ReturnsTable({
  rows,
  timezone,
  showOrder = true,
}: {
  rows: ReturnListItem[];
  timezone: string;
  showOrder?: boolean;
}) {
  const { id: workspaceId } = useWorkspace();
  return (
    <DataTable<ReturnListItem>
      card={showOrder}
      label={t('ret.tableLabel')}
      rows={rows}
      rowKey={(r) => r.id}
      minWidth={showOrder ? '52rem' : '36rem'}
      columns={[
        {
          key: 'return',
          header: t('ret.col.return'),
          nowrap: true,
          cell: (r) => (
            <Link
              to={`/w/${workspaceId}/returns/${r.id}`}
              className="font-mono font-medium text-action underline underline-offset-2"
            >
              {t('ret.number', { number: r.returnNumber })}
            </Link>
          ),
        },
        ...(showOrder
          ? [
              {
                key: 'order',
                header: t('ret.col.order'),
                nowrap: true,
                cell: (r: ReturnListItem) => (
                  <Link
                    to={`/w/${workspaceId}/orders/${r.orderId}`}
                    className="text-action underline underline-offset-2"
                  >
                    {t('exc.orderRef', { number: r.orderNumber })}
                  </Link>
                ),
              },
              {
                key: 'customer',
                header: t('ret.col.customer'),
                cell: (r: ReturnListItem) => <bdi>{r.customerName}</bdi>,
              },
            ]
          : []),
        {
          key: 'status',
          header: t('ret.col.status'),
          cell: (r) => (
            <StatusBadge meaning={RETURN_MEANING[r.status]} label={returnStatusLabel(r.status)} />
          ),
        },
        {
          key: 'items',
          header: t('ret.col.items'),
          align: 'end',
          cell: (r) => <span className="tabular-nums">{r.itemCount}</span>,
        },
        {
          key: 'flags',
          header: t('ret.col.flags'),
          cell: (r) =>
            r.outsideWindow || r.deliveryBasis === 'MANAGER_OVERRIDE' ? (
              <span className="flex flex-wrap gap-1">
                {r.outsideWindow ? (
                  <StatusBadge meaning="attention" label={t('ret.flag.outsideWindow')} />
                ) : null}
                {r.deliveryBasis === 'MANAGER_OVERRIDE' ? (
                  <StatusBadge meaning="inactive" label={t('ret.flag.override')} />
                ) : null}
              </span>
            ) : (
              <span className="text-text-muted">{t('ret.notYet')}</span>
            ),
        },
        {
          key: 'requested',
          header: t('ret.col.requested', { zone: zoneLabel(timezone) }),
          nowrap: true,
          cell: (r) => <time dateTime={r.createdAt}>{formatDateTime(r.createdAt, timezone)}</time>,
        },
      ]}
    />
  );
}
