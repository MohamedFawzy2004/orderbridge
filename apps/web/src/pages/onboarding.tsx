import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import type { Role } from '@orderbridge/contracts';
import { ApiError, api, fieldErrorsByName } from '../api/client';
import { useSession } from '../auth/session';
import { Button, ErrorSummary, Notice, SelectField, TextField } from '../components/ui';
import { t } from '../i18n';
import { AuthLayout, useHashToken } from './auth';

const linkClass = 'font-medium text-action underline underline-offset-2 hover:text-action-strong';

function timeZones(): string[] {
  const zones =
    typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return zones.includes('Africa/Cairo') ? zones : ['Africa/Cairo', ...zones];
}

function VerifyFirst() {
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
    </div>
  );
}

/** SCR-03 Create workspace (timezone preselected Africa/Cairo, currency fixed EGP with explanation). */
export function OnboardingPage() {
  const { session, refresh } = useSession();
  const navigate = useNavigate();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const create = useMutation({
    mutationFn: (input: { name: string; timezone: string }) =>
      api<{ data: { id: string } }>('POST', '/workspaces', { body: input, idempotencyKey }),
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

/** SCR-03 Invitation acceptance: shows workspace and role; every failure is the same 410 state. */
export function AcceptInvitationPage() {
  const token = useHashToken();
  const { session, refresh } = useSession();
  const navigate = useNavigate();
  // Keep the token across the sign-in round trip (session storage, this tab only).
  const [savedToken] = useState(() => {
    if (token) sessionStorage.setItem('ob.inviteToken', token);
    return token || sessionStorage.getItem('ob.inviteToken') || '';
  });
  const preview = useQuery({
    queryKey: ['invitation-preview', savedToken],
    queryFn: () =>
      api<{ data: { workspaceName: string; role: Role } }>('POST', '/invitations/preview', {
        body: { token: savedToken },
      }),
    enabled: Boolean(session && savedToken),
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
  const failure = preview.error ?? accept.error;
  const duplicate = failure instanceof ApiError && failure.status === 409;
  return (
    <AuthLayout title={t('invite.title')}>
      {!savedToken || (failure && !duplicate) ? (
        <Notice tone="danger" live="assertive">
          {t('invite.invalid')}
        </Notice>
      ) : duplicate ? (
        <Notice tone="info">{t('invite.alreadyMember')}</Notice>
      ) : preview.data ? (
        <div className="flex flex-col gap-4">
          <p>
            {t('invite.body', {
              workspace: preview.data.data.workspaceName,
              role: t(`role.${preview.data.data.role}`),
            })}
          </p>
          <Button
            size="lg"
            pending={accept.isPending}
            pendingLabel={t('invite.pending')}
            onClick={() => accept.mutate()}
          >
            {t('invite.accept')}
          </Button>
        </div>
      ) : (
        <p role="status">{t('app.loading')}</p>
      )}
    </AuthLayout>
  );
}
