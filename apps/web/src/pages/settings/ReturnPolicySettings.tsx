import '../../i18n/operations';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import type { ReturnPolicy, UpdateReturnPolicyRequest } from '@orderbridge/contracts';
import { ApiError, api } from '../../api/client';
import { useIdempotencyKey } from '../../api/idempotency';
import { ErrorState } from '../../components/states';
import { Button, ErrorSummary, Notice, Panel, SkeletonRows, TextField } from '../../components/ui';
import { formatDateTime, t } from '../../i18n';
import { useReturnPolicy } from '../returns/api';

/**
 * FR-036. Every role reads the policy; only OWNER changes it (workspace.settings.manage, enforced
 * again by the API). The copy keeps it the merchant's own rule, never the customer's legal rights.
 */
export function ReturnPolicySettings({
  workspaceId,
  timezone,
}: {
  workspaceId: string;
  timezone: string;
}) {
  const policy = useReturnPolicy(workspaceId);
  // Saving or a conflict brings a new version, which remounts the form; the notice outlives it.
  const [notice, setNotice] = useState<'saved' | 'conflict' | null>(null);
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      {policy.isPending ? (
        <SkeletonRows rows={3} />
      ) : policy.isError ? (
        <ErrorState error={policy.error} onRetry={() => void policy.refetch()} />
      ) : (
        <PolicyForm
          key={policy.data.data.version}
          workspaceId={workspaceId}
          timezone={timezone}
          policy={policy.data.data}
          notice={notice}
          onNotice={setNotice}
        />
      )}
    </div>
  );
}

function PolicyForm({
  workspaceId,
  timezone,
  policy,
  notice,
  onNotice,
}: {
  workspaceId: string;
  timezone: string;
  policy: ReturnPolicy;
  notice: 'saved' | 'conflict' | null;
  onNotice: (n: 'saved' | 'conflict' | null) => void;
}) {
  const queryClient = useQueryClient();
  const titleId = useId();
  const idempotency = useIdempotencyKey();
  const [days, setDays] = useState(String(policy.windowDays));
  const [inspection, setInspection] = useState(policy.requireInspection);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const save = useMutation({
    mutationFn: (body: UpdateReturnPolicyRequest) =>
      api<{ data: ReturnPolicy }>('PUT', `/workspaces/${workspaceId}/return-policy`, {
        body,
        idempotencyKey: idempotency.keyFor(body),
      }),
    onSuccess: (res) => {
      idempotency.reset();
      onNotice('saved');
      queryClient.setQueryData(['return-policy', workspaceId], res);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        onNotice('conflict');
        void queryClient.invalidateQueries({ queryKey: ['return-policy', workspaceId] });
      }
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onNotice(null);
    const n = Number(days.trim());
    if (days.trim() === '' || !Number.isInteger(n) || n < 0 || n > 365) {
      setFieldError(t('policy.windowDaysRange'));
      return;
    }
    setFieldError(undefined);
    save.mutate({ windowDays: n, requireInspection: inspection, expectedVersion: policy.version });
  };
  const readOnly = !policy.canEdit;

  return (
    <Panel title={t('policy.title')} titleId={titleId}>
      <div className="flex flex-col gap-3">
        <p>{t('policy.intro')}</p>
        {readOnly ? <Notice tone="info">{t('policy.readOnly')}</Notice> : null}
        {policy.isDefault ? <p className="text-text-muted">{t('policy.defaults')}</p> : null}
        {policy.updatedAt ? (
          <p className="text-helper text-text-muted">
            {t('policy.updated', { date: formatDateTime(policy.updatedAt, timezone) })}
          </p>
        ) : null}
        {notice === 'saved' ? (
          <Notice tone="success" live="polite">
            {t('policy.saved')}
          </Notice>
        ) : notice === 'conflict' ? (
          <Notice tone="warning" live="assertive">
            {t('policy.conflict')}
          </Notice>
        ) : null}
        <form onSubmit={submit} noValidate className="flex flex-col gap-3">
          {save.isError && !(save.error instanceof ApiError && save.error.status === 409) ? (
            <ErrorSummary
              messages={[
                save.error instanceof ApiError
                  ? (save.error.fieldErrors[0]?.message ?? save.error.detail)
                  : t('state.error.title'),
              ]}
              requestId={save.error instanceof ApiError ? save.error.requestId : undefined}
            />
          ) : null}
          <TextField
            type="number"
            inputMode="numeric"
            min={0}
            max={365}
            step={1}
            label={t('policy.windowDays')}
            help={t('policy.windowDaysHelp')}
            error={fieldError}
            disabled={readOnly}
            value={days}
            onChange={(e) => setDays(e.target.value)}
          />
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              className="size-5"
              disabled={readOnly}
              checked={inspection}
              onChange={(e) => setInspection(e.target.checked)}
            />
            {t('policy.requireInspection')}
          </label>
          {readOnly ? null : (
            <div>
              <Button type="submit" pending={save.isPending} pendingLabel={t('common.saving')}>
                {t('policy.save')}
              </Button>
            </div>
          )}
        </form>
      </div>
    </Panel>
  );
}
