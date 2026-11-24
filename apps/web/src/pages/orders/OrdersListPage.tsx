import '../../i18n/operations';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { AlertTriangle, Check, Columns3, LayoutGrid, Plus, Table2, Upload } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  ORDER_SORTS,
  ORDER_SOURCES,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  canReach,
  type OrderListItem,
} from '@orderbridge/contracts';
import { useNarrowScreen } from '../../components/DataTable';
import { ExportCsv, mayExportLists } from '../../components/ExportCsv';
import { ErrorState } from '../../components/states';
import {
  Button,
  EmptyState,
  PageHeader,
  Panel,
  SelectField,
  SkeletonRows,
  StatusBadge,
  TextField,
} from '../../components/ui';
import { formatDateTime, t, zoneLabel, type MessageKey } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import {
  EMPTY_FILTERS,
  STATUS_MEANING,
  orderQueryString,
  statusKey,
  useOrderList,
  type OrderFilters,
} from './api';
import { formatMoney } from './money';
import { useCarrierAccounts } from '../shipments/api';
import { zonedLocalToIso } from './zoned';

const COLUMNS = [
  'placedAt',
  'customer',
  'phone',
  'status',
  'payment',
  'items',
  'total',
  'cod',
  'source',
] as const;
type Column = (typeof COLUMNS)[number];
const COLUMN_LABEL: Record<Column, MessageKey> = {
  placedAt: 'orders.col.placedAt',
  customer: 'orders.col.customer',
  phone: 'orders.col.phone',
  status: 'orders.col.status',
  payment: 'orders.col.payment',
  items: 'orders.col.items',
  total: 'orders.col.total',
  cod: 'orders.col.cod',
  source: 'orders.col.source',
};
const DEFAULT_HIDDEN: Column[] = ['phone', 'source'];

function readFilters(params: URLSearchParams): OrderFilters {
  const out = { ...EMPTY_FILTERS };
  for (const key of Object.keys(EMPTY_FILTERS) as (keyof OrderFilters)[]) {
    const value = params.get(key);
    if (value) out[key] = value;
  }
  return out;
}

function nextDay(date: string): string {
  const [y, m, d] = date.split('-').map((v) => parseInt(v, 10)) as [number, number, number];
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return next.toISOString().slice(0, 10);
}

const itemsLabel = (count: number) =>
  count === 1 ? t('orders.itemsCountOne') : t('orders.itemsCount', { count });

