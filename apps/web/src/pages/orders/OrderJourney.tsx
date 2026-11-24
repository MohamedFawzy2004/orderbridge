import { AlertTriangle, Check, CircleDot, PauseCircle } from 'lucide-react';
import { useId, useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';
import { canReach, type Order } from '@orderbridge/contracts';
import { ApiError } from '../../api/client';
import { Panel, StatusBadge } from '../../components/ui';
import { formatDateTime, formatRelative, t, type MessageKey } from '../../i18n';
import { useWorkspace } from '../../layout/workspace';
import { SETTLEMENT_MEANING, settlementLabel, useSettlement } from '../cod/api';
import {
  EMPTY_EXCEPTION_FILTERS,
  EXCEPTION_STATUS_MEANING,
  exceptionStatusLabel,
  severityLabel,
  useExceptionList,
} from '../exceptions/api';
import {
  RETURN_MEANING,
  returnStatusLabel,
  EMPTY_RETURN_FILTERS,
  useReturnList,
} from '../returns/api';
import {
  EMPTY_SHIPMENT_FILTERS,
  SHIPMENT_MEANING,
  shipmentStatusLabel,
  useShipmentList,
} from '../shipments/api';
import { STATUS_MEANING, statusKey, useTimeline } from './api';
import { formatMoney } from './money';
import {
  codLane,
  highestSeverity,
  issueLane,
  orderLane,
  returnLane,
  shipmentLane,
  type JourneyLane,
  type StepState,
} from './journey';

type Meaning = 'critical' | 'attention' | 'progress' | 'done' | 'inactive';

/**
 * Order Journey (DESIGN_SYSTEM §9.6): the order's state machines side by side. Each lane is read
 * from its own records (order + history, latest shipment, latest return, most urgent open issue,
 * and for COD orders the latest shipment's settlement); the data is the same the panels below
 * already load, so no extra requests are made.
 */
export function OrderJourney({
  order,
  workspaceId,
  timezone,
}: {
  order: Order;
  workspaceId: string;
  timezone: string;
}) {
  const titleId = useId();
  const timeline = useTimeline(workspaceId, order.id);
  const shipments = useShipmentList(workspaceId, EMPTY_SHIPMENT_FILTERS, order.id);
  const returns = useReturnList(workspaceId, 'all', EMPTY_RETURN_FILTERS, order.id);
  const issues = useExceptionList(workspaceId, 'all', EMPTY_EXCEPTION_FILTERS, {
    orderId: order.id,
  });

  const entries = useMemo(() => timeline.data?.pages.flatMap((p) => p.data) ?? [], [timeline.data]);
  const shipmentRows = useMemo(
    () => shipments.data?.pages.flatMap((p) => p.data) ?? [],
    [shipments.data],
  );
  const returnRows = useMemo(
    () => returns.data?.pages.flatMap((p) => p.data) ?? [],
    [returns.data],
  );
  const issueRows = useMemo(() => issues.data?.pages.flatMap((p) => p.data) ?? [], [issues.data]);

  const orderTrack = orderLane(order.status, order.heldFromStatus, entries);
  const latestShipment = shipmentRows[0];
  const latestReturn = returnRows[0];
  const topIssue = issueRows[0];
  const breached = issueRows.filter((i) => i.breachedAt !== null).length;
  const highest = highestSeverity(issueRows);
  const time = (iso: string | undefined) => (iso ? formatDateTime(iso, timezone) : undefined);
  const { role } = useWorkspace();
  const codVisible = order.paymentMethod === 'COD' && canReach(role, 'cod.read');
  const settlement = useSettlement(
    workspaceId,
    latestShipment?.id ?? '',
    codVisible && latestShipment !== undefined,
  );
  const settled = settlement.data?.data;

  return (
    <Panel title={t('oj.title')} titleId={titleId} subtitle={t('oj.sub')}>
      <div className="flex flex-col gap-3 @container">
        <Lane
          title={t('oj.lane.order')}
          current={{
            meaning: STATUS_MEANING[order.status],
            label: t(statusKey(order.status)),
          }}
          lane={orderTrack}
          labelOf={(s) => t(statusKey(s as Order['status']))}
          time={time}
        />

        <LaneFrame
          title={t('oj.lane.shipment')}
          pending={shipments.isPending}
          error={shipments.error}
          empty={!latestShipment ? t('oj.noShipment') : null}
          current={
            latestShipment
              ? {
                  meaning: SHIPMENT_MEANING[latestShipment.status],
                  label: shipmentStatusLabel(latestShipment.status),
                }
              : undefined
          }
          meta={
            latestShipment ? (
              <>
                <bdi>{latestShipment.carrierDisplayName}</bdi>
                <span>
                  {t('oj.tracking', { tracking: '' })}
                  <bdi className="font-mono">{latestShipment.trackingNumber}</bdi>
                </span>
                {latestShipment.deliveryAttempts > 0 ? (
                  <span>{t('oj.attempts', { count: latestShipment.deliveryAttempts })}</span>
                ) : null}
                {shipmentRows.length > 1 ? (
                  <span>{t('oj.moreShipments', { count: shipmentRows.length - 1 })}</span>
                ) : null}
              </>
            ) : null
          }
        >
          {latestShipment ? (
            <Steps
              lane={shipmentLane(latestShipment, entries)}
              labelOf={shipmentStatusLabel}
              time={time}
            />
          ) : null}
        </LaneFrame>

        {codVisible ? (
          <LaneFrame
            title={t('cod.journey.lane')}
            pending={latestShipment !== undefined && settlement.isPending}
            error={settlement.error}
            empty={!latestShipment ? t('cod.journey.none') : null}
            current={
              settled
                ? {
                    meaning: SETTLEMENT_MEANING[settled.settlement.status],
                    label: settlementLabel(settled.settlement.status),
                  }
                : undefined
            }
            meta={
              settled ? (
                <>
                  <span className="tabular-nums">
                    {t('cod.journey.received', {
                      received: formatMoney(settled.settlement.allocatedMinor),
                      expected: settled.expected
                        ? formatMoney(settled.expected.remittanceMinor)
                        : t('cod.detail.unknown'),
                    })}
                  </span>
                  {settled.provisional.allocatedMinor !== settled.settlement.allocatedMinor ? (
                    <span>{t('cod.journey.provisional')}</span>
                  ) : null}
                </>
              ) : null
            }
          >
            {settled ? (
              <Steps
                lane={codLane(settled.settlement.status)}
                labelOf={settlementLabel}
                time={time}
              />
            ) : null}
          </LaneFrame>
        ) : null}

        <LaneFrame
          title={t('oj.lane.return')}
          pending={returns.isPending}
          error={returns.error}
          empty={!latestReturn ? t('oj.noReturn') : null}
          current={
            latestReturn
              ? {
                  meaning: RETURN_MEANING[latestReturn.status],
                  label: returnStatusLabel(latestReturn.status),
                }
              : undefined
          }
          meta={
            latestReturn ? (
              <>
                <Link
                  to={`/w/${workspaceId}/returns/${latestReturn.id}`}
                  className="font-medium text-action underline underline-offset-2"
                >
                  {t('oj.returnNo', { number: latestReturn.returnNumber })}
                </Link>
                {returnRows.length > 1 ? (
                  <span>{t('oj.moreReturns', { count: returnRows.length - 1 })}</span>
                ) : null}
              </>
            ) : null
          }
        >
          {latestReturn ? (
            <Steps lane={returnLane(latestReturn)} labelOf={returnStatusLabel} time={time} />
          ) : null}
        </LaneFrame>

        <LaneFrame
          title={t('oj.lane.issues')}
          pending={issues.isPending}
          error={issues.error}
          empty={!topIssue ? t('oj.noIssues') : null}
          emptyTone="done"
          current={
            topIssue
              ? {
                  meaning: EXCEPTION_STATUS_MEANING[topIssue.status],
                  label: exceptionStatusLabel(topIssue.status),
                }
              : undefined
          }
          meta={
            topIssue ? (
              <>
                <span className="font-semibold text-text">
                  {t('oj.issues', { count: issueRows.length })}
                </span>
                {breached > 0 ? (
                  <span className="inline-flex items-center gap-1 font-medium text-danger">
                    <AlertTriangle aria-hidden="true" className="size-3.5" />
                    {t('oj.issuesBreached', { count: breached })}
                  </span>
                ) : null}
                {highest ? (
                  <span>{t('oj.issuesHighest', { severity: severityLabel(highest) })}</span>
                ) : null}
                <Link
                  to={`/w/${workspaceId}/action-center/${topIssue.id}`}
                  className="min-w-0 truncate font-medium text-action underline underline-offset-2"
                >
                  <bdi>{topIssue.title}</bdi>
                </Link>
                <time
                  dateTime={topIssue.slaDueAt}
                  title={formatDateTime(topIssue.slaDueAt, timezone)}
                >
                  {formatRelative(topIssue.slaDueAt)}
                </time>
              </>
            ) : null
          }
        >
          {topIssue ? (
            <Steps lane={issueLane(topIssue)} labelOf={exceptionStatusLabel} time={time} />
          ) : null}
        </LaneFrame>
      </div>
    </Panel>
  );
}

/* ---------- Lane layout ---------- */

function LaneHeader({
  title,
  current,
}: {
  title: string;
  current?: { meaning: Meaning; label: string } | undefined;
}) {
  return (
    <div className="flex min-w-0 flex-row items-center gap-2 @3xl:w-44 @3xl:shrink-0 @3xl:flex-col @3xl:items-start @3xl:gap-1.5">
      <h3 className="text-label font-semibold uppercase tracking-[0.08em] text-text-muted">
        {title}
      </h3>
      {current ? (
        <span className="flex items-center gap-1">
          <span className="sr-only">{t('oj.current')}: </span>
          <StatusBadge meaning={current.meaning} label={current.label} />
        </span>
      ) : null}
    </div>
  );
}

function Lane({
  title,
  current,
  lane,
  labelOf,
  time,
}: {
  title: string;
  current: { meaning: Meaning; label: string };
  lane: JourneyLane;
  labelOf: (status: string) => string;
  time: (iso: string | undefined) => string | undefined;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-control bg-surface-subtle/60 p-4 ring-1 ring-inset ring-border-divider @3xl:flex-row @3xl:gap-5">
      <LaneHeader title={title} current={current} />
      <div className="min-w-0 flex-1">
        <Steps lane={lane} labelOf={labelOf} time={time} />
      </div>
    </div>
  );
}

function LaneFrame({
  title,
  pending,
  error,
  empty,
  emptyTone = 'inactive',
  current,
  meta,
  children,
}: {
  title: string;
  pending: boolean;
  error: unknown;
  empty: string | null;
  emptyTone?: 'inactive' | 'done';
  current?: { meaning: Meaning; label: string } | undefined;
  meta: ReactNode;
  children: ReactNode;
}) {
  let body: ReactNode;
  if (pending)
    body = <div className="skeleton h-10 w-full" aria-label={t('oj.loading')} role="status" />;
  else if (error)
    body = (
      <p className="text-text-muted">
        {error instanceof ApiError && error.status === 403 ? t('oj.unavailable') : t('ov.failed')}
      </p>
    );
  else if (empty)
    body = (
      <p className="flex items-center gap-2 text-text-muted">
        {emptyTone === 'done' ? (
          <Check aria-hidden="true" className="size-4 text-success-icon" />
        ) : (
          <CircleDot aria-hidden="true" className="size-4 text-text-subtle" />
        )}
        {empty}
      </p>
    );
  else
    body = (
      <div className="flex flex-col gap-2.5">
        {children}
        {meta ? (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-helper text-text-muted">
            {meta}
          </p>
        ) : null}
      </div>
    );
  return (
    <div className="flex flex-col gap-3 rounded-control bg-surface-subtle/60 p-4 ring-1 ring-inset ring-border-divider @3xl:flex-row @3xl:gap-5">
      <LaneHeader title={title} current={empty || pending || error ? undefined : current} />
      <div className="min-w-0 flex-1">{body}</div>
    </div>
  );
}

/* ---------- Steps ---------- */

const NODE: Record<StepState, string> = {
  done: 'border-bar-ops bg-bar-ops text-white shadow-[0_2px_6px_-2px_var(--color-bar-ops)]',
  current: 'border-action bg-surface text-action ring-4 ring-action-bg',
  problem: 'border-bar-warning bg-warning-bg text-warning-icon',
  todo: 'border-border-control bg-surface text-text-subtle',
};

const CONNECTOR: Record<StepState, string> = {
  done: 'bg-bar-ops',
  current: 'bg-border-divider',
  problem: 'bg-border-divider',
  todo: 'bg-border-divider',
};

const STATE_KEY: Record<StepState, MessageKey> = {
  done: 'oj.stepState.done',
  current: 'oj.stepState.current',
  problem: 'oj.stepState.problem',
  todo: 'oj.stepState.todo',
};

function StepIcon({ state }: { state: StepState }) {
  if (state === 'done') return <Check aria-hidden="true" className="size-3.5" strokeWidth={3} />;
  if (state === 'problem') return <AlertTriangle aria-hidden="true" className="size-3.5" />;
  if (state === 'current')
    return <span aria-hidden="true" className="size-2 rounded-full bg-action" />;
  return <span aria-hidden="true" className="size-1.5 rounded-full bg-border-control" />;
}

/**
 * Horizontal stepper from `sm`, vertical list below it (no sideways scrolling on phones). Each step
 * says its state in text for screen readers; the off-path state follows as its own item.
 */
function Steps({
  lane,
  labelOf,
  time,
}: {
  lane: JourneyLane;
  labelOf: (status: string) => string;
  time: (iso: string | undefined) => string | undefined;
}) {
  const last = lane.steps.length - 1;
  return (
    <ol className="flex flex-col gap-2 sm:flex-row sm:gap-0">
      {lane.steps.map((step, index) => {
        const at = time(step.at);
        const next = lane.steps[index + 1];
        return (
          <li
            key={step.key}
            className="relative flex min-w-0 items-start gap-2.5 sm:flex-1 sm:flex-col sm:items-center sm:gap-1.5 sm:px-1 sm:text-center"
          >
            {index < last ? (
              <span
                aria-hidden="true"
                className={`absolute top-3 hidden h-0.5 sm:block ${CONNECTOR[next && next.state !== 'todo' ? 'done' : 'todo']}`}
                style={{
                  insetInlineStart: 'calc(50% + 14px)',
                  insetInlineEnd: 'calc(-50% + 14px)',
                }}
              />
            ) : null}
            <span
              className={`relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full border-2 ${NODE[step.state]}`}
            >
              <StepIcon state={step.state} />
            </span>
            <span className="min-w-0">
              <span
                className={`block text-label leading-tight ${
                  step.state === 'current' || step.state === 'problem'
                    ? 'font-semibold text-text'
                    : step.state === 'done'
                      ? 'text-text'
                      : 'text-text-subtle'
                }`}
              >
                {labelOf(step.key)}
              </span>
              <span className="sr-only">, {t(STATE_KEY[step.state])}</span>
              {at ? <span className="tabular block text-helper text-text-muted">{at}</span> : null}
            </span>
          </li>
        );
      })}
      {lane.offPath ? (
        <li className="flex min-w-0 items-start gap-2.5 sm:ms-3 sm:flex-col sm:items-center sm:gap-1.5 sm:border-s sm:border-dashed sm:border-border-control sm:ps-3 sm:text-center">
          <span className="relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-bar-warning bg-warning-bg text-warning-icon">
            <PauseCircle aria-hidden="true" className="size-3.5" />
          </span>
          <span className="min-w-0">
            <span className="block text-helper text-text-muted">{t('oj.offPath')}</span>
            <span className="block text-label font-semibold leading-tight text-text">
              {labelOf(lane.offPath.status)}
            </span>
            {time(lane.offPath.at) ? (
              <span className="tabular block text-helper text-text-muted">
                {time(lane.offPath.at)}
              </span>
            ) : null}
          </span>
        </li>
      ) : null}
    </ol>
  );
}
