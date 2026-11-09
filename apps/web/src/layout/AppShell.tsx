import * as Dialog from '@radix-ui/react-dialog';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { useQueryClient } from '@tanstack/react-query';
import {
  Check,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  Menu as MenuIcon,
  UserRound,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router';
import type { MembershipSummary, Role } from '@orderbridge/contracts';
import { api } from '../api/client';
import { SessionExpiryWarning } from '../auth/SessionExpiryWarning';
import { useSession } from '../auth/session';
import { OfflineBanner } from '../components/states';
import { t } from '../i18n';
import { MOBILE_PRIMARY, navFor, type NavItem } from './nav';

export interface WorkspaceOutletContext {
  membership: MembershipSummary;
  role: Role;
}

function BrandMark() {
  return (
    <span className="flex items-center gap-2 font-semibold text-text">
      {/* Brand orange is a non-text mark only (DESIGN_SYSTEM §2.1). */}
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6">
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
      <span>{t('app.name')}</span>
    </span>
  );
}

function useSignOut() {
  const { setSession } = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    try {
      await api('POST', '/auth/logout');
    } catch {
      // Already expired or revoked: sign out locally anyway.
    }
    // End the session locally FIRST so the shell unmounts. Clearing the query cache while workspace
    // screens are still mounted makes them refetch as a signed-out user (401s that would also be
    // reported as "session expired" instead of "you signed out").
    sessionStorage.setItem('ob.signedOutReason', 'signedOut');
    setSession(null);
    navigate('/sign-in', { replace: true });
    // Then drop every cached workspace record from memory, and forget where this user was going.
    setTimeout(() => {
      sessionStorage.removeItem('ob.returnTo');
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'session' });
    }, 0);
  };
}

function NavEntry({
  item,
  collapsed,
  onNavigate,
}: {
  item: NavItem;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.path}
      onClick={onNavigate}
      title={collapsed ? t(item.label) : undefined}
      className={({ isActive }) =>
        `flex min-h-10 pointer-coarse:min-h-11 items-center gap-3 rounded-control px-3 text-sm ${
          isActive
            ? 'bg-surface-subtle font-semibold text-action'
            : 'text-text-muted hover:bg-surface-subtle hover:text-text'
        }`
      }
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      <span className={collapsed ? 'sr-only' : 'flex flex-1 items-center justify-between gap-2'}>
        {t(item.label)}
        {item.planned && !collapsed ? (
          <span className="text-helper font-normal text-text-subtle">{t('nav.planned')}</span>
        ) : null}
      </span>
    </NavLink>
  );
}

