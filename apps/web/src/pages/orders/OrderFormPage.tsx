import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  PAYMENT_METHODS,
  amountRuleViolations,
  computeAmounts,
  formatMinor,
  type CreateOrderRequest,
  type Order,
  type PaymentMethod,
  type UpdateOrderRequest,
} from '@orderbridge/contracts';
import { ApiError, api } from '../../api/client';
import { useIdempotencyKey } from '../../api/idempotency';
import { ErrorState } from '../../components/states';
import {
  Button,
  ErrorSummary,
  Notice,
  PageHeader,
  Panel,
  SelectField,
  SkeletonRows,
  TextField,
} from '../../components/ui';
import { t, zoneLabel, type MessageKey } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import { useOrder } from './api';
import { formatMoney, inputToMinor, minorToInput } from './money';
import { isoToZonedLocal, zonedLocalToIso } from './zoned';

interface ItemDraft {
  key: string;
  name: string;
  sku: string;
  quantity: string;
  price: string;
}

interface Draft {
  replaceCustomer: boolean;
  name: string;
  phone: string;
  line1: string;
  city: string;
  governorate: string;
  items: ItemDraft[];
  paymentMethod: PaymentMethod;
  placedAt: string;
  shipping: string;
  discount: string;
  cod: string;
  prepaid: string;
}

type Errors = Record<string, string>;

const newItem = (): ItemDraft => ({
  key: crypto.randomUUID(),
  name: '',
  sku: '',
  quantity: '1',
  price: '',
});

function emptyDraft(timezone: string): Draft {
  return {
    replaceCustomer: true,
    name: '',
    phone: '',
    line1: '',
    city: '',
    governorate: '',
    items: [newItem()],
    paymentMethod: 'COD',
    placedAt: isoToZonedLocal(new Date().toISOString(), timezone),
    shipping: '',
    discount: '',
    cod: '',
    prepaid: '',
  };
}

function draftFromOrder(order: Order, timezone: string): Draft {
  const a = order.amounts;
  return {
    // Contact details arrive masked, so they cannot be pre-filled; they are replaced only on request.
    replaceCustomer: false,
    name: order.customer.displayName,
    phone: '',
    line1: '',
    city: order.customer.address?.city ?? '',
    governorate: order.customer.address?.governorate ?? '',
    items: order.items.map((item) => ({
      key: item.id,
      name: item.name,
      sku: item.sku ?? '',
      quantity: String(item.quantity),
      price: minorToInput(item.unitPriceMinor),
    })),
    paymentMethod: order.paymentMethod,
    placedAt: isoToZonedLocal(order.placedAt, timezone),
    shipping: minorToInput(a.shippingChargedToCustomerMinor),
    discount: minorToInput(a.discountMinor),
    cod: minorToInput(a.codAmountDueMinor),
    prepaid: minorToInput(a.prepaidAmountMinor),
  };
}

const QUANTITY = /^[0-9]{1,6}$/;
const VIOLATION_MESSAGE: Record<string, MessageKey> = {
  DISCOUNT_TOO_LARGE: 'orderForm.discountTooLarge',
  COD_ON_PREPAID: 'orderForm.codOnPrepaid',
  AMOUNT_TOO_LARGE: 'orderForm.tooLarge',
};

