import * as Dialog from '@radix-ui/react-dialog';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  Menu as MenuIcon,
  Search,
  UserRound,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router';
import type {
  ExceptionListResponse,
  MembershipSummary,
  ReturnListResponse,
  Role,
} from '@orderbridge/contracts';
import { api } from '../api/client';
import { SessionExpiryWarning } from '../auth/SessionExpiryWarning';
import { StepUpHost } from '../auth/StepUpHost';
import { useSession } from '../auth/session';
import { OfflineBanner } from '../components/states';
import { t } from '../i18n';
import { DemoBanner } from './DemoBanner';
import { MOBILE_PRIMARY, NAV_GROUPS, activeItem, navFor, type NavItem } from './nav';
import { useRouteChangeFocus } from './routeFocus';

export interface WorkspaceOutletContext {
  membership: MembershipSummary;
  role: Role;
}

type QueueBadge = { count: number; breached: number };

/** Control Tower mark: blue tile with a teal route and a white arrow (DESIGN_SYSTEM §9). */
function BrandMark({
  tone = 'light',
  withName = true,
}: {
  tone?: 'light' | 'nav';
  withName?: boolean;
}) {
  return (
    <span
      className={`flex items-center gap-2.5 font-semibold tracking-tight ${tone === 'nav' ? 'text-nav-strong' : 'text-text'}`}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-8 shrink-0">
        <defs>
          <linearGradient id="ob-mark" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="var(--color-action)" />
            <stop offset="1" stopColor="var(--color-nav-glow)" />
          </linearGradient>
        </defs>
        <rect x="1" y="1" width="22" height="22" rx="7" fill="url(#ob-mark)" />
        <path
          d="M6 15.5h6a3.25 3.25 0 0 0 0-6.5H8.5"
          stroke="var(--color-nav-line)"
          strokeWidth="2.2"
          fill="none"
          strokeLinecap="round"
        />
        <path
          d="M14.75 12.75l2.75 2.75-2.75 2.75"
          stroke="var(--color-white)"
          strokeWidth="2.2"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {withName ? (
        <span className="flex flex-col leading-tight">
          <span className="text-[0.975rem]">{t('app.name')}</span>
          {tone === 'nav' ? (
            <span className="text-[0.6875rem] font-medium tracking-[0.04em] text-nav-muted">
              {t('shell.tagline')}
            </span>
          ) : null}
        </span>
      ) : (
        <span className="sr-only">{t('app.name')}</span>
      )}
    </span>
  );
}

/** Returns waiting for an eligibility decision: the server's exact tab count (`limit=1`). */
function useReturnsBadge(workspaceId: string): number | undefined {
  const query = useQuery({
    queryKey: ['returns', workspaceId, 'nav-badge'],
    queryFn: () =>
      api<ReturnListResponse>(
        'GET',
        `/workspaces/${workspaceId}/returns?view=needs_review&limit=1`,
      ),
    staleTime: 60_000,
    retry: false,
    enabled: workspaceId !== '',
  });
  return query.data?.counts.needs_review;
}

/**
 * Open-issue count for the Action Center nav item: one small request (`limit=1`) per workspace,
 * cached for a minute. The numbers are the server's exact counts, never estimated.
 */