export function OrdersListPage() {
  useTitle(t('orders.title'));
  const { id, role, timezone } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const [draft, setDraft] = useState<OrderFilters>(filters);
  // The header search changes `?q=` while this page is open: show the applied filters again.
  const paramsKey = params.toString();
  const [seenParams, setSeenParams] = useState(paramsKey);
  if (seenParams !== paramsKey) {
    setSeenParams(paramsKey);
    setDraft(filters);
  }
  const narrow = useNarrowScreen();
  // Phones: only search shows until the user opens the other filters (they would fill the screen).
  const activeMore = (Object.keys(EMPTY_FILTERS) as (keyof OrderFilters)[]).filter(
    (key) => key !== 'q' && filters[key] !== EMPTY_FILTERS[key],
  ).length;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const collapsed = narrow && !filtersOpen;
  const moreId = useId();
  const [view, setView] = useState<'cards' | 'table' | null>(null);
  const layout = view ?? (narrow ? 'cards' : 'table');
  const [hidden, setHidden] = useState<Column[]>(DEFAULT_HIDDEN);
  const canSearchPhone = role === 'OWNER' || role === 'OPERATIONS_MANAGER';
  const carriers = useCarrierAccounts(id);
  const listId = useId();

  // Calendar days are read in the workspace zone; "to" is inclusive, so it becomes the next midnight.
  const toIso = (date: string, end = false) =>
    zonedLocalToIso(`${end ? nextDay(date) : date}T00:00`, timezone) ?? `${date}T00:00:00Z`;
  const resolved: OrderFilters = {
    ...filters,
    from: filters.from && toIso(filters.from),
    to: filters.to && toIso(filters.to, true),
  };
  const list = useOrderList(id, resolved);
  const orders = list.data?.pages.flatMap((p) => p.data) ?? [];
  const total = list.data?.pages[0]?.page.totalCount;
  const filtered = Object.entries(filters).some(
    ([key, value]) => value !== EMPTY_FILTERS[key as keyof OrderFilters],
  );

  const apply = (event: FormEvent) => {
    event.preventDefault();
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries(draft)) {
      if (value && value !== EMPTY_FILTERS[key as keyof OrderFilters]) next.set(key, value.trim());
    }
    setParams(next);
  };
  const clear = () => {
    setDraft(EMPTY_FILTERS);
    setParams(new URLSearchParams());
  };
  const set = (key: keyof OrderFilters) => (event: { target: { value: string } }) =>
    setDraft((d) => ({ ...d, [key]: event.target.value }));

  const visible = COLUMNS.filter((c) => !hidden.includes(c));

  return (
    <>
      <PageHeader
        eyebrow={t('shell.group.operate')}
        title={t('orders.title')}
        description={t('orders.intro', { timezone: zoneLabel(timezone) })}
        actions={
          <>
            {mayExportLists(role) ? (
              <ExportCsv
                path={`/workspaces/${id}/orders/export`}
                query={orderQueryString(resolved)}
                fallbackName="orders.csv"
                contactOption={canSearchPhone}
              />
            ) : null}
            {canReach(role, 'order.import') ? (
              <Link
                to="import"
                className="inline-flex min-h-9 items-center gap-2 rounded-control border border-border-control bg-surface px-3 text-sm font-medium hover:bg-surface-subtle pointer-coarse:min-h-11"
              >
                <Upload aria-hidden="true" className="size-4" />
                {t('orders.import')}
              </Link>
            ) : null}
            {canReach(role, 'order.create') ? (
              <Link
                to="new"
                className="inline-flex min-h-9 items-center gap-2 rounded-control bg-action px-3 text-sm font-medium text-white hover:bg-action-strong pointer-coarse:min-h-11"
              >
                <Plus aria-hidden="true" className="size-4" />
                {t('orders.new')}
              </Link>
            ) : null}
          </>
        }
      />

      <form
        onSubmit={apply}
        aria-label={t('orders.filters')}
        className="mb-4 rounded-panel border border-border-divider bg-surface p-4"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <TextField
            label={t('orders.search')}
            help={t('orders.searchHelp')}
            type="search"
            maxLength={100}
            value={draft.q}
            onChange={set('q')}
          />
          <div id={moreId} className={collapsed ? 'hidden' : 'contents'}>
            <SelectField
              label={t('orders.status')}
              value={draft.status}
              onChange={set('status')}
              options={[
                { value: '', label: t('orders.allStatuses') },
                ...ORDER_STATUSES.map((s) => ({ value: s, label: t(statusKey(s)) })),
              ]}
            />
            <SelectField
              label={t('orders.payment')}
              value={draft.paymentMethod}
              onChange={set('paymentMethod')}
              options={[
                { value: '', label: t('orders.allPayments') },
                ...PAYMENT_METHODS.map((p) => ({
                  value: p,
                  label: t(`payment.${p}` as MessageKey),
                })),
              ]}
            />
            <SelectField
              label={t('orders.source')}
              value={draft.source}
              onChange={set('source')}
              options={[
                { value: '', label: t('orders.allSources') },
                ...ORDER_SOURCES.map((s) => ({ value: s, label: t(`source.${s}` as MessageKey) })),
              ]}
            />
            <TextField
              label={t('orders.from')}
              type="date"
              value={draft.from}
              onChange={set('from')}
            />
            <TextField label={t('orders.to')} type="date" value={draft.to} onChange={set('to')} />
            {canSearchPhone ? (
              <TextField
                label={t('orders.phoneLast4')}
                help={t('orders.phoneLast4Help')}
                inputMode="numeric"
                pattern="[0-9]{4}"
                maxLength={4}
                value={draft.phoneLast4}
                onChange={set('phoneLast4')}
              />
            ) : null}
            <SelectField
              label={t('orders.filter.openException')}
              value={draft.hasOpenException}
              onChange={set('hasOpenException')}
              options={[
                { value: '', label: t('shp.filter.any') },
                { value: 'true', label: t('orders.filter.yes') },
                { value: 'false', label: t('orders.filter.no') },
              ]}
            />
            <SelectField
              label={t('orders.filter.carrier')}
              value={draft.carrierAccountId}
              onChange={set('carrierAccountId')}
              options={[
                { value: '', label: t('shp.filter.any') },
                ...(carriers.data?.data ?? []).map((c) => ({ value: c.id, label: c.displayName })),
              ]}
            />
            <SelectField
              label={t('orders.sort')}
              value={draft.sort}
              onChange={set('sort')}
              options={ORDER_SORTS.map((s) => ({
                value: s,
                label: t(`orders.sort.${s}` as MessageKey),
              }))}
            />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="submit">{t('orders.applyFilters')}</Button>
          {narrow ? (
            <Button
              variant="secondary"
              aria-expanded={!collapsed}
              aria-controls={moreId}
              onClick={() => setFiltersOpen((open) => !open)}
            >
              {collapsed
                ? activeMore > 0
                  ? t('orders.moreFiltersActive', { count: activeMore })
                  : t('orders.moreFilters')
                : t('orders.fewerFilters')}
            </Button>
          ) : null}
          {filtered ? (
            <Button variant="ghost" onClick={clear}>
              {t('orders.clearFilters')}
            </Button>
          ) : null}
        </div>
      </form>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p role="status" aria-live="polite" className="text-text-muted">
          {list.isPending
            ? t('app.loading')
            : total !== undefined
              ? `${t('orders.resultCount', { count: total })} · ${t('orders.showing', { shown: orders.length, total })}`
              : t('orders.showingNoTotal', { shown: orders.length })}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label={t('orders.view')}
            className="inline-flex rounded-control border border-border-control"
          >
            {(['cards', 'table'] as const).map((option) => {
              const Icon = option === 'cards' ? LayoutGrid : Table2;
              return (
                <button
                  key={option}
                  type="button"
                  aria-pressed={layout === option}
                  onClick={() => setView(option)}
                  className="inline-flex min-h-9 items-center gap-1 px-3 text-sm aria-pressed:bg-surface-subtle aria-pressed:font-semibold pointer-coarse:min-h-11"
                >
                  <Icon aria-hidden="true" className="size-4" />
                  {t(`orders.view.${option}`)}
                </button>
              );
            })}
          </div>
          {layout === 'table' ? (
            <Menu.Root>
              <Menu.Trigger asChild>
                <Button variant="secondary">
                  <Columns3 aria-hidden="true" className="size-4" />
                  {t('orders.columns')}
                </Button>
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Content
                  align="end"
                  className="z-30 min-w-48 rounded-panel border border-border-divider bg-surface p-1 shadow-lg"
                >
                  {COLUMNS.map((column) => (
                    <Menu.CheckboxItem
                      key={column}
                      checked={!hidden.includes(column)}
                      onSelect={(e) => e.preventDefault()}
                      onCheckedChange={(checked) =>
                        setHidden((h) => (checked ? h.filter((c) => c !== column) : [...h, column]))
                      }
                      className="flex min-h-9 cursor-default items-center gap-2 rounded-control px-2 text-sm outline-none data-[highlighted]:bg-surface-subtle"
                    >
                      <span className="inline-flex size-4 items-center justify-center">
                        <Menu.ItemIndicator>
                          <Check aria-hidden="true" className="size-4" />
                        </Menu.ItemIndicator>
                      </span>
                      {t(COLUMN_LABEL[column], { zone: zoneLabel(timezone) })}
                    </Menu.CheckboxItem>
                  ))}
                </Menu.Content>
              </Menu.Portal>
            </Menu.Root>
          ) : null}
        </div>
      </div>

      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <Panel>
          {list.isPending ? (
            <SkeletonRows rows={6} />
          ) : orders.length === 0 ? (
            <EmptyState>{filtered ? t('orders.emptyFiltered') : t('orders.empty')}</EmptyState>
          ) : layout === 'cards' ? (
            <ul aria-label={t('orders.listLabel')} className="flex flex-col gap-3">
              {orders.map((order) => (
                <OrderCard key={order.id} order={order} timezone={timezone} />
              ))}
            </ul>
          ) : (
            <>
              <p id={listId} className="sr-only">
                {t('orders.tableLabel')}
              </p>
              <div
                role="region"
                aria-labelledby={listId}
                tabIndex={0}
                className="relative overflow-x-auto rounded-panel border border-border-divider bg-surface shadow-panel"
              >
                <table className="w-full min-w-[40rem] [&_tr>*:first-child]:ps-4 [&_tr>*:last-child]:pe-4">
                  <thead className="text-label text-text-muted">
                    <tr className="border-b border-border-divider bg-surface-subtle">
                      <th scope="col" className="py-2 pe-3 text-start font-medium">
                        {t('orders.col.number')}
                      </th>
                      {visible.map((column) => (
                        <th
                          key={column}
                          scope="col"
                          className={`py-2 pe-3 font-medium ${column === 'total' || column === 'cod' || column === 'items' ? 'text-end' : 'text-start'}`}
                        >
                          {t(COLUMN_LABEL[column], { zone: zoneLabel(timezone) })}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((order) => (
                      <tr
                        key={order.id}
                        className="h-11 border-b border-border-divider transition-colors duration-150 last:border-0 hover:bg-surface-subtle"
                      >
                        <th scope="row" className="pe-3 text-start font-medium">
                          <Link
                            to={order.id}
                            className="text-action underline-offset-2 hover:underline"
                          >
                            #{order.orderNumber}
                          </Link>
                          <OpenIssueMark show={order.hasOpenException} />
                          {order.externalId ? (
                            <span className="block font-mono text-helper font-normal text-text-muted">
                              <bdi>{order.externalId}</bdi>
                            </span>
                          ) : null}
                        </th>
                        {visible.map((column) => (
                          <Cell key={column} column={column} order={order} timezone={timezone} />
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {list.hasNextPage ? (
            <div className="mt-3 flex justify-center">
              <Button
                variant="secondary"
                pending={list.isFetchingNextPage}
                pendingLabel={t('app.loading')}
                onClick={() => void list.fetchNextPage()}
              >
                {t('common.loadMore')}
              </Button>
            </div>
          ) : null}
        </Panel>
      )}
    </>
  );
}

function Cell({
  column,
  order,
  timezone,
}: {
  column: Column;
  order: OrderListItem;
  timezone: string;
}) {
  switch (column) {
    case 'placedAt':
      return <td className="whitespace-nowrap pe-3">{formatDateTime(order.placedAt, timezone)}</td>;
    case 'customer':
      return (
        <td className="pe-3">
          <bdi>{order.customerName}</bdi>
        </td>
      );
    case 'phone':
      return (
        <td className="whitespace-nowrap pe-3 font-mono text-[0.8125rem]">
          <bdi>{order.phoneMasked ?? '—'}</bdi>
        </td>
      );
    case 'status':
      return (
        <td className="pe-3">
          <StatusBadge meaning={STATUS_MEANING[order.status]} label={t(statusKey(order.status))} />
        </td>
      );
    case 'payment':
      return <td className="pe-3">{t(`payment.${order.paymentMethod}` as MessageKey)}</td>;
    case 'items':
      return <td className="pe-3 text-end tabular-nums">{order.itemsCount}</td>;
    case 'total':
      return (
        <td className="whitespace-nowrap pe-3 text-end tabular-nums">
          {formatMoney(order.orderTotalMinor)}
        </td>
      );
    case 'cod':
      return (
        <td className="whitespace-nowrap pe-3 text-end tabular-nums">
          {formatMoney(order.codAmountDueMinor)}
        </td>
      );
    case 'source':
      return <td className="pe-3">{t(`source.${order.source}` as MessageKey)}</td>;
  }
}

/** Icon plus text, never colour alone (DESIGN_SYSTEM §2.2). */
function OpenIssueMark({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span className="ms-2 inline-flex items-center gap-1 text-helper font-normal text-warning">
      <AlertTriangle aria-hidden="true" className="size-3.5 text-warning-icon" />
      {t('orders.openIssue')}
    </span>
  );
}

/** Mobile row detail pattern (CLAUDE.md §9): the essentials, the whole card links to the order. */
function OrderCard({ order, timezone }: { order: OrderListItem; timezone: string }) {
  return (
    <li className="relative rounded-panel border border-border-divider p-3 focus-within:outline-2 focus-within:outline-focus">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link to={order.id} className="font-semibold text-action after:absolute after:inset-0">
            #{order.orderNumber}
            <span className="sr-only">, {order.customerName}</span>
          </Link>
          <OpenIssueMark show={order.hasOpenException} />
          <p className="truncate text-text">
            <bdi>{order.customerName}</bdi>
          </p>
        </div>
        <StatusBadge meaning={STATUS_MEANING[order.status]} label={t(statusKey(order.status))} />
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-label">
        <dt className="text-text-muted">{t('orders.col.total')}</dt>
        <dd className="text-end tabular-nums">{formatMoney(order.orderTotalMinor)}</dd>
        <dt className="text-text-muted">{t('orders.col.cod')}</dt>
        <dd className="text-end tabular-nums">{formatMoney(order.codAmountDueMinor)}</dd>
        <dt className="text-text-muted">
          {t('orders.col.placedAt', { zone: zoneLabel(timezone) })}
        </dt>
        <dd className="text-end">{formatDateTime(order.placedAt, timezone)}</dd>
        <dt className="text-text-muted">{t('orders.col.items')}</dt>
        <dd className="text-end">{itemsLabel(order.itemsCount)}</dd>
      </dl>
    </li>
  );
}
