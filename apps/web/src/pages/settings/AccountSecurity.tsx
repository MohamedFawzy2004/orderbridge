import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { MfaStatus, SessionData } from '@orderbridge/contracts';
import { api, fieldErrorsByName } from '../../api/client';
import {
  CopyButton,
  RecoveryCodeList,
  SecondFactorField,
  factorFieldError,
  factorFromForm,
  mfaErrorMessage,
  useFactorMode,
} from '../../auth/mfa-shared';
import { useSession } from '../../auth/session';
import { FormDialog } from '../../components/ConfirmDialog';
import { ErrorState } from '../../components/states';
import {
  Button,
  ErrorSummary,
  Notice,
  SkeletonRows,
  StatusBadge,
  TextField,
} from '../../components/ui';
import { formatDateTime, t } from '../../i18n';

/** Fewer recovery codes than this left: suggest creating new ones. */
const LOW_CODES = 3;

interface EnrolmentKey {
  secret: string;
  otpauthUri: string;
  issuer: string;
  accountName: string;
}

type Flow =
  | { step: 'idle' }
  | { step: 'password' }
  | { step: 'key'; key: EnrolmentKey }
  | { step: 'codes'; codes: string[] };

type Done = 'enabled' | 'disabled' | null;

/**
 * SCR-20 My account → Two-step verification (FR-010, M7 D-2): set up an authenticator app (password,
 * then key, then a code), save recovery codes once, create new codes, or turn it off.
 */
