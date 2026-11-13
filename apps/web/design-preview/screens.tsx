import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ExternalLink,
  FileText,
  Flag,
  Hourglass,
  KeyRound,
  Keyboard,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  UserRound,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { counts, focus, journey, me, order, pulse, queue, updatedAt, type QueueItem } from './data';
import {
  Button,
  JourneyLanes,
  JourneySummary,
  Mono,
  Panel,
  RowMenu,
  SeverityTag,
  SlaDistribution,
  SlaMeter,
  StatusPill,
} from './kit';

type Direction = 'a' | 'b';

const statusWord: Record<QueueItem['status'], string> = {
  OPEN: 'Open',
  ASSIGNED: 'Assigned',
  IN_PROGRESS: 'In progress',
  WAITING_EXTERNAL: 'Waiting for someone',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
};
const statusMeaning = {
  OPEN: 'attention',
  ASSIGNED: 'progress',
  IN_PROGRESS: 'progress',
  WAITING_EXTERNAL: 'inactive',
  RESOLVED: 'done',
  CLOSED: 'done',
} as const;

function PageHeader({
  title,
  lead,
  actions,
  eyebrow,
}: {
  title: ReactNode;
  lead?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {eyebrow ? <div className="mb-1 text-label text-text-muted">{eyebrow}</div> : null}
        <h1 className="m-0 text-page-title font-semibold tracking-tight">{title}</h1>
        {lead ? <p className="mt-1 mb-0 text-sm text-text-muted">{lead}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

/* ---------------- Home: Action Center with shift briefing ---------------- */

function Briefing() {
  const next = queue[0]!;
  return (
    <section
      aria-labelledby="brief-h"
      className="mb-5 grid rounded-panel border border-border-divider bg-surface lg:grid-cols-[1.25fr_1fr_1.35fr_1fr]"
    >
      <h2 id="brief-h" className="sr-only">
        Shift briefing
      </h2>
      <div className="border-b border-border-divider p-4 lg:border-e lg:border-b-0">
        <p className="m-0 text-label font-medium text-text-muted">Open issues by SLA</p>
        <p className="tabular m-0 mt-1 text-metric font-semibold">{counts.open}</p>
        <div className="mt-2">
          <SlaDistribution
            breached={counts.breached}
            dueSoon={counts.dueSoon}
            onTrack={counts.onTrack}
          />
        </div>
      </div>
      <dl className="m-0 grid grid-cols-2 border-b border-border-divider lg:border-e lg:border-b-0">
        {[
          ['Needs an owner', counts.unassigned],
          ['Assigned to you', counts.mine],
          ['Waiting for someone', counts.waiting],
          ['S1 critical open', counts.s1],
        ].map(([label, value], i) => (
          <div
            key={label}
            className={`p-4 ${i % 2 === 0 ? 'border-e border-border-divider' : ''} ${i < 2 ? 'border-b border-border-divider' : ''}`}
          >
            <dt className="text-label text-text-muted">{label}</dt>
            <dd className="tabular m-0 mt-0.5 text-xl font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col border-b border-border-divider p-4 lg:border-e lg:border-b-0">
        <p className="m-0 flex items-center gap-1.5 text-label font-medium text-danger">
          <Flag aria-hidden="true" className="size-3.5" /> Most urgent now
        </p>
        <p className="m-0 mt-1.5 font-semibold">
          <Mono>EX-{next.number}</Mono> {next.typeLabel}
        </p>
        <p className="m-0 text-label text-text-muted">
          Order #{next.order} · <Mono>{next.tracking}</Mono> · {next.carrier}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <SeverityTag severity={next.severity} />
          <StatusPill meaning="critical">Breached · {next.slaText}</StatusPill>
        </div>
        <p className="m-0 mt-2 text-label text-text-muted">
          With {next.assignee} · escalation available to managers
        </p>
        <div className="mt-auto pt-3">
          <Button size="sm" variant="primary" icon={ArrowRight}>
            Open EX-{next.number}
          </Button>
        </div>
      </div>
      <div className="p-4">
        <p className="m-0 text-label font-medium text-text-muted">Elsewhere today</p>
        <ul className="m-0 mt-2 list-none space-y-2.5 p-0">
          {pulse.map((p) => (
            <li key={p.label} className="flex items-start justify-between gap-3">
              <span>
                <a
                  href="#"
                  className="text-sm font-medium text-action no-underline hover:underline"
                >
                  {p.label}
                </a>
                <span className="block text-helper text-text-subtle">{p.hint}</span>
              </span>
              <span className="tabular text-lg font-semibold">{p.value}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Tabs() {
  const tabs = [
    ['Mine', counts.mine],
    ['Unassigned', counts.unassigned],
    ['Breached', counts.breached],
    ['All open', counts.open],
    ['Snoozed', counts.snoozed],
  ] as const;
  return (
    <div
      role="tablist"
      aria-label="Views"
      className="flex gap-1 overflow-x-auto border-b border-border-divider"
    >
      {tabs.map(([label, n]) => {
        const sel = label === 'All open';
        return (
          <button
            key={label}
            role="tab"
            aria-selected={sel}
            type="button"
            className={`-mb-px flex min-h-10 items-center gap-1.5 border-b-2 px-3 text-sm whitespace-nowrap ${sel ? 'border-action font-semibold text-text' : 'border-transparent text-text-muted hover:text-text'}`}
          >
            {label}
            <span
              className={`tabular rounded-full px-1.5 text-helper ${sel ? 'bg-action text-on-action' : 'bg-surface-subtle text-text-muted'}`}
            >
              {n}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Filters() {
  return (
    <div className="flex flex-wrap items-center gap-2 py-3">
      {['Type', 'Severity', 'Category', 'Carrier', 'Assignee'].map((f) => (
        <button
          key={f}
          type="button"
          className="inline-flex min-h-8 items-center gap-1 rounded-control border border-border-control bg-surface px-2.5 text-label text-text pointer-coarse:min-h-11"
        >
          {f}:{' '}
          <span className="text-text-muted">
            {f === 'Category' ? 'Logistics, Data, Returns' : 'Any'}
          </span>
          <ChevronDown aria-hidden="true" className="size-3.5" />
        </button>
      ))}
      <span className="ms-auto flex items-center gap-2 text-helper text-text-subtle">
        Updated {updatedAt} (Cairo)
        <Button size="sm" variant="ghost" icon={RefreshCw}>
          Refresh
        </Button>
      </span>
    </div>
  );
}

function QueueRow({ q }: { q: QueueItem }) {
  return (
    <tr className="border-b border-border-divider last:border-b-0 hover:bg-surface-subtle">
      <td className="py-2.5 ps-4 pe-2 align-top">
        <input
          type="checkbox"
          aria-label={`Select EX-${q.number}`}
          className="mt-1 size-4 accent-action"
        />
      </td>
      <td className="py-2.5 pe-4 align-top">
        <SlaMeter sla={q.sla} used={q.slaUsed} text={q.slaText} compact />
      </td>
      <td className="py-2.5 pe-4 align-top">
        <SeverityTag severity={q.severity} />
      </td>
      <td className="max-w-80 py-2.5 pe-4 align-top">
        <a
          href="#"
          className="font-medium text-text no-underline hover:text-action hover:underline"
        >
          <Mono>EX-{q.number}</Mono> {q.typeLabel}
        </a>
        <p className="m-0 truncate text-label text-text-muted">{q.title}</p>
      </td>
      <td className="py-2.5 pe-4 align-top">
        {q.order ? (
          <>
            <a href="#" className="text-action no-underline hover:underline">
              Order #{q.order}
            </a>
            <p className="m-0 text-label text-text-muted">
              {q.tracking ? (
                <>
                  <Mono>{q.tracking}</Mono> · {q.carrier}
                </>
              ) : (
                'Return RT-208'
              )}
            </p>
          </>
        ) : null}
      </td>
      <td className="py-2.5 pe-4 align-top">
        <StatusPill meaning={statusMeaning[q.status]}>{statusWord[q.status]}</StatusPill>
      </td>
      <td className="py-2.5 pe-4 align-top whitespace-nowrap">
        {q.assignee ?? <span className="text-text-muted italic">Unassigned</span>}
      </td>
      <td className="tabular py-2.5 pe-4 align-top whitespace-nowrap text-text-muted">
        {q.opened}
      </td>
      <td className="py-2 pe-2 align-top">
        <RowMenu label={`Actions for EX-${q.number}`} />
      </td>
    </tr>
  );
}

function QueueTable({
  items,
  caption,
  groups,
}: {
  items: QueueItem[];
  caption: string;
  groups?: { key: QueueItem['sla']; label: string }[];
}) {
  return (
    <table className="w-full border-collapse text-start text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="border-b border-border-divider text-label text-text-muted">
          <th scope="col" className="w-10 py-2 ps-4 pe-2 font-medium">
            <span className="sr-only">Select</span>
          </th>
          <th scope="col" className="py-2 pe-4 text-start font-medium">
            SLA (business hours)
          </th>
          <th scope="col" className="py-2 pe-4 text-start font-medium">
            Severity
          </th>
          <th scope="col" className="py-2 pe-4 text-start font-medium">
            Issue
          </th>
          <th scope="col" className="py-2 pe-4 text-start font-medium">
            Linked to
          </th>
          <th scope="col" className="py-2 pe-4 text-start font-medium">
            Status
          </th>
          <th scope="col" className="py-2 pe-4 text-start font-medium">
            Assignee
          </th>
          <th scope="col" className="py-2 pe-4 text-start font-medium">
            Opened (Cairo)
          </th>
          <th scope="col" className="w-10 py-2 pe-2">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      {groups ? (
        groups.map((g) => {
          const rows = items.filter((q) => q.sla === g.key);
          return (
            <tbody key={g.key}>
              <tr>
                <th
                  scope="colgroup"
                  colSpan={9}
                  className={`border-y border-border-divider bg-surface-subtle px-4 py-1.5 text-start text-label font-semibold ${g.key === 'breached' ? 'text-danger' : g.key === 'dueSoon' ? 'text-warning' : 'text-text-muted'}`}
                >
                  {g.label}{' '}
                  <span className="tabular font-normal text-text-muted">· {rows.length}</span>
                </th>
              </tr>
              {rows.map((q) => (
                <QueueRow key={q.number} q={q} />
              ))}
            </tbody>
          );
        })
      ) : (
        <tbody>
          {items.map((q) => (
            <QueueRow key={q.number} q={q} />
          ))}
        </tbody>
      )}
    </table>
  );
}

/** Phone pattern: one card per issue, SLA first, row opens the issue page. */
function QueueCards({ items }: { items: QueueItem[] }) {
  return (
    <ul className="m-0 list-none divide-y divide-border-divider p-0">
      {items.map((q) => (
        <li key={q.number}>
          <a href="#" className="block px-4 py-3 text-text no-underline">
            <div className="flex items-center justify-between gap-2">
              <SeverityTag severity={q.severity} />
              <span
                className={`text-label font-semibold ${q.sla === 'breached' ? 'text-danger' : q.sla === 'dueSoon' ? 'text-warning' : 'text-text-muted'}`}
              >
                {q.sla === 'breached' ? 'Breached · ' : q.sla === 'dueSoon' ? 'Due soon · ' : ''}
                {q.slaText}
              </span>
            </div>
            <p className="m-0 mt-1.5 font-medium">
              <Mono>EX-{q.number}</Mono> {q.typeLabel}
            </p>
            <p className="m-0 text-label text-text-muted">
              {q.order ? `Order #${q.order}` : ''} · {q.assignee ?? 'Unassigned'} ·{' '}
              {statusWord[q.status]}
            </p>
          </a>
        </li>
      ))}
    </ul>
  );
}

export function HomeScreen({ direction }: { direction: Direction }) {
  const groups: { key: QueueItem['sla']; label: string }[] = [
    { key: 'breached', label: 'Breached' },
    { key: 'dueSoon', label: 'Due soon (≤ 2 business hours)' },
    { key: 'onTrack', label: 'On track' },
  ];
  return (
    <>
      <PageHeader
        title="Action Center"
        lead="Issues that need someone, most urgent first. Times are Cairo business hours."
        actions={
          <>
            <Button icon={Keyboard}>Shortcuts</Button>
            <Button variant="primary" icon={Plus}>
              Report a problem
            </Button>
          </>
        }
      />
      <Briefing />
      <section
        aria-label="Issue queue"
        className="rounded-panel border border-border-divider bg-surface"
      >
        <div className="px-4 pt-2">
          <Tabs />
          <Filters />
        </div>
        <div className="hidden overflow-x-auto md:block">
          <QueueTable
            items={queue}
            caption="All open issues"
            groups={direction === 'b' ? groups : undefined}
          />
        </div>
        <div className="md:hidden">
          <QueueCards items={queue} />
        </div>
        <p className="m-0 border-t border-border-divider px-4 py-2.5 text-helper text-text-subtle">
          Showing {queue.length} of {queue.length} open issues · sorted by SLA, then severity
        </p>
      </section>
    </>
  );
}

/* ---------------- Signature workflow: Exception Workbench ---------------- */

export function WorkbenchScreen() {
  const f = focus.item;
  return (
    <div className="lg:grid lg:grid-cols-[22rem_1fr] lg:gap-5">
      <aside
        aria-label="Queue"
        className="mb-4 hidden rounded-panel border border-border-divider bg-surface lg:block"
      >
        <div className="flex items-center justify-between border-b border-border-divider px-4 py-2.5">
          <h2 className="m-0 text-sm font-semibold">All open · {queue.length}</h2>
          <span className="text-helper text-text-subtle">
            <kbd className="font-mono">j</kbd>/<kbd className="font-mono">k</kbd> to move
          </span>
        </div>
        <ul className="m-0 list-none p-0">
          {queue.map((q) => {
            const sel = q.number === f.number;
            return (
              <li key={q.number}>
                <a
                  href="#"
                  aria-current={sel ? 'true' : undefined}
                  className={`relative block border-b border-border-divider px-4 py-2.5 text-text no-underline ${sel ? 'bg-action-bg' : 'hover:bg-surface-subtle'}`}
                >
                  {sel ? (
                    <span
                      className="absolute inset-y-0 start-0 w-0.5 bg-action"
                      aria-hidden="true"
                    />
                  ) : null}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-label font-medium">
                      <Mono>EX-{q.number}</Mono> {q.typeLabel}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <SeverityTag severity={q.severity} />
                    <span
                      className={`tabular text-helper font-medium ${q.sla === 'breached' ? 'text-danger' : q.sla === 'dueSoon' ? 'text-warning' : 'text-text-muted'}`}
                    >
                      {q.slaText}
                    </span>
                  </div>
                </a>
              </li>
            );
          })}
        </ul>
      </aside>

      <article aria-labelledby="ex-title" className="min-w-0">
        <a
          href="#"
          className="mb-2 inline-flex items-center gap-1 text-label text-action no-underline lg:hidden"
        >
          <ArrowLeft aria-hidden="true" className="size-4" /> Action Center
        </a>
        <div className="rounded-panel border border-border-divider bg-surface">
          <header className="border-b border-border-divider p-4 md:p-5">
            <p className="m-0 text-label text-text-muted">
              <Mono>EX-{f.number}</Mono> · {f.category} · {f.typeLabel}
            </p>
            <h1 id="ex-title" className="m-0 mt-1 text-page-title font-semibold tracking-tight">
              {f.title}
            </h1>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <SeverityTag severity={f.severity} />
              <StatusPill meaning="progress">In progress</StatusPill>
              <span className="inline-flex items-center gap-1 text-label text-text-muted">
                <UserRound aria-hidden="true" className="size-3.5" /> {me.name} (you)
              </span>
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-[minmax(14rem,22rem)_1fr] md:items-end">
              <SlaMeter sla={f.sla} used={f.slaUsed} text={f.slaText} due={f.slaDue} />
              <div className="flex flex-wrap gap-2 md:justify-end">
                <Button variant="primary">Resolve…</Button>
                <Button icon={Hourglass}>Wait for someone…</Button>
                <Button>Escalate…</Button>
              </div>
            </div>
            <p className="m-0 mt-2 text-helper text-text-subtle md:text-end">
              Only the actions your role can take in this status are shown. SLA keeps running while
              you wait for someone.
            </p>
          </header>

          <div className="grid xl:grid-cols-[1fr_22rem]">
            <div className="min-w-0 border-border-divider p-4 md:p-5 xl:border-e">
              <h2 className="m-0 text-section-title font-semibold">Evidence</h2>
              <dl className="m-0 mt-3 grid gap-x-6 gap-y-3 rounded-panel bg-surface-subtle p-4 sm:grid-cols-2">
                <div>
                  <dt className="text-label text-text-muted">Carrier said</dt>
                  <dd className="m-0 mt-0.5">
                    “{focus.trigger.carrierText}” <Mono>{focus.trigger.carrierCode}</Mono>
                  </dd>
                </div>
                <div>
                  <dt className="text-label text-text-muted">Mapped to</dt>
                  <dd className="m-0 mt-0.5">
                    <StatusPill meaning="critical">{focus.trigger.mappedTo}</StatusPill>
                  </dd>
                </div>
                <div>
                  <dt className="text-label text-text-muted">Received</dt>
                  <dd className="tabular m-0 mt-0.5">{focus.trigger.at} (Cairo)</dd>
                </div>
                <div>
                  <dt className="text-label text-text-muted">Source</dt>
                  <dd className="m-0 mt-0.5">
                    <a href="#" className="text-action no-underline hover:underline">
                      {focus.trigger.source}
                    </a>
                  </dd>
                </div>
              </dl>
              <p className="m-0 mt-2 flex items-center gap-1.5 text-helper text-text-muted">
                <FileText aria-hidden="true" className="size-3.5" /> {focus.rule}
              </p>

              <div className="mt-6 flex items-center justify-between gap-3">
                <h2 className="m-0 text-section-title font-semibold">Order journey</h2>
                <a
                  href="#"
                  className="inline-flex items-center gap-1 text-label text-action no-underline hover:underline"
                >
                  Open order #{f.order} <ExternalLink aria-hidden="true" className="size-3.5" />
                </a>
              </div>
              <div className="mt-1">
                <JourneySummary lanes={journey} />
              </div>

              <h2 className="m-0 mt-6 text-section-title font-semibold">Customer</h2>
              <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                <span>{order.customer.name}</span>
                <span className="tabular">{order.customer.phone}</span>
                <span className="text-text-muted">{order.customer.area}</span>
                <Button size="sm" icon={KeyRound}>
                  Reveal (audited)
                </Button>
              </div>
            </div>

            <aside
              aria-labelledby="hist-h"
              className="border-t border-border-divider p-4 md:p-5 xl:border-t-0"
            >
              <h2 id="hist-h" className="m-0 text-section-title font-semibold">
                Activity
              </h2>
              <label className="mt-3 block">
                <span className="sr-only">Add a note</span>
                <textarea
                  rows={2}
                  placeholder="Add a note for your team…"
                  className="w-full resize-y rounded-control border border-border-control bg-surface p-2 text-base text-text placeholder:text-text-subtle md:text-sm"
                />
              </label>
              <ol className="m-0 mt-3 list-none space-y-0 p-0">
                {focus.history.map((h, i) => (
                  <li
                    key={i}
                    className="relative border-s border-border-divider ps-4 pb-4 last:pb-0"
                  >
                    <span
                      className={`absolute -start-[5px] top-1 size-2.5 rounded-full ${i === 0 ? 'bg-action' : 'bg-border-control'}`}
                      aria-hidden="true"
                    />
                    <p className="m-0 text-label">
                      <span className="font-medium">{h.what}</span>{' '}
                      <span className="text-text-muted">· {h.who}</span>
                    </p>
                    <p className="tabular m-0 text-helper text-text-subtle">{h.at}</p>
                    {h.note ? (
                      <p className="m-0 mt-1 rounded-control bg-surface-subtle p-2 text-label">
                        {h.note}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            </aside>
          </div>
        </div>
      </article>
    </div>
  );
}

/* ---------------- Record view: Order detail with journey ---------------- */

export function OrderScreen() {
  return (
    <>
      <PageHeader
        eyebrow={
          <a href="#" className="inline-flex items-center gap-1 text-action no-underline">
            <ArrowLeft aria-hidden="true" className="size-4" /> Orders
          </a>
        }
        title={
          <span className="flex flex-wrap items-center gap-3">
            Order #{order.number}
            <StatusPill meaning="done">Fulfilled</StatusPill>
          </span>
        }
        lead={
          <>
            Placed {order.placed} · {order.source} · {order.payment}
          </>
        }
        actions={<Button icon={MessageSquarePlus}>Add note</Button>}
      />
      <div
        role="note"
        className="mb-4 flex items-start gap-2 rounded-panel border border-warning-bar/40 bg-warning-bg p-3 text-sm text-warning"
      >
        <Flag aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>
          <b>1 open issue:</b> EX-1047 Delivery failed — in progress with you, due today 11:32.{' '}
          <a href="#" className="font-medium text-warning underline">
            Open issue
          </a>
        </span>
      </div>

      <Panel
        title="Journey"
        action={
          <span className="text-helper text-text-subtle">Each status has its own history</span>
        }
        className="mb-5"
      >
        <JourneyLanes lanes={journey} />
      </Panel>

      <div className="grid gap-5 xl:grid-cols-[1fr_24rem]">
        <div className="grid min-w-0 gap-5">
          <Panel title="Items and money" flush>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <caption className="sr-only">Order items</caption>
                <thead>
                  <tr className="border-b border-border-divider text-label text-text-muted">
                    <th scope="col" className="px-4 py-2 text-start font-medium">
                      Item
                    </th>
                    <th scope="col" className="px-4 py-2 text-end font-medium">
                      Qty
                    </th>
                    <th scope="col" className="px-4 py-2 text-end font-medium">
                      Unit (EGP)
                    </th>
                    <th scope="col" className="px-4 py-2 text-end font-medium">
                      Total (EGP)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {order.items.map((it) => (
                    <tr key={it.sku} className="border-b border-border-divider">
                      <td className="px-4 py-2.5">
                        {it.name}
                        <span className="block">
                          <Mono>{it.sku}</Mono>
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-end">{it.qty}</td>
                      <td className="px-4 py-2.5 text-end font-mono text-[0.8125rem]">{it.unit}</td>
                      <td className="px-4 py-2.5 text-end font-mono text-[0.8125rem]">
                        {it.total}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="m-0 ms-auto grid max-w-sm gap-1.5 p-4">
              {order.money.map((m) => (
                <div
                  key={m.label}
                  className={`flex justify-between gap-4 ${m.strong ? 'mt-1 border-t border-border-divider pt-2 font-semibold' : 'text-text-muted'}`}
                >
                  <dt>{m.label}</dt>
                  <dd className="tabular m-0 font-mono text-[0.8125rem] text-text">{m.value}</dd>
                </div>
              ))}
            </dl>
          </Panel>

          <Panel
            title="Shipment events"
            action={
              <span className="text-label text-text-muted">
                <Mono>FXC-88214450</Mono> · Fictional Courier
              </span>
            }
            flush
          >
            <ol className="m-0 list-none p-0">
              {order.shipmentEvents.map((e, i) => (
                <li
                  key={i}
                  className="grid grid-cols-[7.5rem_1fr] gap-3 border-b border-border-divider px-4 py-2.5 last:border-b-0 sm:grid-cols-[9rem_1fr_auto]"
                >
                  <span className="tabular text-label text-text-muted">{e.at}</span>
                  <span>
                    <span className={e.problem ? 'font-medium text-danger' : 'font-medium'}>
                      {e.status}
                    </span>{' '}
                    <Mono>{e.code}</Mono>
                  </span>
                  <span className="col-start-2 text-helper text-text-subtle sm:col-start-auto">
                    {e.source}
                  </span>
                </li>
              ))}
            </ol>
          </Panel>
        </div>

        <div className="grid content-start gap-5">
          <Panel title="Customer">
            <p className="m-0 font-medium">{order.customer.name}</p>
            <p className="tabular m-0 mt-1">{order.customer.phone}</p>
            <p className="m-0 text-text-muted">{order.customer.area}</p>
            <div className="mt-3">
              <Button size="sm" icon={KeyRound}>
                Reveal contact (audited)
              </Button>
            </div>
          </Panel>
          <Panel title="Issues on this order" flush>
            <a href="#" className="block px-4 py-3 text-text no-underline hover:bg-surface-subtle">
              <p className="m-0 font-medium">
                <Mono>EX-1047</Mono> Delivery failed
              </p>
              <div className="mt-1.5 flex flex-wrap gap-2">
                <SeverityTag severity="S2" />
                <StatusPill meaning="attention">Due soon · 1 h 50 m</StatusPill>
              </div>
            </a>
          </Panel>
          <Panel title="Returns">
            <p className="m-0 text-text-muted">
              No return yet. A return can be requested once the shipment is delivered.
            </p>
          </Panel>
        </div>
      </div>
    </>
  );
}

export function IndexScreen() {
  const links: [string, string][] = [
    ['?d=a&s=home', 'A · Home (Action Center + briefing)'],
    ['?d=a&s=workbench', 'A · Exception Workbench'],
    ['?d=a&s=order', 'A · Order detail + journey'],
    ['?d=b&s=home', 'B · Home (Action Center + briefing)'],
    ['?d=b&s=workbench', 'B · Exception Workbench'],
    ['?d=b&s=order', 'B · Order detail + journey'],
  ];
  return (
    <div className="mx-auto max-w-lg p-8">
      <h1 className="text-page-title font-semibold">OrderBridge direction preview</h1>
      <p className="text-text-muted">Fictional data. Not a production route.</p>
      <ul>
        {links.map(([href, label]) => (
          <li key={href}>
            <a className="text-action" href={href}>
              {label}
            </a>
          </li>
        ))}
      </ul>
      <X aria-hidden="true" className="hidden" />
    </div>
  );
}
