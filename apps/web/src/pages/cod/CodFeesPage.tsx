import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { canReach, type FeeAgreement } from '@orderbridge/contracts';
import { api } from '../../api/client';
import { useIdempotencyKey } from '../../api/idempotency';
import { DataTable } from '../../components/DataTable';
import { ErrorState } from '../../components/states';
import {
  Button,
  EmptyState,
  Notice,
  PageHeader,
  Panel,
  SelectField,
  SkeletonRows,
  StatusBadge,
  TextField,
} from '../../components/ui';
import { t } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import { formatMoney, inputToMinor } from '../orders/money';
import { useCarrierAccounts } from '../shipments/api';
import { codErrorMessage, isStale, useFeeAgreements } from './api';
import { CodSubNav } from './CodSubNav';

/**
 * Fee agreements per carrier account (DR-052 b). Versions are append-only; a version a finalized
 * statement used is locked and can never be superseded backwards. Without an agreement covering
 * the delivery date the expected remittance is unknown and lines go to NEEDS_REVIEW.
 */
export function CodFeesPage() {
  const { id: workspaceId, role } = useWorkspace();
  useTitle(t('cod.fees.title'));
  const carriers = useCarrierAccounts(workspaceId);
  const [carrierAccountId, setCarrierAccountId] = useState('');
  const agreements = useFeeAgreements(workspaceId, carrierAccountId);
  const canManage = canReach(role, 'cod.fee_agreement.manage');
  const rows = agreements.data?.data ?? [];
  const latest = rows.reduce((max, row) => Math.max(max, row.version), 0);

  return (
    <>
      <PageHeader
        eyebrow={t('cod.eyebrow')}
        title={t('cod.fees.title')}
        description={t('cod.fees.intro')}
      />
      <CodSubNav current="fees" />

      <div className="mb-4 max-w-sm">
        {carriers.isError ? (
          <ErrorState error={carriers.error} onRetry={() => void carriers.refetch()} />
        ) : (
          <SelectField
            label={t('cod.import.carrier')}
            value={carrierAccountId}
            disabled={carriers.isPending}
            onChange={(e) => setCarrierAccountId(e.target.value)}
            options={[
              { value: '', label: t('cod.import.chooseCarrier') },
              ...(carriers.data?.data ?? []).map((c) => ({ value: c.id, label: c.displayName })),
            ]}
          />
        )}
      </div>

      {carrierAccountId === '' ? (
        <EmptyState>{t('cod.fees.pickCarrier')}</EmptyState>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[1fr_24rem]">
          <Panel title={t('cod.fees.versions')} titleId="fee-versions" flush>
            <div className="p-4">
              {agreements.isPending ? (
                <SkeletonRows rows={3} />
              ) : agreements.isError ? (
                <ErrorState error={agreements.error} onRetry={() => void agreements.refetch()} />
              ) : rows.length === 0 ? (
                <Notice tone="warning">{t('cod.fees.none')}</Notice>
              ) : (
                <DataTable<FeeAgreement>
                  label={t('cod.fees.versions')}
                  rows={rows}
                  rowKey={(r) => r.id}
                  minWidth="44rem"
                  columns={[
                    {
                      key: 'v',
                      header: t('cod.fees.col.version'),
                      nowrap: true,
                      cell: (r) => `v${r.version}`,
                    },
                    {
                      key: 'period',
                      header: t('cod.fees.col.period'),
                      nowrap: true,
                      cell: (r) =>
                        r.effectiveTo
                          ? t('cod.fees.periodClosed', { from: r.effectiveFrom, to: r.effectiveTo })
                          : t('cod.fees.periodOpen', { from: r.effectiveFrom }),
                    },
                    {
                      key: 'fixed',
                      header: t('cod.fees.col.fixed'),
                      align: 'end',
                      nowrap: true,
                      cell: (r) => (
                        <span className="tabular-nums">{formatMoney(r.fixedFeeMinor)}</span>
                      ),
                    },
                    {
                      key: 'pct',
                      header: t('cod.fees.col.percent'),
                      align: 'end',
                      nowrap: true,
                      cell: (r) => (
                        <span className="tabular-nums">{bpsToPercent(r.percentFeeBps)}</span>
                      ),
                    },
                    {
                      key: 'window',
                      header: t('cod.fees.col.window'),
                      align: 'end',
                      cell: (r) => t('cod.fees.days', { count: r.settlementWindowDays }),
                    },
                    {
                      key: 'lock',
                      header: t('cod.col.status'),
                      cell: (r) =>
                        r.lockedAt ? (
                          <StatusBadge meaning="inactive" label={t('cod.fees.locked')} />
                        ) : (
                          <StatusBadge meaning="progress" label={t('cod.fees.editable')} />
                        ),
                    },
                  ]}
                />
              )}
            </div>
          </Panel>
          {canManage && !agreements.isPending && !agreements.isError ? (
            <AddVersion
              key={carrierAccountId}
              carrierAccountId={carrierAccountId}
              basedOnVersion={latest}
              onStale={() => void agreements.refetch()}
            />
          ) : null}
        </div>
      )}
    </>
  );
}