export function AccountSecurity({ timezone }: { timezone: string }) {
  const queryClient = useQueryClient();
  const { setSession } = useSession();
  const [flow, setFlow] = useState<Flow>({ step: 'idle' });
  const [done, setDone] = useState<Done>(null);
  const [regenerateOpen, setRegenerateOpen] = useState(false);
  const [disableOpen, setDisableOpen] = useState(false);
  const status = useQuery({
    queryKey: ['mfa-status'],
    queryFn: () => api<{ data: MfaStatus }>('GET', '/auth/mfa'),
  });

  /** Enrolment and turning off rotate every session: adopt the new one (and its CSRF token). */
  const adoptSession = (session: SessionData) => {
    setSession(session);
    void queryClient.invalidateQueries({ queryKey: ['mfa-status'] });
    void queryClient.invalidateQueries({ queryKey: ['my-sessions'] });
  };

  return (
    <section aria-labelledby="mfa-title" className="flex flex-col gap-3">
      <h2 id="mfa-title" className="text-section-title font-semibold">
        {t('mfa.title')}
      </h2>
      <p className="text-text-muted">{t('mfa.intro')}</p>
      {done === 'enabled' ? (
        <Notice tone="success" live="polite">
          {t('mfa.setup.done')}
        </Notice>
      ) : done === 'disabled' ? (
        <Notice tone="success" live="polite">
          {t('mfa.disable.done')}
        </Notice>
      ) : null}

      {flow.step === 'password' ? (
        <PasswordStep
          onCancel={() => setFlow({ step: 'idle' })}
          onStarted={(key) => setFlow({ step: 'key', key })}
        />
      ) : flow.step === 'key' ? (
        <KeyStep
          enrolmentKey={flow.key}
          onCancel={() => setFlow({ step: 'idle' })}
          onConfirmed={(codes, session) => {
            adoptSession(session);
            setDone('enabled');
            setFlow({ step: 'codes', codes });
          }}
        />
      ) : flow.step === 'codes' ? (
        <div className="flex flex-col gap-3 rounded-panel border border-border-divider bg-surface p-4">
          <h3 className="font-semibold">{t('mfa.codes.title')}</h3>
          <p>{t('mfa.codes.body')}</p>
          <RecoveryCodeList codes={flow.codes} />
          <Button className="self-start" onClick={() => setFlow({ step: 'idle' })}>
            {t('mfa.codes.saved')}
          </Button>
        </div>
      ) : status.isPending ? (
        <SkeletonRows rows={2} />
      ) : status.isError ? (
        <ErrorState error={status.error} onRetry={() => void status.refetch()} />
      ) : status.data.data.enrolled ? (
        <div className="flex flex-col gap-3">
          <p className="flex flex-wrap items-center gap-2">
            <StatusBadge meaning="done" label={t('mfa.title')} />
            <span>
              {status.data.data.enrolledAt
                ? t('mfa.status.on', {
                    date: formatDateTime(status.data.data.enrolledAt, timezone),
                  })
                : null}
            </span>
          </p>
          <p>{t('mfa.status.codesLeft', { count: status.data.data.recoveryCodesRemaining })}</p>
          {status.data.data.recoveryCodesRemaining <= LOW_CODES ? (
            <Notice tone="warning">{t('mfa.status.codesLow')}</Notice>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setRegenerateOpen(true)}>
              {t('mfa.codes.regenerate')}
            </Button>
            <Button variant="danger" onClick={() => setDisableOpen(true)}>
              {t('mfa.disable')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p>{t('mfa.status.off')}</p>
          <p className="text-helper text-text-muted">{t('mfa.status.policy')}</p>
          <Button
            className="self-start"
            onClick={() => {
              setDone(null);
              setFlow({ step: 'password' });
            }}
          >
            {t('mfa.setup')}
          </Button>
        </div>
      )}

      {regenerateOpen ? (
        <RegenerateDialog
          onClose={() => setRegenerateOpen(false)}
          onRegenerated={(codes) => {
            setRegenerateOpen(false);
            setDone(null);
            void queryClient.invalidateQueries({ queryKey: ['mfa-status'] });
            setFlow({ step: 'codes', codes });
          }}
        />
      ) : null}
      {disableOpen ? (
        <DisableDialog
          onClose={() => setDisableOpen(false)}
          onDisabled={(session) => {
            setDisableOpen(false);
            adoptSession(session);
            setDone('disabled');
          }}
        />
      ) : null}
    </section>
  );
}

function PasswordStep({
  onCancel,
  onStarted,
}: {
  onCancel: () => void;
  onStarted: (key: EnrolmentKey) => void;
}) {
  const start = useMutation({
    mutationFn: (password: string) =>
      api<{ data: EnrolmentKey }>('POST', '/auth/mfa/totp/enroll', { body: { password } }),
    onSuccess: (res) => onStarted(res.data),
  });
  const fields = fieldErrorsByName(start.error);
  const message = fields.password ? undefined : mfaErrorMessage(start.error);
  return (
    <form
      noValidate
      className="flex max-w-md flex-col gap-4 rounded-panel border border-border-divider bg-surface p-4"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        start.mutate(String(new FormData(event.currentTarget).get('password') ?? ''));
      }}
    >
      <p>{t('mfa.setup.passwordStep')}</p>
      <ErrorSummary messages={message ? [message] : []} />
      <TextField
        label={t('auth.password')}
        name="password"
        type="password"
        autoComplete="current-password"
        required
        autoFocus
        error={fields.password}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" pending={start.isPending} pendingLabel={t('common.saving')}>
          {t('mfa.setup.start')}
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={start.isPending}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}

function KeyStep({
  enrolmentKey,
  onCancel,
  onConfirmed,
}: {
  enrolmentKey: EnrolmentKey;
  onCancel: () => void;
  onConfirmed: (codes: string[], session: SessionData) => void;
}) {
  const [copied, setCopied] = useState(false);
  const confirm = useMutation({
    mutationFn: (code: string) =>
      api<{ data: { recoveryCodes: string[]; session: SessionData } }>(
        'POST',
        '/auth/mfa/totp/confirm',
        { body: { code } },
      ),
    onSuccess: (res) => onConfirmed(res.data.recoveryCodes, res.data.session),
  });
  const message = mfaErrorMessage(confirm.error);
  const grouped = enrolmentKey.secret.match(/.{1,4}/g)?.join(' ') ?? enrolmentKey.secret;
  return (
    <form
      noValidate
      className="flex max-w-md flex-col gap-4 rounded-panel border border-border-divider bg-surface p-4"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        confirm.mutate(
          String(new FormData(event.currentTarget).get('code') ?? '').replace(/\s/g, ''),
        );
      }}
    >
      <p>{t('mfa.setup.keyStep')}</p>
      <div className="flex flex-col gap-2">
        <p className="text-label font-medium">{t('mfa.setup.key')}</p>
        <p
          translate="no"
          className="rounded-control border border-border-divider bg-canvas px-3 py-2 font-mono text-base break-all"
          data-testid="mfa-secret"
        >
          {grouped}
        </p>
        <p className="text-helper text-text-muted">
          {t('mfa.setup.account', { account: enrolmentKey.accountName })}
        </p>
        <div className="flex flex-wrap gap-2">
          <CopyButton
            text={enrolmentKey.secret}
            label={copied ? t('mfa.setup.copied') : t('mfa.setup.copyKey')}
            onCopied={() => setCopied(true)}
          />
          <a
            href={enrolmentKey.otpauthUri}
            className="inline-flex min-h-9 items-center font-medium text-action-text underline underline-offset-2 hover:text-action-text-strong pointer-coarse:min-h-11"
          >
            {t('mfa.setup.link')}
          </a>
        </div>
      </div>
      <ErrorSummary messages={message ? [message] : []} />
      <SecondFactorField
        mode="code"
        onModeChange={() => undefined}
        allowRecovery={false}
        error={factorFieldError(confirm.error, 'code')}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" pending={confirm.isPending} pendingLabel={t('common.saving')}>
          {t('mfa.setup.confirm')}
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={confirm.isPending}>
          {t('mfa.setup.cancel')}
        </Button>
      </div>
    </form>
  );
}

