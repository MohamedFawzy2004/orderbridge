import { useMutation } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import type { MfaChallenge, SessionData } from '@orderbridge/contracts';
import { ApiError, api, fieldErrorsByName, setCsrfToken } from '../api/client';
import { useSession } from '../auth/session';
import { Button, ErrorSummary, Notice, TextField } from '../components/ui';
import { t } from '../i18n';
import { DemoBanner } from '../layout/DemoBanner';

/** Centered single-column layout for guest screens (SCR-01/02/03); inputs ≥ 44 px tall. */
export function AuthLayout({
  title,
  children,
  footer,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  useEffect(() => {
    document.title = `${title} · ${t('app.name')}`;
  }, [title]);
  return (
    <div className="flex min-h-dvh flex-col items-center bg-canvas">
      <DemoBanner />
      <div className="flex w-full flex-1 flex-col items-center px-4 py-10 sm:justify-center">
        <main id="main" className="w-full max-w-sm">
          <p className="mb-6 flex items-center justify-center gap-2 font-semibold">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-7">
              <rect x="2" y="2" width="20" height="20" rx="5" fill="var(--color-brand)" />
              <path
                d="M7 12h10M12 7l5 5-5 5"
                stroke="var(--color-surface)"
                strokeWidth="2.2"
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {t('app.name')}
          </p>
          <div className="rounded-panel border border-border-divider bg-surface p-6">
            <h1 className="mb-4 text-page-title font-semibold">{title}</h1>
            {children}
          </div>
          {footer ? <div className="mt-4 text-center text-text-muted">{footer}</div> : null}
        </main>
      </div>
    </div>
  );
}

const linkClass =
  'font-medium text-action-text underline underline-offset-2 hover:text-action-text-strong';

/** Reads `#token=…` from the URL once and removes it from the address bar and history. */
export function useHashToken(): string {
  const [token] = useState(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';
    if (value)
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname + window.location.search,
      );
    return value;
  });
  return token;
}

function errorMessages(
  error: unknown,
  generic: (e: ApiError) => string | undefined = () => undefined,
): string[] {
  if (!error) return [];
  if (error instanceof ApiError) {
    if (error.isNetwork) return [error.detail];
    if (error.fieldErrors.length > 0) return error.fieldErrors.map((f) => f.message);
    return [generic(error) ?? error.detail];
  }
  return [t('state.error.title')];
}

/* ---------- SCR-01 Sign in ---------- */

/** Second step of sign-in for users with an authenticator app (M7 D-2); a lazy chunk. */
const MfaChallengeStep = lazy(() => import('./MfaChallenge'));

