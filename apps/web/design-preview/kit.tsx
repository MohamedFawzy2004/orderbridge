/**
 * Reusable preview primitives. Each one is built so it can move into apps/web/src/components with
 * the approved direction: semantic tokens only, icon + text for every status, logical properties
 * for RTL, 44 px targets on coarse pointers, no motion beyond 150 ms colour changes.
 */
import {
  AlertOctagon,
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Circle,
  Clock,
  Inbox,
  LayoutGrid,
  MoreHorizontal,
  Package,
  RotateCcw,
  Search,
  Settings,
  Truck,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { Lane, Meaning, Severity, SlaState, StepState } from './data';
import { me, workspace } from './data';

const tone: Record<Meaning, string> = {
  critical: 'bg-danger-bg text-danger',
  attention: 'bg-warning-bg text-warning',
  progress: 'bg-info-bg text-info',
  done: 'bg-success-bg text-success',
  inactive: 'bg-surface-subtle text-text-muted',
};
const icons: Record<Meaning, LucideIcon> = {
  critical: AlertOctagon,
  attention: AlertTriangle,
  progress: Clock,
  done: CheckCircle2,
  inactive: Circle,
};

export function StatusPill({ meaning, children }: { meaning: Meaning; children: ReactNode }) {
  const Icon = icons[meaning];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-label font-medium whitespace-nowrap ${tone[meaning]}`}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {children}
    </span>
  );
}

const sevMeaning: Record<Severity, Meaning> = {
  S1: 'critical',
  S2: 'attention',
  S3: 'progress',
  S4: 'inactive',
};
const sevLabel: Record<Severity, string> = {
  S1: 'S1 critical',
  S2: 'S2 high',
  S3: 'S3 medium',
  S4: 'S4 low',
};
/** Severity is a square-cornered tag so it never reads as the SLA pill beside it. */
export function SeverityTag({ severity }: { severity: Severity }) {
  const m = sevMeaning[severity];
  const Icon = icons[m];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-[3px] px-1.5 py-0.5 font-mono text-helper font-medium whitespace-nowrap ${tone[m]}`}
    >
      <Icon aria-hidden="true" className="size-3 shrink-0" />
      {sevLabel[severity]}
    </span>
  );
}

const slaMeaning: Record<SlaState, Meaning> = {
  breached: 'critical',
  dueSoon: 'attention',
  onTrack: 'progress',
};
const slaWord: Record<SlaState, string> = {
  breached: 'Breached',
  dueSoon: 'Due soon',
  onTrack: 'On track',
};
const slaBar: Record<SlaState, string> = {
  breached: 'bg-danger-bar',
  dueSoon: 'bg-warning-bar',
  onTrack: 'bg-ops',
};

/**
 * SLA meter: the share of the business-hours budget already used, with the state and time in text.
 * The bar is decoration for scanning; the text carries the meaning (never colour alone).
 */
export function SlaMeter({
  sla,
  used,
  text,
  due,
  compact = false,
}: {
  sla: SlaState;
  used: number;
  text: string;
  due?: string;
  compact?: boolean;
}) {
  const pct = Math.min(100, Math.round(used * 100));
  return (
    <div className={compact ? 'min-w-28' : 'min-w-40'}>
      <div className="flex items-baseline justify-between gap-2">
        <span
          className={`text-label font-semibold ${sla === 'onTrack' ? 'text-text' : tone[slaMeaning[sla]].split(' ')[1]}`}
        >
          <span className="sr-only">SLA: </span>
          {slaWord[sla]}
        </span>
        <span className="tabular text-helper text-text-muted">{text}</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-subtle" aria-hidden="true">
        <div className={`h-full rounded-full ${slaBar[sla]}`} style={{ inlineSize: `${pct}%` }} />
      </div>
      {due && !compact ? (
        <p className="mt-1 text-helper text-text-subtle">Due {due} (Cairo, business hours)</p>
      ) : null}
    </div>
  );
}

