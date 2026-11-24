import '../../i18n/operations';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import {
  canReach,
  categoriesVisibleTo,
  type Order,
  type Role,
  type Shipment,
  type ShipmentEvent,
} from '@orderbridge/contracts';
import { ApiError, api } from '../../api/client';
import { useIdempotencyKey } from '../../api/idempotency';
import { FormDialog } from '../../components/ConfirmDialog';
import { ErrorState } from '../../components/states';
import {
  Button,
  EmptyState,
  ErrorSummary,
  Notice,
  Panel,
  SelectField,
  SkeletonRows,
  StatusBadge,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { formatDateTime, formatRelative, t, zoneLabel, type MessageKey } from '../../i18n';
import { CreateExceptionDialog } from '../exceptions/ExceptionDetail';
import {
  EMPTY_EXCEPTION_FILTERS,
  SEVERITY_MEANING,
  severityLabel,
  exceptionStatusLabel,
  useExceptionList,
} from '../exceptions/api';
import {
  EMPTY_SHIPMENT_FILTERS,
  SHIPMENT_MEANING,
  shipmentStatusLabel,
  useCarrierAccounts,
  useShipmentEvents,
  useShipmentList,
} from '../shipments/api';

const errorText = (error: unknown) =>
  error instanceof ApiError ? (error.fieldErrors[0]?.message ?? error.detail) : '';

/** Everything an M3 change on this order can affect. */
function useRefreshOrder(workspaceId: string, orderId: string) {
  const queryClient = useQueryClient();
  return () => {
    for (const key of [
      ['order', workspaceId, orderId],
      ['order-timeline', workspaceId, orderId],
      ['orders', workspaceId],
      ['shipments', workspaceId],
      ['exceptions', workspaceId],
    ]) {
      void queryClient.invalidateQueries({ queryKey: key });
    }
  };
}

/* ---------- Shipments on the order (FR-018, O8 cascade is server-side) ---------- */

export function ShipmentsPanel({
  order,
  workspaceId,
  timezone,
}: {
  order: Order;
  workspaceId: string;
  timezone: string;
}) {
  const titleId = useId();
  const list = useShipmentList(workspaceId, EMPTY_SHIPMENT_FILTERS, order.id);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const [adding, setAdding] = useState(false);
  const [done, setDone] = useState('');
  const refresh = useRefreshOrder(workspaceId, order.id);

  return (
    <Panel
      title={t('shp.order.title')}
      titleId={titleId}
      actions={
        order.capabilities.canAddShipment ? (
          <Button variant="secondary" onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" className="size-4" />
            {t('shp.order.add')}
          </Button>
        ) : null
      }
    >
      {done ? (
        <div className="mb-3">
          <Notice tone="success" live="polite">
            {done}
          </Notice>
        </div>
      ) : null}
      {list.isPending ? (
        <SkeletonRows rows={2} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState>{t('shp.order.none')}</EmptyState>
      ) : (
        <ul className="flex flex-col divide-y divide-border-divider">
          {rows.map((s) => (
            <ShipmentRow
              key={s.id}
              shipment={s}
              workspaceId={workspaceId}
              timezone={timezone}
              onChanged={(message) => {
                setDone(message);
                refresh();
              }}
            />
          ))}
        </ul>
      )}
      {adding ? (
        <AddShipmentDialog
          workspaceId={workspaceId}
          orderId={order.id}
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            setDone(t('shp.order.added'));
            refresh();
          }}
        />
      ) : null}
    </Panel>
  );
}

function ShipmentRow({
  shipment: s,
  workspaceId,
  timezone,
  onChanged,
}: {
  shipment: Shipment;
  workspaceId: string;
  timezone: string;
  onChanged: (message: string) => void;
}) {
  const [showEvents, setShowEvents] = useState(false);
  const [target, setTarget] = useState<'CANCELLED' | 'LOST' | null>(null);
  const eventsId = useId();
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-1">
          <p className="flex flex-wrap items-center gap-2">
            <bdi className="font-mono font-medium">{s.trackingNumber}</bdi>
            <span className="text-text-muted">
              · <bdi>{s.carrierDisplayName}</bdi>
            </span>
            <StatusBadge
              meaning={SHIPMENT_MEANING[s.status]}
              label={shipmentStatusLabel(s.status)}
            />
          </p>
          <p className="text-helper text-text-muted">
            {s.lastEventAt
              ? `${t('shp.col.lastEvent', { zone: zoneLabel(timezone) })}: ${formatDateTime(s.lastEventAt, timezone)}`
              : t('shp.noEvents')}
            {' · '}
            {t('shp.order.attempts', { count: s.deliveryAttempts })}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="ghost"
            aria-expanded={showEvents}
            aria-controls={eventsId}
            onClick={() => setShowEvents((v) => !v)}
          >
            {showEvents
              ? t('shp.order.hideEvents', { tracking: s.trackingNumber })
              : t('shp.order.showEvents', { tracking: s.trackingNumber })}
          </Button>
          {s.allowedTransitions.map((to) => (
            <Button key={to} variant="secondary" onClick={() => setTarget(to)}>
              {t(`shp.order.to.${to}` as MessageKey)}
            </Button>
          ))}
        </div>
      </div>
      <div id={eventsId} hidden={!showEvents}>
        {showEvents ? (
          <ShipmentEvents workspaceId={workspaceId} shipmentId={s.id} timezone={timezone} />
        ) : null}
      </div>
      {target ? (
        <ShipmentTransitionDialog
          workspaceId={workspaceId}
          shipment={s}
          to={target}
          onClose={() => setTarget(null)}
          onDone={(status) => {
            setTarget(null);
            onChanged(t('shp.order.changed', { status: shipmentStatusLabel(status) }));
          }}
        />
      ) : null}
    </li>
  );
}