/** Client checks mirror the server's; they only save a round trip. The API validates everything again. */
function validate(
  draft: Draft,
  timezone: string,
): { errors: Errors; body: CreateOrderRequest | null } {
  const errors: Errors = {};
  const money = (field: 'shipping' | 'discount' | 'cod' | 'prepaid') => {
    const result = inputToMinor(draft[field], false);
    if (!result.ok) errors[field] = result.message;
    return result.ok ? result.minor : '0';
  };
  if (draft.replaceCustomer && !draft.name.trim()) errors.name = t('orderForm.required');
  const items = draft.items.map((item, i) => {
    if (!item.name.trim()) errors[`items.${i}.name`] = t('orderForm.required');
    const qty = QUANTITY.test(item.quantity.trim()) ? parseInt(item.quantity.trim(), 10) : 0;
    if (qty < 1 || qty > 100_000) errors[`items.${i}.quantity`] = t('orderForm.quantity');
    const price = inputToMinor(item.price, true);
    if (!price.ok) errors[`items.${i}.price`] = price.message;
    return {
      name: item.name.trim(),
      ...(item.sku.trim() ? { sku: item.sku.trim() } : {}),
      quantity: qty,
      unitPriceMinor: price.ok ? price.minor : '0',
    };
  });
  const placedAt = zonedLocalToIso(draft.placedAt, timezone);
  if (!placedAt) errors.placedAt = t('orderForm.date');
  const body: CreateOrderRequest = {
    customer: {
      name: draft.name.trim(),
      ...(draft.phone.trim() ? { phone: draft.phone.trim() } : {}),
      ...(draft.line1.trim() || draft.city.trim() || draft.governorate.trim()
        ? {
            address: {
              ...(draft.line1.trim() ? { line1: draft.line1.trim() } : {}),
              ...(draft.city.trim() ? { city: draft.city.trim() } : {}),
              ...(draft.governorate.trim() ? { governorate: draft.governorate.trim() } : {}),
            },
          }
        : {}),
    },
    items,
    paymentMethod: draft.paymentMethod,
    shippingChargedToCustomerMinor: money('shipping'),
    discountMinor: money('discount'),
    codAmountDueMinor: money('cod'),
    prepaidAmountMinor: money('prepaid'),
    currency: 'EGP',
    placedAt: placedAt ?? '',
  };
  if (Object.keys(errors).length === 0) {
    for (const violation of amountRuleViolations({
      ...toAmountInputs(body),
      paymentMethod: body.paymentMethod,
    })) {
      const field =
        violation === 'DISCOUNT_TOO_LARGE'
          ? 'discount'
          : violation === 'COD_ON_PREPAID'
            ? 'cod'
            : 'shipping';
      errors[field] = t(VIOLATION_MESSAGE[violation] ?? 'orderForm.invalidAmount');
    }
  }
  return { errors, body: Object.keys(errors).length === 0 ? body : null };
}

function toAmountInputs(body: CreateOrderRequest) {
  return {
    items: body.items.map((i) => ({
      quantity: i.quantity,
      unitPriceMinor: BigInt(i.unitPriceMinor),
    })),
    shippingChargedToCustomerMinor: BigInt(body.shippingChargedToCustomerMinor),
    discountMinor: BigInt(body.discountMinor),
    codAmountDueMinor: BigInt(body.codAmountDueMinor),
    prepaidAmountMinor: BigInt(body.prepaidAmountMinor),
  };
}

/** Live totals from whatever currently parses; unparseable amounts count as zero until fixed. */
function liveTotals(draft: Draft) {
  const minor = (text: string) => {
    const r = inputToMinor(text, false);
    return r.ok ? BigInt(r.minor) : 0n;
  };
  const amounts = computeAmounts({
    items: draft.items.map((i) => ({
      quantity: QUANTITY.test(i.quantity.trim()) ? parseInt(i.quantity.trim(), 10) : 0,
      unitPriceMinor: minor(i.price),
    })),
    shippingChargedToCustomerMinor: minor(draft.shipping),
    discountMinor: minor(draft.discount),
    codAmountDueMinor: minor(draft.cod),
    prepaidAmountMinor: minor(draft.prepaid),
  });
  return { ...amounts, paid: minor(draft.cod) + minor(draft.prepaid) };
}

