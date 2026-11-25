import '../../i18n/operations';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  RETURN_REASON_CODES,
  type CreateReturnRequest,
  type Return,
  type ReturnReasonCode,
  type Returnable,
} from '@orderbridge/contracts';
import { ApiError, api } from '../../api/client';
import { useIdempotencyKey } from '../../api/idempotency';
import { ErrorState, NotFoundState } from '../../components/states';
import {
  Button,
  ErrorSummary,
  Notice,
  PageHeader,
  Panel,
  SelectField,
  SkeletonRows,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { formatDateTime, t, zoneLabel, type MessageKey } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import { fieldErrorsByPointer, returnErrorMessage, useReturnable } from './api';

interface Line {
  qty: string;
  reason: ReturnReasonCode | '';
  note: string;
}

const BACK =
  'inline-flex min-h-9 items-center gap-2 text-sm font-medium text-action-text underline underline-offset-2 pointer-coarse:min-h-11';

/** SCR-12 "start a return" (FR-029/FR-030). Caps are re-checked by the API under row locks. */
export function CreateReturnPage() {
  const { orderId = '' } = useParams();
  const { id: workspaceId, timezone } = useWorkspace();
  const returnable = useReturnable(workspaceId, orderId);
  useTitle(
    returnable.data
      ? t('ret.create.title', { number: returnable.data.data.orderNumber })
      : t('ret.title'),
  );
  if (returnable.isPending) return <SkeletonRows rows={6} />;
  if (returnable.isError) {
    if (returnable.error instanceof ApiError && returnable.error.status === 404)
      return <NotFoundState />;
    return <ErrorState error={returnable.error} onRetry={() => void returnable.refetch()} />;
  }
  return (
    <CreateForm returnable={returnable.data.data} workspaceId={workspaceId} timezone={timezone} />
  );
}

function CreateForm({
  returnable: r,
  workspaceId,
  timezone,
}: {
  returnable: Returnable;
  workspaceId: string;
  timezone: string;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const idempotency = useIdempotencyKey();
  const [lines, setLines] = useState<Record<string, Line>>(() =>
    Object.fromEntries(
      r.items.map((item) => [item.orderItemId, { qty: '0', reason: '', note: '' }]),
    ),
  );
  const [override, setOverride] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState<string[]>([]);
  const delivered = r.eligibility === 'DELIVERED';
  const canSubmit = delivered || r.canOverride;
  const anyLeft = r.items.some((item) => item.returnableQty > 0);

  const create = useMutation({
    mutationFn: (body: CreateReturnRequest) =>
      api<{ data: Return }>('POST', `/workspaces/${workspaceId}/orders/${r.orderId}/returns`, {
        body,
        idempotencyKey: idempotency.keyFor(body),
      }),
    onSuccess: (res) => {
      idempotency.reset();
      void queryClient.invalidateQueries({ queryKey: ['returns', workspaceId] });
      void queryClient.invalidateQueries({ queryKey: ['returnable', workspaceId, r.orderId] });
      void queryClient.invalidateQueries({ queryKey: ['order', workspaceId, r.orderId] });
      void queryClient.invalidateQueries({ queryKey: ['order-timeline', workspaceId, r.orderId] });
      queryClient.setQueryData(['return', workspaceId, res.data.id], res);
      void navigate(`/w/${workspaceId}/returns/${res.data.id}`, {
        state: { created: res.data.returnNumber },
      });
    },
    onError: (error, body) => {
      // Map `/items/{index}/…` back to the line it came from; the request only carries chosen lines.
      const byPointer = fieldErrorsByPointer(error);
      const next: Record<string, string> = {};
      for (const [pointer, message] of Object.entries(byPointer)) {
        const match = /^\/items\/(\d+)\/(\w+)$/.exec(pointer);
        const item = match ? body.items[Number(match[1])] : undefined;
        if (match && item) {
          const field =
            match[2] === 'reasonNote' ? 'note' : match[2] === 'reasonCode' ? 'reason' : 'qty';
          next[`${item.orderItemId}.${field}`] = message;
        } else if (pointer === '/deliveryOverrideReason') next.override = message;
      }
      setErrors(next);
      setSummary([returnErrorMessage(error)]);
      // Units may have been taken by another return meanwhile: load the latest counts.
      void queryClient.invalidateQueries({ queryKey: ['returnable', workspaceId, r.orderId] });
    },
  });

  const update = (id: string, patch: Partial<Line>) =>
    setLines((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? { qty: '0', reason: '', note: '' }), ...patch },
    }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const e: Record<string, string> = {};
    const items: CreateReturnRequest['items'] = [];
    for (const item of r.items) {
      const line = lines[item.orderItemId];
      if (!line) continue;
      const raw = line.qty.trim();
      const qty = raw === '' ? 0 : Number(raw);
      if (!Number.isInteger(qty) || qty < 0) {
        e[`${item.orderItemId}.qty`] = t('ret.receipt.notWhole');
        continue;
      }
      if (qty === 0) continue;
      if (qty > item.returnableQty) {
        e[`${item.orderItemId}.qty`] = t('ret.create.tooMany', { count: item.returnableQty });
      }
      if (!line.reason) e[`${item.orderItemId}.reason`] = t('ret.form.required');
      const note = line.note.trim();
      if (line.reason === 'OTHER' && !note) e[`${item.orderItemId}.note`] = t('ret.form.required');
      if (line.reason) {
        items.push({
          orderItemId: item.orderItemId,
          quantity: qty,
          reasonCode: line.reason,
          ...(note ? { reasonNote: note } : {}),
        });
      }
    }
    const messages: string[] = [];
    if (items.length === 0 && Object.keys(e).length === 0) messages.push(t('ret.create.pickOne'));
    const overrideReason = override.trim();
    if (!delivered && !overrideReason) e.override = t('ret.form.required');
    setErrors(e);
    setSummary(messages);
    if (Object.keys(e).length > 0 || messages.length > 0) return;
    create.mutate({ items, ...(delivered ? {} : { deliveryOverrideReason: overrideReason }) });
  };

  const orderPath = `/w/${workspaceId}/orders/${r.orderId}`;
  return (
    <>
      <Link to={orderPath} className={BACK}>
        <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        {t('ret.create.back', { number: r.orderNumber })}
      </Link>
      <PageHeader
        title={t('ret.create.title', { number: r.orderNumber })}
        description={t('ret.create.intro')}
      />

      <div className="flex max-w-4xl flex-col gap-4">
        {r.deliveredAt ? (
          <p>
            {t('ret.create.delivered', {
              date: `${formatDateTime(r.deliveredAt, timezone)} (${zoneLabel(timezone)})`,
            })}{' '}
            {t('ret.create.window', { days: r.windowDays })}
          </p>
        ) : null}
        {r.outsideWindow ? (
          <Notice tone="warning">{t('ret.create.outsideWindow', { days: r.windowDays })}</Notice>
        ) : null}
        {!delivered ? (
          <Notice tone={r.canOverride ? 'warning' : 'info'}>
            {t(`ret.create.eligibility.${r.eligibility}` as MessageKey)}
            {r.canOverride ? <> {t('ret.create.overrideOffer')}</> : null}
          </Notice>
        ) : null}
        {canSubmit && !anyLeft ? <Notice tone="info">{t('ret.create.noneLeft')}</Notice> : null}

        {canSubmit && anyLeft ? (
          <form onSubmit={submit} noValidate className="flex flex-col gap-4">
            {summary.length > 0 || create.isError ? (
              <ErrorSummary
                messages={summary.filter(Boolean)}
                requestId={create.error instanceof ApiError ? create.error.requestId : undefined}
              />
            ) : null}
            {!delivered ? (
              <TextAreaField
                label={t('ret.create.overrideReason')}
                help={t('ret.form.reasonHelp')}
                error={errors.override}
                maxLength={500}
                value={override}
                onChange={(e) => setOverride(e.target.value)}
              />
            ) : null}
            <fieldset className="flex flex-col gap-3">
              <legend className="text-section-title font-semibold">
                {t('ret.create.itemsLegend')}
              </legend>
              <p className="text-helper text-text-muted">{t('ret.create.itemsHelp')}</p>
              {r.items.map((item) => {
                const line = lines[item.orderItemId] ?? { qty: '0', reason: '', note: '' };
                const chosen = Number(line.qty) > 0;
                return (
                  <Panel key={item.orderItemId}>
                    <p className="font-medium">
                      <bdi>{item.name}</bdi>
                      {item.sku ? (
                        <span className="ms-2 font-mono text-helper text-text-muted">
                          <bdi>{item.sku}</bdi>
                        </span>
                      ) : null}
                    </p>
                    <p className="mb-2 text-helper text-text-muted">
                      {t('ret.col.ordered')}: {item.orderedQty} · {t('ret.col.inReturns')}:{' '}
                      {item.reservedQty} · {t('ret.col.returnable')}: {item.returnableQty}
                    </p>
                    {item.returnableQty === 0 ? (
                      <p className="text-text-muted">{t('ret.create.noneLeft')}</p>
                    ) : (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <TextField
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={item.returnableQty}
                          step={1}
                          label={t('ret.create.qty', { name: item.name })}
                          help={t('ret.create.qtyHelp', { count: item.returnableQty })}
                          error={errors[`${item.orderItemId}.qty`]}
                          value={line.qty}
                          onChange={(e) => update(item.orderItemId, { qty: e.target.value })}
                        />
                        {chosen ? (
                          <SelectField
                            label={t('ret.create.reason', { name: item.name })}
                            error={errors[`${item.orderItemId}.reason`]}
                            value={line.reason}
                            onChange={(e) =>
                              update(item.orderItemId, {
                                reason: e.target.value as ReturnReasonCode | '',
                              })
                            }
                            options={[
                              { value: '', label: t('ret.create.chooseReason') },
                              ...RETURN_REASON_CODES.map((code) => ({
                                value: code,
                                label: t(`ret.reason.${code}` as MessageKey),
                              })),
                            ]}
                          />
                        ) : null}
                        {chosen ? (
                          <TextField
                            label={t('ret.create.reasonNote', { name: item.name })}
                            help={t('ret.create.reasonNoteHelp')}
                            error={errors[`${item.orderItemId}.note`]}
                            maxLength={500}
                            value={line.note}
                            onChange={(e) => update(item.orderItemId, { note: e.target.value })}
                          />
                        ) : null}
                      </div>
                    )}
                  </Panel>
                );
              })}
            </fieldset>
            <div>
              <Button type="submit" pending={create.isPending} pendingLabel={t('common.saving')}>
                {t('ret.create.submit')}
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    </>
  );
}
