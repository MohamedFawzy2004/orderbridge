import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PlugZap, RefreshCw } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { WEBHOOK_SECRET_GRACE_HOURS, canReach, type Integration } from '@orderbridge/contracts';
import { api, fieldErrorsByName } from '../../api/client';
import { useIdempotencyKey } from '../../api/idempotency';
import { ConfirmDialog, FormDialog } from '../../components/ConfirmDialog';
import { ErrorState } from '../../components/states';
import {
  Button,
  EmptyState,
  Notice,
  PageHeader,
  Panel,
  SkeletonRows,
  StatusBadge,
  TextField,
} from '../../components/ui';
import { formatDateTime, t, type MessageKey } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import {
  INTEGRATION_MEANING,
  generateWebhookSecret,
  integrationErrorMessage,
  useIntegrations,
} from './api';
import { CopyValue, Fact, IntegrationsSubNav, When } from './shared';

/** SCR-17: store connections with health (FR-045, FR-049). OWNER manages; OPERATIONS_MANAGER reads. */
export function IntegrationsPage() {
  const { id: workspaceId, role } = useWorkspace();
  useTitle(t('int.title'));
  const list = useIntegrations(workspaceId);
  const canManage = canReach(role, 'integration.manage');
  const rows = list.data?.data ?? [];

  return (
    <>
      <PageHeader
        eyebrow={t('int.eyebrow')}
        title={t('int.title')}
        description={t('int.intro')}
        actions={
          canManage ? (
            <Link
              to={`/w/${workspaceId}/integrations/connect`}
              className="inline-flex min-h-9 items-center gap-2 rounded-control bg-action px-3 text-sm font-medium text-white hover:bg-action-strong pointer-coarse:min-h-11"
            >
              <PlugZap aria-hidden="true" className="size-4" />
              {t('int.connectAction')}
            </Link>
          ) : null
        }
      />
      <IntegrationsSubNav current="stores" />
      {list.isPending ? (
        <SkeletonRows rows={6} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState>{canManage ? t('int.empty') : t('int.emptyViewer')}</EmptyState>
      ) : (
        <div className="grid gap-4">
          {rows.map((integration) => (
            <IntegrationCard key={integration.id} integration={integration} canManage={canManage} />
          ))}
        </div>
      )}
    </>
  );
}