/** `/customer/address/line1` → `line1`, `/items/0/unitPriceMinor` → `items.0.price`. */
function pointerToField(pointer: string): string {
  const parts = pointer.replace(/^\//, '').split('/');
  if (parts[0] === 'customer')
    return parts[parts.length - 1] === 'name' ? 'name' : (parts[parts.length - 1] ?? '');
  if (parts[0] === 'items' && parts[1] !== undefined) {
    const leaf = parts[2] === 'unitPriceMinor' ? 'price' : parts[2];
    return leaf ? `items.${parts[1]}.${leaf}` : 'items';
  }
  const map: Record<string, string> = {
    shippingChargedToCustomerMinor: 'shipping',
    discountMinor: 'discount',
    codAmountDueMinor: 'cod',
    prepaidAmountMinor: 'prepaid',
  };
  return map[parts[0] ?? ''] ?? parts[0] ?? '';
}

/** Edit sends only what changed, so the order history names real changes (M2-D3). */
function changesFrom(
  order: Order,
  body: CreateOrderRequest,
  replaceCustomer: boolean,
): UpdateOrderRequest {
  const update: UpdateOrderRequest = { expectedVersion: order.version };
  const a = order.amounts;
  if (replaceCustomer) update.customer = body.customer;
  const before = order.items.map((i) => ({
    name: i.name,
    ...(i.sku ? { sku: i.sku } : {}),
    quantity: i.quantity,
    unitPriceMinor: i.unitPriceMinor,
  }));
  if (JSON.stringify(before) !== JSON.stringify(body.items)) update.items = body.items;
  if (body.paymentMethod !== order.paymentMethod) update.paymentMethod = body.paymentMethod;
  if (body.shippingChargedToCustomerMinor !== a.shippingChargedToCustomerMinor) {
    update.shippingChargedToCustomerMinor = body.shippingChargedToCustomerMinor;
  }
  if (body.discountMinor !== a.discountMinor) update.discountMinor = body.discountMinor;
  if (body.codAmountDueMinor !== a.codAmountDueMinor)
    update.codAmountDueMinor = body.codAmountDueMinor;
  if (body.prepaidAmountMinor !== a.prepaidAmountMinor)
    update.prepaidAmountMinor = body.prepaidAmountMinor;
  // The form works in whole minutes; an unchanged field must not count as a change of seconds.
  const minute = (iso: string) => Math.floor(new Date(iso).getTime() / 60_000);
  if (minute(body.placedAt) !== minute(order.placedAt)) update.placedAt = body.placedAt;
  return update;
}

/* ---------- Pages ---------- */

export function OrderCreatePage() {
  useTitle(t('orderForm.newTitle'));
  const { id, timezone, query } = useWorkspace();
  if (query.isPending) return <SkeletonRows rows={8} />;
  return <OrderForm workspaceId={id} timezone={timezone} order={null} />;
}

export function OrderEditPage() {
  const { orderId = '' } = useParams();
  const { id, timezone, query } = useWorkspace();
  const order = useOrder(id, orderId);
  useTitle(
    order.data
      ? t('orderForm.editTitle', { number: order.data.data.orderNumber })
      : t('orders.title'),
  );
  if (order.isPending || query.isPending) return <SkeletonRows rows={8} />;
  if (order.isError) return <ErrorState error={order.error} onRetry={() => void order.refetch()} />;
  if (!order.data.data.capabilities.canEdit) {
    return (
      <Notice tone="warning">
        {t('orderForm.notEditable')}{' '}
        <Link to=".." relative="path" className="font-medium underline underline-offset-2">
          {t('order.back')}
        </Link>
      </Notice>
    );
  }
  return <OrderForm workspaceId={id} timezone={timezone} order={order.data.data} />;
}

function OrderForm({
  workspaceId,
  timezone,
  order,
}: {
  workspaceId: string;
  timezone: string;
  order: Order | null;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const summaryId = useId();
  const [draft, setDraft] = useState<Draft>(() =>
    order ? draftFromOrder(order, timezone) : emptyDraft(timezone),
  );
  const [errors, setErrors] = useState<Errors>({});
  const [attempted, setAttempted] = useState(false);
  const idempotency = useIdempotencyKey();
  const nameRefs = useRef<Map<string, HTMLInputElement>>(new Map());

  const save = useMutation({
    mutationFn: (body: CreateOrderRequest | UpdateOrderRequest) =>
      order
        ? api<{ data: Order }>('PATCH', `/workspaces/${workspaceId}/orders/${order.id}`, { body })
        : api<{ data: Order }>('POST', `/workspaces/${workspaceId}/orders`, {
            body,
            idempotencyKey: idempotency.keyFor(body),
          }),
    onSuccess: (res) => {
      idempotency.reset();
      void queryClient.invalidateQueries({ queryKey: ['orders', workspaceId] });
      queryClient.setQueryData(['order', workspaceId, res.data.id], res);
      void queryClient.invalidateQueries({
        queryKey: ['order-timeline', workspaceId, res.data.id],
      });
      void navigate(order ? '..' : `../${res.data.id}`, { relative: 'path' });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.fieldErrors.length > 0) {
        const next: Errors = {};
        for (const e of error.fieldErrors) next[pointerToField(e.pointer)] ??= e.message;
        setErrors(next);
      }
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT' && order) {
        void queryClient.invalidateQueries({ queryKey: ['order', workspaceId, order.id] });
      }
    },
  });

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const setItem = (index: number, patch: Partial<ItemDraft>) =>
    setDraft((d) => ({
      ...d,
      items: d.items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }));
  const addItem = () => {
    const item = newItem();
    setDraft((d) => ({ ...d, items: [...d.items, item] }));
    // Move focus to the new item's first field (keyboard and screen-reader users land on it).
    requestAnimationFrame(() => nameRefs.current.get(item.key)?.focus());
  };
  const removeItem = (index: number) =>
    setDraft((d) => ({ ...d, items: d.items.filter((_, i) => i !== index) }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    setAttempted(true);
    const result = validate(draft, timezone);
    setErrors(result.errors);
    if (!result.body) return;
    save.mutate(order ? changesFrom(order, result.body, draft.replaceCustomer) : result.body);
  };

  const totals = liveTotals(draft);
  const err = (key: string) => (attempted || save.isError ? errors[key] : undefined);
  const serverMessage =
    save.error instanceof ApiError && save.error.fieldErrors.length === 0
      ? save.error.code === 'VERSION_CONFLICT'
        ? t('order.conflict')
        : save.error.detail
      : '';
  const summary = [...new Set(Object.values(errors))];
  if (serverMessage) summary.push(serverMessage);
  const showCustomer = !order || draft.replaceCustomer;

  return (
    <>
      <PageHeader
        title={
          order ? t('orderForm.editTitle', { number: order.orderNumber }) : t('orderForm.newTitle')
        }
        description={t('orderForm.intro')}
      />
      <form onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-4">
        {attempted || save.isError ? (
          <ErrorSummary
            messages={summary}
            requestId={save.error instanceof ApiError ? save.error.requestId : undefined}
          />
        ) : null}

        <Panel title={t('orderForm.customer')} titleId={`${summaryId}-customer`}>
          {order ? (
            <label className="mb-3 flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                className="size-4"
                checked={draft.replaceCustomer}
                onChange={(e) => set('replaceCustomer', e.target.checked)}
              />
              {t('orderForm.replaceCustomer')}
            </label>
          ) : null}
          {order && !draft.replaceCustomer ? (
            <p className="text-text-muted">{t('orderForm.customerUnchanged')}</p>
          ) : null}
          {showCustomer ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField
                label={t('orderForm.name')}
                required
                maxLength={120}
                autoComplete="off"
                value={draft.name}
                error={err('name')}
                onChange={(e) => set('name', e.target.value)}
              />
              <TextField
                label={t('orderForm.phone')}
                help={t('orderForm.phoneHelp')}
                type="tel"
                maxLength={40}
                autoComplete="off"
                value={draft.phone}
                error={err('phone')}
                onChange={(e) => set('phone', e.target.value)}
              />
              <div className="sm:col-span-2">
                <TextField
                  label={t('orderForm.line1')}
                  maxLength={200}
                  autoComplete="off"
                  value={draft.line1}
                  error={err('line1')}
                  onChange={(e) => set('line1', e.target.value)}
                />
              </div>
              <TextField
                label={t('orderForm.city')}
                maxLength={80}
                value={draft.city}
                error={err('city')}
                onChange={(e) => set('city', e.target.value)}
              />
              <TextField
                label={t('orderForm.governorate')}
                maxLength={80}
                value={draft.governorate}
                error={err('governorate')}
                onChange={(e) => set('governorate', e.target.value)}
              />
            </div>
          ) : null}
        </Panel>

        <Panel title={t('orderForm.items')} titleId={`${summaryId}-items`}>
          <div className="flex flex-col gap-4">
            {draft.items.map((item, i) => (
              <fieldset key={item.key} className="rounded-panel border border-border-divider p-3">
                <legend className="px-1 text-label font-semibold">
                  {t('orderForm.itemLegend', { n: i + 1 })}
                </legend>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
                  <div className="sm:col-span-4">
                    <TextField
                      ref={(el) => {
                        if (el) nameRefs.current.set(item.key, el);
                        else nameRefs.current.delete(item.key);
                      }}
                      label={t('orderForm.itemName')}
                      required
                      maxLength={200}
                      value={item.name}
                      error={err(`items.${i}.name`)}
                      onChange={(e) => setItem(i, { name: e.target.value })}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <TextField
                      label={t('orderForm.itemSku')}
                      maxLength={64}
                      value={item.sku}
                      error={err(`items.${i}.sku`)}
                      onChange={(e) => setItem(i, { sku: e.target.value })}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <TextField
                      label={t('orderForm.itemQty')}
                      inputMode="numeric"
                      required
                      value={item.quantity}
                      error={err(`items.${i}.quantity`)}
                      onChange={(e) => setItem(i, { quantity: e.target.value })}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <TextField
                      label={t('orderForm.itemPrice')}
                      inputMode="decimal"
                      required
                      value={item.price}
                      error={err(`items.${i}.price`)}
                      onChange={(e) => setItem(i, { price: e.target.value })}
                    />
                  </div>
                  <div className="flex items-end sm:col-span-2">
                    {draft.items.length > 1 ? (
                      <Button variant="ghost" onClick={() => removeItem(i)}>
                        <Trash2 aria-hidden="true" className="size-4" />
                        {t('orderForm.removeItem', { n: i + 1 })}
                      </Button>
                    ) : null}
                  </div>
                </div>
              </fieldset>
            ))}
            {draft.items.length < 100 ? (
              <div>
                <Button variant="secondary" onClick={addItem}>
                  <Plus aria-hidden="true" className="size-4" />
                  {t('orderForm.addItem')}
                </Button>
              </div>
            ) : null}
          </div>
        </Panel>

        <Panel title={t('orderForm.payment')} titleId={`${summaryId}-payment`}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <SelectField
              label={t('orderForm.paymentMethod')}
              value={draft.paymentMethod}
              onChange={(e) => set('paymentMethod', e.target.value as PaymentMethod)}
              options={PAYMENT_METHODS.map((p) => ({
                value: p,
                label: t(`payment.${p}` as MessageKey),
              }))}
            />
            <TextField
              label={t('orderForm.placedAt', { zone: zoneLabel(timezone) })}
              type="datetime-local"
              required
              value={draft.placedAt}
              error={err('placedAt')}
              onChange={(e) => set('placedAt', e.target.value)}
            />
            <TextField
              label={t('orderForm.shipping')}
              inputMode="decimal"
              value={draft.shipping}
              error={err('shipping')}
              onChange={(e) => set('shipping', e.target.value)}
            />
            <TextField
              label={t('orderForm.discount')}
              inputMode="decimal"
              value={draft.discount}
              error={err('discount')}
              onChange={(e) => set('discount', e.target.value)}
            />
            <div className="flex flex-col gap-2">
              <TextField
                label={t('orderForm.cod')}
                help={t('orderForm.codHelp')}
                inputMode="decimal"
                value={draft.cod}
                error={err('cod')}
                onChange={(e) => set('cod', e.target.value)}
              />
              {draft.paymentMethod === 'COD' && totals.orderTotalMinor >= 0n ? (
                <div>
                  <Button
                    variant="ghost"
                    onClick={() =>
                      setDraft((d) => ({
                        ...d,
                        cod: formatMinor(totals.orderTotalMinor).replace(/,/g, ''),
                        prepaid: '',
                      }))
                    }
                  >
                    {t('orderForm.useTotal')}
                  </Button>
                </div>
              ) : null}
            </div>
            <TextField
              label={t('orderForm.prepaid')}
              inputMode="decimal"
              value={draft.prepaid}
              error={err('prepaid')}
              onChange={(e) => set('prepaid', e.target.value)}
            />
          </div>
        </Panel>

        <Panel title={t('orderForm.summary')} titleId={`${summaryId}-summary`}>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
            <dt className="text-text-muted">{t('orderForm.subtotal')}</dt>
            <dd className="text-end tabular-nums">
              {formatMoney(totals.itemsSubtotalMinor.toString())}
            </dd>
            <dt className="font-semibold">{t('orderForm.total')}</dt>
            <dd className="text-end font-semibold tabular-nums">
              {totals.orderTotalMinor < 0n ? '—' : formatMoney(totals.orderTotalMinor.toString())}
            </dd>
          </dl>
          <div className="mt-3" aria-live="polite">
            {totals.totalsConsistent ? (
              <Notice tone="success">{t('orderForm.summaryOk')}</Notice>
            ) : (
              <Notice tone="warning">
                {t('orderForm.summaryMismatch', {
                  paid: formatMoney(totals.paid.toString()),
                  total:
                    totals.orderTotalMinor < 0n
                      ? '—'
                      : formatMoney(totals.orderTotalMinor.toString()),
                })}
              </Notice>
            )}
          </div>
        </Panel>

        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            size="lg"
            pending={save.isPending}
            pendingLabel={t('orderForm.saving')}
          >
            {order ? t('orderForm.saveEdit') : t('orderForm.save')}
          </Button>
          <Link
            to=".."
            relative="path"
            className="inline-flex min-h-11 items-center rounded-control px-4 font-medium text-text hover:bg-surface-subtle"
          >
            {t('orderForm.cancel')}
          </Link>
        </div>
      </form>
    </>
  );
}
