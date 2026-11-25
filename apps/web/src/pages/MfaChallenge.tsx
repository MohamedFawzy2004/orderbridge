import { useMutation } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import type { MfaChallenge, SessionData } from '@orderbridge/contracts';
import { ApiError, api } from '../api/client';
import {
  SecondFactorField,
  factorFieldError,
  factorFromForm,
  mfaErrorMessage,
  useFactorMode,
} from '../auth/mfa-shared';
import { Button, ErrorSummary, Notice } from '../components/ui';
import { t } from '../i18n';
import { AuthLayout } from './auth';

/**
 * SCR-01, second step (FR-010, M7 D-2): the password was right and the user has an authenticator
 * app. The signed challenge lasts 5 minutes; when it has expired (410) the user starts again.
 */
export default function MfaChallengeStep({
  challenge,
  onSignedIn,
  onRestart,
}: {
  challenge: MfaChallenge;
  onSignedIn: (session: SessionData) => void;
  onRestart: () => void;
}) {
  const complete = useMutation({
    mutationFn: (factor: { code: string } | { recoveryCode: string }) =>
      api<{ data: SessionData }>('POST', '/auth/mfa/challenge', {
        body: { challengeToken: challenge.challengeToken, ...factor },
      }),
    onSuccess: (res) => onSignedIn(res.data),
  });
  const { mode, setMode } = useFactorMode(() => complete.reset());
  const expired = complete.error instanceof ApiError && complete.error.status === 410;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    complete.mutate(factorFromForm(new FormData(event.currentTarget), mode));
  };
  const message = expired ? undefined : mfaErrorMessage(complete.error);

  return (
    <AuthLayout title={t('mfa.challenge.title')}>
      {expired ? (
        <div className="flex flex-col gap-4">
          <Notice tone="warning" live="assertive">
            {t('mfa.challenge.expired')}
          </Notice>
          <Button size="lg" onClick={onRestart}>
            {t('mfa.challenge.restart')}
          </Button>
        </div>
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <p className="text-text-muted">{t('mfa.challenge.body')}</p>
          <ErrorSummary
            messages={message ? [message] : []}
            requestId={
              complete.error instanceof ApiError && complete.error.status >= 500
                ? complete.error.requestId
                : undefined
            }
          />
          <SecondFactorField
            mode={mode}
            onModeChange={setMode}
            error={factorFieldError(complete.error, mode)}
            autoFocus
          />
          <Button
            type="submit"
            size="lg"
            pending={complete.isPending}
            pendingLabel={t('mfa.challenge.pending')}
          >
            {t('mfa.challenge.submit')}
          </Button>
          <button
            type="button"
            onClick={onRestart}
            className="min-h-10 self-start font-medium text-action-text underline underline-offset-2 hover:text-action-text-strong pointer-coarse:min-h-11"
          >
            {t('mfa.challenge.restart')}
          </button>
        </form>
      )}
    </AuthLayout>
  );
}
