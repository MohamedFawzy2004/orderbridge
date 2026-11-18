import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { AnonymizedCustomer } from '@orderbridge/contracts';
import { ApiError, api } from '../../api/client';
import { useIdempotencyKey } from '../../api/idempotency';
import { FormDialog } from '../../components/ConfirmDialog';
import { Button, ErrorSummary, Notice, TextField } from '../../components/ui';
import { registerMessages, t } from '../../i18n';
import { enPrivacy } from '../../i18n/en-privacy';

registerMessages(enPrivacy);

const CONFIRM = 'ANONYMIZE';

/**
 * FR-054: an OWNER anonymizes the order's customer on a privacy request. Irreversible, so the
 * dialog spells out what changes and what stays, and the word must be typed. The server repeats
 * every check (OWNER only, MFA step-up when the workspace requires it).
 */
export function AnonymizeCustomer({
  workspaceId,
  customerId,
  onDone,
}: {
  workspaceId: string;
  customerId: string;
  onDone: (result: AnonymizedCustomer) => void;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState<string | undefined>();
  const idempotency = useIdempotencyKey();

  const anonymize = useMutation({
    mutationFn: () => {
      const body = { confirm: CONFIRM };
      return api<{ data: AnonymizedCustomer }>(
        'POST',
        `/workspaces/${workspaceId}/customers/${customerId}/anonymize`,
        { body, idempotencyKey: idempotency.keyFor(body) },
      );
    },
    onSuccess: (res) => {
      idempotency.reset();
      setOpen(false);
      setTyped('');
      onDone(res.data);
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (typed !== CONFIRM) {
      setTypedError(t('privacy.anonymize.confirmError'));
      return;
    }
    setTypedError(undefined);
    anonymize.mutate();
  };

  const error =
    anonymize.error instanceof ApiError
      ? anonymize.error.detail
      : anonymize.error
        ? t('state.error.body')
        : null;

  return (
    <div className="mt-3">
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {t('privacy.anonymize')}
      </Button>
      <FormDialog
        open={open}
        onOpenChange={(next) => {
          if (!next && !anonymize.isPending) {
            setOpen(false);
            setTyped('');
            setTypedError(undefined);
            anonymize.reset();
          }
        }}
        title={t('privacy.anonymize.title')}
        description={t('privacy.anonymize.description')}
      >
        <form onSubmit={submit} noValidate className="flex flex-col gap-3">
          {error ? <ErrorSummary messages={[error]} /> : null}
          <p>{t('privacy.anonymize.effects')}</p>
          <p className="text-helper text-text-muted">{t('privacy.anonymize.notes')}</p>
          <TextField
            label={t('privacy.anonymize.confirmLabel')}
            error={typedError}
            autoComplete="off"
            spellCheck={false}
            required
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="secondary"
              disabled={anonymize.isPending}
              onClick={() => setOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              variant="danger"
              pending={anonymize.isPending}
              pendingLabel={t('privacy.anonymize.pending')}
            >
              {t('privacy.anonymize.submit')}
            </Button>
          </div>
        </form>
      </FormDialog>
    </div>
  );
}

/** The outcome, shown by the customer panel (the order reloads without the action afterwards). */
export function AnonymizedNotice({ result }: { result: AnonymizedCustomer }) {
  return (
    <div className="mt-3 flex flex-col gap-2">
      <Notice tone="success" live="polite">
        {t('privacy.anonymize.done', { orders: result.orders, payloads: result.inboxRedacted })}
      </Notice>
      {result.inboxPending > 0 ? (
        <Notice tone="info">
          {t('privacy.anonymize.pendingPayloads', { count: result.inboxPending })}
        </Notice>
      ) : null}
    </div>
  );
}
