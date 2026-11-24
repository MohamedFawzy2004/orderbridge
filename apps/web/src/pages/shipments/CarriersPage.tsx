import '../../i18n/operations';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import {
  CARRIER_ADAPTER_MODES,
  CARRIER_CODES,
  MAPPABLE_SHIPMENT_STATUSES,
  normalizeRawStatus,
  type CarrierAccount,
  type StatusMapping,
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
  PageHeader,
  Panel,
  SelectField,
  SkeletonRows,
  TextField,
} from '../../components/ui';
import { t, type MessageKey } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import { shipmentStatusLabel, useCarrierAccounts, useStatusMapping } from './api';

const BACK =
  'mb-3 inline-flex min-h-9 items-center gap-1 text-sm font-medium text-action-text underline-offset-2 hover:underline pointer-coarse:min-h-11';

/** Carriers list with "add carrier" (shipment.manage). */
export function CarriersPage() {
  const { id: workspaceId } = useWorkspace();
  useTitle(t('car.title'));
  const carriers = useCarrierAccounts(workspaceId);
  const [adding, setAdding] = useState(false);
  const titleId = useId();

  return (
    <>
      <Link to=".." relative="path" className={BACK}>
        <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        {t('shp.title')}
      </Link>
      <PageHeader
        title={t('car.title')}
        description={t('car.intro')}
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" className="size-4" />
            {t('car.add')}
          </Button>
        }
      />
      <Panel title={t('car.listLabel')} titleId={titleId}>
        {carriers.isPending ? (
          <SkeletonRows rows={3} />
        ) : carriers.isError ? (
          <ErrorState error={carriers.error} onRetry={() => void carriers.refetch()} />
        ) : carriers.data.data.length === 0 ? (
          <EmptyState>{t('car.empty')}</EmptyState>
        ) : (
          <ul className="flex flex-col divide-y divide-border-divider">
            {carriers.data.data.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <p className="font-medium">
                    <bdi>{c.displayName}</bdi>
                  </p>
                  <p className="text-helper text-text-muted">
                    {t(`car.code.${c.carrierCode}` as MessageKey)} ·{' '}
                    {t(`car.mode.${c.adapterMode}` as MessageKey)} ·{' '}
                    {c.statusMappingVersion > 0
                      ? t('car.version', { version: c.statusMappingVersion })
                      : t('car.noMapping')}
                  </p>
                </div>
                <Link
                  to={c.id}
                  className="font-medium text-action-text underline underline-offset-2"
                >
                  {t('car.editMapping', { name: c.displayName })}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {adding ? (
        <AddCarrierDialog workspaceId={workspaceId} onClose={() => setAdding(false)} />
      ) : null}
    </>
  );
}

function AddCarrierDialog({ workspaceId, onClose }: { workspaceId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [displayName, setDisplayName] = useState('');
  const [carrierCode, setCarrierCode] = useState<string>('GENERIC_CSV');
  const [adapterMode, setAdapterMode] = useState<string>('CSV');
  const [nameError, setNameError] = useState<string | undefined>();
  const idempotency = useIdempotencyKey();
  const create = useMutation({
    mutationFn: (body: Record<string, string>) =>
      api<{ data: CarrierAccount }>('POST', `/workspaces/${workspaceId}/carrier-accounts`, {
        body,
        idempotencyKey: idempotency.keyFor(body),
      }),
    onSuccess: () => {
      idempotency.reset();
      void queryClient.invalidateQueries({ queryKey: ['carrier-accounts', workspaceId] });
      onClose();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!displayName.trim()) {
      setNameError(t('exc.form.required'));
      return;
    }
    setNameError(undefined);
    create.mutate({ displayName: displayName.trim(), carrierCode, adapterMode });
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open && !create.isPending) onClose();
      }}
      title={t('car.addTitle')}
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        {create.isError ? (
          <ErrorSummary
            messages={[create.error instanceof ApiError ? create.error.detail : '']}
            requestId={create.error instanceof ApiError ? create.error.requestId : undefined}
          />
        ) : null}
        <TextField
          label={t('car.name')}
          error={nameError}
          maxLength={80}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
        <SelectField
          label={t('car.code')}
          value={carrierCode}
          onChange={(e) => setCarrierCode(e.target.value)}
          options={CARRIER_CODES.map((c) => ({
            value: c,
            label: t(`car.code.${c}` as MessageKey),
          }))}
        />
        <SelectField
          label={t('car.mode')}
          value={adapterMode}
          onChange={(e) => setAdapterMode(e.target.value)}
          options={CARRIER_ADAPTER_MODES.map((m) => ({
            value: m,
            label: t(`car.mode.${m}` as MessageKey),
          }))}
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={create.isPending} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" pending={create.isPending} pendingLabel={t('common.saving')}>
            {t('car.add')}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

/* ---------- Mapping editor (FR-020): a new complete version each save ---------- */

interface Entry {
  key: string;
  rawCode: string;
  normalizedStatus: string;
}

export function StatusMappingPage() {
  const { carrierAccountId = '' } = useParams();
  const { id: workspaceId } = useWorkspace();
  const carriers = useCarrierAccounts(workspaceId);
  const mapping = useStatusMapping(workspaceId, carrierAccountId);
  const carrier = carriers.data?.data.find((c) => c.id === carrierAccountId);
  // Kept here: the editor remounts on every new version, which would lose its own state.
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  useTitle(t('map.title', { carrier: carrier?.displayName ?? '' }));

  if (mapping.isPending || carriers.isPending) return <SkeletonRows rows={6} />;
  if (mapping.isError)
    return <ErrorState error={mapping.error} onRetry={() => void mapping.refetch()} />;
  return (
    <MappingEditor
      key={mapping.data.data.version}
      workspaceId={workspaceId}
      carrierName={carrier?.displayName ?? ''}
      mapping={mapping.data.data}
      savedVersion={savedVersion}
      onSaved={setSavedVersion}
      onReload={() => void mapping.refetch()}
    />
  );
}

function MappingEditor({
  workspaceId,
  carrierName,
  mapping,
  savedVersion,
  onSaved,
  onReload,
}: {
  workspaceId: string;
  carrierName: string;
  mapping: StatusMapping;
  /** Version this page saved last; its confirmation shows until the next edit. */
  savedVersion: number | null;
  onSaved: (version: number) => void;
  onReload: () => void;
}) {
  const queryClient = useQueryClient();
  const tableId = useId();
  const unmappedId = useId();
  const [entries, setEntriesRaw] = useState<Entry[]>(() =>
    mapping.entries.map((e) => ({ key: crypto.randomUUID(), ...e })),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [edited, setEdited] = useState(false);
  const saved = !edited && savedVersion === mapping.version ? savedVersion : null;
  const idempotency = useIdempotencyKey();
  const base = `/workspaces/${workspaceId}/carrier-accounts/${mapping.carrierAccountId}`;

  // Any edit makes the "saved" notice stale.
  const setEntries = (next: (list: Entry[]) => Entry[]) => {
    setEdited(true);
    setEntriesRaw(next);
  };

  const save = useMutation({
    mutationFn: (body: {
      entries: { rawCode: string; normalizedStatus: string }[];
      basedOnVersion: number;
    }) =>
      api<{ data: StatusMapping }>('POST', `${base}/status-mappings/versions`, {
        body,
        idempotencyKey: idempotency.keyFor(body),
      }),
    onSuccess: (res) => {
      idempotency.reset();
      onSaved(res.data.version);
      // The new version remounts the editor with the saved list.
      queryClient.setQueryData(['status-mapping', workspaceId, mapping.carrierAccountId], res);
      void queryClient.invalidateQueries({ queryKey: ['carrier-accounts', workspaceId] });
    },
  });
  const reevaluate = useMutation({
    mutationFn: () =>
      api<{ data: { jobId: string; alreadyQueued: boolean } }>(
        'POST',
        `${base}/re-evaluate-unmapped`,
        {
          idempotencyKey: crypto.randomUUID(),
        },
      ),
  });

  const update = (key: string, patch: Partial<Entry>) =>
    setEntries((list) => list.map((e) => (e.key === key ? { ...e, ...patch } : e)));
  const add = (rawCode = '') =>
    setEntries((list) => [...list, { key: crypto.randomUUID(), rawCode, normalizedStatus: '' }]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const e: Record<string, string> = {};
    const seen = new Set<string>();
    for (const entry of entries) {
      const code = normalizeRawStatus(entry.rawCode);
      if (!code) e[`${entry.key}:raw`] = t('exc.form.required');
      else if (seen.has(code)) e[`${entry.key}:raw`] = t('map.duplicate');
      seen.add(code);
      if (!entry.normalizedStatus) e[`${entry.key}:status`] = t('exc.form.required');
    }
    setErrors(e);
    if (Object.keys(e).length > 0 || entries.length === 0) return;
    save.mutate({
      entries: entries.map((x) => ({
        rawCode: normalizeRawStatus(x.rawCode),
        normalizedStatus: x.normalizedStatus,
      })),
      basedOnVersion: mapping.version,
    });
  };

  const stale = save.error instanceof ApiError && save.error.status === 409;
  const mapped = new Set(entries.map((e) => normalizeRawStatus(e.rawCode)));

  return (
    <>
      <Link to=".." relative="path" className={BACK}>
        <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        {t('car.title')}
      </Link>
      <PageHeader title={t('map.title', { carrier: carrierName })} description={t('map.intro')} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Panel title={t('map.tableLabel')} titleId={tableId}>
            <form onSubmit={submit} noValidate className="flex flex-col gap-3">
              {saved !== null ? (
                <Notice tone="success" live="polite">
                  {t('map.saved', { version: saved })}
                </Notice>
              ) : null}
              {stale ? (
                <Notice tone="warning" live="assertive">
                  <span className="flex flex-wrap items-center gap-2">
                    {t('map.stale')}
                    <Button variant="secondary" onClick={onReload}>
                      {t('map.reload')}
                    </Button>
                  </span>
                </Notice>
              ) : save.isError ? (
                <ErrorSummary
                  messages={[save.error instanceof ApiError ? save.error.detail : '']}
                  requestId={save.error instanceof ApiError ? save.error.requestId : undefined}
                />
              ) : null}
              {entries.length === 0 ? <EmptyState>{t('map.empty')}</EmptyState> : null}
              <ul className="flex flex-col gap-3">
                {entries.map((entry) => (
                  <li
                    key={entry.key}
                    className="grid grid-cols-1 items-end gap-2 border-b border-border-divider pb-3 sm:grid-cols-[1fr_1fr_auto]"
                  >
                    <TextField
                      label={t('map.raw')}
                      maxLength={64}
                      className="font-mono"
                      error={errors[`${entry.key}:raw`]}
                      value={entry.rawCode}
                      onChange={(e) => update(entry.key, { rawCode: e.target.value })}
                    />
                    <SelectField
                      label={t('map.status')}
                      error={errors[`${entry.key}:status`]}
                      value={entry.normalizedStatus}
                      onChange={(e) => update(entry.key, { normalizedStatus: e.target.value })}
                      options={[
                        { value: '', label: t('map.chooseStatus') },
                        ...MAPPABLE_SHIPMENT_STATUSES.map((s) => ({
                          value: s,
                          label: shipmentStatusLabel(s),
                        })),
                      ]}
                    />
                    <Button
                      variant="ghost"
                      aria-label={t('map.remove', { code: entry.rawCode || '—' })}
                      onClick={() => setEntries((list) => list.filter((e) => e.key !== entry.key))}
                    >
                      <Trash2 aria-hidden="true" className="size-4" />
                    </Button>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => add()}>
                  <Plus aria-hidden="true" className="size-4" />
                  {t('map.add')}
                </Button>
                <Button
                  type="submit"
                  disabled={entries.length === 0}
                  pending={save.isPending}
                  pendingLabel={t('common.saving')}
                >
                  {t('map.save', { version: mapping.version + 1 })}
                </Button>
              </div>
            </form>
          </Panel>
        </div>
        <Panel title={t('map.unmapped')} titleId={unmappedId}>
          {mapping.unmappedCodes.length === 0 ? (
            <p className="text-text-muted">{t('map.unmappedNone')}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {mapping.unmappedCodes.map((u) => (
                <li key={u.rawCode} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <bdi className="font-mono">{u.rawCode}</bdi> — {u.eventCount}
                  </span>
                  {!mapped.has(u.rawCode) ? (
                    <Button variant="secondary" onClick={() => add(u.rawCode)}>
                      {t('map.useCode', { code: u.rawCode })}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex flex-col items-start gap-2 border-t border-border-divider pt-3">
            <p className="text-helper text-text-muted">{t('map.reevaluateHelp')}</p>
            <Button
              variant="secondary"
              disabled={mapping.version === 0}
              pending={reevaluate.isPending}
              pendingLabel={t('common.saving')}
              onClick={() => reevaluate.mutate()}
            >
              {t('map.reevaluate')}
            </Button>
            {reevaluate.isSuccess ? (
              <Notice tone="info" live="polite">
                {reevaluate.data.data.alreadyQueued
                  ? t('map.reevaluateAlready')
                  : t('map.reevaluateQueued')}
              </Notice>
            ) : null}
            {reevaluate.isError ? (
              <Notice tone="danger" live="assertive">
                {reevaluate.error instanceof ApiError ? reevaluate.error.detail : ''}
              </Notice>
            ) : null}
          </div>
        </Panel>
      </div>
    </>
  );
}
