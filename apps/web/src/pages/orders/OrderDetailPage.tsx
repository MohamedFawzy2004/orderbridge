import '../../i18n/operations';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Eye, Pencil } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import {
  canReach,
  type AnonymizedCustomer,
  type Order,
  type OrderStatus,
  type RevealedContact,
  type Role,
  type TimelineEntry,
} from '@orderbridge/contracts';
import { ApiError, api } from '../../api/client';
import { useIdempotencyKey } from '../../api/idempotency';
import { FormDialog } from '../../components/ConfirmDialog';
import { ErrorState } from '../../components/states';
import {
  Button,
  ErrorSummary,
  Notice,
  Panel,
  SkeletonRows,
  StatusBadge,
  Tabs,
  TextAreaField,
} from '../../components/ui';
import { formatDateTime, registerMessages, t, zoneLabel, type MessageKey } from '../../i18n';
import { enPremium } from '../../i18n/en-premium';
import { en } from '../../i18n/en';
import { useTitle, useWorkspace } from '../../layout/workspace';
import { STATUS_MEANING, statusKey, useOrder, useTimeline } from './api';
import { formatMoney } from './money';
import { typeLabel } from '../exceptions/api';
import { shipmentStatusLabel } from '../shipments/api';
import { CodSettlementPanel } from '../cod/SettlementPanel';
import { OpenIssuesPanel, ShipmentsPanel, StorefrontConflictBanner } from './OrderM3Panels';
import { OrderJourney } from './OrderJourney';
import { AnonymizeCustomer, AnonymizedNotice } from './AnonymizeCustomer';
import { OrderReturnsPanel } from '../returns/OrderReturnsPanel';
import { returnHistoryLabel } from '../returns/api';

registerMessages(enPremium);

const statusLabel = (status: OrderStatus) => t(statusKey(status));

/** Problem → sentence for status changes. The server is authoritative; this only words its answer. */
function transitionError(error: unknown, current: OrderStatus): string {
  if (!(error instanceof ApiError)) return '';
  if (error.code === 'VERSION_CONFLICT') return t('order.conflict');
  if (error.code === 'ILLEGAL_TRANSITION')
    return t('order.illegal', { status: statusLabel(current) });
  const field = error.fieldErrors[0]?.message;
  return field ?? error.detail;
}

export function OrderDetailPage() {
  const { orderId = '' } = useParams();
  const { id: workspaceId, role, timezone } = useWorkspace();
  const order = useOrder(workspaceId, orderId);
  useTitle(
    order.data ? t('order.title', { number: order.data.data.orderNumber }) : t('orders.title'),
  );

  if (order.isPending) return <SkeletonRows rows={8} />;
  if (order.isError) return <ErrorState error={order.error} onRetry={() => void order.refetch()} />;
  return (
    <OrderView order={order.data.data} workspaceId={workspaceId} role={role} timezone={timezone} />
  );
}

type OrderTab = 'overview' | 'shipments' | 'returns' | 'cod' | 'activity';
const ORDER_TABS: OrderTab[] = ['overview', 'shipments', 'returns', 'cod', 'activity'];

/**
 * Order command center (DESIGN_SYSTEM §10.5): the order's header and summary, its sections as
 * tabs (deep-linkable with `?tab=`), and a sticky rail with the actions and context that apply in
 * every section. Each state machine keeps its own lane; nothing here moves money.
 */
