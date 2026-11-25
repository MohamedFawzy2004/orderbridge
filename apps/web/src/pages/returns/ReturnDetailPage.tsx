import '../../i18n/operations';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import {
  RETURN_CONDITIONS,
  RETURN_REJECTION_CODES,
  RETURN_RESOLUTION_TYPES,
  type Return,
  type ReturnAction,
  type ReturnCondition,
  type ReturnItem,
  type ReturnRejectionCode,
  type ReturnResolution,
  type ReturnResolutionType,
} from '@orderbridge/contracts';
import { ApiError, api } from '../../api/client';
import { useIdempotencyKey } from '../../api/idempotency';
import { FormDialog } from '../../components/ConfirmDialog';
import { DataTable } from '../../components/DataTable';
import { ErrorState, NotFoundState } from '../../components/states';
import {
  Button,
  ErrorSummary,
  Notice,
  SelectField,
  SkeletonRows,
  StatusBadge,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { formatDateTime, t, zoneLabel, type MessageKey } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import { formatMoney, inputToMinor } from '../orders/money';
import { SHIPMENT_MEANING, shipmentStatusLabel } from '../shipments/api';
import {
  RETURN_MEANING,
  fieldErrorsByPointer,
  isStaleReturn,
  returnErrorMessage,
  returnHistoryLabel,
  returnStatusLabel,
  useReturn,
} from './api';

type DialogKind =
  | 'REJECT'
  | 'CANCEL'
  | 'REOPEN'
  | 'REOPEN_RESOLUTION'
  | 'LINK_SHIPMENT'
  | 'RECEIVE'
  | 'INSPECT'
  | 'RECORD_RESOLUTION';

/** One request per command; the body carries the version the user saw (optimistic lock). */
interface CommandRequest {
  path: 'transitions' | 'receipt' | 'inspection' | 'resolution';
  body: Record<string, unknown>;
  action: ReturnAction;
}

/** The step that moves the return forward is the primary button. */
const PRIMARY: readonly ReturnAction[] = ['APPROVE', 'RECEIVE', 'INSPECT', 'RECORD_RESOLUTION'];

const BACK =
  'inline-flex min-h-9 items-center gap-2 text-sm font-medium text-action-text underline underline-offset-2 pointer-coarse:min-h-11';

/** SCR-12. Buttons come from `allowedActions`; the API checks each command again under a lock. */
export function ReturnDetailPage() {
  const { returnId = '' } = useParams();
  const { id: workspaceId, timezone } = useWorkspace();
  const query = useReturn(workspaceId, returnId);
  useTitle(query.data ? t('ret.number', { number: query.data.data.returnNumber }) : t('ret.title'));
  if (query.isPending) return <SkeletonRows rows={8} />;
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) return <NotFoundState />;
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  return <Detail ret={query.data.data} workspaceId={workspaceId} timezone={timezone} />;
}