/** Stacked bar of open issues by SLA state — a count chart, not a trend, so it needs no history. */
export function SlaDistribution({
  breached,
  dueSoon,
  onTrack,
}: {
  breached: number;
  dueSoon: number;
  onTrack: number;
}) {
  const total = breached + dueSoon + onTrack;
  const seg = (n: number, cls: string) =>
    n > 0 ? <div className={cls} style={{ flexGrow: n }} /> : null;
  return (
    <figure className="m-0">
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        {seg(breached, 'bg-danger-bar')}
        {seg(dueSoon, 'bg-warning-bar')}
        {seg(onTrack, 'bg-ops')}
      </div>
      <figcaption className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-label text-text-muted">
        <span>
          <b className="tabular font-semibold text-danger">{breached}</b> breached
        </span>
        <span>
          <b className="tabular font-semibold text-warning">{dueSoon}</b> due soon
        </span>
        <span>
          <b className="tabular font-semibold text-text">{onTrack}</b> on track
        </span>
        <span className="sr-only">of {total} open issues</span>
      </figcaption>
    </figure>
  );
}

export function Button({
  children,
  variant = 'secondary',
  icon: Icon,
  size = 'md',
}: {
  children: ReactNode;
  variant?: 'primary' | 'secondary' | 'ghost' | 'ops';
  icon?: LucideIcon;
  size?: 'sm' | 'md';
}) {
  const v = {
    primary: 'bg-action text-on-action hover:bg-action-strong border-transparent',
    secondary: 'bg-surface text-text border-border-control hover:bg-surface-subtle',
    ghost: 'bg-transparent text-action border-transparent hover:bg-action-bg',
    ops: 'bg-ops-bg text-ops border-transparent hover:brightness-95',
  }[variant];
  const s = size === 'sm' ? 'min-h-8 px-2.5 text-label' : 'min-h-9 px-3.5 text-sm';
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-1.5 rounded-control border font-medium whitespace-nowrap transition-colors duration-150 pointer-coarse:min-h-11 ${s} ${v}`}
    >
      {Icon ? <Icon aria-hidden="true" className="size-4 shrink-0" /> : null}
      {children}
    </button>
  );
}

export function Panel({
  title,
  action,
  children,
  flush = false,
  className = '',
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  className?: string;
}) {
  return (
    <section className={`rounded-panel border border-border-divider bg-surface ${className}`}>
      {title ? (
        <header className="flex min-h-11 items-center justify-between gap-3 border-b border-border-divider px-4">
          <h2 className="text-section-title font-semibold">{title}</h2>
          {action}
        </header>
      ) : null}
      <div className={flush ? '' : 'p-4'}>{children}</div>
    </section>
  );
}

export function Mono({ children }: { children: ReactNode }) {
  return (
    <bdi className="font-mono text-[0.8125rem] tracking-tight text-text-muted">{children}</bdi>
  );
}

/* ---------- Order journey: one lane per state machine, never merged ---------- */

const dot: Record<StepState, string> = {
  done: 'bg-ops border-ops',
  current: 'bg-surface border-action ring-4 ring-action-bg',
  problem: 'bg-danger-bar border-danger-bar',
  upcoming: 'bg-surface border-border-control',
  skipped: 'bg-surface-subtle border-border-divider',
};
const stepWord: Record<StepState, string> = {
  done: 'done',
  current: 'current state',
  problem: 'problem',
  upcoming: 'not reached',
  skipped: 'skipped',
};

export function JourneyLanes({ lanes }: { lanes: Lane[] }) {
  return (
    <ol className="m-0 grid list-none gap-0 p-0">
      {lanes.map((lane) => (
        <li
          key={lane.machine}
          className="grid gap-3 border-b border-border-divider py-3 last:border-b-0 md:grid-cols-[9.5rem_1fr]"
        >
          <div>
            <p className="text-helper font-medium tracking-wide text-text-subtle uppercase">
              {lane.machine} status
            </p>
            <div className="mt-1">
              <StatusPill meaning={lane.meaning}>{lane.current}</StatusPill>
            </div>
          </div>
          {lane.steps.length === 0 ? (
            <p className="self-center text-label text-text-muted">{lane.note}</p>
          ) : (
            <div className="min-w-0">
              <ol
                className="m-0 flex list-none flex-col gap-1 p-0 sm:flex-row sm:gap-0 sm:overflow-x-auto sm:pb-1"
                aria-label={`${lane.machine} history`}
              >
                {lane.steps.map((s, i) => (
                  <li
                    key={s.label + i}
                    className="relative flex items-baseline gap-2 sm:block sm:min-w-26 sm:flex-1 sm:pe-2"
                  >
                    <div className="flex items-center self-center sm:self-auto" aria-hidden="true">
                      <span className={`size-3 shrink-0 rounded-full border-2 ${dot[s.state]}`} />
                      {i < lane.steps.length - 1 ? (
                        <span
                          className={`hidden h-0.5 flex-1 sm:block ${s.state === 'done' || s.state === 'problem' ? 'bg-ops' : 'bg-border-divider'}`}
                        />
                      ) : null}
                    </div>
                    <p
                      className={`m-0 text-label leading-tight sm:mt-1.5 ${s.state === 'current' ? 'font-semibold text-text' : s.state === 'problem' ? 'font-medium text-danger' : s.state === 'upcoming' ? 'text-text-subtle' : 'text-text-muted'}`}
                    >
                      {s.label}
                      <span className="sr-only"> ({stepWord[s.state]})</span>
                    </p>
                    {s.at ? (
                      <p className="tabular m-0 ms-auto text-helper text-text-subtle sm:ms-0">
                        {s.at}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
              {lane.note ? <p className="mt-1 text-helper text-text-muted">{lane.note}</p> : null}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Compact journey for side panels: each machine's current state and the step before it. */
export function JourneySummary({ lanes }: { lanes: Lane[] }) {
  return (
    <dl className="m-0 grid gap-0">
      {lanes.map((lane) => {
        const cur = lane.steps.findIndex((s) => s.state === 'current');
        const prev = cur > 0 ? lane.steps[cur - 1] : undefined;
        const now = cur >= 0 ? lane.steps[cur] : undefined;
        return (
          <div
            key={lane.machine}
            className="grid grid-cols-[6.5rem_1fr] items-start gap-3 border-b border-border-divider py-2.5 last:border-b-0"
          >
            <dt className="pt-0.5 text-helper font-medium tracking-wide text-text-subtle uppercase">
              {lane.machine}
            </dt>
            <dd className="m-0 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <StatusPill meaning={lane.meaning}>{lane.current}</StatusPill>
                {now?.at ? (
                  <span className="tabular text-helper text-text-muted">since {now.at}</span>
                ) : null}
              </div>
              {prev ? (
                <p
                  className={`m-0 mt-1 text-helper ${prev.state === 'problem' ? 'text-danger' : 'text-text-muted'}`}
                >
                  Before: {prev.label} · {prev.at}
                </p>
              ) : lane.note ? (
                <p className="m-0 mt-1 text-helper text-text-muted">{lane.note}</p>
              ) : null}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/* ---------- Shell ---------- */

const navItems: {
  label: string;
  icon: LucideIcon;
  key: string;
  badge?: number;
  planned?: boolean;
}[] = [
  { key: 'action', label: 'Action Center', icon: Inbox, badge: 7 },
  { key: 'orders', label: 'Orders', icon: Package },
  { key: 'shipments', label: 'Shipments', icon: Truck },
  { key: 'returns', label: 'Returns', icon: RotateCcw },
  { key: 'cod', label: 'COD reconciliation', icon: Boxes, planned: true },
];
const adminItems = [
  { key: 'team', label: 'Team', icon: Users },
  { key: 'settings', label: 'Settings', icon: Settings },
];

function BrandMark() {
  return (
    <span className="flex items-center gap-2 font-semibold text-nav-strong">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6">
        <rect x="2" y="2" width="20" height="20" rx="5" fill="var(--color-brand)" />
        <path
          d="M7 12h10M12 7l5 5-5 5"
          stroke="#fff"
          strokeWidth="2.2"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      OrderBridge
    </span>
  );
}

export function Shell({ active, children }: { active: string; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col md:grid md:grid-cols-[15rem_1fr]">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:bg-surface focus:p-2"
      >
        Skip to content
      </a>
      <div className="hidden bg-nav md:block">
        <aside className="sticky top-0 flex h-dvh flex-col px-3 py-4" aria-label="Main">
          <div className="px-2">
            <BrandMark />
            <p className="mt-3 truncate rounded-control border border-nav-active px-2 py-1.5 text-label text-nav-text">
              {workspace.name}
            </p>
          </div>
          <nav className="mt-5 flex-1">
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
              {navItems.map((n) => (
                <li key={n.key}>
                  <a
                    href="#"
                    aria-current={n.key === active ? 'page' : undefined}
                    className={`relative flex min-h-9 items-center gap-3 rounded-control px-3 text-sm no-underline pointer-coarse:min-h-11 ${
                      n.key === active
                        ? 'bg-nav-active font-medium text-nav-strong'
                        : 'text-nav-text hover:bg-nav-active/60 hover:text-nav-strong'
                    }`}
                  >
                    {n.key === active ? (
                      <span
                        className="absolute inset-y-2 start-0 w-0.5 rounded-full bg-nav-line"
                        aria-hidden="true"
                      />
                    ) : null}
                    <n.icon aria-hidden="true" className="size-4 shrink-0" />
                    <span className="flex-1">{n.label}</span>
                    {n.badge ? (
                      <span className="tabular rounded-full bg-nav-active px-1.5 text-helper font-semibold text-nav-strong ring-1 ring-nav-text/30">
                        {n.badge}
                        <span className="sr-only"> open issues</span>
                      </span>
                    ) : null}
                    {n.planned ? (
                      <span className="text-helper text-nav-text/80">Planned</span>
                    ) : null}
                  </a>
                </li>
              ))}
            </ul>
            <p className="mt-5 mb-1 px-3 text-helper font-medium tracking-wide text-nav-text/80 uppercase">
              Admin
            </p>
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
              {adminItems.map((n) => (
                <li key={n.key}>
                  <a
                    href="#"
                    className="flex min-h-9 items-center gap-3 rounded-control px-3 text-sm text-nav-text no-underline hover:text-nav-strong"
                  >
                    <n.icon aria-hidden="true" className="size-4" />
                    {n.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="flex items-center gap-2 border-t border-nav-active px-2 pt-3">
            <span className="grid size-8 place-items-center rounded-full bg-nav-active text-label font-semibold text-nav-strong">
              {me.initials}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-label text-nav-strong">{me.name}</span>
              <span className="block text-helper text-nav-text">{me.role}</span>
            </span>
          </div>
        </aside>
      </div>

      {/* Phone/tablet top bar */}
      <header className="sticky top-0 z-20 flex h-12 items-center justify-between bg-nav px-4 md:hidden">
        <BrandMark />
        <button
          type="button"
          aria-label="Search"
          className="grid size-11 place-items-center text-nav-text"
        >
          <Search aria-hidden="true" className="size-5" />
        </button>
      </header>

      <div className="min-w-0 flex-1">
        <div className="hidden h-12 items-center justify-between border-b border-border-divider bg-surface px-6 md:flex">
          <label className="flex h-8 w-full max-w-md items-center gap-2 rounded-control border border-border-divider bg-canvas px-2.5 text-text-subtle">
            <Search aria-hidden="true" className="size-4" />
            <span className="sr-only">Search</span>
            <input
              className="w-full bg-transparent text-sm text-text outline-none placeholder:text-text-subtle"
              placeholder="Search order #, tracking number, EX-number"
            />
            <kbd className="rounded border border-border-divider px-1 font-mono text-helper">/</kbd>
          </label>
          <p className="text-helper text-text-subtle">Fictional demo data · times in Cairo</p>
        </div>
        <main id="main" className="mx-auto max-w-[100rem] px-4 py-5 md:px-6 md:py-6">
          {children}
        </main>
      </div>

      {/* Phone bottom navigation (existing SCR-22 pattern) */}
      <nav
        aria-label="Main"
        className="sticky bottom-0 z-20 grid grid-cols-5 border-t border-border-divider bg-surface md:hidden"
      >
        {[
          { k: 'action', l: 'Actions', i: Inbox },
          { k: 'orders', l: 'Orders', i: Package },
          { k: 'shipments', l: 'Shipments', i: Truck },
          { k: 'returns', l: 'Returns', i: RotateCcw },
          { k: 'more', l: 'More', i: LayoutGrid },
        ].map((n) => (
          <a
            key={n.k}
            href="#"
            aria-current={n.k === active ? 'page' : undefined}
            className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-helper no-underline ${n.k === active ? 'font-semibold text-action' : 'text-text-muted'}`}
          >
            <n.i aria-hidden="true" className="size-5" />
            {n.l}
          </a>
        ))}
      </nav>
    </div>
  );
}

export function RowMenu({ label }: { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      className="grid size-8 place-items-center rounded-control text-text-muted hover:bg-surface-subtle pointer-coarse:size-11"
    >
      <MoreHorizontal aria-hidden="true" className="size-4" />
    </button>
  );
}