function OrderView({
  order,
  workspaceId,
  role,
  timezone,
}: {
  order: Order;
  workspaceId: string;
  role: Role;
  timezone: string;
}) {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['order', workspaceId, order.id] });
    void queryClient.invalidateQueries({ queryKey: ['order-timeline', workspaceId, order.id] });
    void queryClient.invalidateQueries({ queryKey: ['orders', workspaceId] });
  };
  // The COD tab exists only where the settlement panel shows (a COD order and cod.read).
  const codTab = order.paymentMethod === 'COD' && canReach(role, 'cod.read');
  const tabs = ORDER_TABS.filter((key) => key !== 'cod' || codTab);
  const requested = params.get('tab') as OrderTab | null;
  const tab: OrderTab = requested && tabs.includes(requested) ? requested : 'overview';
  const selectTab = (key: OrderTab) => {
    const next = new URLSearchParams(params);
    if (key === 'overview') next.delete('tab');
    else next.set('tab', key);
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const idBase = 'order-sections';
  const units = order.items.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <>
      <Link
        to=".."
        relative="path"
        className="mb-3 inline-flex min-h-9 items-center gap-1 text-sm font-medium text-action-text underline-offset-2 hover:underline pointer-coarse:min-h-11"
      >
        <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        {t('order.back')}
      </Link>
      <header className="mb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-[1.75rem] leading-9 font-semibold tracking-[-0.02em] text-text">
              {t('order.title', { number: order.orderNumber })}
            </h1>
            <p className="mt-2 flex flex-wrap items-center gap-2">
              <StatusBadge
                meaning={STATUS_MEANING[order.status]}
                label={statusLabel(order.status)}
              />
              <StatusBadge
                meaning="inactive"
                label={t(`payment.${order.paymentMethod}` as MessageKey)}
              />
              {order.heldFromStatus ? (
                <span className="text-helper text-text-muted">
                  {t('order.heldFrom', { status: statusLabel(order.heldFromStatus) })}
                </span>
              ) : null}
            </p>
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-helper text-text-muted">
              <span>
                {t('order.placed', {
                  date: `${formatDateTime(order.placedAt, timezone)} (${zoneLabel(timezone)})`,
                })}
              </span>
              <span>
                {t('order.sourceLine', { source: t(`source.${order.source}` as MessageKey) })}
              </span>
              {order.externalId ? (
                <span>
                  {t('order.externalId')} <bdi className="font-mono">{order.externalId}</bdi>
                </span>
              ) : null}
            </p>
          </div>
          {order.capabilities.canEdit ? (
            <Link
              to="edit"
              className="inline-flex min-h-9 items-center gap-2 rounded-control border border-border-control bg-surface px-3 text-sm font-medium hover:bg-surface-subtle pointer-coarse:min-h-11"
            >
              <Pencil aria-hidden="true" className="size-4" />
              {t('order.edit')}
            </Link>
          ) : null}
        </div>
        <div role="group" aria-label={t('px.order.summary')} className="mt-5">
          <dl className="flex flex-wrap gap-y-3 border-y border-border-divider py-3">
            <SummaryTile
              label={t('px.order.total')}
              value={formatMoney(order.amounts.orderTotalMinor)}
            />
            {order.paymentMethod === 'COD' ? (
              <SummaryTile
                label={t('px.order.codDue')}
                value={formatMoney(order.amounts.codAmountDueMinor)}
              />
            ) : (
              <SummaryTile
                label={t('order.money.prepaid')}
                value={formatMoney(order.amounts.prepaidAmountMinor)}
              />
            )}
            <SummaryTile
              label={t('order.items')}
              value={units === 1 ? t('px.order.itemsOne') : t('px.order.items', { count: units })}
            />
          </dl>
        </div>
      </header>

      <StorefrontConflictBanner order={order} workspaceId={workspaceId} />

      {/* The rail joins as a column only when the content area is wide enough (container query, in
          rem): at 200 % text the same window keeps one column instead of overflowing. */}
      <div className="@container">
        <div className="grid grid-cols-1 gap-5 @4xl:grid-cols-[minmax(0,1fr)_20rem] @6xl:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0">
            <Tabs
              idBase={idBase}
              label={t('px.order.sections')}
              value={tab}
              onChange={selectTab}
              items={tabs.map((key) => ({ key, label: t(`px.order.tab.${key}`) }))}
            />
            <div
              role="tabpanel"
              id={`${idBase}-panel-${tab}`}
              aria-labelledby={`${idBase}-tab-${tab}`}
              className="flex flex-col gap-5 pt-5 @container"
            >
              {tab === 'overview' ? (
                <>
                  <OrderJourney order={order} workspaceId={workspaceId} timezone={timezone} />
                  <div className="grid grid-cols-1 gap-5 @3xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
                    <ItemsPanel order={order} />
                    <MoneyPanel order={order} />
                  </div>
                </>
              ) : tab === 'shipments' ? (
                <ShipmentsPanel order={order} workspaceId={workspaceId} timezone={timezone} />
              ) : tab === 'returns' ? (
                <OrderReturnsPanel order={order} workspaceId={workspaceId} timezone={timezone} />
              ) : tab === 'cod' ? (
                <CodSettlementPanel order={order} />
              ) : (
                <TimelinePanel
                  order={order}
                  workspaceId={workspaceId}
                  timezone={timezone}
                  onAdded={refresh}
                />
              )}
            </div>
          </div>
          <aside
            aria-label={t('px.order.rail')}
            className="flex min-w-0 flex-col gap-5 @4xl:sticky @4xl:top-20 @4xl:self-start"
          >
            <StatusActions order={order} workspaceId={workspaceId} onChanged={refresh} />
            <OpenIssuesPanel
              order={order}
              workspaceId={workspaceId}
              role={role}
              timezone={timezone}
            />
            <CustomerPanel order={order} workspaceId={workspaceId} onChanged={refresh} />
          </aside>
        </div>
      </div>
    </>
  );
}

function SummaryTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 border-border-divider pe-6 not-last:me-6 not-last:border-e">
      <dt className="text-helper text-text-muted">{label}</dt>
      <dd className="tabular mt-0.5 text-lg font-semibold break-words text-text">{value}</dd>
    </div>
  );
}

/* ---------- Status actions ---------- */

function StatusActions({
  order,
  workspaceId,
  onChanged,
}: {
  order: Order;
  workspaceId: string;
  onChanged: () => void;
}) {
  const titleId = useId();
  const [target, setTarget] = useState<OrderStatus | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [done, setDone] = useState<string | null>(null);
  const idempotency = useIdempotencyKey();
  // The pressed button disappears once the new status loads (its move is no longer allowed), which
  // would drop keyboard focus to the page body. Hold the version we moved to and, when it arrives
  // with focus lost, put focus on this panel's heading so the next Tab reaches the new actions.
  const refocusAt = useRef<number | null>(null);
  useEffect(() => {
    if (refocusAt.current === null || order.version < refocusAt.current) return;
    refocusAt.current = null;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const heading = document.getElementById(titleId);
    heading?.setAttribute('tabindex', '-1');
    heading?.focus();
  }, [order.version, titleId]);

  const transition = useMutation({
    mutationFn: (body: { to: OrderStatus; reason?: string; expectedVersion: number }) =>
      api<{ data: Order }>('POST', `/workspaces/${workspaceId}/orders/${order.id}/transitions`, {
        body,
        idempotencyKey: idempotency.keyFor(body),
      }),
    onSuccess: (res) => {
      idempotency.reset();
      refocusAt.current = res.data.version;
      setTarget(null);
      setReason('');
      setDone(t('order.transition.done', { status: statusLabel(res.data.status) }));
      onChanged();
    },
    onError: (error) => {
      // A conflict or an illegal move means our copy is stale: show the latest version.
      if (
        error instanceof ApiError &&
        (error.status === 409 || error.code === 'ILLEGAL_TRANSITION')
      ) {
        setTarget(null);
        onChanged();
      }
    },
  });

  const start = (to: OrderStatus) => {
    setDone(null);
    transition.reset();
    // The server says which moves need a reason (O8–O13 depend on shipments it alone knows).
    if (order.reasonRequiredFor.includes(to)) {
      setReason('');
      setReasonError(undefined);
      setTarget(to);
    } else {
      transition.mutate({ to, expectedVersion: order.version });
    }
  };

  const submitReason = (event: FormEvent) => {
    event.preventDefault();
    if (!target) return;
    const trimmed = reason.trim();
    if (!trimmed) {
      setReasonError(t('order.transition.reasonRequired'));
      return;
    }
    transition.mutate({ to: target, reason: trimmed, expectedVersion: order.version });
  };

  const error = transition.isError ? transitionError(transition.error, order.status) : '';

  return (
    <Panel title={t('order.actions')} titleId={titleId}>
      {done ? (
        <div className="mb-3">
          <Notice tone="success" live="polite">
            {done}
          </Notice>
        </div>
      ) : null}
      {error && !target ? (
        <div className="mb-3">
          <Notice tone="warning" live="assertive">
            {error}
          </Notice>
        </div>
      ) : null}
      {order.allowedTransitions.length === 0 ? (
        <p className="text-text-muted">{t('order.noActions')}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {order.allowedTransitions.map((to) => (
            <Button
              key={to}
              variant={to === 'CANCELLED' ? 'danger' : to === 'CONFIRMED' ? 'primary' : 'secondary'}
              pending={transition.isPending && transition.variables?.to === to}
              pendingLabel={t('common.saving')}
              disabled={transition.isPending}
              onClick={() => start(to)}
            >
              {t('order.transition.to', { status: statusLabel(to) })}
            </Button>
          ))}
        </div>
      )}
      {order.status === 'DRAFT' && !order.amounts.totalsConsistent ? (
        <p className="mt-3 text-helper text-text-muted">{t('order.money.inconsistent')}</p>
      ) : null}

      <FormDialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open && !transition.isPending) setTarget(null);
        }}
        title={target ? t('order.transition.title', { status: statusLabel(target) }) : ''}
        description={target === 'CANCELLED' ? t('order.transition.cancelWarning') : undefined}
      >
        <form onSubmit={submitReason} noValidate className="flex flex-col gap-3">
          {error ? <ErrorSummary messages={[error]} /> : null}
          <TextAreaField
            label={t('order.transition.reason')}
            help={t('order.transition.reasonHelp')}
            error={reasonError}
            maxLength={500}
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="secondary"
              disabled={transition.isPending}
              onClick={() => setTarget(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              variant={target === 'CANCELLED' ? 'danger' : 'primary'}
              pending={transition.isPending}
              pendingLabel={t('common.saving')}
            >
              {t('order.transition.confirm')}
            </Button>
          </div>
        </form>
      </FormDialog>
    </Panel>
  );
}