export function SignInPage() {
  const { setSession } = useSession();
  const navigate = useNavigate();
  const [reason] = useState(() => {
    const value = sessionStorage.getItem('ob.signedOutReason');
    sessionStorage.removeItem('ob.signedOutReason');
    return value;
  });
  const [challenge, setChallenge] = useState<MfaChallenge | null>(null);
  const signedIn = (session: SessionData) => {
    setSession(session);
    const next = sessionStorage.getItem('ob.returnTo');
    sessionStorage.removeItem('ob.returnTo');
    navigate(next && next.startsWith('/') && !next.startsWith('//') ? next : '/', {
      replace: true,
    });
  };
  const login = useMutation({
    mutationFn: (input: { email: string; password: string }) =>
      api<{ data: SessionData | MfaChallenge }>('POST', '/auth/login', { body: input }),
    onSuccess: (res) => {
      if ('mfaRequired' in res.data) setChallenge(res.data);
      else signedIn(res.data);
    },
  });

  if (challenge) {
    const restart = () => {
      login.reset();
      setChallenge(null);
    };
    return (
      <Suspense
        fallback={
          <AuthLayout title={t('auth.signIn.title')}>
            <p role="status">{t('app.loading')}</p>
          </AuthLayout>
        }
      >
        <MfaChallengeStep challenge={challenge} onSignedIn={signedIn} onRestart={restart} />
      </Suspense>
    );
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    login.mutate({
      email: String(form.get('email') ?? ''),
      password: String(form.get('password') ?? ''),
    });
  };

  const messages = errorMessages(login.error, (e) => {
    if (e.status === 401) return t('auth.signIn.invalid');
    if (e.status === 429)
      return t('auth.signIn.locked', {
        minutes: Math.max(1, Math.ceil((e.retryAfterSeconds ?? 60) / 60)),
      });
    return undefined;
  });
  const fields = fieldErrorsByName(login.error);

  return (
    <AuthLayout
      title={t('auth.signIn.title')}
      footer={
        <>
          {t('auth.signIn.noAccount')}{' '}
          <Link to="/register" className={linkClass}>
            {t('auth.signIn.register')}
          </Link>
        </>
      }
    >
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {reason === 'expired' && !login.error ? (
          <Notice tone="info">{t('auth.signIn.expired')}</Notice>
        ) : null}
        {reason === 'signedOut' && !login.error ? (
          <Notice tone="success" live="polite">
            {t('auth.signIn.signedOut')}
          </Notice>
        ) : null}
        <ErrorSummary
          messages={messages}
          requestId={
            login.error instanceof ApiError && login.error.status >= 500
              ? login.error.requestId
              : undefined
          }
        />
        <TextField
          label={t('auth.email')}
          name="email"
          type="email"
          autoComplete="username"
          inputMode="email"
          required
          error={fields.email}
        />
        <TextField
          label={t('auth.password')}
          name="password"
          type="password"
          autoComplete="current-password"
          required
          error={fields.password}
        />
        <Button
          type="submit"
          size="lg"
          pending={login.isPending}
          pendingLabel={t('auth.signIn.pending')}
        >
          {t('auth.signIn.submit')}
        </Button>
        <Link to="/forgot-password" className={`${linkClass} self-start`}>
          {t('auth.signIn.forgot')}
        </Link>
      </form>
    </AuthLayout>
  );
}

/* ---------- Register ---------- */

