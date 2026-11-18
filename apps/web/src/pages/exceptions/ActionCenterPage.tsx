import '../../i18n/operations';
import * as Dialog from '@radix-ui/react-dialog';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Keyboard, Plus, RefreshCw, X } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  BULK_MAX_ITEMS,
  EXCEPTION_CATEGORIES,
  EXCEPTION_SEVERITIES,
  EXCEPTION_TYPES,
  OTHER_NOTE_MIN,
  SNOOZE_MAX_DAYS,
  USER_RESOLUTION_CODES,
  canReach,
  categoriesVisibleTo,
  type BulkExceptionResponse,
  type ExceptionCounts,
  type ExceptionListItem,
  type ExceptionView,
  type ResolutionCode,
} from '@orderbridge/contracts';
import { ApiError, api } from '../../api/client';
import { useIdempotencyKey } from '../../api/idempotency';
import { FormDialog } from '../../components/ConfirmDialog';
import { ExportCsv, mayExportLists } from '../../components/ExportCsv';
import { ErrorState } from '../../components/states';
import {
  Button,
  EmptyState,
  ErrorSummary,
  Notice,
  PageHeader,
  SelectField,
  SkeletonRows,
  StatusBadge,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { formatDateTime, formatRelative, t, zoneLabel, type MessageKey } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import { zonedLocalToIso } from '../orders/zoned';
import { useCarrierAccounts } from '../shipments/api';
import {
  ACTION_CENTER_TABS,
  EMPTY_EXCEPTION_FILTERS,
  SEVERITY_MEANING,
  categoryLabel,
  commandErrorMessage,
  exceptionQueryString,
  priorityOf,
  severityLabel,
  typeLabel,
  useException,
  useExceptionList,
  type ExceptionFilters,
} from './api';
import { CreateExceptionDialog, ExceptionDetailView } from './ExceptionDetail';
import { ShiftBriefing } from './ShiftBriefing';

const WIDE = '(min-width: 1024px)';

/** ≥ 1024 px shows the detail as a drawer over the list; below, as its own page (SCR-05). */
function useWide(): boolean {
  const [wide, setWide] = useState(() =>
    typeof window.matchMedia === 'function' ? window.matchMedia(WIDE).matches : true,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(WIDE);
    const onChange = () => setWide(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return wide;
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName));

export function ActionCenterPage() {
  const { exceptionId } = useParams();
  const { id: workspaceId, role, timezone } = useWorkspace();
  const wide = useWide();
  useTitle(t('exc.title'));

  // Below 1024 px an open issue replaces the list (full page, deep-linkable).
  if (exceptionId && !wide) {
    return (
      <FullPageDetail workspaceId={workspaceId} exceptionId={exceptionId} timezone={timezone} />
    );
  }
  return (
    <ActionCenterList
      workspaceId={workspaceId}
      role={role}
      timezone={timezone}
      openId={exceptionId ?? null}
    />
  );
}

function FullPageDetail({
  workspaceId,
  exceptionId,
  timezone,
}: {
  workspaceId: string;
  exceptionId: string;
  timezone: string;
}) {
  const [search] = useSearchParams();
  // The detail focuses its own title once loaded (ExceptionDetail, F-17).
  const headingId = useId();
  return (
    <>
      <Link
        to={{ pathname: `/w/${workspaceId}/action-center`, search: search.toString() }}
        className="mb-3 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-action underline-offset-2 hover:underline"
      >
        <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        {t('exc.detail.back')}
      </Link>
      <ExceptionDetailView
        workspaceId={workspaceId}
        exceptionId={exceptionId}
        timezone={timezone}
        headingId={headingId}
        asPage
      />
    </>
  );
}

function ActionCenterList({
  workspaceId,
  role,
  timezone,
  openId,
}: {
  workspaceId: string;
  role: Parameters<typeof canReach>[0];
  timezone: string;
  openId: string | null;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useSearchParams();
  const viewParam = search.get('view');
  const view: ExceptionView = (ACTION_CENTER_TABS as readonly string[]).includes(viewParam ?? '')
    ? (viewParam as ExceptionView)
    : 'all';
  const [filters, setFilters] = useState<ExceptionFilters>(EMPTY_EXCEPTION_FILTERS);
  const list = useExceptionList(workspaceId, view, filters);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const first = list.data?.pages[0];
  const counts: ExceptionCounts | undefined = first?.counts;
  const carriers = useCarrierAccounts(workspaceId);

  const canBulk = canReach(role, 'exception.bulk');
  const canCreate = canReach(role, 'exception.create');
  const visibleCategories = categoriesVisibleTo(role);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focusIndex, setFocusIndex] = useState(0);
  const [announce, setAnnounce] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);
  const filtersRef = useRef<HTMLDivElement>(null);
  const lastOpenedRow = useRef<string | null>(null);
  const headingId = useId();

  // Selection never outlives the view or filters it was made in (state adjusted during render,
  // https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes).
  const scopeKey = `${view}|${JSON.stringify(filters)}`;
  const [scope, setScope] = useState(scopeKey);
  if (scope !== scopeKey) {
    setScope(scopeKey);
    setSelected(new Set());
    setFocusIndex(0);
  }

  const open = useCallback(
    (row: ExceptionListItem) => {
      lastOpenedRow.current = row.id;
      navigate({
        pathname: `/w/${workspaceId}/action-center/${row.id}`,
        search: search.toString(),
      });
    },
    [navigate, search, workspaceId],
  );
  const closeDrawer = () =>
    navigate({ pathname: `/w/${workspaceId}/action-center`, search: search.toString() });

  const toggle = useCallback((id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else if (next.size < BULK_MAX_ITEMS) next.add(id);
      else setAnnounce(t('exc.bulk.limit', { max: BULK_MAX_ITEMS }));
      return next;
    });
  }, []);

  const claim = useMutation({
    mutationFn: (row: ExceptionListItem) =>
      api('POST', `/workspaces/${workspaceId}/exceptions/${row.id}/assign`, {
        body: { assigneeUserId: null, expectedVersion: row.version },
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: (_res, row) => {
      setAnnounce(t('exc.claimed', { number: row.exceptionNumber }));
      void queryClient.invalidateQueries({ queryKey: ['exceptions', workspaceId] });
      void queryClient.invalidateQueries({ queryKey: ['exception', workspaceId, row.id] });
    },
    onError: async (error, row) => {
      setAnnounce(commandErrorMessage(error));
      await queryClient.invalidateQueries({ queryKey: ['exceptions', workspaceId] });
      // Name who claimed it first, from the reloaded list (US-024).
      const fresh = queryClient
        .getQueriesData<{ pages?: { data?: ExceptionListItem[] }[] }>({
          queryKey: ['exceptions', workspaceId],
        })
        .flatMap(([, cached]) => cached?.pages?.flatMap((page) => page.data ?? []) ?? [])
        .find((item) => item.id === row.id);
      if (fresh?.assignee) setAnnounce(commandErrorMessage(error, fresh.assignee.displayName));
    },
  });

  // Keyboard map (SCR-05): j/k move, Enter open, x select, a claim, / filters, ? help.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (isTyping(event.target) || openId || helpOpen || createOpen) return;
      if (document.querySelector('[role="dialog"]')) return;
      const row = rows[focusIndex];
      const move = (to: number) => {
        const index = Math.max(0, Math.min(rows.length - 1, to));
        setFocusIndex(index);
        rowRefs.current[index]?.focus();
      };
      switch (event.key) {
        case 'j':
          event.preventDefault();
          move(focusIndex + 1);
          break;
        case 'k':
          event.preventDefault();
          move(focusIndex - 1);
          break;
        case 'Enter':
          if (row && rowRefs.current[focusIndex] === document.activeElement) {
            event.preventDefault();
            open(row);
          }
          break;
        case 'x':
          if (row && canBulk) {
            event.preventDefault();
            toggle(row.id);
          }
          break;
        case 'a':
          if (row && !claim.isPending) {
            event.preventDefault();
            claim.mutate(row);
          }
          break;
        case '/':
          event.preventDefault();
          filtersRef.current?.querySelector('select')?.focus();
          break;
        case '?':
          event.preventDefault();
          setHelpOpen(true);
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rows, focusIndex, openId, helpOpen, createOpen, canBulk, claim, open, toggle]);

  const setView = (next: ActionCenterTabValue) => {
    const params = new URLSearchParams(search);
    params.set('view', next);
    setSearch(params);
  };
  const filtered = Object.values(filters).some(Boolean);
  const narrow =
    typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches;

  return (
    <>
      <PageHeader
        eyebrow={t('ov.eyebrow')}
        title={t('exc.title')}
        description={t('exc.intro', { zone: zoneLabel(timezone) })}
        actions={
          <>
            {mayExportLists(role) ? (
              <ExportCsv
                path={`/workspaces/${workspaceId}/exceptions/export`}
                query={exceptionQueryString(view, filters)}
                fallbackName="exceptions.csv"
              />
            ) : null}
            <Button variant="secondary" onClick={() => setHelpOpen(true)}>
              <Keyboard aria-hidden="true" className="size-4" />
              {t('exc.keys.button')}
            </Button>
            {canCreate ? (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus aria-hidden="true" className="size-4" />
                {t('exc.new')}
              </Button>
            ) : null}
          </>
        }
      />

      <ShiftBriefing workspaceId={workspaceId} onView={setView} />

      <div
        role="tablist"
        aria-label={t('exc.tabsLabel')}
        className="mb-4 flex flex-wrap gap-1 border-b border-border-divider"
      >
        {ACTION_CENTER_TABS.map((tab) => {
          const active = tab === view;
          const label = t(`exc.tab.${tab}` as MessageKey);
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setView(tab)}
              className={`-mb-px min-h-11 rounded-t-control border-b-2 px-3 text-sm font-medium transition-colors duration-150 ${active ? 'border-action bg-action-bg text-action-strong' : 'border-transparent text-text-muted hover:bg-surface-subtle hover:text-text'}`}
            >
              {counts ? t('exc.tabCount', { label, count: counts[tab] }) : label}
            </button>
          );
        })}
      </div>

      <div
        ref={filtersRef}
        role="group"
        aria-label={t('exc.filters')}
        className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
      >
        <SelectField
          label={t('exc.filter.type')}
          value={filters.type}
          onChange={(e) => setFilters({ ...filters, type: e.target.value })}
          options={[
            { value: '', label: t('exc.filter.any') },
            ...EXCEPTION_TYPES.map((type) => ({ value: type, label: typeLabel(type) })),
          ]}
        />
        <SelectField
          label={t('exc.filter.severity')}
          value={filters.severity}
          onChange={(e) => setFilters({ ...filters, severity: e.target.value })}
          options={[
            { value: '', label: t('exc.filter.any') },
            ...EXCEPTION_SEVERITIES.map((s) => ({ value: s, label: severityLabel(s) })),
          ]}
        />
        {visibleCategories.length > 1 ? (
          <SelectField
            label={t('exc.filter.category')}
            value={filters.category}
            onChange={(e) => setFilters({ ...filters, category: e.target.value })}
            options={[
              { value: '', label: t('exc.filter.any') },
              ...EXCEPTION_CATEGORIES.map((c) => ({ value: c, label: categoryLabel(c) })),
            ]}
          />
        ) : null}
        <SelectField
          label={t('exc.filter.carrier')}
          value={filters.carrierAccountId}
          onChange={(e) => setFilters({ ...filters, carrierAccountId: e.target.value })}
          options={[
            { value: '', label: t('exc.filter.any') },
            ...(carriers.data?.data ?? []).map((c) => ({ value: c.id, label: c.displayName })),
          ]}
        />
        {filtered ? (
          <div className="flex items-end">
            <Button variant="ghost" onClick={() => setFilters(EMPTY_EXCEPTION_FILTERS)}>
              {t('exc.filter.clear')}
            </Button>
          </div>
        ) : null}
      </div>

      <p role="status" aria-live="polite" className="sr-only">
        {announce}
      </p>

      {list.isPending ? (
        <SkeletonRows rows={8} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState>
          {filtered ? t('exc.empty.filtered') : t(`exc.empty.${view}` as MessageKey)}
        </EmptyState>
      ) : (
        <>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-helper text-text-muted">
            <span>{t('exc.shown', { count: rows.length })}</span>
            <span className="flex items-center gap-2">
              {first ? (
                <span>{t('exc.asOf', { time: formatDateTime(first.asOf, timezone) })}</span>
              ) : null}
              <Button
                variant="ghost"
                pending={list.isRefetching}
                pendingLabel={t('app.loading')}
                onClick={() => void list.refetch()}
              >
                <RefreshCw aria-hidden="true" className="size-4" />
                {t('exc.refresh')}
              </Button>
            </span>
          </div>
          {narrow ? (
            <CardList rows={rows} timezone={timezone} onOpen={open} />
          ) : (
            <ExceptionTable
              rows={rows}
              timezone={timezone}
              canBulk={canBulk}
              selected={selected}
              toggle={toggle}
              setAll={(ids) => setSelected(new Set(ids.slice(0, BULK_MAX_ITEMS)))}
              focusIndex={focusIndex}
              setFocusIndex={setFocusIndex}
              rowRefs={rowRefs}
              openId={openId}
              onOpen={open}
            />
          )}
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
                pendingLabel={t('exc.loadingMore')}
                onClick={() => void list.fetchNextPage()}
              >
                {t('exc.loadMore')}
              </Button>
            </div>
          ) : null}
        </>
      )}

      {canBulk && selected.size > 0 ? (
        <BulkBar
          workspaceId={workspaceId}
          timezone={timezone}
          rows={rows.filter((r) => selected.has(r.id))}
          onClear={() => setSelected(new Set())}
          onDone={(summary) => {
            setAnnounce(summary);
            setSelected(new Set());
            void queryClient.invalidateQueries({ queryKey: ['exceptions', workspaceId] });
          }}
        />
      ) : null}

      <Dialog.Root
        open={openId !== null}
        onOpenChange={(next) => {
          if (!next) closeDrawer();
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-text/30" />
          <Dialog.Content
            aria-describedby={undefined}
            onOpenAutoFocus={(event) => {
              // Focus the issue title if it is already loaded; otherwise keep focus on the drawer
              // itself, inside the trap, until the detail focuses its title (F-17).
              event.preventDefault();
              const title = document.getElementById(headingId);
              if (title) title.focus();
              else (event.currentTarget as HTMLElement | null)?.focus();
            }}
            onCloseAutoFocus={(event) => {
              // Esc or close returns focus to the row that opened the issue (SCR-05).
              const index = rows.findIndex((r) => r.id === (lastOpenedRow.current ?? openId));
              const target = index >= 0 ? rowRefs.current[index] : null;
              if (target) {
                event.preventDefault();
                setFocusIndex(index);
                target.focus();
              }
            }}
            className="fixed inset-y-0 end-0 z-50 flex w-full max-w-xl flex-col overflow-y-auto bg-surface p-5 shadow-xl focus:outline-none"
          >
            {openId ? (
              <DrawerTitle
                workspaceId={workspaceId}
                exceptionId={openId}
                fallbackNumber={rows.find((r) => r.id === openId)?.exceptionNumber}
              />
            ) : (
              <Dialog.Title className="sr-only">
                {t('exc.detail.label', { number: '' })}
              </Dialog.Title>
            )}
            <div className="mb-2 flex justify-end">
              <Dialog.Close asChild>
                <Button variant="ghost" aria-label={t('exc.detail.close')}>
                  <X aria-hidden="true" className="size-4" />
                </Button>
              </Dialog.Close>
            </div>
            {openId ? (
              <ExceptionDetailView
                workspaceId={workspaceId}
                exceptionId={openId}
                timezone={timezone}
                headingId={headingId}
              />
            ) : null}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
      {createOpen ? (
        <CreateExceptionDialog
          open
          onClose={() => setCreateOpen(false)}
          workspaceId={workspaceId}
          defaults={{ category: visibleCategories.length === 1 ? visibleCategories[0] : '' }}
          categories={visibleCategories}
        />
      ) : null}
    </>
  );
}

