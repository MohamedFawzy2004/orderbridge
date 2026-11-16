import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { Integration } from '@orderbridge/contracts';
import { api, fieldErrorsByName } from '../../api/client';
import { useIdempotencyKey } from '../../api/idempotency';
import { Button, Notice, PageHeader, Panel, TextField } from '../../components/ui';
import { t } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import { integrationErrorMessage } from './api';
import { WebhookSecretField } from './IntegrationsPage';
import { CopyValue } from './shared';

/**
 * Connect a WooCommerce store (FR-045, OWNER). The API checks the address against the SSRF rules
 * and makes one read-only call with the keys before anything is saved; secrets are stored
 * encrypted and never returned. After success the page shows the webhook URL to paste into
 * WooCommerce; the form is gone, so the secrets are no longer on screen.
 */
export function ConnectStorePage() {
  const { id: workspaceId } = useWorkspace();
  useTitle(t('int.connect.title'));
  const queryClient = useQueryClient();
  const idempotency = useIdempotencyKey();
  const [name, setName] = useState('');
  const [storeUrl, setStoreUrl] = useState('https://');
  const [consumerKey, setConsumerKey] = useState('');
  const [consumerSecret, setConsumerSecret] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [generated, setGenerated] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [connected, setConnected] = useState<Integration | null>(null);

  const connect = useMutation({
    mutationFn: (body: Record<string, string>) =>
      api<{ data: Integration }>('POST', `/workspaces/${workspaceId}/integrations/woocommerce`, {
        body,
        idempotencyKey: idempotency.keyFor(body),
      }),
    onSuccess: (res) => {
      idempotency.reset();
      setConsumerSecret('');
      setWebhookSecret('');
      setConnected(res.data);
      void queryClient.invalidateQueries({ queryKey: ['integrations', workspaceId] });
    },
    onError: (error) => setErrors(fieldErrorsByName(error)),
  });

  const back = (
    <Link
      to={`/w/${workspaceId}/integrations`}
      className="inline-flex min-h-9 items-center gap-1 text-sm font-medium text-action underline underline-offset-2 pointer-coarse:min-h-11"
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      {t('int.connect.back')}
    </Link>
  );

  if (connected) {
    return (
      <>
        <PageHeader eyebrow={t('int.eyebrow')} title={t('int.connect.title')} />
        <div className="grid max-w-2xl gap-4">
          <Notice tone="success" live="polite">
            {t('int.connect.done', { name: connected.name })}
          </Notice>
          <Panel>
            <CopyValue
              label={t('int.webhookUrl')}
              value={connected.webhookUrl}
              help={t('int.webhookUrlHelp')}
            />
          </Panel>
          <div>{back}</div>
        </div>
      </>
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const body = {
      name: name.trim(),
      storeUrl: storeUrl.trim(),
      consumerKey: consumerKey.trim(),
      consumerSecret: consumerSecret.trim(),
      webhookSecret,
    };
    const next: Record<string, string> = {};
    for (const [field, value] of Object.entries(body)) {
      if (!value || (field === 'storeUrl' && value === 'https://')) {
        next[field] = t('int.field.required');
      }
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    connect.mutate(body);
  };

  return (
    <>
      <PageHeader
        eyebrow={t('int.eyebrow')}
        title={t('int.connect.title')}
        description={t('int.connect.intro')}
      />
      <div className="mb-4">{back}</div>
      <div className="max-w-2xl">
        <Panel>
          <form onSubmit={submit} noValidate className="grid gap-4">
            <TextField
              label={t('int.connect.name')}
              help={t('int.connect.nameHelp')}
              maxLength={120}
              value={name}
              error={errors.name}
              onChange={(e) => setName(e.target.value)}
            />
            <TextField
              label={t('int.connect.storeUrl')}
              help={t('int.connect.storeUrlHelp')}
              type="url"
              inputMode="url"
              autoComplete="url"
              spellCheck={false}
              maxLength={255}
              value={storeUrl}
              error={errors.storeUrl}
              onChange={(e) => setStoreUrl(e.target.value)}
            />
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
            <WebhookSecretField
              value={webhookSecret}
              error={errors.webhookSecret}
              generated={generated}
              onChange={(value, isGenerated) => {
                setWebhookSecret(value);
                setGenerated(isGenerated);
              }}
            />
            {connect.isError && Object.keys(fieldErrorsByName(connect.error)).length === 0 ? (
              <Notice tone="danger" live="assertive">
                {integrationErrorMessage(connect.error)}
              </Notice>
            ) : null}
            <div>
              <Button
                type="submit"
                pending={connect.isPending}
                pendingLabel={t('int.connect.checking')}
              >
                {t('int.connect.submit')}
              </Button>
            </div>
          </form>
        </Panel>
      </div>
    </>
  );
}
