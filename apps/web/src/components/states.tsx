import { AlertOctagon, Lock, SearchX, WifiOff } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../api/client';
import { t } from '../i18n';
import { Button, RequestId } from './ui';

/** SCR-22 system states. 404 is also what other-tenant IDs get (no existence leak). */
function StateLayout({
  icon,
  title,
  body,
  children,
}: {
  icon: ReactNode;
  title: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
      <div className="text-text-muted">{icon}</div>
      <h1 className="text-page-title font-semibold">{title}</h1>
      <p className="text-text-muted">{body}</p>
      {children}
    </div>
  );
}

export function ForbiddenState() {
  return (
    <StateLayout
      icon={<Lock aria-hidden="true" className="size-8" />}
      title={t('state.forbidden.title')}
      body={t('state.forbidden.body')}
    />
  );
}

export function NotFoundState() {
  return (
    <StateLayout
      icon={<SearchX aria-hidden="true" className="size-8" />}
      title={t('state.notFound.title')}
      body={t('state.notFound.body')}
    >
      <Link to="/" className="font-medium text-action-text underline underline-offset-2">
        {t('state.goHome')}
      </Link>
    </StateLayout>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  if (error instanceof ApiError && error.status === 403) return <ForbiddenState />;
  if (error instanceof ApiError && error.status === 404) return <NotFoundState />;
  const requestId = error instanceof ApiError ? error.requestId : undefined;
  return (
    <StateLayout
      icon={<AlertOctagon aria-hidden="true" className="size-8 text-danger" />}
      title={t('state.error.title')}
      body={t('state.error.body')}
    >
      {requestId ? <RequestId id={requestId} /> : null}
      {onRetry ? (
        <Button variant="secondary" onClick={onRetry}>
          {t('common.retry')}
        </Button>
      ) : null}
    </StateLayout>
  );
}

/** Assertive offline banner (DESIGN_SYSTEM §6: assertive only for blocking problems). */
export function OfflineBanner() {
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  if (online) return null;
  return (
    <div
      role="alert"
      className="flex items-center justify-center gap-2 bg-warning-bg px-4 py-2 text-warning"
    >
      <WifiOff aria-hidden="true" className="size-4 text-warning-icon" />
      {t('app.offline')}
    </div>
  );
}
