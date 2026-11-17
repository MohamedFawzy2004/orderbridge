import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../api/client';
import { FormDialog } from '../components/ConfirmDialog';
import { Button, ErrorSummary } from '../components/ui';
import { t } from '../i18n';
import {
  SecondFactorField,
  factorFieldError,
  factorFromForm,
  mfaErrorMessage,
  useFactorMode,
} from './mfa-shared';
import { SESSION_KEY } from './session';

/**
 * The step-up prompt (M7 D-2). Enrolled users enter a code (or a recovery code) and the session is
 * verified for 15 minutes; users without an authenticator app are told to set one up first.
 */
export default function StepUpDialog({
  enrolled,
  onDone,
}: {
  enrolled: boolean;
  onDone: (verified: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { workspaceId } = useParams();
  const verify = useMutation({
    mutationFn: (body: { code: string } | { recoveryCode: string }) =>
      api<{ data: { verifiedUntil: string } }>('POST', '/auth/mfa/verify', { body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: SESSION_KEY });
      void queryClient.invalidateQueries({ queryKey: ['mfa-status'] });
      onDone(true);
    },
  });
  const { mode, setMode } = useFactorMode(() => verify.reset());
  const close = (open: boolean) => {
    if (!open && !verify.isPending) onDone(false);
  };

  if (!enrolled) {
    return (
      <FormDialog
        open
        onOpenChange={close}
        title={t('mfa.stepUp.notEnrolled.title')}
        description={t('mfa.stepUp.notEnrolled.body')}
      >
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => onDone(false)}>
            {t('common.cancel')}
          </Button>
          {workspaceId ? (
            <Link
              to={`/w/${workspaceId}/settings?tab=account`}
              onClick={() => onDone(false)}
              className="inline-flex min-h-9 items-center justify-center rounded-control bg-action px-3 text-sm font-medium text-white hover:bg-action-strong pointer-coarse:min-h-11"
            >
              {t('mfa.stepUp.goSetup')}
            </Link>
          ) : null}
        </div>
      </FormDialog>
    );
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    verify.mutate(factorFromForm(new FormData(event.currentTarget), mode));
  };
  const message = mfaErrorMessage(verify.error);
  return (
    <FormDialog
      open
      onOpenChange={close}
      title={t('mfa.stepUp.title')}
      description={t('mfa.stepUp.body')}
    >
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <ErrorSummary messages={message ? [message] : []} />
        <SecondFactorField
          mode={mode}
          onModeChange={setMode}
          error={factorFieldError(verify.error, mode)}
          autoFocus
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => onDone(false)} disabled={verify.isPending}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            pending={verify.isPending}
            pendingLabel={t('mfa.challenge.pending')}
          >
            {t('mfa.stepUp.submit')}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}