/** Basis points as a percent string, without floating point: 250 → "2.50%". */
export function bpsToPercent(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const frac = String(bps % 100).padStart(2, '0');
  return `${whole}.${frac}%`;
}

/** "2.5" → 250 basis points; at most two decimals, 0–100 %. Null when the text is not a percent. */
export function percentToBps(text: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return bps <= 10_000 ? bps : null;
}

function AddVersion({
  carrierAccountId,
  basedOnVersion,
  onStale,
}: {
  carrierAccountId: string;
  basedOnVersion: number;
  onStale: () => void;
}) {
  const { id: workspaceId } = useWorkspace();
  const queryClient = useQueryClient();
  const idempotency = useIdempotencyKey();
  const [fixed, setFixed] = useState('');
  const [percent, setPercent] = useState('0');
  const [windowDays, setWindowDays] = useState('14');
  const [from, setFrom] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState('');

  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ data: FeeAgreement }>(
        'POST',
        `/workspaces/${workspaceId}/carrier-accounts/${carrierAccountId}/fee-agreements`,
        { body, idempotencyKey: idempotency.keyFor(body) },
      ),
    onSuccess: (res) => {
      idempotency.reset();
      // Stay mounted so the confirmation survives the list refresh; clear the one-off fields.
      setFixed('');
      setFrom('');
      setNote('');
      setSaved(t('cod.fees.saved', { version: res.data.version }));
      void queryClient.invalidateQueries({
        queryKey: ['fee-agreements', workspaceId, carrierAccountId],
      });
    },
    onError: (e) => {
      if (isStale(e)) onStale();
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    const fixedMinor = inputToMinor(fixed);
    if (!fixedMinor.ok) next.fixed = fixedMinor.message;
    const bps = percentToBps(percent);
    if (bps === null) next.percent = t('cod.fees.percentHelp');
    const days = /^\d{1,3}$/.test(windowDays.trim()) ? Number(windowDays.trim()) : NaN;
    if (!(days >= 1 && days <= 365)) next.window = t('cod.fees.windowHelp');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) next.from = t('cod.fees.fromRequired');
    setErrors(next);
    if (Object.keys(next).length > 0 || !fixedMinor.ok || bps === null) return;
    setSaved('');
    create.mutate({
      fixedFeeMinor: fixedMinor.minor,
      percentFeeBps: bps,
      settlementWindowDays: days,
      effectiveFrom: from,
      basedOnVersion,
      ...(note.trim() ? { note: note.trim() } : {}),
    });
  };

  return (
    <Panel title={t('cod.fees.add')} titleId="fee-add" subtitle={t('cod.fees.addIntro')}>
      <form onSubmit={submit} noValidate className="grid gap-3">
        <TextField
          label={t('cod.fees.fixed')}
          inputMode="decimal"
          value={fixed}
          error={errors.fixed}
          onChange={(e) => setFixed(e.target.value)}
        />
        <TextField
          label={t('cod.fees.percent')}
          help={t('cod.fees.percentHelp')}
          inputMode="decimal"
          value={percent}
          error={errors.percent}
          onChange={(e) => setPercent(e.target.value)}
        />
        <TextField
          label={t('cod.fees.window')}
          help={t('cod.fees.windowHelp')}
          inputMode="numeric"
          value={windowDays}
          error={errors.window}
          onChange={(e) => setWindowDays(e.target.value)}
        />
        <TextField
          label={t('cod.fees.from')}
          type="date"
          value={from}
          error={errors.from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <TextField
          label={t('cod.fees.note')}
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
        />
        {saved ? (
          <Notice tone="success" live="polite">
            {saved}
          </Notice>
        ) : null}
        {create.isError ? (
          <Notice tone="danger" live="assertive">
            {codErrorMessage(create.error)}
          </Notice>
        ) : null}
        <div>
          <Button type="submit" pending={create.isPending} pendingLabel={t('cod.saving')}>
            {t('cod.fees.addSubmit')}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