function NavList({
  items,
  collapsed,
  onNavigate,
}: {
  items: NavItem[];
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const main = items.filter((i) => i.group === 'main');
  const admin = items.filter((i) => i.group === 'admin');
  return (
    <>
      <ul className="flex flex-col gap-0.5">
        {main.map((item) => (
          <li key={item.key}>
            <NavEntry item={item} collapsed={collapsed} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
      {admin.length > 0 ? (
        <>
          <p
            className={`mt-4 mb-1 px-3 text-helper font-medium uppercase tracking-wide text-text-subtle ${collapsed ? 'sr-only' : ''}`}
          >
            {t('nav.admin')}
          </p>
          <ul className="flex flex-col gap-0.5">
            {admin.map((item) => (
              <li key={item.key}>
                <NavEntry item={item} collapsed={collapsed} onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}

function WorkspaceSwitcher({
  current,
  memberships,
}: {
  current: MembershipSummary;
  memberships: MembershipSummary[];
}) {
  const navigate = useNavigate();
  if (memberships.length < 2) {
    return <span className="block truncate font-medium text-text">{current.workspaceName}</span>;
  }
  return (
    <Menu.Root>
      <Menu.Trigger
        className="flex min-h-9 pointer-coarse:min-h-11 max-w-full items-center gap-1 rounded-control px-2 font-medium hover:bg-surface-subtle sm:max-w-56"
        aria-label={`${t('nav.switchWorkspace')}: ${current.workspaceName}`}
      >
        <span className="truncate">{current.workspaceName}</span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="start"
          sideOffset={4}
          className="z-50 min-w-56 rounded-panel border border-border-divider bg-surface p-1 shadow-lg"
        >
          {memberships.map((m) => (
            <Menu.Item
              key={m.workspaceId}
              onSelect={() => navigate(`/w/${m.workspaceId}/settings`)}
              className="flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-center gap-2 rounded-control px-2 outline-none data-[highlighted]:bg-surface-subtle"
            >
              <Check
                aria-hidden="true"
                className={`size-4 ${m.workspaceId === current.workspaceId ? '' : 'invisible'}`}
              />
              <span className="flex-1 truncate">{m.workspaceName}</span>
              <span className="text-helper text-text-muted">{t(`role.${m.role}`)}</span>
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

function UserMenu({ name, onSignOut }: { name: string; onSignOut: () => void }) {
  const navigate = useNavigate();
  return (
    <Menu.Root>
      <Menu.Trigger
        className="flex min-h-9 pointer-coarse:min-h-11 items-center gap-2 rounded-control px-2 hover:bg-surface-subtle"
        aria-label={t('nav.userMenu', { name })}
      >
        <UserRound aria-hidden="true" className="size-5 text-text-muted" />
        <span className="hidden max-w-40 truncate sm:inline">{name}</span>
        <ChevronDown aria-hidden="true" className="size-4" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="end"
          sideOffset={4}
          className="z-50 min-w-48 rounded-panel border border-border-divider bg-surface p-1 shadow-lg"
        >
          <Menu.Item
            onSelect={() => navigate('settings?tab=account')}
            className="flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-center rounded-control px-2 outline-none data-[highlighted]:bg-surface-subtle"
          >
            {t('nav.myAccount')}
          </Menu.Item>
          <Menu.Separator className="my-1 h-px bg-border-divider" />
          <Menu.Item
            onSelect={onSignOut}
            className="flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-center rounded-control px-2 outline-none data-[highlighted]:bg-surface-subtle"
          >
            {t('nav.signOut')}
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

function MobileNav({ items }: { items: NavItem[] }) {
  const [open, setOpen] = useState(false);
  const primary = MOBILE_PRIMARY.map((key) => items.find((i) => i.key === key)).filter(
    (i): i is NavItem => Boolean(i),
  );
  return (
    <nav
      aria-label={t('nav.mobile')}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border-divider bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <ul className="grid grid-cols-4">
        {primary.map((item) => {
          const Icon = item.icon;
          return (
            <li key={item.key}>
              <NavLink
                to={item.path}
                className={({ isActive }) =>
                  `flex min-h-14 flex-col items-center justify-center gap-0.5 text-helper ${isActive ? 'font-semibold text-action' : 'text-text-muted'}`
                }
              >
                <Icon aria-hidden="true" className="size-5" />
                {t(item.label)}
              </NavLink>
            </li>
          );
        })}
        <li>
          <Dialog.Root open={open} onOpenChange={setOpen}>
            <Dialog.Trigger className="flex min-h-14 w-full flex-col items-center justify-center gap-0.5 text-helper text-text-muted">
              <MenuIcon aria-hidden="true" className="size-5" />
              {t('nav.more')}
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="fixed inset-0 z-40 bg-text/40" />
              <Dialog.Content className="fixed inset-x-0 bottom-0 z-50 max-h-[80vh] overflow-y-auto rounded-t-panel bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
                <div className="mb-3 flex items-center justify-between">
                  <Dialog.Title className="text-section-title font-semibold">
                    {t('nav.more')}
                  </Dialog.Title>
                  <Dialog.Close
                    className="flex size-10 items-center justify-center rounded-control hover:bg-surface-subtle"
                    aria-label={t('common.close')}
                  >
                    <X aria-hidden="true" className="size-5" />
                  </Dialog.Close>
                </div>
                <Dialog.Description className="sr-only">{t('nav.main')}</Dialog.Description>
                <NavList items={items} collapsed={false} onNavigate={() => setOpen(false)} />
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </li>
      </ul>
    </nav>
  );
}

/** The signed-in workspace shell: skip link, top bar, start-side nav (rail on tablet), bottom nav on mobile. */
export function AppShell() {
  const { session } = useSession();
  const { workspaceId } = useParams();
  const signOut = useSignOut();
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('ob.navCollapsed') === '1';
    } catch {
      return false;
    }
  });
  // A route change replaces the page: start keyboard and screen-reader users at the new content
  // instead of leaving focus on a link or button that no longer exists (M2 keyboard review).
  const { pathname } = useLocation();
  const lastPath = useRef(pathname);
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [pathname]);
  const membership = session?.memberships.find((m) => m.workspaceId === workspaceId);
  if (!session || !membership) return null; // routing guards handle these cases
  const items = navFor(membership.role);
  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem('ob.navCollapsed', next ? '1' : '0');
    } catch {
      /* storage unavailable: preference is per page load */
    }
  };

  return (
    <div className="min-h-dvh bg-canvas">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-50 focus:rounded-control focus:bg-surface focus:px-3 focus:py-2 focus:shadow"
      >
        {t('app.skipToContent')}
      </a>
      {import.meta.env.VITE_DEMO_MODE === 'true' ? (
        <div
          role="region"
          aria-label={t('app.demoBannerLabel')}
          className="bg-info-bg px-4 py-1.5 text-center text-info"
        >
          {t('app.demoBanner')}
        </div>
      ) : null}
      <OfflineBanner />
      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border-divider bg-surface px-4">
        <BrandMark />
        <span aria-hidden="true" className="text-border-divider">
          /
        </span>
        <div className="min-w-0 flex-1">
          <WorkspaceSwitcher current={membership} memberships={session.memberships} />
        </div>
        <UserMenu name={session.user.displayName} onSignOut={() => void signOut()} />
      </header>
      <div className="flex">
        <nav
          aria-label={t('nav.main')}
          className={`sticky top-14 hidden h-[calc(100dvh-3.5rem)] shrink-0 flex-col overflow-y-auto border-e border-border-divider bg-surface p-2 md:flex ${collapsed ? 'w-16' : 'w-16 lg:w-60'}`}
        >
          <div className="flex-1">
            <div className="lg:hidden">
              <NavList items={items} collapsed />
            </div>
            <div className="hidden lg:block">
              <NavList items={items} collapsed={collapsed} />
            </div>
          </div>
          <button
            type="button"
            onClick={toggle}
            aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}
            aria-pressed={collapsed}
            className="mt-2 hidden min-h-10 pointer-coarse:min-h-11 items-center justify-center rounded-control text-text-muted hover:bg-surface-subtle lg:flex"
          >
            {collapsed ? (
              <ChevronsRight aria-hidden="true" className="size-4 rtl:rotate-180" />
            ) : (
              <ChevronsLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
            )}
          </button>
        </nav>
        <main
          id="main"
          tabIndex={-1}
          className="min-w-0 flex-1 px-4 pt-6 pb-24 focus:outline-none md:px-6 md:pb-10 lg:px-8"
        >
          <div className="mx-auto max-w-[1600px]">
            <Outlet
              context={{ membership, role: membership.role } satisfies WorkspaceOutletContext}
            />
          </div>
        </main>
      </div>
      <MobileNav items={items} />
      <SessionExpiryWarning onSignOut={() => void signOut()} />
    </div>
  );
}
