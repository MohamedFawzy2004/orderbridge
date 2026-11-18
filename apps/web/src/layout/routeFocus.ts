import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';

/**
 * A route change replaces the page: start keyboard and screen-reader users at the new content
 * instead of leaving focus on a link or button that no longer exists (M2 keyboard review).
 *
 * A page that already moved focus into `#main` (its heading, a form error) keeps it: React runs
 * the new page's mount effect before this one when both render in the same commit, so focusing
 * `#main` unconditionally overrode the page's choice (seen in WebKit, M7 E2E, R-066).
 */
export function useRouteChangeFocus(): void {
  const { pathname } = useLocation();
  const lastPath = useRef(pathname);
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    const main = document.getElementById('main');
    if (!main) return;
    const active = document.activeElement;
    if (active && active !== main && main.contains(active)) return;
    main.focus({ preventScroll: true });
  }, [pathname]);
}