export function RegisterPage() {
  const register = useMutation({
    mutationFn: (input: { email: string; password: string; displayName: string }) =>
      api<{ data: { message: string } }>('POST', '/auth/register', { body: input }),
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    register.mutate({
      displayName: String(form.get('displayName') ?? ''),
      email: String(form.get('email') ?? ''),
      password: String(form.get('password') ?? ''),
    });
  };
  const fields = fieldErrorsByName(register.error);

  if (register.isSuccess) {
    return (
      <AuthLayout
        title={t('auth.register.done')}
        footer={
          <Link to="/sign-in" className={linkClass}>
            {t('auth.backToSignIn')}
          </Link>
        }
      >
        <Notice tone="success" live="polite">
          {register.data.data.message}
        </Notice>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout
      title={t('auth.register.title')}
      footer={
        <>
          {t('auth.register.haveAccount')}{' '}
          <Link to="/sign-in" className={linkClass}>
            {t('auth.signIn.submit')}
          </Link>
        </>
      }
    >
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <ErrorSummary messages={errorMessages(register.error)} />
        <TextField
          label={t('auth.displayName')}
          name="displayName"
          autoComplete="name"
          required
          maxLength={100}
          error={fields.displayName}
        />
        <TextField
          label={t('auth.email')}
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          required
          error={fields.email}
        />
        <TextField
          label={t('auth.password')}
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={128}
          help={t('auth.passwordHelp')}
          error={fields.password}
        />
        <Button
          type="submit"
          size="lg"
          pending={register.isPending}
          pendingLabel={t('auth.register.pending')}
        >
          {t('auth.register.submit')}
        </Button>
      </form>
    </AuthLayout>
  );
}

/* ---------- Email verification ---------- */

export function VerifyEmailPage() {
  const token = useHashToken();
  const { refresh, session } = useSession();
  const started = useRef(false);
  const verify = useMutation({
    mutationFn: () => api('POST', '/auth/email-verification/confirm', { body: { token } }),
    onSuccess: () => void refresh(),
  });
  useEffect(() => {
    if (token && !started.current) {
      started.current = true;
      verify.mutate();
    }
  }, [token, verify]);

  return (
    <AuthLayout title={t('auth.verify.title')}>
      {!token || verify.isError ? (
        <div className="flex flex-col gap-4">
          <Notice tone="danger" live="assertive">
            {t('auth.verify.invalid')}
          </Notice>
          <Link to={session ? '/' : '/sign-in'} className={linkClass}>
            {session ? t('auth.verify.continue') : t('auth.backToSignIn')}
          </Link>
        </div>
      ) : verify.isSuccess ? (
        <div className="flex flex-col gap-4">
          <p role="status" className="flex items-center gap-2 text-success">
            <CheckCircle2 aria-hidden="true" className="size-5 text-success-icon" />
            {t('auth.verify.done')}
          </p>
          <Link to={session ? '/' : '/sign-in'} className={linkClass}>
            {session ? t('auth.verify.continue') : t('auth.signIn.submit')}
          </Link>
        </div>
      ) : (
        <p role="status">{t('auth.verify.pending')}</p>
      )}
    </AuthLayout>
  );
}

/* ---------- SCR-02 Password reset ---------- */

export function ForgotPasswordPage() {
  const request = useMutation({
    mutationFn: (email: string) =>
      api<{ data: { message: string } }>('POST', '/auth/password-reset/request', {
        body: { email },
      }),
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    request.mutate(String(new FormData(event.currentTarget).get('email') ?? ''));
  };
  return (
    <AuthLayout
      title={t('auth.forgot.title')}
      footer={
        <Link to="/sign-in" className={linkClass}>
          {t('auth.backToSignIn')}
        </Link>
      }
    >
      {request.isSuccess ? (
        <Notice tone="success" live="polite">
          {request.data.data.message}
        </Notice>
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <p className="text-text-muted">{t('auth.forgot.intro')}</p>
          <ErrorSummary messages={errorMessages(request.error)} />
          <TextField
            label={t('auth.email')}
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            required
            error={fieldErrorsByName(request.error).email}
          />
          <Button
            type="submit"
            size="lg"
            pending={request.isPending}
            pendingLabel={t('auth.forgot.pending')}
          >
            {t('auth.forgot.submit')}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const token = useHashToken();
  const { setSession } = useSession();
  const confirm = useMutation({
    mutationFn: (password: string) =>
      api('POST', '/auth/password-reset/confirm', { body: { token, password } }),
    onSuccess: () => {
      setCsrfToken('');
      setSession(null); // every session was revoked server-side
    },
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    confirm.mutate(String(new FormData(event.currentTarget).get('password') ?? ''));
  };
  const invalid = !token || (confirm.error instanceof ApiError && confirm.error.status === 410);

  return (
    <AuthLayout
      title={t('auth.reset.title')}
      footer={
        <Link to="/sign-in" className={linkClass}>
          {t('auth.backToSignIn')}
        </Link>
      }
    >
      {invalid ? (
        <div className="flex flex-col gap-4">
          <Notice tone="danger" live="assertive">
            {t('auth.reset.invalid')}
          </Notice>
          <Link to="/forgot-password" className={linkClass}>
            {t('auth.reset.requestNew')}
          </Link>
        </div>
      ) : confirm.isSuccess ? (
        <Notice tone="success" live="polite">
          {t('auth.reset.done')}
        </Notice>
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <ErrorSummary messages={errorMessages(confirm.error)} />
          <TextField
            label={t('auth.reset.newPassword')}
            name="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={12}
            maxLength={128}
            help={t('auth.passwordHelp')}
            error={fieldErrorsByName(confirm.error).password}
          />
          <Button
            type="submit"
            size="lg"
            pending={confirm.isPending}
            pendingLabel={t('auth.reset.pending')}
          >
            {t('auth.reset.submit')}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
