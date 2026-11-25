import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import type { Role } from '@orderbridge/contracts';
import { ApiError, api, fieldErrorsByName } from '../api/client';
import { useIdempotencyKey } from '../api/idempotency';
import { useSession } from '../auth/session';
import { Button, ErrorSummary, Notice, SelectField, TextField } from '../components/ui';
import { t } from '../i18n';
import { AuthLayout, useHashToken } from './auth';

const linkClass =
  'font-medium text-action-text underline underline-offset-2 hover:text-action-text-strong';

function timeZones(): string[] {
  const zones =
    typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return zones.includes('Africa/Cairo') ? zones : ['Africa/Cairo', ...zones];
}

/** `onRecheck`: re-reads the session after the user verified in another tab or window. */
function VerifyFirst({ onRecheck }: { onRecheck?: () => void }) {
  const resend = useMutation({
    mutationFn: () =>
      api<{ data: { message: string } }>('POST', '/auth/email-verification/resend', { body: {} }),
  });
  return (
    <div className="flex flex-col gap-3">
      <Notice tone="warning">{t('auth.verify.needed')}</Notice>
      {resend.isSuccess ? (
        <p role="status" className="text-text-muted">
          {t('auth.verify.resent')}
        </p>
      ) : (
        <Button
          variant="secondary"
          pending={resend.isPending}
          pendingLabel={t('common.saving')}
          onClick={() => resend.mutate()}
        >
          {t('auth.verify.resend')}
        </Button>
      )}
      {onRecheck ? (
        <Button variant="secondary" onClick={onRecheck}>
          {t('invite.checkAgain')}
        </Button>
      ) : null}
    </div>
  );
}

/** SCR-03 Create workspace (timezone preselected Africa/Cairo, currency fixed EGP with explanation). */
export function OnboardingPage() {
  const { session, refresh } = useSession();
  const navigate = useNavigate();
  const createKey = useIdempotencyKey();
  const create = useMutation({
    mutationFn: (input: { name: string; timezone: string }) =>
      api<{ data: { id: string } }>('POST', '/workspaces', {
        body: input,
        idempotencyKey: createKey.keyFor(input),
      }),
    onSuccess: async (res) => {
      await refresh();
      navigate(`/w/${res.data.id}/team`, { replace: true });
    },
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    create.mutate({
      name: String(form.get('name') ?? ''),
      timezone: String(form.get('timezone') ?? 'Africa/Cairo'),
    });
  };
  const fields = fieldErrorsByName(create.error);
  return (
    <AuthLayout title={t('onboarding.title')}>
      {!session?.user.emailVerified ? (
        <VerifyFirst />
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <p className="text-text-muted">{t('onboarding.intro')}</p>
          <ErrorSummary
            messages={
              create.error instanceof ApiError && create.error.fieldErrors.length === 0
                ? [create.error.detail]
                : Object.values(fields)
            }
          />
          <TextField
            label={t('onboarding.name')}
            name="name"
            required
            minLength={2}
            maxLength={80}
            help={t('onboarding.nameHelp')}
            error={fields.name}
          />
          <SelectField
            label={t('onboarding.timezone')}
            name="timezone"
            defaultValue="Africa/Cairo"
            help={t('onboarding.timezoneHelp')}
            error={fields.timezone}
            options={timeZones().map((z) => ({ value: z, label: z.replace(/_/g, ' ') }))}
          />
          <div>
            <p className="text-label font-medium">{t('onboarding.currency')}</p>
            <p className="mt-1 font-mono">EGP</p>
            <p className="text-helper text-text-muted">{t('onboarding.currencyHelp')}</p>
          </div>
          <Button
            type="submit"
            size="lg"
            pending={create.isPending}
            pendingLabel={t('onboarding.pending')}
          >
            {t('onboarding.submit')}
          </Button>
          <p className="text-helper text-text-muted">{t('onboarding.invited')}</p>
        </form>
      )}
    </AuthLayout>
  );
}

/** Answers that end an invitation token: 410 not usable, 422 malformed, 409 already a member. */
const isFinal = (error: unknown) =>
  error instanceof ApiError &&
  (error.status === 409 || error.status === 410 || error.status === 422);

/**
 * SCR-03 Invitation acceptance. Shows the workspace and role. The server answers every unusable
 * invitation with the same 410. This page also separates the cases the user can act on: their own
 * email is not verified yet, or the request failed (network, server) and can be retried.
 */
export function AcceptInvitationPage() {
  const token = useHashToken();
  const { session, refresh } = useSession();
  const navigate = useNavigate();
  // Keep the token across the sign-in round trip (session storage, this tab only).
  const [savedToken] = useState(() => {
    if (token) sessionStorage.setItem('ob.inviteToken', token);
    return token || sessionStorage.getItem('ob.inviteToken') || '';
  });
  const verified = session?.user.emailVerified === true;
  const preview = useQuery({
    queryKey: ['invitation-preview', savedToken],
    queryFn: () =>
      api<{ data: { workspaceName: string; role: Role } }>('POST', '/invitations/preview', {
        body: { token: savedToken },
      }),
    enabled: Boolean(verified && savedToken),
    retry: false,
  });
  const accept = useMutation({
    mutationFn: () =>
      api<{ data: { workspaceId: string } }>('POST', '/invitations/accept', {
        body: { token: savedToken },
      }),
    onSuccess: async (res) => {
      sessionStorage.removeItem('ob.inviteToken');
      await refresh();
      navigate(`/w/${res.data.workspaceId}/settings`, { replace: true });
    },
  });

  const failure = preview.error ?? accept.error;
  const final = isFinal(failure);
  // A final answer ends this token: forget it, so a later visit to /invite cannot reuse it.
  useEffect(() => {
    if (final) sessionStorage.removeItem('ob.inviteToken');
  }, [final]);

  if (!session) {
    sessionStorage.setItem('ob.returnTo', '/invite');
    return (
      <AuthLayout title={t('invite.title')}>
        <div className="flex flex-col gap-4">
          <p>{t('invite.signInFirst')}</p>
          <Link to="/sign-in" className={linkClass}>
            {t('auth.signIn.submit')}
          </Link>
        </div>
      </AuthLayout>
    );
  }

  const duplicate = failure instanceof ApiError && failure.status === 409;
  let content;
  if (!savedToken || (final && !duplicate)) {
    content = (
      <Notice tone="danger" live="assertive">
        {t('invite.invalid')}
      </Notice>
    );
  } else if (duplicate) {
    content = <Notice tone="info">{t('invite.alreadyMember')}</Notice>;
  } else if (!verified) {
    content = <VerifyFirst onRecheck={() => void refresh()} />;
  } else if (preview.error) {
    content = (
      <div className="flex flex-col gap-4">
        <Notice tone="danger" live="assertive">
          {t('invite.loadFailed')}
        </Notice>
        <Button variant="secondary" onClick={() => void preview.refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    );
  } else if (preview.data) {
    content = (
      <div className="flex flex-col gap-4">
        <p>
          {t('invite.body', {
            workspace: preview.data.data.workspaceName,
            role: t(`role.${preview.data.data.role}`),
          })}
        </p>
        {accept.error ? (
          <Notice tone="danger" live="assertive">
            {t('invite.acceptFailed')}
          </Notice>
        ) : null}
        <Button
          size="lg"
          pending={accept.isPending}
          pendingLabel={t('invite.pending')}
          onClick={() => accept.mutate()}
        >
          {t('invite.accept')}
        </Button>
      </div>
    );
  } else {
    content = <p role="status">{t('app.loading')}</p>;
  }
  return <AuthLayout title={t('invite.title')}>{content}</AuthLayout>;
}