function Detail({
  ret: r,
  workspaceId,
  timezone,
}: {
  ret: Return;
  workspaceId: string;
  timezone: string;
}) {
  const queryClient = useQueryClient();
  const location = useLocation();
  const created = (location.state as { created?: number } | null)?.created;
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [saved, setSaved] = useState<string | null>(
    created ? t('ret.create.created', { number: created }) : null,
  );
  const headingId = useId();
  useEffect(() => {
    document.getElementById(headingId)?.focus();
  }, [headingId]);
  const idempotency = useIdempotencyKey();
  const base = `/workspaces/${workspaceId}/returns/${r.id}`;
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['return', workspaceId, r.id] });
    void queryClient.invalidateQueries({ queryKey: ['returns', workspaceId] });
    void queryClient.invalidateQueries({ queryKey: ['order', workspaceId, r.orderId] });
    void queryClient.invalidateQueries({ queryKey: ['order-timeline', workspaceId, r.orderId] });
    void queryClient.invalidateQueries({ queryKey: ['returnable', workspaceId, r.orderId] });
  };

  const command = useMutation({
    mutationFn: (request: CommandRequest) =>
      api<{ data: Return }>('POST', `${base}/${request.path}`, {
        body: request.body,
        idempotencyKey: idempotency.keyFor({ path: request.path, body: request.body }),
      }),
    onSuccess: (res, request) => {
      idempotency.reset();
      setDialog(null);
      queryClient.setQueryData(['return', workspaceId, r.id], res);
      setSaved(
        request.action === 'RECORD_RESOLUTION'
          ? t('ret.res.noMoney')
          : t('ret.detail.saved', { action: actionLabel(request.action, r) }),
      );
      refresh();
    },
    onError: (error) => {
      // Our copy is stale: load the latest so the next attempt starts from the truth.
      if (isStaleReturn(error)) {
        setDialog(null);
        refresh();
      }
    },
  });

  const run = (
    path: CommandRequest['path'],
    body: Record<string, unknown>,
    action: ReturnAction,
  ) => {
    setSaved(null);
    command.mutate({ path, body: { ...body, expectedVersion: r.version }, action });
  };

  const buttons = r.allowedActions.filter((a) => a !== 'ADD_NOTE');
  const error = command.isError ? returnErrorMessage(command.error) : '';
  const fieldErrors = command.isError ? fieldErrorsByPointer(command.error) : {};
  const requestId = command.error instanceof ApiError ? command.error.requestId : undefined;
  const zone = zoneLabel(timezone);

  return (
    <div className="flex max-w-5xl flex-col gap-4">
      <Link to={`/w/${workspaceId}/returns`} className={BACK}>
        <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        {t('ret.detail.back')}
      </Link>
      <header>
        <h1 id={headingId} tabIndex={-1} className="font-mono text-page-title font-semibold">
          {t('ret.number', { number: r.returnNumber })}
        </h1>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <StatusBadge meaning={RETURN_MEANING[r.status]} label={returnStatusLabel(r.status)} />
          {r.outsideWindow ? (
            <StatusBadge meaning="attention" label={t('ret.flag.outsideWindow')} />
          ) : null}
          {r.deliveryBasis === 'MANAGER_OVERRIDE' ? (
            <StatusBadge meaning="inactive" label={t('ret.flag.override')} />
          ) : null}
          <Link
            to={`/w/${workspaceId}/orders/${r.orderId}`}
            className="font-medium text-action-text underline underline-offset-2"
          >
            {t('ret.detail.orderLink', { number: r.orderNumber })}
          </Link>
        </div>
        <p className="mt-2 text-text-muted">
          {t('ret.detail.createdBy', {
            name: r.createdByDisplayName ?? '—',
            date: `${formatDateTime(r.createdAt, timezone)} (${zone})`,
          })}
        </p>
      </header>

      <Section title={t('ret.detail.actions')}>
        {saved ? (
          <div className="mb-3">
            <Notice tone="success" live="polite">
              {saved}
            </Notice>
          </div>
        ) : null}
        {error && dialog === null ? (
          <div className="mb-3">
            <Notice tone="warning" live="assertive">
              {error}
            </Notice>
          </div>
        ) : null}
        {r.status === 'RECEIVED' && r.requireInspection ? (
          <p className="mb-3 text-text-muted">{t('ret.detail.inspectionFirst')}</p>
        ) : null}
        {buttons.length === 0 ? (
          <p className="text-text-muted">{t('ret.detail.noActions')}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {buttons.map((action) => (
              <Button
                key={action}
                variant={PRIMARY.includes(action) ? 'primary' : 'secondary'}
                disabled={command.isPending}
                pending={command.isPending && command.variables?.action === action}
                pendingLabel={t('common.saving')}
                onClick={() => {
                  setSaved(null);
                  command.reset();
                  if (action === 'APPROVE' || action === 'CLOSE') {
                    run('transitions', { action }, action);
                  } else {
                    setDialog(action);
                  }
                }}
              >
                {actionLabel(action, r, true)}
              </Button>
            ))}
          </div>
        )}
      </Section>

      <Section title={t('ret.detail.facts')}>
        <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[auto_1fr]">
          <Fact label={t('ret.detail.customer')}>
            <bdi>{r.customerName}</bdi>
            {r.phoneMasked ? (
              <span className="ms-2 font-mono text-text-muted" dir="ltr">
                {r.phoneMasked}
              </span>
            ) : null}
          </Fact>
          <Fact label={t('ret.detail.payment')}>{r.paymentMethod}</Fact>
          <Fact label={t('ret.detail.basis')}>
            {t(`ret.basis.${r.deliveryBasis}` as MessageKey)}
          </Fact>
          {r.overrideReason ? (
            <Fact label={t('ret.detail.overrideReason')}>
              <bdi>{r.overrideReason}</bdi>
            </Fact>
          ) : null}
          <Fact label={t('ret.detail.deliveredAt')}>
            {r.deliveredAt ? (
              <time dateTime={r.deliveredAt}>
                {formatDateTime(r.deliveredAt, timezone)} ({zone})
              </time>
            ) : (
              t('ret.detail.notDelivered')
            )}
          </Fact>
          <Fact label={t('ret.detail.window')}>
            {t('ret.detail.windowValue', { days: r.windowDays })}
            {r.outsideWindow ? (
              <span className="block text-warning">{t('ret.detail.outsideWindow')}</span>
            ) : null}
          </Fact>
          <Fact label={t('ret.detail.returnLeg')}>
            {r.returnShipment ? (
              <span className="flex flex-wrap items-center gap-2">
                <bdi className="font-mono">{r.returnShipment.trackingNumber}</bdi>
                <bdi>{r.returnShipment.carrierDisplayName}</bdi>
                <StatusBadge
                  meaning={SHIPMENT_MEANING[r.returnShipment.status]}
                  label={shipmentStatusLabel(r.returnShipment.status)}
                />
              </span>
            ) : (
              <span className="text-text-muted">{t('ret.detail.noLeg')}</span>
            )}
          </Fact>
          {r.receiptMethod ? (
            <Fact label={t('ret.detail.receiptMethod')}>
              {t(`ret.receipt.${r.receiptMethod}` as MessageKey)}
            </Fact>
          ) : null}
          {r.rejectionReasonCode ? (
            <Fact label={t('ret.detail.rejection')}>
              {t(`ret.rejection.${r.rejectionReasonCode}` as MessageKey)}
            </Fact>
          ) : null}
        </dl>
      </Section>

      <Section title={t('ret.detail.items')}>
        <DataTable<ReturnItem>
          label={t('ret.detail.itemsLabel')}
          rows={r.items}
          rowKey={(i) => i.id}
          minWidth="48rem"
          columns={[
            {
              key: 'item',
              header: t('ret.col.item'),
              cell: (i) => (
                <>
                  <bdi className="font-medium">{i.name}</bdi>
                  {i.sku ? (
                    <span className="block font-mono text-helper text-text-muted">
                      <bdi>{i.sku}</bdi>
                    </span>
                  ) : null}
                </>
              ),
            },
            {
              key: 'reason',
              header: t('ret.col.reason'),
              cell: (i) => (
                <>
                  {t(`ret.reason.${i.reasonCode}` as MessageKey)}
                  {i.reasonNote ? (
                    <span className="block text-helper text-text-muted">
                      <bdi>{i.reasonNote}</bdi>
                    </span>
                  ) : null}
                </>
              ),
            },
            {
              key: 'requested',
              header: t('ret.col.requestedQty'),
              align: 'end',
              cell: (i) => <span className="tabular-nums">{i.requestedQty}</span>,
            },
            {
              key: 'approved',
              header: t('ret.col.approvedQty'),
              align: 'end',
              cell: (i) => <Qty value={i.approvedQty} />,
            },
            {
              key: 'received',
              header: t('ret.col.receivedQty'),
              align: 'end',
              cell: (i) => <Qty value={i.receivedQty} />,
            },
            {
              key: 'condition',
              header: t('ret.col.condition'),
              // M4 F-14: say what is pending instead of a second dash beside "Received".
              cell: (i) =>
                i.condition ? (
                  t(`ret.condition.${i.condition}` as MessageKey)
                ) : (
                  <span className="text-text-muted">{t('ret.notInspected')}</span>
                ),
            },
          ]}
        />
      </Section>

      <ResolutionSection ret={r} timezone={timezone} />

      <NotesSection ret={r} workspaceId={workspaceId} timezone={timezone} onSaved={refresh} />

      <Section title={t('ret.detail.history')}>
        <ol className="flex flex-col gap-3 border-s border-border-divider ps-4">
          {[...r.events].reverse().map((event) => (
            <li key={event.id}>
              <p className="font-medium">
                {returnHistoryLabel(event.action)}
                {event.fromStatus && event.toStatus && event.fromStatus !== event.toStatus
                  ? ` · ${returnStatusLabel(event.fromStatus)} → ${returnStatusLabel(event.toStatus)}`
                  : ''}
              </p>
              {event.reason ? (
                <p className="whitespace-pre-wrap break-words">
                  <bdi>{event.reason}</bdi>
                </p>
              ) : null}
              <p className="text-helper text-text-muted">
                <time dateTime={event.occurredAt}>
                  {formatDateTime(event.occurredAt, timezone)}
                </time>{' '}
                ·{' '}
                {event.actorType === 'USER' && event.actorDisplayName
                  ? t('ret.detail.by', { name: event.actorDisplayName })
                  : t('ret.detail.system')}
              </p>
            </li>
          ))}
        </ol>
      </Section>

      <CommandDialog
        kind={dialog}
        ret={r}
        pending={command.isPending}
        error={dialog !== null ? error : ''}
        fieldErrors={dialog !== null ? fieldErrors : {}}
        requestId={requestId}
        onClose={() => {
          if (!command.isPending) {
            setDialog(null);
            command.reset();
          }
        }}
        run={run}
      />
    </div>
  );
}

