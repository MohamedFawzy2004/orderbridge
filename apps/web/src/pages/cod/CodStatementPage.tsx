import '../../i18n/operations';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import {
  COD_MATCHING_STATUSES,
  canReach,
  type CodLine,
  type CodStatement,
  type ShipmentListResponse,
} from '@orderbridge/contracts';
import { api } from '../../api/client';
import { useSession } from '../../auth/session';
import { useIdempotencyKey } from '../../api/idempotency';
import { FormDialog } from '../../components/ConfirmDialog';
import { DataTable } from '../../components/DataTable';
import { ErrorState, NotFoundState } from '../../components/states';
import {
  Button,
  EmptyState,
  Notice,
  PageHeader,
  Panel,
  SelectField,
  SkeletonRows,
  StatusBadge,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { formatDateTime, t, zoneLabel, type MessageKey } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import { formatMoney, inputToMinor } from '../orders/money';
import {
  MATCHING_MEANING,
  REVIEW_MEANING,
  codErrorMessage,
  isStale,
  matchingLabel,
  reasonLabel,
  reviewLabel,
  statementNumber,
  useLines,
  useReviewEvents,
  useStatement,
} from './api';

type ReviewAction = 'SUBMIT' | 'RETURN' | 'APPROVE' | 'FINALIZE';
const DECISIONS = [
  'MATCH',
  'ACCEPT_DISCREPANCY',
  'MARK_FINAL_SETTLEMENT',
  'REJECT',
  'UNMATCH',
] as const;
type Decision = (typeof DECISIONS)[number] | 'DISPUTE' | 'UNDISPUTE';

/** SCR-14: one statement, its lines, decisions and the review trail (FR-039 … FR-044). */
export function CodStatementPage() {
  const { statementId = '' } = useParams();
  const { id: workspaceId } = useWorkspace();
  const statement = useStatement(workspaceId, statementId);
  useTitle(
    statement.data ? statementNumber(statement.data.data.statementNumber) : t('cod.statement'),
  );
  if (statement.isPending) return <SkeletonRows rows={8} />;
  if (statement.isError) {
    const status = (statement.error as { status?: number }).status;
    if (status === 404) return <NotFoundState />;
    return <ErrorState error={statement.error} onRetry={() => void statement.refetch()} />;
  }
  return <StatementView statement={statement.data.data} />;
}

function StatementView({ statement: s }: { statement: CodStatement }) {
  const { id: workspaceId, role, timezone } = useWorkspace();
  const { session } = useSession();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState('');
  const [review, setReview] = useState<ReviewAction | null>(null);
  const [saved, setSaved] = useState('');
  const runKey = useIdempotencyKey();
  const base = `/workspaces/${workspaceId}/cod/statements/${s.id}`;
  const draft = s.reviewStatus === 'DRAFT';
  const canMatch = canReach(role, 'cod.match.manage');

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['cod-statement', workspaceId, s.id] });
    void queryClient.invalidateQueries({ queryKey: ['cod-lines', workspaceId, s.id] });
    void queryClient.invalidateQueries({ queryKey: ['cod-review-events', workspaceId, s.id] });
    void queryClient.invalidateQueries({ queryKey: ['cod-statements', workspaceId] });
  };

  const rerun = useMutation({
    mutationFn: () =>
      api('POST', `${base}/runs`, {
        body: { expectedVersion: s.version },
        idempotencyKey: runKey.keyFor({ run: s.id, v: s.version }),
      }),
    onSuccess: () => {
      runKey.reset();
      setSaved(t('cod.detail.rerunDone'));
      refresh();
    },
    onError: (error) => {
      if (isStale(error)) refresh();
    },
  });

  const me = session?.user.id;
  const imported = !!me && s.importedBy?.id === me;
  const actions: { action: ReviewAction; show: boolean; disabledReason?: string }[] = [
    { action: 'SUBMIT', show: draft && canReach(role, 'cod.batch.submit') },
    {
      action: 'RETURN',
      show: s.reviewStatus === 'IN_REVIEW' && canReach(role, 'cod.batch.submit'),
    },
    {
      action: 'APPROVE',
      show: s.reviewStatus === 'IN_REVIEW' && canReach(role, 'cod.batch.approve'),
      ...(imported ? { disabledReason: t('cod.detail.sodHint') } : {}),
    },
    {
      action: 'FINALIZE',
      show: s.reviewStatus === 'APPROVED' && canReach(role, 'cod.batch.finalize'),
    },
  ];
  const zone = zoneLabel(timezone);

  return (
    <>
      <PageHeader
        eyebrow={t('cod.eyebrow')}
        title={`${statementNumber(s.statementNumber)} · ${s.carrierDisplayName}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge
              meaning={REVIEW_MEANING[s.reviewStatus]}
              label={reviewLabel(s.reviewStatus)}
            />
            <span>{t('cod.detail.file', { name: s.fileName })}</span>
            {s.statementRef ? <span>{t('cod.detail.ref', { ref: s.statementRef })}</span> : null}
          </span>
        }
        actions={
          <>
            <Link
              to={`/w/${workspaceId}/cod`}
              className="inline-flex min-h-9 items-center rounded-control border border-border-control bg-surface px-3 text-sm font-medium hover:bg-surface-subtle pointer-coarse:min-h-11"
            >
              {t('cod.backToStatements')}
            </Link>
            <a
              href={`/api/v1${base}/export`}
              download
              className="inline-flex min-h-9 items-center gap-2 rounded-control border border-border-control bg-surface px-3 text-sm font-medium hover:bg-surface-subtle pointer-coarse:min-h-11"
            >
              <Download aria-hidden="true" className="size-4" />
              {t('cod.detail.export')}
            </a>
          </>
        }
      />

      {saved ? (
        <div className="mb-4">
          <Notice tone="success" live="polite">
            {saved}
          </Notice>
        </div>
      ) : null}

      <div className="grid gap-4 2xl:grid-cols-[1fr_22rem]">
        <div className="grid min-w-0 gap-4">
          <Panel title={t('cod.detail.summary')} titleId="cod-summary">
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Fig label={t('cod.detail.linesTotal')} value={formatMoney(s.linesTotalMinor)} />
              <Fig
                label={t('cod.detail.headerTotal')}
                value={
                  s.headerTotalMinor === null
                    ? t('cod.detail.none')
                    : formatMoney(s.headerTotalMinor)
                }
              />
              <Fig label={t('cod.detail.allocated')} value={formatMoney(s.allocatedMinor)} />
              <Fig label={t('cod.detail.lines')} value={String(s.lineCount)} />
              {COD_MATCHING_STATUSES.filter((status) => status !== 'CANDIDATE').map((status) => (
                <Fig
                  key={status}
                  label={matchingLabel(status)}
                  value={`${s.totals[status].count} · ${formatMoney(s.totals[status].amountMinor)}`}
                />
              ))}
            </dl>
            <div className="mt-4 grid gap-2">
              {s.headerTotalMinor !== null && s.headerTotalMinor !== s.linesTotalMinor ? (
                <Notice tone="warning">{t('cod.detail.totalMismatch')}</Notice>
              ) : null}
              {s.duplicateLines > 0 ? (
                <Notice tone="info">
                  {t('cod.detail.duplicates', { count: s.duplicateLines })}
                </Notice>
              ) : null}
              {draft && s.submitBlockers.length > 0 ? (
                <Notice tone="warning">
                  {s.submitBlockers.map((b) => t(`cod.blocker.${b}` as MessageKey)).join(' ')}
                </Notice>
              ) : null}
              {s.snapshotSha256 ? (
                <p className="text-helper text-text-muted">
                  {t('cod.detail.snapshot')}{' '}
                  <code className="break-all font-mono">{s.snapshotSha256}</code>
                </p>
              ) : null}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {draft && canMatch ? (
                <Button
                  variant="secondary"
                  pending={rerun.isPending}
                  pendingLabel={t('cod.detail.rerunning')}
                  onClick={() => rerun.mutate()}
                >
                  {t('cod.detail.rerun')}
                </Button>
              ) : null}
              {actions
                .filter((a) => a.show)
                .map((a) => (
                  <Button
                    key={a.action}
                    variant={a.action === 'RETURN' ? 'secondary' : 'primary'}
                    disabled={!!a.disabledReason}
                    title={a.disabledReason}
                    onClick={() => setReview(a.action)}
                  >
                    {t(`cod.reviewAction.${a.action}` as MessageKey)}
                  </Button>
                ))}
              {s.reviewStatus === 'FINALIZED' && canReach(role, 'cod.statement.import') ? (
                <Link
                  to={`/w/${workspaceId}/cod/import?carrier=${s.carrierAccountId}&corrects=${s.id}`}
                  className="inline-flex min-h-9 items-center rounded-control border border-border-control bg-surface px-3 text-sm font-medium hover:bg-surface-subtle pointer-coarse:min-h-11"
                >
                  {t('cod.detail.importCorrection')}
                </Link>
              ) : null}
            </div>
            {actions.some((a) => a.show && a.disabledReason) ? (
              <p className="mt-2 text-helper text-text-muted">{t('cod.detail.sodHint')}</p>
            ) : null}
            {rerun.isError ? (
              <div className="mt-3">
                <Notice tone="danger" live="assertive">
                  {codErrorMessage(rerun.error)}
                </Notice>
              </div>
            ) : null}
          </Panel>

          <LinesPanel
            statement={s}
            filter={filter}
            onFilter={setFilter}
            canDecide={canMatch}
            onDecided={(message) => {
              setSaved(message);
              refresh();
            }}
          />
        </div>

        <ReviewTrail statement={s} zone={zone} timezone={timezone} />
      </div>

      {review ? (
        <ReviewDialog
          statement={s}
          action={review}
          onClose={() => setReview(null)}
          onDone={(message) => {
            setReview(null);
            setSaved(message);
            refresh();
          }}
          onStale={refresh}
        />
      ) : null}
    </>
  );
}

function Fig({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-control border border-border-divider p-3">
      <dt className="text-helper text-text-muted">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function LinesPanel({
  statement: s,
  filter,
  onFilter,
  canDecide,
  onDecided,
}: {
  statement: CodStatement;
  filter: string;
  onFilter: (value: string) => void;
  canDecide: boolean;
  onDecided: (message: string) => void;
}) {
  const { id: workspaceId } = useWorkspace();
  const lines = useLines(workspaceId, s.id, filter);
  const rows = useMemo(() => lines.data?.pages.flatMap((p) => p.data) ?? [], [lines.data]);
  const [deciding, setDeciding] = useState<{ line: CodLine; action?: Decision } | null>(null);
  const draft = s.reviewStatus === 'DRAFT';

  return (
    <Panel
      title={t('cod.detail.linesTitle')}
      titleId="cod-lines"
      subtitle={t('cod.detail.linesSubtitle')}
      flush
    >
      <div className="border-b border-border-divider p-4">
        <div className="max-w-xs">
          <SelectField
            label={t('cod.detail.filter')}
            value={filter}
            onChange={(e) => onFilter(e.target.value)}
            options={[
              { value: '', label: t('cod.detail.filterAll') },
              ...COD_MATCHING_STATUSES.map((status) => ({
                value: status,
                label: matchingLabel(status),
              })),
            ]}
          />
        </div>
      </div>
      <div className="p-4">
        {lines.isPending ? (
          <SkeletonRows rows={6} />
        ) : lines.isError ? (
          <ErrorState error={lines.error} onRetry={() => void lines.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState>{t('cod.detail.noLines')}</EmptyState>
        ) : (
          <DataTable<CodLine>
            label={t('cod.detail.linesTitle')}
            rows={rows}
            rowKey={(r) => r.id}
            minWidth="64rem"
            columns={[
              {
                key: 'line',
                header: t('cod.col.line'),
                nowrap: true,
                cell: (r) => (
                  <span className="font-mono">
                    #{r.lineNo}
                    {r.statementLineKey ? (
                      <span className="ms-1 text-text-muted">
                        (<bdi>{r.statementLineKey}</bdi>)
                      </span>
                    ) : null}
                  </span>
                ),
              },
              {
                key: 'tracking',
                header: t('cod.col.tracking'),
                cell: (r) =>
                  r.shipment ? (
                    <Link
                      to={`/w/${workspaceId}/orders/${r.shipment.orderId}`}
                      className="font-mono text-action underline underline-offset-2"
                    >
                      <bdi>{r.trackingNumber ?? r.shipment.trackingNumber}</bdi>
                    </Link>
                  ) : (
                    <bdi className="font-mono">
                      {r.trackingNumber ?? t('cod.detail.noTracking')}
                    </bdi>
                  ),
              },
              {
                key: 'net',
                header: t('cod.col.net'),
                align: 'end',
                nowrap: true,
                cell: (r) => (
                  <span className="tabular-nums">
                    {r.currency === 'EGP'
                      ? formatMoney(r.netRemittedMinor)
                      : `${r.currency} ${r.netRemittedMinor}`}
                  </span>
                ),
              },
              {
                key: 'expected',
                header: t('cod.col.expected'),
                align: 'end',
                nowrap: true,
                cell: (r) =>
                  r.expected ? (
                    <span className="tabular-nums">{formatMoney(r.expected.remittanceMinor)}</span>
                  ) : (
                    <span className="text-text-muted">{t('cod.detail.unknown')}</span>
                  ),
              },
              {
                key: 'allocated',
                header: t('cod.col.allocated'),
                align: 'end',
                nowrap: true,
                cell: (r) => <span className="tabular-nums">{formatMoney(r.allocatedMinor)}</span>,
              },
              {
                key: 'status',
                header: t('cod.col.status'),
                cell: (r) => (
                  <div className="flex flex-col gap-1">
                    <span className="flex flex-wrap gap-1">
                      <StatusBadge
                        meaning={MATCHING_MEANING[r.matchingStatus]}
                        label={matchingLabel(r.matchingStatus)}
                      />
                      {r.disputedAt ? (
                        <StatusBadge meaning="attention" label={t('cod.detail.disputed')} />
                      ) : null}
                    </span>
                    {r.reasonCodes.length > 0 ? (
                      <ul className="text-helper text-text-muted">
                        {r.reasonCodes.map((code) => (
                          <li key={code}>{reasonLabel(code)}</li>
                        ))}
                      </ul>
                    ) : null}
                    {r.decision ? (
                      <p className="text-helper text-text-muted">
                        {t(`cod.decision.${r.decision}` as MessageKey)}
                        {r.decidedBy ? ` · ${r.decidedBy.displayName}` : ''}
                      </p>
                    ) : null}
                  </div>
                ),
              },
              {
                key: 'act',
                header: t('cod.col.actions'),
                cell: (r) =>
                  canDecide ? (
                    <div className="flex flex-wrap gap-1">
                      {draft ? (
                        <Button variant="secondary" onClick={() => setDeciding({ line: r })}>
                          {t('cod.detail.decide')}
                        </Button>
                      ) : null}
                      <Button
                        variant="ghost"
                        onClick={() =>
                          setDeciding({ line: r, action: r.disputedAt ? 'UNDISPUTE' : 'DISPUTE' })
                        }
                      >
                        {r.disputedAt ? t('cod.detail.undispute') : t('cod.detail.dispute')}
                      </Button>
                    </div>
                  ) : (
                    <span className="text-text-muted">—</span>
                  ),
              },
            ]}
          />
        )}
        {lines.hasNextPage ? (
          <div className="mt-3">
            <Button
              variant="secondary"
              pending={lines.isFetchingNextPage}
              pendingLabel={t('cod.loadingMore')}
              onClick={() => void lines.fetchNextPage()}
            >
              {t('cod.loadMore')}
            </Button>
          </div>
        ) : null}
      </div>
      {deciding ? (
        <DecisionDialog
          statement={s}
          line={deciding.line}
          fixedAction={deciding.action}
          onClose={() => setDeciding(null)}
          onDone={(message) => {
            setDeciding(null);
            onDecided(message);
          }}
        />
      ) : null}
    </Panel>
  );
}

function DecisionDialog({
  statement,
  line,
  fixedAction,
  onClose,
  onDone,
}: {
  statement: CodStatement;
  line: CodLine;
  fixedAction: Decision | undefined;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { id: workspaceId } = useWorkspace();
  const idempotency = useIdempotencyKey();
  const [action, setAction] = useState<Decision>(fixedAction ?? 'ACCEPT_DISCREPANCY');
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('');
  const [tracking, setTracking] = useState('');
  const [search, setSearch] = useState('');
  const [shipmentId, setShipmentId] = useState(line.shipment?.id ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const found = useQuery({
    queryKey: ['cod-shipment-search', workspaceId, statement.carrierAccountId, search],
    enabled: search !== '',
    queryFn: ({ signal }) => {
      const q = new URLSearchParams({
        limit: '10',
        q: search,
        carrierAccountId: statement.carrierAccountId,
      });
      return api<ShipmentListResponse>('GET', `/workspaces/${workspaceId}/shipments?${q}`, {
        signal,
      });
    },
  });

  const decide = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ data: CodLine }>('POST', `/workspaces/${workspaceId}/cod/lines/${line.id}/decision`, {
        body,
        idempotencyKey: idempotency.keyFor(body),
      }),
    onSuccess: () => {
      idempotency.reset();
      onDone(
        t('cod.detail.decided', {
          line: line.lineNo,
          action: t(`cod.action.${action}` as MessageKey),
        }),
      );
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (reason.trim().length < 3) next.reason = t('cod.detail.reasonRequired');
    let amountMinor: string | undefined;
    if (action === 'MATCH') {
      if (!shipmentId) next.shipment = t('cod.detail.shipmentRequired');
      if (amount.trim()) {
        const parsed = inputToMinor(amount);
        if (!parsed.ok) next.amount = parsed.message;
        else
          amountMinor = line.netRemittedMinor.startsWith('-') ? `-${parsed.minor}` : parsed.minor;
      }
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    decide.mutate({
      action,
      reason: reason.trim(),
      expectedVersion: line.version,
      ...(action === 'MATCH' ? { shipmentId } : {}),
      ...(amountMinor ? { amountMinor } : {}),
    });
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('cod.detail.decideTitle', { line: line.lineNo })}
      description={t('cod.detail.decideIntro', {
        net: formatMoney(line.netRemittedMinor),
        expected: line.expected
          ? formatMoney(line.expected.remittanceMinor)
          : t('cod.detail.unknown'),
      })}
    >
      <form onSubmit={submit} noValidate className="grid gap-3">
        {fixedAction ? null : (
          <SelectField
            label={t('cod.detail.action')}
            value={action}
            onChange={(e) => setAction(e.target.value as Decision)}
            options={DECISIONS.map((d) => ({
              value: d,
              label: t(`cod.action.${d}` as MessageKey),
            }))}
          />
        )}
        <p className="text-helper text-text-muted">{t(`cod.actionHelp.${action}` as MessageKey)}</p>
        {action === 'MATCH' ? (
          <>
            <div className="flex items-end gap-2">
              <div className="grow">
                <TextField
                  label={t('cod.detail.findShipment')}
                  value={tracking}
                  error={errors.shipment}
                  onChange={(e) => setTracking(e.target.value)}
                />
              </div>
              <Button variant="secondary" onClick={() => setSearch(tracking.trim())}>
                {t('cod.detail.search')}
              </Button>
            </div>
            {found.data ? (
              found.data.data.length === 0 ? (
                <p className="text-helper text-text-muted">{t('cod.detail.noShipments')}</p>
              ) : (
                <fieldset className="grid gap-1">
                  <legend className="text-label font-medium">{t('cod.detail.pickShipment')}</legend>
                  {found.data.data.map((sh) => (
                    <label key={sh.id} className="flex min-h-11 items-center gap-2">
                      <input
                        type="radio"
                        name="shipment"
                        className="size-5"
                        checked={shipmentId === sh.id}
                        onChange={() => setShipmentId(sh.id)}
                      />
                      <span className="font-mono">
                        <bdi>{sh.trackingNumber}</bdi>
                      </span>
                      <span className="text-text-muted">
                        {t('exc.orderRef', { number: sh.orderNumber })}
                      </span>
                    </label>
                  ))}
                </fieldset>
              )
            ) : null}
            <TextField
              label={t('cod.detail.amount')}
              help={t('cod.detail.amountHelp')}
              inputMode="decimal"
              value={amount}
              error={errors.amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </>
        ) : null}
        <TextAreaField
          label={t('cod.detail.reason')}
          value={reason}
          maxLength={1000}
          error={errors.reason}
          onChange={(e) => setReason(e.target.value)}
        />
        {decide.isError ? (
          <Notice tone="danger" live="assertive">
            {codErrorMessage(decide.error)}
          </Notice>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('cod.cancel')}
          </Button>
          <Button type="submit" pending={decide.isPending} pendingLabel={t('cod.saving')}>
            {t(`cod.action.${action}` as MessageKey)}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

function ReviewDialog({
  statement,
  action,
  onClose,
  onDone,
  onStale,
}: {
  statement: CodStatement;
  action: ReviewAction;
  onClose: () => void;
  onDone: (message: string) => void;
  onStale: () => void;
}) {
  const { id: workspaceId } = useWorkspace();
  const idempotency = useIdempotencyKey();
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | undefined>();
  const mutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ data: CodStatement }>(
        'POST',
        `/workspaces/${workspaceId}/cod/statements/${statement.id}/review`,
        {
          body,
          idempotencyKey: idempotency.keyFor(body),
        },
      ),
    onSuccess: (res) => {
      idempotency.reset();
      onDone(t('cod.detail.reviewed', { status: reviewLabel(res.data.reviewStatus) }));
    },
    onError: (e) => {
      if (isStale(e)) onStale();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (action === 'RETURN' && !comment.trim()) return setError(t('cod.detail.commentRequired'));
    setError(undefined);
    mutation.mutate({
      action,
      expectedVersion: statement.version,
      ...(comment.trim() ? { comment: comment.trim() } : {}),
    });
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t(`cod.reviewAction.${action}` as MessageKey)}
      description={t(`cod.reviewHelp.${action}` as MessageKey)}
    >
      <form onSubmit={submit} noValidate className="grid gap-3">
        <TextAreaField
          label={
            action === 'RETURN' ? t('cod.detail.commentRequiredLabel') : t('cod.detail.comment')
          }
          value={comment}
          maxLength={1000}
          error={error}
          onChange={(e) => setComment(e.target.value)}
        />
        {mutation.isError ? (
          <Notice tone="danger" live="assertive">
            {codErrorMessage(mutation.error)}
          </Notice>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('cod.cancel')}
          </Button>
          <Button type="submit" pending={mutation.isPending} pendingLabel={t('cod.saving')}>
            {t(`cod.reviewAction.${action}` as MessageKey)}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

function ReviewTrail({
  statement,
  zone,
  timezone,
}: {
  statement: CodStatement;
  zone: string;
  timezone: string;
}) {
  const { id: workspaceId } = useWorkspace();
  const events = useReviewEvents(workspaceId, statement.id);
  return (
    <Panel
      title={t('cod.detail.trail')}
      titleId="cod-trail"
      subtitle={t('cod.detail.trailZone', { zone })}
    >
      <dl className="mb-4 grid gap-1 text-label">
        <dt className="text-text-muted">{t('cod.detail.importedBy')}</dt>
        <dd>{statement.importedBy?.displayName ?? '—'}</dd>
        {statement.approvedBy ? (
          <>
            <dt className="text-text-muted">{t('cod.detail.approvedBy')}</dt>
            <dd>{statement.approvedBy.displayName}</dd>
          </>
        ) : null}
        {statement.finalizedBy ? (
          <>
            <dt className="text-text-muted">{t('cod.detail.finalizedBy')}</dt>
            <dd>{statement.finalizedBy.displayName}</dd>
          </>
        ) : null}
      </dl>
      {events.isPending ? (
        <SkeletonRows rows={3} />
      ) : events.isError ? (
        <ErrorState error={events.error} onRetry={() => void events.refetch()} />
      ) : events.data.data.length === 0 ? (
        <EmptyState>{t('cod.detail.noTrail')}</EmptyState>
      ) : (
        <ol className="grid gap-3">
          {events.data.data.map((e) => (
            <li key={e.id} className="border-s-2 border-border-divider ps-3">
              <p className="font-medium">{t(`cod.trail.${e.action}` as MessageKey)}</p>
              <p className="text-helper text-text-muted">
                {e.actorType === 'SYSTEM' ? t('cod.detail.system') : (e.actor?.displayName ?? '—')}{' '}
                · <time dateTime={e.occurredAt}>{formatDateTime(e.occurredAt, timezone)}</time>
              </p>
              {e.comment ? <p className="mt-1 text-label">{e.comment}</p> : null}
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
