import { Suspense, type ReactNode } from 'react';
import { Navigate } from 'react-router';
import { SkeletonRows } from '../components/ui';

/** The content-area loading state while a screen's code or data loads. */
export function RouteLoading() {
  return <SkeletonRows rows={6} />;
}

/** Wraps a screen that loads on demand. */
export function Lazy({ children }: { children: ReactNode }) {
  return <Suspense fallback={<RouteLoading />}>{children}</Suspense>;
}

/**
 * A redirect that keeps a loading state on screen. While the router loads the target screen's
 * code it keeps showing the route that redirected; a bare <Navigate> renders nothing, which left
 * the content area blank after sign-in (F-M8-5).
 */
export function RedirectWithLoading({ to, loading }: { to: string; loading?: ReactNode }) {
  return (
    <>
      {loading ?? <RouteLoading />}
      <Navigate to={to} replace />
    </>
  );
}