function actionLabel(action: ReturnAction, r: Return, withEllipsis = false): string {
  const key =
    action === 'RECORD_RESOLUTION' && r.currentResolution
      ? 'ret.cmd.REVISE_RESOLUTION'
      : `ret.cmd.${action}`;
  const text = t(key as MessageKey);
  return withEllipsis ? text : text.replace(/…$/, '');
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="border-t border-border-divider pt-3">
      <h2 id={id} className="mb-2 text-section-title font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Qty({ value }: { value: number | null }) {
  return value === null ? (
    <span className="text-text-muted">{t('ret.notYet')}</span>
  ) : (
    <span className="tabular-nums">{value}</span>
  );
}

/* ---------- Decision record (FR-033/FR-034, DR-007) ---------- */

function ResolutionSection({ ret: r, timezone }: { ret: Return; timezone: string }) {
  const earlier = r.resolutions.filter((res) => res.id !== r.currentResolution?.id);
  return (
    <Section title={t('ret.res.section')}>
      {r.items.every((i) => i.approvedQty === null) ? (
        // M4 F-14: before approval no unit is approved, so the limit is not 0, it is not set yet.
        <p className="mb-3 text-text-muted">{t('ret.res.capsPending')}</p>
      ) : (
        <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-text-muted">
            {t('ret.res.caps')} · {t('ret.res.capItems')}
          </dt>
          <dd className="tabular-nums">{formatMoney(r.refundCap.itemsMinor)}</dd>
          <dt className="text-text-muted">
            {t('ret.res.caps')} · {t('ret.res.capShipping')}
          </dt>
          <dd className="tabular-nums">{formatMoney(r.refundCap.shippingMinor)}</dd>
        </dl>
      )}
      {r.currentResolution ? (
        <ResolutionCard res={r.currentResolution} timezone={timezone} current />
      ) : (
        <p className="text-text-muted">{t('ret.res.none')}</p>
      )}
      <p className="mt-2 text-helper text-text-muted">{t('ret.res.noSettlementLink')}</p>
      {earlier.length > 0 ? (
        <details className="mt-3">
          <summary className="min-h-11 cursor-pointer py-2 font-medium">
            {t('ret.res.previous')} ({earlier.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {earlier.map((res) => (
              <li key={res.id}>
                <ResolutionCard res={res} timezone={timezone} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </Section>
  );
}

function ResolutionCard({
  res,
  timezone,
  current = false,
}: {
  res: ReturnResolution;
  timezone: string;
  current?: boolean;
}) {
  return (
    <div className="rounded-panel border border-border-divider bg-surface p-3">
      <p className="font-medium">
        {t(`ret.resolution.${res.type}` as MessageKey)} ·{' '}
        <span className="text-text-muted">{t('ret.res.revision', { number: res.revisionNo })}</span>
      </p>
      {res.type === 'REFUND_DECISION' ? (
        <p className="tabular-nums">
          {t('ret.res.amountItems', { amount: formatMoney(res.refundDecisionMinor) })} ·{' '}
          {t('ret.res.amountShipping', { amount: formatMoney(res.shippingRefundDecisionMinor) })}
        </p>
      ) : null}
      {res.instructionText ? (
        <p className="whitespace-pre-wrap break-words">
          <bdi>{res.instructionText}</bdi>
        </p>
      ) : null}
      <p className="text-helper text-text-muted">
        {t('ret.res.recordedBy', {
          name: res.recordedByDisplayName ?? '—',
          date: formatDateTime(res.createdAt, timezone),
        })}
        {res.supersededAt
          ? ` · ${t('ret.res.superseded', { date: formatDateTime(res.supersededAt, timezone) })}`
          : ''}
      </p>
      {current ? <p className="mt-1 font-medium">{t('ret.res.noMoney')}</p> : null}
    </div>
  );
}

/* ---------- Notes ---------- */

function NotesSection({
  ret: r,
  workspaceId,
  timezone,
  onSaved,
}: {
  ret: Return;
  workspaceId: string;
  timezone: string;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const [body, setBody] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);
  const idempotency = useIdempotencyKey();
  const note = useMutation({
    mutationFn: (payload: { body: string }) =>
      api<{ data: Return }>('POST', `/workspaces/${workspaceId}/returns/${r.id}/notes`, {
        body: payload,
        idempotencyKey: idempotency.keyFor(payload),
      }),
    onSuccess: (res) => {
      idempotency.reset();
      setBody('');
      setSaved(true);
      queryClient.setQueryData(['return', workspaceId, r.id], res);
      onSaved();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSaved(false);
    if (!body.trim()) {
      setFieldError(t('ret.form.required'));
      return;
    }
    setFieldError(undefined);
    note.mutate({ body: body.trim() });
  };
  return (
    <Section title={t('ret.detail.notes')}>
      {r.notes.length === 0 ? (
        <p className="mb-3 text-text-muted">{t('ret.detail.noNotes')}</p>
      ) : (
        <ul className="mb-3 flex flex-col gap-2">
          {r.notes.map((n) => (
            <li key={n.id} className="rounded-panel border border-border-divider p-3">
              <p className="whitespace-pre-wrap break-words">
                <bdi>{n.body}</bdi>
              </p>
              <p className="text-helper text-text-muted">
                <time dateTime={n.createdAt}>{formatDateTime(n.createdAt, timezone)}</time>
                {n.authorDisplayName
                  ? ` · ${t('ret.detail.by', { name: n.authorDisplayName })}`
                  : ''}
              </p>
            </li>
          ))}
        </ul>
      )}
      {r.allowedActions.includes('ADD_NOTE') ? (
        <form onSubmit={submit} noValidate className="flex flex-col gap-2">
          {note.isError ? (
            <ErrorSummary
              messages={[returnErrorMessage(note.error)]}
              requestId={note.error instanceof ApiError ? note.error.requestId : undefined}
            />
          ) : null}
          {saved ? (
            <Notice tone="success" live="polite">
              {t('ret.detail.saved', { action: t('ret.cmd.ADD_NOTE') })}
            </Notice>
          ) : null}
          <TextAreaField
            label={t('ret.form.note')}
            error={fieldError}
            maxLength={4000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div>
            <Button
              type="submit"
              variant="secondary"
              pending={note.isPending}
              pendingLabel={t('common.saving')}
            >
              {t('ret.cmd.ADD_NOTE')}
            </Button>
          </div>
        </form>
      ) : null}
    </Section>
  );
}

/* ---------- Dialogs for commands that need input ---------- */

function CommandDialog({
  kind,
  ret: r,
  pending,
  error,
  fieldErrors,
  requestId,
  onClose,
  run,
}: {
  kind: DialogKind | null;
  ret: Return;
  pending: boolean;
  error: string;
  fieldErrors: Record<string, string>;
  requestId: string | undefined;
  onClose: () => void;
  run: (path: CommandRequest['path'], body: Record<string, unknown>, action: ReturnAction) => void;
}) {
  const title =
    kind === 'RECEIVE'
      ? t('ret.receipt.title')
      : kind === 'INSPECT'
        ? t('ret.inspect.title')
        : kind === 'RECORD_RESOLUTION'
          ? t('ret.res.title')
          : kind
            ? t(`ret.form.dialogTitle.${kind}` as MessageKey)
            : '';
  return (
    <FormDialog
      open={kind !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
    >
      {kind === 'RECEIVE' ? (
        <ReceiptForm ret={r} {...{ pending, error, fieldErrors, requestId, onClose, run }} />
      ) : kind === 'INSPECT' ? (
        <InspectionForm ret={r} {...{ pending, error, fieldErrors, requestId, onClose, run }} />
      ) : kind === 'RECORD_RESOLUTION' ? (
        <ResolutionForm ret={r} {...{ pending, error, fieldErrors, requestId, onClose, run }} />
      ) : kind ? (
        <TransitionForm
          kind={kind}
          ret={r}
          {...{ pending, error, fieldErrors, requestId, onClose, run }}
        />
      ) : null}
    </FormDialog>
  );
}

interface FormProps {
  ret: Return;
  pending: boolean;
  error: string;
  fieldErrors: Record<string, string>;
  requestId: string | undefined;
  onClose: () => void;
  run: (path: CommandRequest['path'], body: Record<string, unknown>, action: ReturnAction) => void;
}

function FormButtons({ pending, onClose }: { pending: boolean; onClose: () => void }) {
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button variant="secondary" disabled={pending} onClick={onClose}>
        {t('common.cancel')}
      </Button>
      <Button type="submit" pending={pending} pendingLabel={t('common.saving')}>
        {t('ret.form.save')}
      </Button>
    </div>
  );
}

function TransitionForm({
  kind,
  ret: r,
  pending,
  error,
  fieldErrors,
  requestId,
  onClose,
  run,
}: FormProps & { kind: Exclude<DialogKind, 'RECEIVE' | 'INSPECT' | 'RECORD_RESOLUTION'> }) {
  const [reason, setReason] = useState('');
  const [code, setCode] = useState<ReturnRejectionCode | ''>('');
  const [shipmentId, setShipmentId] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const help =
    kind === 'CANCEL'
      ? t('ret.form.cancelHelp')
      : kind === 'REOPEN'
        ? t('ret.form.reopenHelp')
        : kind === 'REOPEN_RESOLUTION'
          ? t('ret.form.reopenResolutionHelp')
          : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const e: Record<string, string> = {};
    const trimmed = reason.trim();
    if (kind === 'LINK_SHIPMENT') {
      if (!shipmentId) e.shipmentId = t('ret.form.required');
    } else if (kind === 'REJECT') {
      if (!code) e.code = t('ret.form.required');
      if (code === 'OTHER' && !trimmed) e.reason = t('ret.form.required');
    } else if (!trimmed) {
      e.reason = t('ret.form.required');
    }
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    run(
      'transitions',
      {
        action: kind,
        ...(trimmed && kind !== 'LINK_SHIPMENT' ? { reason: trimmed } : {}),
        ...(kind === 'REJECT' ? { rejectionReasonCode: code } : {}),
        ...(kind === 'LINK_SHIPMENT' ? { shipmentId } : {}),
      },
      kind,
    );
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      {error ? <ErrorSummary messages={[error]} requestId={requestId} /> : null}
      {help ? <p className="text-text-muted">{help}</p> : null}
      {kind === 'LINK_SHIPMENT' ? (
        r.linkableShipments.length === 0 ? (
          <Notice tone="info">{t('ret.form.noShipments')}</Notice>
        ) : (
          <SelectField
            label={t('ret.form.shipment')}
            error={errors.shipmentId ?? fieldErrors['/shipmentId']}
            value={shipmentId}
            onChange={(e) => setShipmentId(e.target.value)}
            options={[
              { value: '', label: t('ret.form.chooseShipment') },
              ...r.linkableShipments.map((s) => ({
                value: s.id,
                label: `${s.trackingNumber} · ${shipmentStatusLabel(s.status)}`,
              })),
            ]}
          />
        )
      ) : null}
      {kind === 'REJECT' ? (
        <SelectField
          label={t('ret.form.rejectionCode')}
          error={errors.code ?? fieldErrors['/rejectionReasonCode']}
          value={code}
          onChange={(e) => setCode(e.target.value as ReturnRejectionCode | '')}
          options={[
            { value: '', label: t('ret.form.chooseRejection') },
            ...RETURN_REJECTION_CODES.map((c) => ({
              value: c,
              label: t(`ret.rejection.${c}` as MessageKey),
            })),
          ]}
        />
      ) : null}
      {kind !== 'LINK_SHIPMENT' ? (
        <TextAreaField
          label={t('ret.form.reason')}
          help={t('ret.form.reasonHelp')}
          error={errors.reason ?? fieldErrors['/reason']}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      ) : null}
      <FormButtons pending={pending} onClose={onClose} />
    </form>
  );
}

function ReceiptForm({ ret: r, pending, error, fieldErrors, requestId, onClose, run }: FormProps) {
  const lines = r.items;
  const [qty, setQty] = useState<Record<string, string>>(() =>
    Object.fromEntries(lines.map((i) => [i.id, String(i.approvedQty ?? 0)])),
  );
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const e: Record<string, string> = {};
    const items = lines.map((i) => {
      const raw = (qty[i.id] ?? '').trim();
      const n = Number(raw);
      if (raw === '' || !Number.isInteger(n) || n < 0) e[i.id] = t('ret.receipt.notWhole');
      else if (n > (i.approvedQty ?? 0))
        e[i.id] = t('ret.receipt.tooMany', { count: i.approvedQty ?? 0 });
      return { returnItemId: i.id, receivedQty: n };
    });
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    const trimmed = note.trim();
    run('receipt', { items, ...(trimmed ? { note: trimmed } : {}) }, 'RECEIVE');
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      {error ? <ErrorSummary messages={[error]} requestId={requestId} /> : null}
      <p className="text-text-muted">{t('ret.receipt.intro')}</p>
      {lines.map((i, index) => (
        <TextField
          key={i.id}
          type="number"
          inputMode="numeric"
          min={0}
          max={i.approvedQty ?? 0}
          step={1}
          label={t('ret.receipt.qty', { name: i.name })}
          help={t('ret.receipt.qtyHelp', { count: i.approvedQty ?? 0 })}
          error={errors[i.id] ?? fieldErrors[`/items/${index}/receivedQty`]}
          value={qty[i.id] ?? ''}
          onChange={(e) => setQty({ ...qty, [i.id]: e.target.value })}
        />
      ))}
      <TextAreaField
        label={t('ret.form.note')}
        help={t('ret.form.noteHelp')}
        maxLength={2000}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <FormButtons pending={pending} onClose={onClose} />
    </form>
  );
}

function InspectionForm({
  ret: r,
  pending,
  error,
  fieldErrors,
  requestId,
  onClose,
  run,
}: FormProps) {
  const [conditions, setConditions] = useState<Record<string, ReturnCondition | ''>>(() =>
    Object.fromEntries(
      r.items.map((i) => [i.id, i.condition ?? ((i.receivedQty ?? 0) === 0 ? 'MISSING' : '')]),
    ),
  );
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const e: Record<string, string> = {};
    for (const i of r.items) if (!conditions[i.id]) e[i.id] = t('ret.form.required');
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    const trimmed = note.trim();
    run(
      'inspection',
      {
        items: r.items.map((i) => ({ returnItemId: i.id, condition: conditions[i.id] })),
        ...(trimmed ? { note: trimmed } : {}),
      },
      'INSPECT',
    );
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      {error ? <ErrorSummary messages={[error]} requestId={requestId} /> : null}
      <p className="text-text-muted">{t('ret.inspect.intro')}</p>
      {r.items.map((i, index) => (
        <SelectField
          key={i.id}
          label={t('ret.inspect.condition', { name: i.name })}
          help={t('ret.inspect.received', { count: i.receivedQty ?? 0 })}
          error={errors[i.id] ?? fieldErrors[`/items/${index}/condition`]}
          value={conditions[i.id] ?? ''}
          onChange={(e) =>
            setConditions({ ...conditions, [i.id]: e.target.value as ReturnCondition | '' })
          }
          options={[
            { value: '', label: t('ret.inspect.chooseCondition') },
            ...RETURN_CONDITIONS.map((c) => ({
              value: c,
              label: t(`ret.condition.${c}` as MessageKey),
            })),
          ]}
        />
      ))}
      <TextAreaField
        label={t('ret.form.note')}
        help={t('ret.form.noteHelp')}
        maxLength={2000}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <FormButtons pending={pending} onClose={onClose} />
    </form>
  );
}

function ResolutionForm({
  ret: r,
  pending,
  error,
  fieldErrors,
  requestId,
  onClose,
  run,
}: FormProps) {
  const [type, setType] = useState<ReturnResolutionType | ''>('');
  const [items, setItems] = useState('');
  const [shipping, setShipping] = useState('');
  const [instruction, setInstruction] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const itemsCap = formatMoney(r.refundCap.itemsMinor);
  const shippingCap = formatMoney(r.refundCap.shippingMinor);
  // Show the server's refusal with the locale's money format (the API states it in EGP).
  const serverCap = (pointer: string, cap: string) =>
    fieldErrors[pointer] ? t('ret.res.overCap', { cap }) : undefined;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const e: Record<string, string> = {};
    const body: Record<string, unknown> = { type };
    if (!type) e.type = t('ret.form.required');
    if (type === 'REFUND_DECISION') {
      const a = inputToMinor(items, false);
      const b = inputToMinor(shipping, false);
      if (!a.ok) e.items = a.message;
      else if (BigInt(a.minor) > BigInt(r.refundCap.itemsMinor))
        e.items = t('ret.res.overCap', { cap: itemsCap });
      if (!b.ok) e.shipping = b.message;
      else if (BigInt(b.minor) > BigInt(r.refundCap.shippingMinor))
        e.shipping = t('ret.res.overCap', { cap: shippingCap });
      if (a.ok && b.ok && BigInt(a.minor) + BigInt(b.minor) === 0n) e.items = t('ret.res.zero');
      if (a.ok) body.refundDecisionMinor = a.minor;
      if (b.ok) body.shippingRefundDecisionMinor = b.minor;
    }
    if (type === 'EXCHANGE_INSTRUCTION' || type === 'STORE_CREDIT_NOTE') {
      const text = instruction.trim();
      if (!text) e.instruction = t('ret.form.required');
      else body.instructionText = text;
    }
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    run('resolution', body, 'RECORD_RESOLUTION');
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      {error ? <ErrorSummary messages={[error]} requestId={requestId} /> : null}
      <Notice tone="info">
        {t('ret.res.noMoneyHelp')} {t('ret.res.noSettlementLink')}
      </Notice>
      <SelectField
        label={t('ret.res.type')}
        error={errors.type}
        value={type}
        onChange={(e) => setType(e.target.value as ReturnResolutionType | '')}
        options={[
          { value: '', label: t('ret.res.chooseType') },
          ...RETURN_RESOLUTION_TYPES.map((c) => ({
            value: c,
            label: t(`ret.resolution.${c}` as MessageKey),
          })),
        ]}
      />
      {type === 'REFUND_DECISION' ? (
        <>
          <TextField
            inputMode="decimal"
            label={t('ret.res.items')}
            help={t('ret.res.itemsHelp', { cap: itemsCap })}
            error={errors.items ?? serverCap('/refundDecisionMinor', itemsCap)}
            value={items}
            onChange={(e) => setItems(e.target.value)}
          />
          <TextField
            inputMode="decimal"
            label={t('ret.res.shipping')}
            help={t('ret.res.shippingHelp', { cap: shippingCap })}
            error={errors.shipping ?? serverCap('/shippingRefundDecisionMinor', shippingCap)}
            value={shipping}
            onChange={(e) => setShipping(e.target.value)}
          />
        </>
      ) : null}
      {type === 'EXCHANGE_INSTRUCTION' || type === 'STORE_CREDIT_NOTE' ? (
        <TextAreaField
          label={t('ret.res.instruction')}
          help={t(`ret.res.instructionHelp.${type}` as MessageKey)}
          error={errors.instruction ?? fieldErrors['/instructionText']}
          maxLength={2000}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
        />
      ) : null}
      <FormButtons pending={pending} onClose={onClose} />
    </form>
  );
}