export function IntegrationHealth({ integration }: { integration: Integration }) {
  const { timezone } = useWorkspace();
  const counts = integration.inbox;
  return (
    <div className="grid gap-4">
      {integration.status === 'CREDENTIAL_ERROR' ? (
        <Notice tone="danger">{t('int.warn.credentials')}</Notice>
      ) : null}
      {integration.status === 'DISABLED' ? (
        <Notice tone="info">{t('int.disabledNote')}</Notice>
      ) : null}
      {integration.status === 'ACTIVE' && integration.consecutiveFailures > 0 ? (
        <Notice tone="warning">
          {t('int.warn.failing', { count: integration.consecutiveFailures })}
          {integration.lastSyncError ? (
            <span className="mt-1 block break-words">
              {t('int.lastError', { error: integration.lastSyncError })}
            </span>
          ) : null}
        </Notice>
      ) : null}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
        <Fact label={t('int.lastWebhook')}>
          <When iso={integration.lastWebhookAt} timezone={timezone} />
        </Fact>
        <Fact label={t('int.lastSync')}>
          <When iso={integration.lastSyncAt} timezone={timezone} />
        </Fact>
        <Fact label={t('int.failures')}>
          <span className="tabular-nums">{integration.consecutiveFailures}</span>
        </Fact>
        <Fact label={t('int.lastTested')}>
          <When iso={integration.lastTestedAt} timezone={timezone} />
        </Fact>
        <Fact label={t('int.credentials.keys')}>
          {integration.credentialsSet.restApiKeys
            ? t('int.credentials.set')
            : t('int.credentials.missing')}
        </Fact>
        <Fact label={t('int.credentials.secret')}>
          {integration.credentialsSet.webhookSecret
            ? t('int.credentials.set')
            : t('int.credentials.missing')}
        </Fact>
      </dl>
      {integration.previousWebhookSecretValidUntil ? (
        <p className="text-helper text-text-muted">
          {t('int.graceUntil', {
            time: formatDateTime(integration.previousWebhookSecretValidUntil, timezone),
          })}
        </p>
      ) : null}
      <div>
        <h3 className="text-label font-semibold text-text">{t('int.inbox7d')}</h3>
        <dl className="mt-2 grid grid-cols-3 gap-3 sm:grid-cols-5">
          {(
            [
              ['received', 'int.inbox.received'],
              ['processed', 'int.inbox.processed'],
              ['ignored', 'int.inbox.ignored'],
              ['conflict', 'int.inbox.conflict'],
              ['quarantined', 'int.inbox.quarantined'],
            ] as const satisfies readonly (readonly [keyof Integration['inbox'], MessageKey])[]
          ).map(([field, label]) => (
            <div
              key={field}
              className="rounded-control border border-border-divider bg-surface-subtle px-3 py-2"
            >
              <dt className="text-helper text-text-muted">{t(label)}</dt>
              <dd
                className={`text-section-title font-semibold tabular-nums ${
                  (field === 'quarantined' || field === 'conflict') && counts[field] > 0
                    ? 'text-danger'
                    : 'text-text'
                }`}
              >
                {counts[field]}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      {integration.status !== 'DISABLED' ? (
        <CopyValue
          label={t('int.webhookUrl')}
          value={integration.webhookUrl}
          help={t('int.webhookUrlHelp')}
        />
      ) : null}
      <Notice tone="info">{t('int.warn.wooDisable')}</Notice>
    </div>
  );
}

function IntegrationCard({
  integration,
  canManage,
}: {
  integration: Integration;
  canManage: boolean;
}) {
  const { id: workspaceId } = useWorkspace();
  const titleId = `int-${integration.id}`;
  return (
    <Panel
      title={integration.name}
      titleId={titleId}
      subtitle={
        <>
          {t('int.storeUrl')}: <bdi className="font-mono">{integration.storeUrl}</bdi>
        </>
      }
      actions={
        <StatusBadge
          meaning={INTEGRATION_MEANING[integration.status]}
          label={t(`int.status.${integration.status}` as MessageKey)}
        />
      }
    >
      <IntegrationHealth integration={integration} />
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border-divider pt-4">
        <Link
          to={`/w/${workspaceId}/integrations/${integration.id}`}
          className="inline-flex min-h-9 items-center rounded-control border border-border-control bg-surface px-3 text-sm font-medium text-text hover:bg-surface-subtle pointer-coarse:min-h-11"
        >
          {t('int.open')}
        </Link>
        {canManage && integration.status !== 'DISABLED' ? (
          <IntegrationActions integration={integration} />
        ) : null}
      </div>
    </Panel>
  );
}

/** Sync now, replace credentials, disable (OWNER). Each result is shown only after the server confirms it. */
export function IntegrationActions({ integration }: { integration: Integration }) {
  const { id: workspaceId } = useWorkspace();
  const queryClient = useQueryClient();
  const syncKey = useIdempotencyKey();
  const disableKey = useIdempotencyKey();
  const [message, setMessage] = useState('');
  const [rotating, setRotating] = useState(false);
  const [disabling, setDisabling] = useState(false);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['integrations', workspaceId] });
    void queryClient.invalidateQueries({
      queryKey: ['integration', workspaceId, integration.id],
    });
  };
  const path = `/workspaces/${workspaceId}/integrations/${integration.id}`;

  const sync = useMutation({
    mutationFn: () =>
      api<{ data: { jobId: string; alreadyQueued: boolean } }>('POST', `${path}/sync`, {
        body: {},
        idempotencyKey: syncKey.keyFor({ sync: integration.id }),
      }),
    onSuccess: (res) => {
      syncKey.reset();
      setMessage(res.data.alreadyQueued ? t('int.syncAlreadyQueued') : t('int.syncQueued'));
    },
    onError: () => refresh(),
  });
  const disable = useMutation({
    mutationFn: () => {
      const body = { expectedVersion: integration.version };
      return api<{ data: Integration }>('POST', `${path}/disable`, {
        body,
        idempotencyKey: disableKey.keyFor(body),
      });
    },
    onSuccess: () => {
      disableKey.reset();
      setDisabling(false);
      setMessage(t('int.disabledDone'));
      refresh();
    },
    onError: () => refresh(),
  });
  const failed = sync.isError ? sync.error : disable.isError ? disable.error : null;

  return (
    <>
      <Button
        variant="secondary"
        pending={sync.isPending}
        pendingLabel={t('int.saving')}
        disabled={integration.status !== 'ACTIVE'}
        onClick={() => {
          setMessage('');
          sync.mutate();
        }}
      >
        <RefreshCw aria-hidden="true" className="size-4" />
        {t('int.syncNow')}
      </Button>
      <Button variant="secondary" onClick={() => setRotating(true)}>
        {t('int.rotate')}
      </Button>
      <Button variant="ghost" className="text-danger" onClick={() => setDisabling(true)}>
        {t('int.disable')}
      </Button>
      <div className="basis-full" aria-live="polite">
        {message ? <Notice tone="success">{message}</Notice> : null}
        {failed ? (
          <Notice tone="danger" live="assertive">
            {integrationErrorMessage(failed)}
          </Notice>
        ) : null}
      </div>
      <ConfirmDialog
        open={disabling}
        onOpenChange={setDisabling}
        title={t('int.disableTitle', { name: integration.name })}
        confirmLabel={t('int.disableConfirm')}
        pending={disable.isPending}
        onConfirm={() => disable.mutate()}
      >
        <p>{t('int.disableBody')}</p>
        {disable.isError ? (
          <div className="mt-3">
            <Notice tone="danger">{integrationErrorMessage(disable.error)}</Notice>
          </div>
        ) : null}
      </ConfirmDialog>
      {rotating ? (
        <RotateDialog
          integration={integration}
          onClose={() => setRotating(false)}
          onDone={() => {
            setRotating(false);
            setMessage(t('int.rotate.done'));
            refresh();
          }}
        />
      ) : null}
    </>
  );
}