type ActionCenterTabValue = (typeof ACTION_CENTER_TABS)[number];

/** Leading-edge accent per priority (decorative; the badge carries the meaning in text). */
const ACCENT: Partial<Record<string, string>> = {
  critical: 'border-s-bar-danger',
  attention: 'border-s-bar-warning',
};

/* ---------- Table (≥ 768 px) ---------- */

function ExceptionTable({
  rows,
  timezone,
  canBulk,
  selected,
  toggle,
  setAll,
  focusIndex,
  setFocusIndex,
  rowRefs,
  openId,
  onOpen,
}: {
  rows: ExceptionListItem[];
  timezone: string;
  canBulk: boolean;
  selected: Set<string>;
  toggle: (id: string) => void;
  setAll: (ids: string[]) => void;
  focusIndex: number;
  setFocusIndex: (index: number) => void;
  rowRefs: React.RefObject<(HTMLTableRowElement | null)[]>;
  openId: string | null;
  onOpen: (row: ExceptionListItem) => void;
}) {
  const allSelected =
    rows.length > 0 && rows.slice(0, BULK_MAX_ITEMS).every((r) => selected.has(r.id));
  return (
    <div
      role="region"
      aria-label={t('exc.tableLabel')}
      tabIndex={-1}
      className="relative overflow-x-auto rounded-panel border border-border-divider bg-surface shadow-panel"
    >
      <table className="w-full min-w-[60rem] [&_td:first-child]:ps-3 [&_th:first-child]:ps-3 [&_tr>*:last-child]:pe-4">
        <caption className="sr-only">{t('exc.tableLabel')}</caption>
        <thead className="text-label text-text-muted">
          <tr className="border-b border-border-divider bg-surface-subtle">
            {canBulk ? (
              <th scope="col" className="w-10 py-2 pe-2 text-start font-medium">
                <input
                  type="checkbox"
                  aria-label={t('exc.selectShown')}
                  className="size-5"
                  checked={allSelected}
                  onChange={(e) => setAll(e.target.checked ? rows.map((r) => r.id) : [])}
                />
              </th>
            ) : null}
            <th scope="col" className="py-2 pe-3 text-start font-medium">
              {t('exc.col.priority')}
            </th>
            <th scope="col" className="py-2 pe-3 text-start font-medium">
              {t('exc.col.severity')}
            </th>
            <th scope="col" className="py-2 pe-3 text-start font-medium">
              {t('exc.col.issue')}
            </th>
            <th scope="col" className="py-2 pe-3 text-start font-medium">
              {t('exc.col.linked')}
            </th>
            <th scope="col" className="py-2 pe-3 text-start font-medium">
              {t('exc.col.assignee')}
            </th>
            <th scope="col" className="py-2 pe-3 text-start font-medium">
              {t('exc.col.due', { zone: zoneLabel(timezone) })}
            </th>
            <th scope="col" className="py-2 pe-3 text-start font-medium">
              {t('exc.col.age')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const priority = priorityOf(row);
            const active = index === focusIndex;
            return (
              <tr
                key={row.id}
                ref={(el) => {
                  rowRefs.current[index] = el;
                }}
                tabIndex={active ? 0 : -1}
                aria-selected={canBulk ? selected.has(row.id) : undefined}
                aria-current={openId === row.id ? 'true' : undefined}
                onFocus={() => setFocusIndex(index)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.target === e.currentTarget) {
                    e.preventDefault();
                    onOpen(row);
                  }
                }}
                className={`h-12 border-b border-border-divider transition-colors duration-150 last:border-0 hover:bg-surface-subtle focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus ${openId === row.id ? 'bg-action-bg' : ''}`}
              >
                {canBulk ? (
                  <td
                    className={`border-s-[3px] pe-2 ${ACCENT[priority.meaning] ?? 'border-s-transparent'}`}
                  >
                    <input
                      type="checkbox"
                      className="size-5"
                      aria-label={t('exc.select', { number: row.exceptionNumber })}
                      checked={selected.has(row.id)}
                      onChange={() => toggle(row.id)}
                    />
                  </td>
                ) : null}
                <td
                  className={`pe-3 ${canBulk ? '' : `border-s-[3px] ${ACCENT[priority.meaning] ?? 'border-s-transparent'}`}`}
                >
                  <StatusBadge meaning={priority.meaning} label={priority.label} />
                </td>
                <td className="pe-3">
                  <StatusBadge
                    meaning={SEVERITY_MEANING[row.severity]}
                    label={severityLabel(row.severity)}
                  />
                </td>
                <th scope="row" className="max-w-[22rem] pe-3 text-start font-normal">
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => onOpen(row)}
                    className="text-start font-medium text-action underline-offset-2 hover:underline"
                  >
                    <span className="font-mono text-label">
                      {t('exc.number', { number: row.exceptionNumber })}
                    </span>{' '}
                    {typeLabel(row.type)}
                  </button>
                  <span className="block truncate text-helper text-text-muted">
                    <bdi>{row.title}</bdi>
                  </span>
                </th>
                <td className="pe-3">
                  {row.order ? (
                    <span className="whitespace-nowrap">
                      {t('exc.orderRef', { number: row.order.orderNumber })}
                    </span>
                  ) : null}
                  {row.shipment ? (
                    <span className="block whitespace-nowrap text-helper text-text-muted">
                      <bdi className="font-mono">{row.shipment.trackingNumber}</bdi> ·{' '}
                      <bdi>{row.shipment.carrierDisplayName}</bdi>
                    </span>
                  ) : null}
                </td>
                <td className="pe-3">
                  {row.assignee ? (
                    <bdi>{row.assignee.displayName}</bdi>
                  ) : (
                    <span className="text-text-muted">{t('exc.unassigned')}</span>
                  )}
                </td>
                <td className="whitespace-nowrap pe-3">
                  <time dateTime={row.slaDueAt} title={formatDateTime(row.slaDueAt, timezone)}>
                    {formatRelative(row.slaDueAt)}
                  </time>
                  <span className="sr-only"> ({formatDateTime(row.slaDueAt, timezone)})</span>
                </td>
                <td className="whitespace-nowrap pe-3 text-text-muted">
                  <time dateTime={row.createdAt} title={formatDateTime(row.createdAt, timezone)}>
                    {formatRelative(row.createdAt)}
                  </time>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- Cards (< 768 px): no swipe actions; actions live in the detail page ---------- */

function CardList({
  rows,
  timezone,
  onOpen,
}: {
  rows: ExceptionListItem[];
  timezone: string;
  onOpen: (row: ExceptionListItem) => void;
}) {
  return (
    <ul aria-label={t('exc.tableLabel')} className="flex flex-col gap-3">
      {rows.map((row) => {
        const priority = priorityOf(row);
        return (
          <li key={row.id} className="rounded-panel border border-border-divider p-3">
            <button
              type="button"
              onClick={() => onOpen(row)}
              className="min-h-11 w-full text-start"
            >
              <span className="flex flex-wrap gap-2">
                <StatusBadge meaning={priority.meaning} label={priority.label} />
                <StatusBadge
                  meaning={SEVERITY_MEANING[row.severity]}
                  label={severityLabel(row.severity)}
                />
              </span>
              <span className="mt-1 block font-medium text-action">
                <span className="font-mono text-label">
                  {t('exc.number', { number: row.exceptionNumber })}
                </span>{' '}
                {typeLabel(row.type)}
              </span>
              <span className="block text-text-muted">
                <bdi>{row.title}</bdi>
              </span>
              <span className="mt-1 block text-helper text-text-muted">
                {row.order ? t('exc.orderRef', { number: row.order.orderNumber }) : null}
                {row.shipment ? (
                  <>
                    {row.order ? ' · ' : ''}
                    <bdi className="font-mono">{row.shipment.trackingNumber}</bdi>
                  </>
                ) : null}
                {' · '}
                {row.assignee ? <bdi>{row.assignee.displayName}</bdi> : t('exc.unassigned')}
                {' · '}
                {t('exc.col.due', { zone: zoneLabel(timezone) })}: {formatRelative(row.slaDueAt)}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/* ---------- Bulk bar and per-item results (FR-028) ---------- */

type BulkAction = 'assign' | 'start' | 'unassign' | 'snooze' | 'unsnooze' | 'resolve' | 'close';

function BulkBar({
  workspaceId,
  timezone,
  rows,
  onClear,
  onDone,
}: {
  workspaceId: string;
  timezone: string;
  rows: ExceptionListItem[];
  onClear: () => void;
  onDone: (summary: string) => void;
}) {
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');
  const [untilError, setUntilError] = useState<string | undefined>();
  const [resolveOpen, setResolveOpen] = useState(false);
  const [code, setCode] = useState<ResolutionCode | ''>('');
  const [note, setNote] = useState('');
  const [resolveErrors, setResolveErrors] = useState<{ code?: string; note?: string }>({});
  // A write-off is only for COD issues; every other rule (e.g. "not a real problem" before work
  // starts) is checked per item by the server and shows up in the per-item results.
  const codes = (USER_RESOLUTION_CODES as readonly ResolutionCode[]).filter(
    (c) => c !== 'WRITE_OFF_APPROVED' || rows.every((r) => r.category === 'COD'),
  );
  const [result, setResult] = useState<{
    response: BulkExceptionResponse['data'];
    rows: ExceptionListItem[];
  } | null>(null);
  const idempotency = useIdempotencyKey();
  const bulk = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<BulkExceptionResponse>('POST', `/workspaces/${workspaceId}/exceptions/bulk`, {
        body,
        idempotencyKey: idempotency.keyFor(body),
      }),
    onSuccess: (res) => {
      idempotency.reset();
      setSnoozeOpen(false);
      setResolveOpen(false);
      setResult({ response: res.data, rows });
    },
  });
  const send = (action: BulkAction, extra: Record<string, unknown> = {}) =>
    bulk.mutate({
      action,
      items: rows.map((r) => ({ id: r.id, expectedVersion: r.version })),
      ...extra,
    });
  const submitSnooze = (event: FormEvent) => {
    event.preventDefault();
    const iso = until ? zonedLocalToIso(until, timezone) : null;
    if (!iso || new Date(iso).getTime() <= Date.now()) {
      setUntilError(until ? t('exc.form.future') : t('exc.form.required'));
      return;
    }
    setUntilError(undefined);
    send('snooze', { until: iso, ...(reason.trim() ? { reason: reason.trim() } : {}) });
  };
  const submitResolve = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = note.trim();
    const errors: { code?: string; note?: string } = {};
    if (!code) errors.code = t('exc.form.required');
    if (!trimmed) errors.note = t('exc.form.required');
    else if (code === 'OTHER' && trimmed.length < OTHER_NOTE_MIN)
      errors.note = t('exc.form.otherTooShort', { min: OTHER_NOTE_MIN });
    setResolveErrors(errors);
    if (errors.code || errors.note) return;
    send('resolve', { resolutionCode: code, note: trimmed });
  };
  const dialogOpen = snoozeOpen || resolveOpen;

  return (
    <div
      role="region"
      aria-label={t('exc.bulk.label')}
      className="sticky bottom-0 z-30 mt-4 flex flex-wrap items-center gap-2 rounded-panel border border-border-divider bg-surface p-3 shadow-lg"
    >
      <span className="me-2 font-medium">{t('exc.bulk.selected', { count: rows.length })}</span>
      <Button disabled={bulk.isPending} onClick={() => send('assign', { assigneeUserId: null })}>
        {t('exc.bulk.claim')}
      </Button>
      <Button variant="secondary" disabled={bulk.isPending} onClick={() => send('start')}>
        {t('exc.bulk.start')}
      </Button>
      <Button variant="secondary" disabled={bulk.isPending} onClick={() => send('unassign')}>
        {t('exc.bulk.unassign')}
      </Button>
      <Button variant="secondary" disabled={bulk.isPending} onClick={() => setSnoozeOpen(true)}>
        {t('exc.bulk.snooze')}
      </Button>
      <Button variant="secondary" disabled={bulk.isPending} onClick={() => send('unsnooze')}>
        {t('exc.bulk.unsnooze')}
      </Button>
      <Button variant="secondary" disabled={bulk.isPending} onClick={() => setResolveOpen(true)}>
        {t('exc.bulk.resolve')}
      </Button>
      <Button variant="secondary" disabled={bulk.isPending} onClick={() => send('close')}>
        {t('exc.bulk.closeIssues')}
      </Button>
      <Button variant="ghost" disabled={bulk.isPending} onClick={onClear}>
        {t('exc.bulk.clear')}
      </Button>
      {bulk.isError && !dialogOpen ? (
        <div className="w-full">
          <Notice tone="danger" live="assertive">
            {commandErrorMessage(bulk.error)}
          </Notice>
        </div>
      ) : null}

      <FormDialog
        open={snoozeOpen}
        onOpenChange={(next) => {
          if (!next && !bulk.isPending) setSnoozeOpen(false);
        }}
        title={t('exc.bulk.snoozeTitle', { count: rows.length })}
      >
        <form onSubmit={submitSnooze} noValidate className="flex flex-col gap-3">
          {bulk.isError ? (
            <ErrorSummary
              messages={[commandErrorMessage(bulk.error)]}
              requestId={bulk.error instanceof ApiError ? bulk.error.requestId : undefined}
            />
          ) : null}
          <TextField
            type="datetime-local"
            label={t('exc.form.until', { zone: zoneLabel(timezone) })}
            help={t('exc.form.untilHelp', { days: SNOOZE_MAX_DAYS })}
            error={untilError}
            value={until}
            onChange={(e) => setUntil(e.target.value)}
          />
          <TextAreaField
            label={t('exc.form.reason')}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="secondary"
              disabled={bulk.isPending}
              onClick={() => setSnoozeOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit" pending={bulk.isPending} pendingLabel={t('common.saving')}>
              {t('exc.form.save')}
            </Button>
          </div>
        </form>
      </FormDialog>

      <FormDialog
        open={resolveOpen}
        onOpenChange={(next) => {
          if (!next && !bulk.isPending) setResolveOpen(false);
        }}
        title={t('exc.bulk.resolveTitle', { count: rows.length })}
      >
        <form onSubmit={submitResolve} noValidate className="flex flex-col gap-3">
          {bulk.isError ? (
            <ErrorSummary
              messages={[commandErrorMessage(bulk.error)]}
              requestId={bulk.error instanceof ApiError ? bulk.error.requestId : undefined}
            />
          ) : null}
          <SelectField
            label={t('exc.form.code')}
            help={t('exc.form.codeHelp', { min: OTHER_NOTE_MIN })}
            error={resolveErrors.code}
            value={code}
            onChange={(e) => setCode(e.target.value as ResolutionCode | '')}
            options={[
              { value: '', label: t('exc.form.chooseCode') },
              ...codes.map((c) => ({ value: c, label: t(`exc.resolution.${c}` as MessageKey) })),
            ]}
          />
          <TextAreaField
            label={t('exc.form.note')}
            help={t('exc.bulk.resolveNoteHelp')}
            error={resolveErrors.note}
            maxLength={4000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="secondary"
              disabled={bulk.isPending}
              onClick={() => setResolveOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit" pending={bulk.isPending} pendingLabel={t('common.saving')}>
              {t('exc.form.save')}
            </Button>
          </div>
        </form>
      </FormDialog>

      <FormDialog
        open={result !== null}
        onOpenChange={(next) => {
          if (!next && result) {
            onDone(
              t('exc.bulk.result', {
                ok: result.response.succeeded,
                failed: result.response.failed,
              }),
            );
            setResult(null);
          }
        }}
        title={t('exc.bulk.resultTitle')}
      >
        {result ? (
          <div className="flex flex-col gap-3">
            <p role="status">
              {t('exc.bulk.result', {
                ok: result.response.succeeded,
                failed: result.response.failed,
              })}
            </p>
            <ul className="flex max-h-[50vh] flex-col gap-1 overflow-y-auto">
              {result.response.results.map((item, index) => {
                const row = result.rows.find((r) => r.id === item.id);
                return (
                  <li key={`${item.id}-${index}`} className="flex flex-wrap gap-x-2">
                    <span className="font-mono">
                      {row ? t('exc.number', { number: row.exceptionNumber }) : item.id.slice(0, 8)}
                    </span>
                    {item.ok ? (
                      <span className="text-success">{t('exc.bulk.ok')}</span>
                    ) : (
                      <span className="text-danger">{item.detail}</span>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="flex justify-end">
              <Button
                onClick={() => {
                  onDone(
                    t('exc.bulk.result', {
                      ok: result.response.succeeded,
                      failed: result.response.failed,
                    }),
                  );
                  setResult(null);
                }}
              >
                {t('exc.bulk.close')}
              </Button>
            </div>
          </div>
        ) : null}
      </FormDialog>
    </div>
  );
}

/* ---------- Shortcut help (?) ---------- */

function ShortcutHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  const keys: [string, MessageKey][] = [
    ['j', 'exc.keys.j'],
    ['k', 'exc.keys.k'],
    ['Enter', 'exc.keys.enter'],
    ['x', 'exc.keys.x'],
    ['a', 'exc.keys.a'],
    ['/', 'exc.keys.slash'],
    ['Esc', 'exc.keys.esc'],
    ['?', 'exc.keys.help'],
  ];
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('exc.keys.title')}
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
        {keys.map(([key, label]) => (
          <div key={key} className="contents">
            <dt>
              <kbd className="rounded-control border border-border-control px-2 font-mono">
                {key}
              </kbd>
            </dt>
            <dd>{t(label)}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 flex justify-end">
        <Button onClick={onClose}>{t('exc.keys.close')}</Button>
      </div>
    </FormDialog>
  );
}

/**
 * The drawer's accessible name comes from the issue itself (shared query cache), so it keeps its
 * number after the issue leaves the current view or when a deep link opens an issue that is not
 * on the current page (F-18).
 */
function DrawerTitle({
  workspaceId,
  exceptionId,
  fallbackNumber,
}: {
  workspaceId: string;
  exceptionId: string;
  fallbackNumber: number | undefined;
}) {
  const query = useException(workspaceId, exceptionId);
  const number = query.data?.data.exceptionNumber ?? fallbackNumber;
  return (
    <Dialog.Title className="sr-only">
      {t('exc.detail.label', { number: number ?? '' })}
    </Dialog.Title>
  );
}
