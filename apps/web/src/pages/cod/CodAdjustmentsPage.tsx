import '../../i18n/operations';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import {
  COD_ADJUSTMENT_STATUSES,
  canReach,
  type CodAdjustment,
  type ShipmentListResponse,
} from '@orderbridge/contracts';
import { api } from '../../api/client';
import { useSession } from '../../auth/session';
import { useIdempotencyKey } from '../../api/idempotency';
import { FormDialog } from '../../components/ConfirmDialog';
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
  TextAreaField,
  TextField,
} from '../../components/ui';
import { formatDateTime, t, zoneLabel, type MessageKey } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import { formatMoney, inputToMinor } from '../orders/money';
import {
  ADJUSTMENT_MEANING,
  adjustmentLabel,
  adjustmentNumber,
  codErrorMessage,
  isStale,
  useAdjustments,
} from './api';
import { CodSubNav } from './CodSubNav';

type AdjustmentAction = 'SUBMIT' | 'RETURN' | 'APPROVE' | 'FINALIZE' | 'DISCARD';

/**
 * SCR-15: compensating adjustments (FR-042). An adjustment is a reviewed record that corrects what
 * a finalized statement reported; it never moves money. Same review chain as statements.
 */
export function CodAdjustmentsPage() {
  const { id: workspaceId, role, timezone } = useWorkspace();
  const { session } = useSession();
  useTitle(t('cod.adj.title'));
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [acting, setActing] = useState<{ row: CodAdjustment; action: AdjustmentAction } | null>(
    null,
  );
  const [saved, setSaved] = useState('');
  const list = useAdjustments(workspaceId, status);
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ['cod-adjustments', workspaceId] });

  const actionsFor = (row: CodAdjustment): AdjustmentAction[] => {
    const out: AdjustmentAction[] = [];
    const submit = canReach(role, 'cod.batch.submit');
    if (row.status === 'DRAFT' && submit) out.push('SUBMIT', 'DISCARD');
    if (row.status === 'IN_REVIEW' && submit) out.push('RETURN');
    if (row.status === 'IN_REVIEW' && canReach(role, 'cod.batch.approve')) out.push('APPROVE');
    if (row.status === 'APPROVED' && canReach(role, 'cod.batch.finalize')) out.push('FINALIZE');
    return out;
  };

  return (
    <>
      <PageHeader
        eyebrow={t('cod.eyebrow')}
        title={t('cod.adj.title')}
        description={t('cod.adj.intro')}
        actions={
          canReach(role, 'cod.adjustment.create') ? (
            <Button onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" className="size-4" />
              {t('cod.adj.create')}
            </Button>
          ) : null
        }
      />
      <CodSubNav current="adjustments" />

      {saved ? (
        <div className="mb-4">
          <Notice tone="success" live="polite">
            {saved}
          </Notice>
        </div>
      ) : null}

      <div className="mb-4 max-w-xs">
        <SelectField
          label={t('cod.adj.filter')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          options={[
            { value: '', label: t('cod.tab.all') },
            ...COD_ADJUSTMENT_STATUSES.map((s) => ({ value: s, label: adjustmentLabel(s) })),
          ]}
        />
      </div>

      {list.isPending ? (
        <SkeletonRows rows={5} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : list.data.data.length === 0 ? (
        <EmptyState>{status ? t('cod.adj.emptyFiltered') : t('cod.adj.empty')}</EmptyState>
      ) : (
        <DataTable<CodAdjustment>
          card
          label={t('cod.adj.tableLabel')}
          rows={list.data.data}
          rowKey={(r) => r.id}
          minWidth="62rem"
          columns={[
            {
              key: 'number',
              header: t('cod.adj.col.number'),
              nowrap: true,
              cell: (r) => (
                <span className="font-mono font-medium">
                  {adjustmentNumber(r.adjustmentNumber)}
                </span>
              ),
            },
            {
              key: 'shipment',
              header: t('cod.col.tracking'),
              cell: (r) => (
                <span className="flex flex-col">
                  <bdi className="font-mono">{r.shipment.trackingNumber}</bdi>
                  <span className="text-helper text-text-muted">
                    {t('exc.orderRef', { number: r.shipment.orderNumber })}
                  </span>
                </span>
              ),
            },
            {
              key: 'amount',
              header: t('cod.adj.col.amount'),
              align: 'end',
              nowrap: true,
              cell: (r) => <span className="tabular-nums">{formatMoney(r.amountMinor)}</span>,
            },
            {
              key: 'reason',
              header: t('cod.adj.col.reason'),
              cell: (r) => (
                <span className="flex flex-col gap-0.5">
                  <span className="font-mono text-label">{r.reasonCode}</span>
                  <span className="text-helper text-text-muted">{r.note}</span>
                  <span className="text-helper text-text-muted">
                    {t(`cod.adj.source.${r.source}` as MessageKey)}
                    {r.createdBy ? ` · ${r.createdBy.displayName}` : ` · ${t('cod.detail.system')}`}
                  </span>
                </span>
              ),
            },
            {
              key: 'status',
              header: t('cod.col.status'),
              cell: (r) => (
                <StatusBadge
                  meaning={ADJUSTMENT_MEANING[r.status]}
                  label={adjustmentLabel(r.status)}
                />
              ),
            },
            {
              key: 'created',
              header: t('cod.adj.col.created', { zone: zoneLabel(timezone) }),
              nowrap: true,
              cell: (r) => (
                <time dateTime={r.createdAt}>{formatDateTime(r.createdAt, timezone)}</time>
              ),
            },
            {
              key: 'act',
              header: t('cod.col.actions'),
              cell: (r) => {
                const actions = actionsFor(r);
                if (actions.length === 0) return <span className="text-text-muted">—</span>;
                // Same rule as the API (DB-06): the creator, or for a system proposal its submitter.
                const responsible = r.createdBy ?? r.submittedBy;
                const own = !!session && responsible?.id === session.user.id;
                return (
                  <div className="flex flex-wrap gap-1">
                    {actions.map((action) => (
                      <Button
                        key={action}
                        variant={
                          action === 'DISCARD'
                            ? 'danger'
                            : action === 'RETURN'
                              ? 'ghost'
                              : 'secondary'
                        }
                        disabled={action === 'APPROVE' && own}
                        title={
                          action === 'APPROVE' && own
                            ? t(r.createdBy ? 'cod.adj.sodHint' : 'cod.adj.sodHintSubmitted')
                            : undefined
                        }
                        onClick={() => setActing({ row: r, action })}
                      >
                        {t(`cod.reviewAction.${action}` as MessageKey)}
                      </Button>
                    ))}
                  </div>
                );
              },
            },
          ]}
        />
      )}

      {creating ? (
        <CreateAdjustmentDialog
          onClose={() => setCreating(false)}
          onDone={(row) => {
            setCreating(false);
            setSaved(t('cod.adj.created', { number: adjustmentNumber(row.adjustmentNumber) }));
            refresh();
          }}
        />
      ) : null}
      {acting ? (
        <AdjustmentReviewDialog
          row={acting.row}
          action={acting.action}
          onClose={() => setActing(null)}
          onDone={(row) => {
            setActing(null);
            setSaved(
              t('cod.adj.reviewed', {
                number: adjustmentNumber(row.adjustmentNumber),
                status: adjustmentLabel(row.status),
              }),
            );
            refresh();
          }}
          onStale={refresh}
        />
      ) : null}
      <p className="mt-6 text-helper text-text-muted">
        {t('cod.adj.footnote')}{' '}
        <Link to={`/w/${workspaceId}/cod`} className="text-action underline underline-offset-2">
          {t('cod.backToStatements')}
        </Link>
      </p>
    </>
  );
}

function CreateAdjustmentDialog({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (row: CodAdjustment) => void;
}) {
  const { id: workspaceId } = useWorkspace();
  const idempotency = useIdempotencyKey();
  const [tracking, setTracking] = useState('');
  const [search, setSearch] = useState('');
  const [shipmentId, setShipmentId] = useState('');
  const [direction, setDirection] = useState<'DEDUCT' | 'ADD'>('DEDUCT');
  const [amount, setAmount] = useState('');
  const [reasonCode, setReasonCode] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const found = useQuery({
    queryKey: ['cod-adj-shipment-search', workspaceId, search],
    enabled: search !== '',
    queryFn: ({ signal }) =>
      api<ShipmentListResponse>(
        'GET',
        `/workspaces/${workspaceId}/shipments?${new URLSearchParams({ limit: '10', q: search })}`,
        { signal },
      ),
  });

  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ data: CodAdjustment }>('POST', `/workspaces/${workspaceId}/cod/adjustments`, {
        body,
        idempotencyKey: idempotency.keyFor(body),
      }),
    onSuccess: (res) => {
      idempotency.reset();
      onDone(res.data);
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!shipmentId) next.shipment = t('cod.detail.shipmentRequired');
    const parsed = inputToMinor(amount);
    if (!parsed.ok) next.amount = parsed.message;
    else if (parsed.minor === '0') next.amount = t('cod.adj.amountZero');
    const code = reasonCode.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{0,49}$/.test(code)) next.reasonCode = t('cod.adj.reasonCodeHelp');
    if (note.trim().length < 3) next.note = t('cod.detail.reasonRequired');
    setErrors(next);
    if (Object.keys(next).length > 0 || !parsed.ok) return;
    create.mutate({
      shipmentId,
      amountMinor: direction === 'DEDUCT' ? `-${parsed.minor}` : parsed.minor,
      reasonCode: code,
      note: note.trim(),
    });
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('cod.adj.create')}
      description={t('cod.adj.createIntro')}
    >
      <form onSubmit={submit} noValidate className="grid gap-3">
        <div className="flex items-end gap-2">
          <div className="grow">
            <TextField
              label={t('cod.detail.findShipment')}
              value={tracking}
              error={errors.shipment}
              onChange={(e) => setTracking(e.target.value)}
            />
          </div>
          <Button variant="secondary" onClick={() => setSearch(tracking.trim())}>
            {t('cod.detail.search')}
          </Button>
        </div>
        {found.data ? (
          found.data.data.length === 0 ? (
            <p className="text-helper text-text-muted">{t('cod.detail.noShipments')}</p>
          ) : (
            <fieldset className="grid gap-1">
              <legend className="text-label font-medium">{t('cod.detail.pickShipment')}</legend>
              {found.data.data.map((sh) => (
                <label key={sh.id} className="flex min-h-11 items-center gap-2">
                  <input
                    type="radio"
                    name="adj-shipment"
                    className="size-5"
                    checked={shipmentId === sh.id}
                    onChange={() => setShipmentId(sh.id)}
                  />
                  <bdi className="font-mono">{sh.trackingNumber}</bdi>
                  <span className="text-text-muted">
                    {t('exc.orderRef', { number: sh.orderNumber })}
                  </span>
                </label>
              ))}
            </fieldset>
          )
        ) : null}
        <SelectField
          label={t('cod.adj.direction')}
          value={direction}
          onChange={(e) => setDirection(e.target.value as 'DEDUCT' | 'ADD')}
          options={[
            { value: 'DEDUCT', label: t('cod.adj.deduct') },
            { value: 'ADD', label: t('cod.adj.add') },
          ]}
        />
        <TextField
          label={t('cod.adj.amount')}
          inputMode="decimal"
          value={amount}
          error={errors.amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <TextField
          label={t('cod.adj.reasonCode')}
          help={t('cod.adj.reasonCodeHelp')}
          value={reasonCode}
          maxLength={50}
          error={errors.reasonCode}
          onChange={(e) => setReasonCode(e.target.value)}
        />
        <TextAreaField
          label={t('cod.adj.note')}
          value={note}
          maxLength={1000}
          error={errors.note}
          onChange={(e) => setNote(e.target.value)}
        />
        {create.isError ? (
          <Notice tone="danger" live="assertive">
            {codErrorMessage(create.error)}
          </Notice>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('cod.cancel')}
          </Button>
          <Button type="submit" pending={create.isPending} pendingLabel={t('cod.saving')}>
            {t('cod.adj.createSubmit')}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

function AdjustmentReviewDialog({
  row,
  action,
  onClose,
  onDone,
  onStale,
}: {
  row: CodAdjustment;
  action: AdjustmentAction;
  onClose: () => void;
  onDone: (row: CodAdjustment) => void;
  onStale: () => void;
}) {
  const { id: workspaceId } = useWorkspace();
  const idempotency = useIdempotencyKey();
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | undefined>();
  const mutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ data: CodAdjustment }>(
        'POST',
        `/workspaces/${workspaceId}/cod/adjustments/${row.id}/review`,
        { body, idempotencyKey: idempotency.keyFor(body) },
      ),
    onSuccess: (res) => {
      idempotency.reset();
      onDone(res.data);
    },
    onError: (e) => {
      if (isStale(e)) onStale();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (action === 'RETURN' && !comment.trim()) return setError(t('cod.detail.commentRequired'));
    setError(undefined);
    mutation.mutate({
      action,
      expectedVersion: row.version,
      ...(comment.trim() ? { comment: comment.trim() } : {}),
    });
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={`${t(`cod.reviewAction.${action}` as MessageKey)} · ${adjustmentNumber(row.adjustmentNumber)}`}
      description={t('cod.adj.reviewIntro', { amount: formatMoney(row.amountMinor) })}
    >
      <form onSubmit={submit} noValidate className="grid gap-3">
        <p className="text-helper text-text-muted">{t(`cod.reviewHelp.${action}` as MessageKey)}</p>
        <TextAreaField
          label={
            action === 'RETURN' ? t('cod.detail.commentRequiredLabel') : t('cod.detail.comment')
          }
          value={comment}
          maxLength={1000}
          error={error}
          onChange={(e) => setComment(e.target.value)}
        />
        {mutation.isError ? (
          <Notice tone="danger" live="assertive">
            {codErrorMessage(mutation.error)}
          </Notice>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('cod.cancel')}
          </Button>
          <Button
            type="submit"
            variant={action === 'DISCARD' ? 'danger' : 'primary'}
            pending={mutation.isPending}
            pendingLabel={t('cod.saving')}
          >
            {t(`cod.reviewAction.${action}` as MessageKey)}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}
