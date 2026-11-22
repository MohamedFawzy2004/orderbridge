import { useQuery } from '@tanstack/react-query';
import type { MetaResponse } from '@orderbridge/contracts';
import { api } from '../api/client';
import { t } from '../i18n';

/** Whether this server runs the fictional demo (FR-053). Asked once; the server is the source. */
export function useDemoMode(): boolean {
  const query = useQuery({
    queryKey: ['meta'],
    queryFn: () => api<MetaResponse>('GET', '/meta'),
    staleTime: Infinity,
    retry: false,
  });
  return query.data?.data.demoMode === true;
}

/** SCR-22: persistent, non-dismissible demo notice, on the sign-in pages and in the app. */
export function DemoBanner() {
  const demo = useDemoMode();
  if (!demo) return null;
  return (
    <div
      role="region"
      aria-label={t('app.demoBannerLabel')}
      className="w-full bg-info-bg px-4 py-1.5 text-center text-info"
    >
      {t('app.demoBanner')}
    </div>
  );
}