function RegenerateDialog({
  onClose,
  onRegenerated,
}: {
  onClose: () => void;
  onRegenerated: (codes: string[]) => void;
}) {
  const regenerate = useMutation({
    mutationFn: (code: string) =>
      api<{ data: { recoveryCodes: string[] } }>('POST', '/auth/mfa/recovery-codes', {
        body: { code },
      }),
    onSuccess: (res) => onRegenerated(res.data.recoveryCodes),
  });
  const message = mfaErrorMessage(regenerate.error);
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open && !regenerate.isPending) onClose();
      }}
      title={t('mfa.codes.regenerate')}
      description={t('mfa.codes.regenerateHelp')}
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          regenerate.mutate(
            String(new FormData(event.currentTarget).get('code') ?? '').replace(/\s/g, ''),
          );
        }}
      >
        <ErrorSummary messages={message ? [message] : []} />
        <SecondFactorField
          mode="code"
          onModeChange={() => undefined}
          allowRecovery={false}
          error={factorFieldError(regenerate.error, 'code')}
          autoFocus
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={regenerate.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" pending={regenerate.isPending} pendingLabel={t('common.saving')}>
            {t('mfa.codes.regenerate')}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

function DisableDialog({
  onClose,
  onDisabled,
}: {
  onClose: () => void;
  onDisabled: (session: SessionData) => void;
}) {
  const disable = useMutation({
    mutationFn: (body: { password: string } & ({ code: string } | { recoveryCode: string })) =>
      api<{ data: SessionData }>('POST', '/auth/mfa/disable', { body }),
    onSuccess: (res) => onDisabled(res.data),
  });
  const { mode, setMode } = useFactorMode(() => disable.reset());
  const fields = fieldErrorsByName(disable.error);
  const message = mfaErrorMessage(disable.error);
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open && !disable.isPending) onClose();
      }}
      title={t('mfa.disable.title')}
      description={t('mfa.disable.body')}
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          disable.mutate({
            password: String(form.get('password') ?? ''),
            ...factorFromForm(form, mode),
          });
        }}
      >
        <ErrorSummary messages={message ? [message] : []} />
        <TextField
          label={t('auth.password')}
          name="password"
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          error={fields.password}
        />
        <SecondFactorField
          mode={mode}
          onModeChange={setMode}
          error={factorFieldError(disable.error, mode)}
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={disable.isPending}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            variant="danger"
            pending={disable.isPending}
            pendingLabel={t('common.saving')}
          >
            {t('mfa.disable')}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}
