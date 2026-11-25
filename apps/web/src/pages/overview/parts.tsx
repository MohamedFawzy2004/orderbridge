import type { UseQueryResult } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../api/client';
import { Button, SkeletonRows } from '../../components/ui';
import { t } from '../../i18n';

/** Loading, refused (403), failed-with-retry, or the data: one Overview module's states. */
export function ModuleBody<T>({
  query,
  rows = 4,
  children,
}: {
  query: UseQueryResult<T>;
  rows?: number;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <SkeletonRows rows={rows} />;
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 403) {
      return <p className="py-4 text-text-muted">{t('ov.unavailable')}</p>;
    }
    return (
      <div className="flex flex-col items-start gap-2 py-2">
        <p className="flex items-center gap-2 text-danger">
          <AlertTriangle aria-hidden="true" className="size-4" />
          {t('ov.failed')}
        </p>
        <Button variant="secondary" onClick={() => void query.refetch()}>
          {t('ov.retry')}
        </Button>
      </div>
    );
  }
  return <>{children(query.data)}</>;
}

export function DrillLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="inline-flex min-h-9 items-center gap-1 rounded-control px-1 text-label font-medium text-action-text underline-offset-2 hover:underline pointer-coarse:min-h-11"
    >
      {children}
      <ArrowRight aria-hidden="true" className="size-3.5 rtl:rotate-180" />
    </Link>
  );
}