/* ---------- Items and money ---------- */

function ItemsPanel({ order }: { order: Order }) {
  const titleId = useId();
  return (
    <Panel title={t('order.items')} titleId={titleId}>
      {/* M7 slice 12 (CONTROL_TOWER §6): when the panel is narrower than the table (32rem) each
          line is a card, so unit price and line total are never hidden behind a horizontal
          scroll. M8: decided by the panel's width, not the window's, because at 1024 px the
          panel sits in a two-thirds column and the table was cut off there. */}
      <div className="@container">
        <ul aria-labelledby={titleId} className="divide-y divide-border-divider @lg:hidden">
          {order.items.map((item) => (
            <li key={item.id} className="py-2">
              <p className="font-medium">
                <bdi>{item.name}</bdi>
              </p>
              {item.sku ? (
                <p className="font-mono text-[0.8125rem] text-text-muted">
                  <bdi>{item.sku}</bdi>
                </p>
              ) : null}
              <dl className="mt-1 grid grid-cols-3 gap-2 text-sm tabular-nums">
                <div>
                  <dt className="text-label text-text-muted">{t('order.col.qty')}</dt>
                  <dd>{item.quantity}</dd>
                </div>
                <div>
                  <dt className="text-label text-text-muted">{t('order.col.unit')}</dt>
                  <dd className="whitespace-nowrap">{formatMoney(item.unitPriceMinor)}</dd>
                </div>
                <div className="text-end">
                  <dt className="text-label text-text-muted">{t('order.col.lineTotal')}</dt>
                  <dd className="whitespace-nowrap font-medium">
                    {formatMoney(item.lineTotalMinor)}
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
        <div
          role="region"
          aria-label={t('order.itemsTableLabel')}
          tabIndex={0}
          className="-mx-5 hidden overflow-x-auto px-5 @lg:block"
        >
          <table className="w-full min-w-[32rem]">
            <thead className="text-label text-text-muted">
              <tr className="border-b border-border-divider">
                <th scope="col" className="py-2 pe-3 text-start font-medium">
                  {t('order.col.item')}
                </th>
                <th scope="col" className="py-2 pe-3 text-start font-medium">
                  {t('order.col.sku')}
                </th>
                <th scope="col" className="py-2 pe-3 text-end font-medium">
                  {t('order.col.qty')}
                </th>
                <th scope="col" className="py-2 pe-3 text-end font-medium">
                  {t('order.col.unit')}
                </th>
                <th scope="col" className="py-2 text-end font-medium">
                  {t('order.col.lineTotal')}
                </th>
              </tr>
            </thead>
            <tbody>
              {order.items.map((item) => (
                <tr key={item.id} className="h-10 border-b border-border-divider last:border-0">
                  <th scope="row" className="pe-3 text-start font-normal">
                    <bdi>{item.name}</bdi>
                  </th>
                  <td className="pe-3 font-mono text-[0.8125rem]">
                    <bdi>{item.sku ?? '—'}</bdi>
                  </td>
                  <td className="pe-3 text-end tabular-nums">{item.quantity}</td>
                  <td className="whitespace-nowrap pe-3 text-end tabular-nums">
                    {formatMoney(item.unitPriceMinor)}
                  </td>
                  <td className="whitespace-nowrap text-end tabular-nums">
                    {formatMoney(item.lineTotalMinor)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Panel>
  );
}

function MoneyPanel({ order }: { order: Order }) {
  const titleId = useId();
  const a = order.amounts;
  const discount = a.discountMinor === '0' ? formatMoney('0') : `−${formatMoney(a.discountMinor)}`;
  const rows: [MessageKey, string, boolean?][] = [
    ['order.money.subtotal', formatMoney(a.itemsSubtotalMinor)],
    ['order.money.shipping', formatMoney(a.shippingChargedToCustomerMinor)],
    ['order.money.discount', discount],
    ['order.money.total', formatMoney(a.orderTotalMinor), true],
    ['order.money.cod', formatMoney(a.codAmountDueMinor)],
    ['order.money.prepaid', formatMoney(a.prepaidAmountMinor)],
  ];
  return (
    <Panel title={t('order.money')} titleId={titleId}>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2">
        {rows.map(([key, value, strong]) => (
          <div key={key} className={`contents ${strong ? 'font-semibold' : ''}`}>
            <dt className={strong ? 'border-t border-border-divider pt-2' : 'text-text-muted'}>
              {t(key)}
            </dt>
            <dd
              className={`text-end tabular-nums ${strong ? 'border-t border-border-divider pt-2' : ''}`}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {!a.totalsConsistent ? (
        <div className="mt-3">
          <Notice tone="warning">{t('order.money.inconsistent')}</Notice>
        </div>
      ) : null}
      <p className="mt-3 text-helper text-text-muted">{t('order.money.note')}</p>
    </Panel>
  );
}

/* ---------- Customer (masked by default; reveal is audited and never cached) ---------- */

function CustomerPanel({
  order,
  workspaceId,
  onChanged,
}: {
  order: Order;
  workspaceId: string;
  onChanged: () => void;
}) {
  const titleId = useId();
  const c = order.customer;
  const [revealed, setRevealed] = useState<RevealedContact | null>(null);
  const [anonymized, setAnonymized] = useState<AnonymizedCustomer | null>(null);
  const reveal = useMutation({
    mutationFn: () =>
      api<{ data: RevealedContact }>(
        'POST',
        `/workspaces/${workspaceId}/customers/${c.id}/reveal?orderId=${encodeURIComponent(order.id)}`,
      ),
    onSuccess: (res) => setRevealed(res.data),
  });
  const place = [c.address?.city, c.address?.governorate].filter(Boolean).join(', ');
  const maskedAddress = !c.address
    ? t('order.noAddress')
    : c.address.hasStreetLine
      ? t('order.addressMasked', { place: place || '—' })
      : place || t('order.noAddress');

  return (
    <Panel title={t('order.customer')} titleId={titleId}>
      <dl className="flex flex-col gap-2">
        <div>
          <dt className="text-label text-text-muted">{t('order.customer')}</dt>
          <dd className="font-medium">
            <bdi>{c.displayName}</bdi>
          </dd>
        </div>
        <div>
          <dt className="text-label text-text-muted">{t('order.phone')}</dt>
          <dd className="font-mono text-[0.8125rem]">
            <bdi>
              {revealed
                ? (revealed.phone ?? t('order.noPhone'))
                : (c.phoneMasked ?? t('order.noPhone'))}
            </bdi>
          </dd>
        </div>
        <div>
          <dt className="text-label text-text-muted">{t('order.address')}</dt>
          <dd>
            {revealed ? (
              revealed.address ? (
                <bdi>
                  {[revealed.address.line1, revealed.address.city, revealed.address.governorate]
                    .filter(Boolean)
                    .join(', ')}
                </bdi>
              ) : (
                t('order.noAddress')
              )
            ) : (
              <bdi>{maskedAddress}</bdi>
            )}
            {c.address && !c.addressFromOrder ? (
              <p className="mt-1 text-helper text-text-muted">{t('order.addressFromCustomer')}</p>
            ) : null}
          </dd>
        </div>
      </dl>
      <div className="mt-3">
        {revealed ? (
          <Notice tone="info" live="polite">
            {t('order.revealNote')}
          </Notice>
        ) : order.capabilities.canRevealPii ? (
          <>
            <Button
              variant="secondary"
              pending={reveal.isPending}
              pendingLabel={t('order.revealing')}
              onClick={() => reveal.mutate()}
            >
              <Eye aria-hidden="true" className="size-4" />
              {t('order.reveal')}
            </Button>
            {reveal.isError ? (
              <div className="mt-2">
                <Notice tone="danger" live="assertive">
                  {reveal.error instanceof ApiError && reveal.error.status === 403
                    ? t('order.revealDenied')
                    : reveal.error instanceof ApiError
                      ? reveal.error.detail
                      : ''}
                </Notice>
              </div>
            ) : null}
          </>
        ) : (
          <p className="text-helper text-text-muted">{t('order.revealDenied')}</p>
        )}
      </div>
      {anonymized ? (
        <AnonymizedNotice result={anonymized} />
      ) : order.capabilities.canAnonymizeCustomer ? (
        <AnonymizeCustomer
          workspaceId={workspaceId}
          customerId={c.id}
          onDone={(result) => {
            setAnonymized(result);
            onChanged();
          }}
        />
      ) : null}
    </Panel>
  );
}

/* ---------- Timeline and notes ---------- */

function describe(entry: TimelineEntry): string {
  if (entry.kind === 'STATUS') {
    if (!entry.fromStatus && entry.toStatus)
      return t('order.timeline.created', { to: statusLabel(entry.toStatus) });
    if (entry.fromStatus && entry.toStatus) {
      return t('order.timeline.status', {
        from: statusLabel(entry.fromStatus),
        to: statusLabel(entry.toStatus),
      });
    }
  }
  if (entry.kind === 'SHIPMENT' && entry.shipmentEvent) {
    const e = entry.shipmentEvent;
    if (!e.applied) {
      return t('order.timeline.shipmentNotApplied', {
        tracking: e.trackingNumber,
        raw: e.rawStatus,
        reason: e.notAppliedReason ? t(`shp.reason.${e.notAppliedReason}` as MessageKey) : '—',
      });
    }
    return t('order.timeline.shipment', {
      tracking: e.trackingNumber,
      from: shipmentStatusLabel(e.fromStatus),
      to: shipmentStatusLabel(e.toStatus),
    });
  }
  if (entry.kind === 'EXCEPTION' && entry.exceptionAction) {
    const e = entry.exceptionAction;
    return t('order.timeline.exception', {
      number: e.exceptionNumber,
      type: typeLabel(e.exceptionType),
      action: t(`exc.history.${e.action}` as MessageKey),
    });
  }
  if (entry.kind === 'RETURN' && entry.returnEvent) {
    return t('order.timeline.return', {
      number: entry.returnEvent.returnNumber,
      action: returnHistoryLabel(entry.returnEvent.action),
    });
  }
  if (entry.kind === 'REVISION') {
    const fieldNames = (list: string[]) =>
      list
        .map((f) => (`order.field.${f}` in en ? t(`order.field.${f}` as MessageKey) : f))
        .join(', ');
    // Storefront revisions are not draft edits: say what the store sent (docs/02 §6.1).
    const store = entry.storeRevision;
    if (store) {
      if (store.changedFields.length > 0) {
        return t('order.timeline.storeEdited', { fields: fieldNames(store.changedFields) });
      }
      const status = store.storeStatus ?? '—';
      return store.kind === 'CREATED'
        ? t('order.timeline.storeCreated', { status })
        : t('order.timeline.storeUpdated', { status });
    }
    return t('order.timeline.revision', { fields: fieldNames(entry.changedFields ?? []) });
  }
  return entry.note?.revisionOfNoteId ? t('order.timeline.noteRevision') : t('order.timeline.note');
}

function TimelinePanel({
  order,
  workspaceId,
  timezone,
  onAdded,
}: {
  order: Order;
  workspaceId: string;
  timezone: string;
  onAdded: () => void;
}) {
  const titleId = useId();
  const timeline = useTimeline(workspaceId, order.id);
  const entries = timeline.data?.pages.flatMap((page) => page.data) ?? [];
  const [body, setBody] = useState('');
  const [bodyError, setBodyError] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);
  const idempotency = useIdempotencyKey();
  const addNote = useMutation({
    mutationFn: (payload: { body: string }) =>
      api('POST', `/workspaces/${workspaceId}/orders/${order.id}/notes`, {
        body: payload,
        idempotencyKey: idempotency.keyFor(payload),
      }),
    onSuccess: () => {
      idempotency.reset();
      setBody('');
      setSaved(true);
      onAdded();
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSaved(false);
    const trimmed = body.trim();
    if (!trimmed) {
      setBodyError(t('orderForm.required'));
      return;
    }
    setBodyError(undefined);
    addNote.mutate({ body: trimmed });
  };

  return (
    <Panel title={t('order.timeline')} titleId={titleId}>
      {order.capabilities.canAddNote ? (
        <form onSubmit={submit} noValidate className="mb-4 flex flex-col gap-2">
          {addNote.isError ? (
            <ErrorSummary
              messages={[addNote.error instanceof ApiError ? addNote.error.detail : '']}
              requestId={addNote.error instanceof ApiError ? addNote.error.requestId : undefined}
            />
          ) : null}
          {saved ? (
            <Notice tone="success" live="polite">
              {t('order.notes.saved')}
            </Notice>
          ) : null}
          <TextAreaField
            label={t('order.notes.add')}
            help={t('order.notes.help')}
            error={bodyError}
            maxLength={4000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div>
            <Button
              type="submit"
              variant="secondary"
              pending={addNote.isPending}
              pendingLabel={t('common.saving')}
            >
              {t('order.notes.submit')}
            </Button>
          </div>
        </form>
      ) : null}

      {timeline.isPending ? (
        <SkeletonRows rows={3} />
      ) : timeline.isError ? (
        <ErrorState error={timeline.error} onRetry={() => void timeline.refetch()} />
      ) : entries.length === 0 ? (
        <p className="text-text-muted">{t('order.timelineEmpty')}</p>
      ) : (
        <>
          <ol className="flex flex-col gap-3 border-s border-border-divider ps-4">
            {entries.map((entry) => (
              <li key={entry.id} className="relative">
                <span
                  aria-hidden="true"
                  className="absolute -start-[1.3125rem] top-1.5 size-2 rounded-full bg-border-control"
                />
                <p className="font-medium">
                  {entry.kind === 'RETURN' && entry.returnEvent ? (
                    // M4 F-10: a return entry opens that return.
                    <Link
                      to={`/w/${workspaceId}/returns/${entry.returnEvent.returnId}`}
                      className="text-action-text underline underline-offset-2"
                    >
                      {describe(entry)}
                    </Link>
                  ) : (
                    describe(entry)
                  )}
                </p>
                {entry.reason ? (
                  <p className="text-text-muted">
                    {t('order.transition.reason')}: <bdi>{entry.reason}</bdi>
                  </p>
                ) : null}
                {entry.note ? (
                  <p className="whitespace-pre-wrap break-words">
                    <bdi>{entry.note.body}</bdi>
                  </p>
                ) : null}
                <p className="text-helper text-text-muted">
                  <time dateTime={entry.occurredAt}>
                    {formatDateTime(entry.occurredAt, timezone)}
                  </time>
                  {entry.actorDisplayName ? (
                    <> · {t('order.timeline.by', { name: entry.actorDisplayName })}</>
                  ) : null}
                  {entry.channel === 'CSV' && entry.kind === 'STATUS' && !entry.fromStatus ? (
                    <> · {t('order.timeline.import')}</>
                  ) : null}
                </p>
              </li>
            ))}
          </ol>
          {/* Announces how many events are listed after older ones load (SCR-08). */}
          <p role="status" className="sr-only">
            {timeline.data.pages.length > 1
              ? t('order.timelineShown', { count: entries.length })
              : ''}
          </p>
          {timeline.isFetchNextPageError ? (
            <div className="mt-3">
              <Notice tone="danger">{t('order.timelineMoreFailed')}</Notice>
            </div>
          ) : null}
          {timeline.hasNextPage ? (
            <div className="mt-3">
              <Button
                type="button"
                variant="secondary"
                pending={timeline.isFetchingNextPage}
                pendingLabel={t('order.timelineLoadingMore')}
                onClick={() => void timeline.fetchNextPage()}
              >
                {t('order.timelineMore')}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Panel>
  );
}