function useQueueBadge(workspaceId: string): QueueBadge | undefined {
  const query = useQuery({
    queryKey: ['exceptions', workspaceId, 'nav-badge'],
    queryFn: () =>
      api<ExceptionListResponse>('GET', `/workspaces/${workspaceId}/exceptions?view=all&limit=1`),
    staleTime: 60_000,
    retry: false,
    enabled: workspaceId !== '',
  });
  const counts = query.data?.counts;
  return counts ? { count: counts.all, breached: counts.breached } : undefined;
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

type Tone = 'nav' | 'sheet';

function NavEntry({
  item,
  collapsed,
  onNavigate,
  badge,
  counter,
  tone,
  current,
}: {
  item: NavItem;
  collapsed: boolean;
  onNavigate?: (() => void) | undefined;
  badge?: QueueBadge | undefined;
  /** A neutral exact count after the label (returns to review). */
  counter?: { count: number; label: string } | undefined;
  tone: Tone;
  /** This entry is the current page (longest matching path, see `activeItem`). */
  current: boolean;
}) {
  const Icon = item.icon;
  const showBadge = badge !== undefined && badge.count > 0;
  const showCounter = !showBadge && counter !== undefined && counter.count > 0;
  const badgeLabel = showBadge
    ? badge.breached > 0
      ? t('shell.openIssuesBreached', { count: badge.count, breached: badge.breached })
      : t('shell.openIssues', { count: badge.count })
    : showCounter
      ? counter.label
      : undefined;
  const base =
    'group relative flex min-h-10 pointer-coarse:min-h-11 items-center gap-3 rounded-control px-3 text-sm transition-colors duration-150';
  const idle =
    tone === 'nav'
      ? 'text-nav-text hover:bg-nav-raised hover:text-nav-strong'
      : 'text-text-muted hover:bg-surface-subtle hover:text-text';
  const active =
    tone === 'nav'
      ? 'bg-nav-active font-semibold text-nav-strong shadow-[inset_0_0_0_1px_rgb(34_211_238/0.18)] before:absolute before:inset-y-2 before:-start-3 before:w-[3px] before:rounded-e-sm before:bg-nav-line'
      : 'bg-action-bg font-semibold text-action-text-strong';
  return (
    <NavLink
      to={item.path}
      onClick={onNavigate}
      title={collapsed ? t(item.label) : undefined}
      aria-current={current ? 'page' : undefined}
      className={`${base} ${current ? active : idle}`}
    >
      <span className="relative shrink-0">
        <Icon aria-hidden="true" className="size-[18px]" />
        {collapsed && showBadge ? (
          <span
            aria-hidden="true"
            className={`absolute -end-1.5 -top-1.5 size-2.5 rounded-full ring-2 ring-nav ${badge.breached > 0 ? 'bg-bar-danger' : 'bg-nav-line'}`}
          />
        ) : null}
      </span>
      <span
        className={collapsed ? 'sr-only' : 'flex min-w-0 flex-1 items-center justify-between gap-2'}
      >
        <span className="truncate">{t(item.label)}</span>
        {item.planned && !collapsed ? (
          <span
            className={`text-helper font-normal ${tone === 'nav' ? 'text-nav-muted' : 'text-text-subtle'}`}
          >
            {t('nav.planned')}
          </span>
        ) : null}
        {showBadge && !collapsed ? (
          <span
            aria-hidden="true"
            className={`tabular inline-flex min-w-6 items-center justify-center rounded-full px-1.5 text-helper font-semibold ${
              badge.breached > 0
                ? 'bg-danger-solid text-white'
                : tone === 'nav'
                  ? 'bg-nav-raised text-nav-strong'
                  : 'bg-surface-subtle text-text'
            }`}
          >
            {badge.count > 999 ? '999+' : badge.count}
          </span>
        ) : null}
        {showCounter && !collapsed ? (
          <span
            aria-hidden="true"
            className={`tabular inline-flex min-w-6 items-center justify-center rounded-full px-1.5 text-helper font-semibold ${
              tone === 'nav'
                ? 'bg-nav-raised text-nav-strong ring-1 ring-inset ring-nav-border'
                : 'bg-surface-subtle text-text'
            }`}
          >
            {counter.count > 999 ? '999+' : counter.count}
          </span>
        ) : null}
      </span>
      {badgeLabel ? <span className="sr-only">, {badgeLabel}</span> : null}
    </NavLink>
  );
}

function NavList({
  items,
  collapsed,
  onNavigate,
  badge,
  returnsCount,
  tone,
}: {
  items: NavItem[];
  collapsed: boolean;
  onNavigate?: () => void;
  badge?: QueueBadge | undefined;
  returnsCount?: number | undefined;
  tone: Tone;
}) {
  const { pathname } = useLocation();
  const current = activeItem(items, pathname);
  const heading = `mb-1.5 px-3 text-helper font-medium ${
    tone === 'nav' ? 'text-nav-muted' : 'text-text-subtle'
  } ${collapsed ? 'sr-only' : ''}`;
  const entry = (item: NavItem) => (
    <li key={item.key}>
      <NavEntry
        item={item}
        collapsed={collapsed}
        onNavigate={onNavigate}
        tone={tone}
        current={current?.key === item.key}
        badge={item.key === 'action-center' ? badge : undefined}
        counter={
          item.key === 'returns' && returnsCount !== undefined
            ? { count: returnsCount, label: t('shell.returnsToReview', { count: returnsCount }) }
            : undefined
        }
      />
    </li>
  );
  return (
    <>
      {NAV_GROUPS.map((group, index) => {
        const groupItems = items.filter((i) => i.group === group.key);
        if (groupItems.length === 0) return null;
        const headingId = `nav-${tone}-${collapsed ? 'c' : 'x'}-${group.key}`;
        return (
          <div
            key={group.key}
            className={
              index === 0 ? '' : collapsed ? 'mt-3 border-t border-nav-border/70 pt-3' : 'mt-5'
            }
          >
            <p id={headingId} className={heading}>
              {t(group.label)}
            </p>
            <ul aria-labelledby={headingId} className="flex flex-col gap-0.5">
              {groupItems.map(entry)}
            </ul>
          </div>
        );
      })}
    </>
  );
}

/** Where and who: workspace initial, name and the caller's role, at the top of the navy sidebar. */
function WorkspaceIdentity({
  membership,
  collapsed,
}: {
  membership: MembershipSummary;
  collapsed: boolean;
}) {
  const initial = membership.workspaceName.trim().charAt(0).toUpperCase() || '·';
  return (
    <div
      className={`flex items-center gap-3 rounded-control border border-nav-border bg-nav-raised ${collapsed ? 'justify-center p-1.5' : 'p-2.5'}`}
      title={collapsed ? membership.workspaceName : undefined}
    >
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-control bg-nav-active text-sm font-semibold text-nav-line"
      >
        {initial}
      </span>
      <span className={collapsed ? 'sr-only' : 'min-w-0'}>
        <span className="sr-only">{t('shell.workspaceLabel')}: </span>
        <span className="block truncate text-sm font-semibold text-nav-strong">
          {membership.workspaceName}
        </span>
        <span className="block truncate text-helper text-nav-muted">
          {t(`role.${membership.role}`)}
        </span>
      </span>
    </div>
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
    // Non-modal (M7 slice 12): a modal Radix menu sets aria-hidden on the page while its focusable
    // controls stay there (axe aria-hidden-focus, found on the export menu in slice 7).
    <Menu.Root modal={false}>
      <Menu.Trigger className="flex min-h-9 pointer-coarse:min-h-11 min-w-0 max-w-full items-center gap-2 rounded-control border border-border-divider bg-surface px-2 font-medium hover:bg-surface-subtle sm:max-w-64">
        {/* Name from content, not aria-label: the visible initial would not be part of an
            aria-label, which fails axe label-content-name-mismatch (WCAG 2.5.3). */}
        <span className="sr-only">{`${t('nav.switchWorkspace')}: `}</span>
        <span
          aria-hidden="true"
          className="flex size-6 shrink-0 items-center justify-center rounded-[6px] bg-ops-bg text-helper font-semibold text-ops"
        >
          {current.workspaceName.trim().charAt(0).toUpperCase() || '·'}
        </span>
        <span className="truncate">{current.workspaceName}</span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="start"
          sideOffset={4}
          className="z-50 min-w-56 rounded-panel border border-border-divider bg-surface p-1 shadow-raised"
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
  const initial = name.trim().charAt(0).toUpperCase();
  return (
    // Non-modal (M7 slice 12): a modal Radix menu sets aria-hidden on the page while its focusable
    // controls stay there (axe aria-hidden-focus, found on the export menu in slice 7).
    <Menu.Root modal={false}>
      <Menu.Trigger className="relative flex min-h-9 pointer-coarse:min-h-11 items-center gap-2 rounded-control px-2 hover:bg-surface-subtle">
        {/* The name comes from this text, not aria-label: an aria-label that did not start with
            the visible avatar initial failed axe label-content-name-mismatch (WCAG 2.5.3). */}
        <span className="sr-only">{t('nav.userMenu', { name })}</span>
        {initial ? (
          <span
            aria-hidden="true"
            className="flex size-8 items-center justify-center rounded-full bg-action-bg text-label font-semibold text-action-text-strong ring-1 ring-inset ring-action/40"
          >
            {initial}
          </span>
        ) : (
          <UserRound aria-hidden="true" className="size-5 text-text-muted" />
        )}
        <span aria-hidden="true" className="hidden max-w-40 truncate sm:inline">
          {name}
        </span>
        <ChevronDown aria-hidden="true" className="size-4" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="end"
          sideOffset={4}
          className="z-50 min-w-48 rounded-panel border border-border-divider bg-surface p-1 shadow-raised"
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

/** Where you are: the nav group and page of the current route (desktop only, decorative order). */
function SectionCrumb({ items }: { items: NavItem[] }) {
  const { pathname } = useLocation();
  const item = activeItem(items, pathname);
  if (!item) return null;
  const groupLabel = NAV_GROUPS.find((g) => g.key === item.group)?.label;
  const group = groupLabel ? t(groupLabel) : '';
  return (
    <p className="hidden shrink-0 items-center gap-2 whitespace-nowrap text-sm text-text-muted xl:flex">
      <span aria-hidden="true" className="text-border-control">
        /
      </span>
      <span>{group}</span>
      <span aria-hidden="true" className="text-border-control">
        /
      </span>
      <span className="font-medium text-text">{t(item.label)}</span>
    </p>
  );
}

/**
 * Header search: a real orders search. Submitting opens the Orders list filtered by `q` (order
 * number, order ID or customer name, the list's own search), so it searches what the list can.
 */
function HeaderSearch({ workspaceId }: { workspaceId: string }) {
  const navigate = useNavigate();
  const [value, setValue] = useState('');
  const input = useRef<HTMLInputElement>(null);
  // "/" focuses the search from anywhere except a field the user is typing in.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      input.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const q = value.trim();
    navigate(
      q ? `/w/${workspaceId}/orders?q=${encodeURIComponent(q)}` : `/w/${workspaceId}/orders`,
    );
  };
  return (
    <form role="search" onSubmit={submit} className="hidden min-w-0 max-w-md flex-1 sm:block">
      <label className="relative block">
        <span className="sr-only">{t('shell.search.label')}</span>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-text-subtle"
        />
        <input
          ref={input}
          type="search"
          aria-keyshortcuts="/"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={t('shell.search.placeholder')}
          maxLength={200}
          className="min-h-10 w-full rounded-control border border-border-divider bg-surface-sunken ps-9 pe-10 text-sm text-text placeholder:text-text-subtle hover:border-border-control focus:border-border-control pointer-coarse:min-h-11"
        />
        <kbd
          aria-hidden="true"
          className="pointer-events-none absolute end-2.5 top-1/2 hidden -translate-y-1/2 rounded-[5px] border border-border-divider bg-surface px-1.5 font-mono text-helper text-text-muted lg:block"
        >
          /
        </kbd>
      </label>
      <button type="submit" className="sr-only">
        {t('shell.search.submit')}
      </button>
    </form>
  );
}

function MobileNav({
  items,
  badge,
  returnsCount,
}: {
  items: NavItem[];
  badge?: QueueBadge | undefined;
  returnsCount?: number | undefined;
}) {
  const [open, setOpen] = useState(false);
  const primary = MOBILE_PRIMARY.map((key) => items.find((i) => i.key === key)).filter(
    (i): i is NavItem => Boolean(i),
  );
  return (
    <nav
      aria-label={t('nav.mobile')}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-nav-border bg-nav pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <ul className="grid grid-cols-4">
        {primary.map((item) => {
          const Icon = item.icon;
          const showDot = item.key === 'action-center' && badge !== undefined && badge.count > 0;
          return (
            <li key={item.key}>
              <NavLink
                to={item.path}
                className={({ isActive }) =>
                  `relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-helper ${isActive ? 'font-semibold text-nav-strong before:absolute before:inset-x-6 before:top-0 before:h-[3px] before:rounded-b-full before:bg-nav-line' : 'text-nav-muted'}`
                }
              >
                <span className="relative">
                  <Icon aria-hidden="true" className="size-5" />
                  {showDot ? (
                    <span
                      aria-hidden="true"
                      className={`absolute -end-1.5 -top-1 size-2.5 rounded-full ring-2 ring-nav ${badge.breached > 0 ? 'bg-bar-danger' : 'bg-nav-line'}`}
                    />
                  ) : null}
                </span>
                {t(item.label)}
                {showDot ? (
                  <span className="sr-only">
                    ,{' '}
                    {badge.breached > 0
                      ? t('shell.openIssuesBreached', {
                          count: badge.count,
                          breached: badge.breached,
                        })
                      : t('shell.openIssues', { count: badge.count })}
                  </span>
                ) : null}
              </NavLink>
            </li>
          );
        })}
        <li>
          <Dialog.Root open={open} onOpenChange={setOpen}>
            <Dialog.Trigger className="flex min-h-14 w-full flex-col items-center justify-center gap-0.5 text-helper text-nav-muted">
              <MenuIcon aria-hidden="true" className="size-5" />
              {t('nav.more')}
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="fixed inset-0 z-40 bg-scrim/70" />
              <Dialog.Content className="fixed inset-x-0 bottom-0 z-50 max-h-[80vh] overflow-y-auto rounded-t-panel border-t border-nav-border bg-nav p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
                <div className="mb-3 flex items-center justify-between">
                  <Dialog.Title className="text-section-title font-semibold text-nav-strong">
                    {t('nav.more')}
                  </Dialog.Title>
                  <Dialog.Close
                    className="flex size-10 items-center justify-center rounded-control text-nav-text hover:bg-nav-raised"
                    aria-label={t('common.close')}
                  >
                    <X aria-hidden="true" className="size-5" />
                  </Dialog.Close>
                </div>
                <Dialog.Description className="sr-only">{t('nav.main')}</Dialog.Description>
                <NavList
                  items={items}
                  collapsed={false}
                  tone="nav"
                  badge={badge}
                  returnsCount={returnsCount}
                  onNavigate={() => setOpen(false)}
                />
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </li>
      </ul>
    </nav>
  );
}

/**
 * The signed-in workspace shell (DESIGN_SYSTEM §9): skip link, navy start-side sidebar with the
 * workspace identity and grouped navigation (icon rail on tablet or when collapsed), a light top bar
 * over the work area, and bottom navigation on phones.
 */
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
  useRouteChangeFocus();
  const membership = session?.memberships.find((m) => m.workspaceId === workspaceId);
  const badge = useQueueBadge(membership ? membership.workspaceId : '');
  const returnsCount = useReturnsBadge(membership ? membership.workspaceId : '');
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
    <div className="min-h-dvh bg-canvas md:flex">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-50 focus:rounded-control focus:bg-surface focus:px-3 focus:py-2 focus:shadow"
      >
        {t('app.skipToContent')}
      </a>
      {/* The column paints the nav colour the full page height; the nav inside stays in view. */}
      <div className="hidden shrink-0 border-e border-nav-border bg-nav md:block">
        <nav
          aria-label={t('nav.main')}
          className={`on-nav nav-surface sticky top-0 flex h-dvh flex-col gap-4 overflow-y-auto p-3 ${collapsed ? 'w-[4.5rem]' : 'w-[4.5rem] lg:w-[16.5rem]'}`}
        >
          <div className="flex h-12 items-center px-1.5">
            <span className={collapsed ? '' : 'lg:hidden'}>
              <BrandMark tone="nav" withName={false} />
            </span>
            {collapsed ? null : (
              <span className="hidden lg:block">
                <BrandMark tone="nav" />
              </span>
            )}
          </div>
          <div className={collapsed ? '' : 'lg:hidden'}>
            <WorkspaceIdentity membership={membership} collapsed />
          </div>
          {collapsed ? null : (
            <div className="hidden lg:block">
              <WorkspaceIdentity membership={membership} collapsed={false} />
            </div>
          )}
          <div className="flex-1">
            <div className={collapsed ? '' : 'lg:hidden'}>
              <NavList
                items={items}
                collapsed
                tone="nav"
                badge={badge}
                returnsCount={returnsCount}
              />
            </div>
            {collapsed ? null : (
              <div className="hidden lg:block">
                <NavList
                  items={items}
                  collapsed={false}
                  tone="nav"
                  badge={badge}
                  returnsCount={returnsCount}
                />
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={toggle}
            aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}
            aria-pressed={collapsed}
            className="hidden min-h-10 pointer-coarse:min-h-11 items-center justify-center rounded-control border border-nav-border text-nav-text hover:bg-nav-raised hover:text-nav-strong lg:flex"
          >
            {collapsed ? (
              <ChevronsRight aria-hidden="true" className="size-4 rtl:rotate-180" />
            ) : (
              <ChevronsLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
            )}
          </button>
        </nav>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <DemoBanner />
        <OfflineBanner />
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-border-divider bg-canvas/90 px-4 backdrop-blur-md supports-[backdrop-filter]:bg-canvas/75 md:px-6 lg:px-8">
          <span className="md:hidden">
            <BrandMark withName={false} />
          </span>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <WorkspaceSwitcher current={membership} memberships={session.memberships} />
            <SectionCrumb items={items} />
          </div>
          <HeaderSearch workspaceId={membership.workspaceId} />
          <UserMenu name={session.user.displayName} onSignOut={() => void signOut()} />
        </header>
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
      <MobileNav items={items} badge={badge} returnsCount={returnsCount} />
      <SessionExpiryWarning onSignOut={() => void signOut()} />
      <StepUpHost />
    </div>
  );
}