function RotateDialog({
  integration,
  onClose,
  onDone,
}: {
  integration: Integration;
  onClose: () => void;
  onDone: () => void;
}) {
  const { id: workspaceId } = useWorkspace();
  const queryClient = useQueryClient();
  const [keys, setKeys] = useState(integration.status === 'CREDENTIAL_ERROR');
  const [secret, setSecret] = useState(false);
  const [consumerKey, setConsumerKey] = useState('');
  const [consumerSecret, setConsumerSecret] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [generated, setGenerated] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const rotate = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ data: Integration }>(
        'PUT',
        `/workspaces/${workspaceId}/integrations/${integration.id}/secrets`,
        { body },
      ),
    onSuccess: onDone,
    onError: (error) => {
      setErrors(fieldErrorsByName(error));
      void queryClient.invalidateQueries({ queryKey: ['integrations', workspaceId] });
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!keys && !secret) next.choice = t('int.rotate.pickOne');
    if (keys && !consumerKey.trim()) next.consumerKey = t('int.field.required');
    if (keys && !consumerSecret.trim()) next.consumerSecret = t('int.field.required');
    if (secret && !webhookSecret) next.webhookSecret = t('int.field.required');
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    rotate.mutate({
      expectedVersion: integration.version,
      ...(keys ? { consumerKey: consumerKey.trim(), consumerSecret: consumerSecret.trim() } : {}),
      ...(secret ? { webhookSecret } : {}),
    });
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('int.rotate.title', { name: integration.name })}
      description={t('int.rotate.intro', { hours: WEBHOOK_SECRET_GRACE_HOURS })}
    >
      <form onSubmit={submit} noValidate className="grid gap-3">
        <fieldset className="grid gap-2">
          <legend className="sr-only">{t('int.rotate.legend')}</legend>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={keys} onChange={(e) => setKeys(e.target.checked)} />
            {t('int.rotate.keys')}
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} />
            {t('int.rotate.secret')}
          </label>
          {errors.choice ? <p className="text-helper text-danger">{errors.choice}</p> : null}
        </fieldset>
        {keys ? (
          <>
            <TextField
              label={t('int.connect.consumerKey')}
              help={t('int.connect.consumerKeyHelp')}
              autoComplete="off"
              spellCheck={false}
              value={consumerKey}
              error={errors.consumerKey}
              onChange={(e) => setConsumerKey(e.target.value)}
            />
            <TextField
              label={t('int.connect.consumerSecret')}
              help={t('int.connect.consumerSecretHelp')}
              type="password"
              autoComplete="off"
              value={consumerSecret}
              error={errors.consumerSecret}
              onChange={(e) => setConsumerSecret(e.target.value)}
            />
          </>
        ) : null}
        {secret ? (
          <WebhookSecretField
            value={webhookSecret}
            error={errors.webhookSecret}
            generated={generated}
            onChange={(value, isGenerated) => {
              setWebhookSecret(value);
              setGenerated(isGenerated);
            }}
          />
        ) : null}
        {rotate.isError && Object.keys(fieldErrorsByName(rotate.error)).length === 0 ? (
          <Notice tone="danger" live="assertive">
            {integrationErrorMessage(rotate.error)}
          </Notice>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={rotate.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" pending={rotate.isPending} pendingLabel={t('int.connect.checking')}>
            {t('int.rotate.submit')}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

/**
 * The webhook secret: typed, or generated in the browser (CSPRNG) and shown once so the owner can
 * copy it into WooCommerce. Never sent anywhere but this API, never shown again after saving.
 */
export function WebhookSecretField({
  value,
  error,
  generated,
  onChange,
}: {
  value: string;
  error: string | undefined;
  generated: boolean;
  onChange: (value: string, generated: boolean) => void;
}) {
  return (
    <div className="grid gap-2">
      {generated ? (
        <CopyValue
          label={t('int.connect.webhookSecret')}
          value={value}
          help={t('int.connect.generated')}
        />
      ) : (
        <TextField
          label={t('int.connect.webhookSecret')}
          help={t('int.connect.webhookSecretHelp')}
          type="password"
          autoComplete="new-password"
          value={value}
          error={error}
          onChange={(e) => onChange(e.target.value, false)}
        />
      )}
      {generated && error ? <p className="text-helper text-danger">{error}</p> : null}
      <div>
        <Button variant="secondary" onClick={() => onChange(generateWebhookSecret(), true)}>
          {t('int.connect.generate')}
        </Button>
      </div>
    </div>
  );
}