function ShipmentEvents({
  workspaceId,
  shipmentId,
  timezone,
}: {
  workspaceId: string;
  shipmentId: string;
  timezone: string;
}) {
  const events = useShipmentEvents(workspaceId, shipmentId, true);
  const rows: ShipmentEvent[] = events.data?.pages.flatMap((p) => p.data) ?? [];
  if (events.isPending) return <SkeletonRows rows={2} />;
  if (events.isError)
    return <ErrorState error={events.error} onRetry={() => void events.refetch()} />;
  if (rows.length === 0) return <p className="text-text-muted">{t('shp.order.eventsEmpty')}</p>;
  return (
    <div className="rounded-control border border-border-divider p-3">
      <h3 className="mb-2 text-label font-semibold">{t('shp.order.events')}</h3>
      <ol className="flex flex-col gap-2">
        {rows.map((e) => (
          <li key={e.id} className="text-label">
            <p className="flex flex-wrap items-center gap-x-2">
              <time dateTime={e.providerOccurredAt} className="tabular-nums">
                {formatDateTime(e.providerOccurredAt, timezone)}
              </time>
              <span className="font-medium">{shipmentStatusLabel(e.normalizedStatus)}</span>
              <span className="text-text-muted">
                {t(`shp.event.source.${e.source}` as MessageKey)}
              </span>
            </p>
            <p className="text-helper text-text-muted">
              {t('shp.event.raw', { raw: e.rawStatus })}
              {e.location ? (
                <>
                  {' · '}
                  <bdi>{e.location}</bdi>
                </>
              ) : null}
            </p>
            {!e.applied && e.notAppliedReason ? (
              <p className="text-helper text-warning">
                {t('shp.event.notApplied', {
                  reason: t(`shp.reason.${e.notAppliedReason}` as MessageKey),
                })}
              </p>
            ) : null}
          </li>
        ))}
      </ol>
      {events.hasNextPage ? (
        <div className="mt-2">
          <Button
            variant="secondary"
            pending={events.isFetchingNextPage}
            pendingLabel={t('shp.loadingMore')}
            onClick={() => void events.fetchNextPage()}
          >
            {t('shp.loadMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function AddShipmentDialog({
  workspaceId,
  orderId,
  onClose,
  onAdded,
}: {
  workspaceId: string;
  orderId: string;
  onClose: () => void;
  onAdded: () => void;
}) {
  const carriers = useCarrierAccounts(workspaceId);
  const [carrierAccountId, setCarrierAccountId] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const idempotency = useIdempotencyKey();
  const create = useMutation({
    mutationFn: (body: { carrierAccountId: string; trackingNumber: string }) =>
      api('POST', `/workspaces/${workspaceId}/orders/${orderId}/shipments`, {
        body,
        idempotencyKey: idempotency.keyFor(body),
      }),
    onSuccess: () => {
      idempotency.reset();
      onAdded();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const e: Record<string, string> = {};
    if (!carrierAccountId) e.carrier = t('exc.form.required');
    if (!trackingNumber.trim()) e.tracking = t('exc.form.required');
    setErrors(e);
    if (Object.keys(e).length === 0)
      create.mutate({ carrierAccountId, trackingNumber: trackingNumber.trim() });
  };
  const none = carriers.data && carriers.data.data.length === 0;
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open && !create.isPending) onClose();
      }}
      title={t('shp.order.addTitle')}
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        {create.isError ? (
          <ErrorSummary
            messages={[errorText(create.error)]}
            requestId={create.error instanceof ApiError ? create.error.requestId : undefined}
          />
        ) : null}
        {none ? <Notice tone="info">{t('shp.order.noCarrier')}</Notice> : null}
        <SelectField
          label={t('shp.order.carrier')}
          error={errors.carrier}
          value={carrierAccountId}
          onChange={(e) => setCarrierAccountId(e.target.value)}
          options={[
            { value: '', label: t('shp.order.chooseCarrier') },
            ...(carriers.data?.data ?? []).map((c) => ({ value: c.id, label: c.displayName })),
          ]}
        />
        <TextField
          label={t('shp.order.tracking')}
          error={errors.tracking}
          maxLength={64}
          className="font-mono"
          value={trackingNumber}
          onChange={(e) => setTrackingNumber(e.target.value)}
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={create.isPending} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            disabled={Boolean(none)}
            pending={create.isPending}
            pendingLabel={t('common.saving')}
          >
            {t('shp.order.add')}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

function ShipmentTransitionDialog({
  workspaceId,
  shipment,
  to,
  onClose,
  onDone,
}: {
  workspaceId: string;
  shipment: Shipment;
  to: 'CANCELLED' | 'LOST';
  onClose: () => void;
  onDone: (status: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const idempotency = useIdempotencyKey();
  const transition = useMutation({
    mutationFn: () => {
      const body = { to, reason: reason.trim(), expectedVersion: shipment.version };
      return api<{ data: Shipment }>(
        'POST',
        `/workspaces/${workspaceId}/shipments/${shipment.id}/transitions`,
        { body, idempotencyKey: idempotency.keyFor({ shipment: shipment.id, ...body }) },
      );
    },
    onSuccess: (res) => onDone(res.data.status),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!reason.trim()) {
      setError(t('exc.form.required'));
      return;
    }
    setError(undefined);
    transition.mutate();
  };
  const conflict =
    transition.error instanceof ApiError && transition.error.code === 'VERSION_CONFLICT';
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open && !transition.isPending) onClose();
      }}
      title={t(`shp.order.transitionTitle.${to}` as MessageKey)}
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        {transition.isError ? (
          <ErrorSummary
            messages={[conflict ? t('order.conflict') : errorText(transition.error)]}
            requestId={
              transition.error instanceof ApiError ? transition.error.requestId : undefined
            }
          />
        ) : null}
        <p>
          <bdi className="font-mono">{shipment.trackingNumber}</bdi> ·{' '}
          {shipmentStatusLabel(shipment.status)}
        </p>
        <TextAreaField
          label={t('shp.order.reason')}
          error={error}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={transition.isPending} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            variant={to === 'LOST' ? 'danger' : 'primary'}
            disabled={conflict}
            pending={transition.isPending}
            pendingLabel={t('common.saving')}
          >
            {t(`shp.order.to.${to}` as MessageKey).replace('…', '')}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

/* ---------- Open issues on the order (FR-022/023) ---------- */

/**
 * SCR-08 edge: an unresolved storefront conflict is shown above the order, not only in the side
 * panel, because the order's status may not be what the store says. Uses the same cached query as
 * the open-issues panel (no extra request).
 */
export function StorefrontConflictBanner({
  order,
  workspaceId,
}: {
  order: Order;
  workspaceId: string;
}) {
  const list = useExceptionList(workspaceId, 'all', EMPTY_EXCEPTION_FILTERS, { orderId: order.id });
  const conflicts = (list.data?.pages.flatMap((p) => p.data) ?? []).filter(
    (x) => x.type === 'STOREFRONT_CONFLICT' && x.status !== 'RESOLVED' && x.status !== 'CLOSED',
  );
  if (conflicts.length === 0) return null;
  return (
    <div className="mb-4 flex flex-col gap-2">
      {conflicts.map((x) => (
        <Notice key={x.id} tone="warning">
          <p className="font-medium">{t('exc.order.conflictTitle')}</p>
          <p>
            <bdi>{x.title}</bdi>{' '}
            <Link
              to={`/w/${workspaceId}/action-center/${x.id}`}
              className="font-medium underline underline-offset-2"
            >
              {t('exc.order.conflictLink', { number: x.exceptionNumber })}
            </Link>
          </p>
        </Notice>
      ))}
    </div>
  );
}

export function OpenIssuesPanel({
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
  const titleId = useId();
  const list = useExceptionList(workspaceId, 'all', EMPTY_EXCEPTION_FILTERS, { orderId: order.id });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const [creating, setCreating] = useState(false);
  const canCreate = canReach(role, 'exception.create');
  return (
    <Panel
      title={t('exc.order.title')}
      titleId={titleId}
      actions={
        canCreate ? (
          <Button variant="secondary" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" className="size-4" />
            {t('exc.new')}
          </Button>
        ) : null
      }
    >
      {list.isPending ? (
        <SkeletonRows rows={2} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState>{t('exc.order.none')}</EmptyState>
      ) : (
        <ul className="flex flex-col divide-y divide-border-divider">
          {rows.map((x) => (
            <li key={x.id} className="flex flex-col gap-1 py-2">
              <Link
                to={`/w/${workspaceId}/action-center/${x.id}`}
                className="font-medium text-action-text underline underline-offset-2"
              >
                <bdi>{x.title}</bdi>
              </Link>
              <p className="flex flex-wrap items-center gap-2 text-helper text-text-muted">
                <StatusBadge
                  meaning={SEVERITY_MEANING[x.severity]}
                  label={severityLabel(x.severity)}
                />
                <span>{exceptionStatusLabel(x.status)}</span>
                <span>
                  {t('exc.col.due', { zone: zoneLabel(timezone) })}: {formatRelative(x.slaDueAt)}
                </span>
              </p>
            </li>
          ))}
        </ul>
      )}
      <CreateExceptionDialog
        open={creating}
        onClose={() => setCreating(false)}
        workspaceId={workspaceId}
        defaults={{ orderId: order.id }}
        categories={categoriesVisibleTo(role)}
      />
    </Panel>
  );
}
