import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import {
  JOB_CONSOLE_FILTERS,
  JOB_TYPE_LABELS,
  canReach,
  type JobDetail,
  type JobSummary,
} from '@orderbridge/contracts';
import { api, fieldErrorsByName } from '../../api/client';
import { useIdempotencyKey } from '../../api/idempotency';
import { FormDialog } from '../../components/ConfirmDialog';
import { DataTable } from '../../components/DataTable';
import { ErrorState } from '../../components/states';
import {
  Button,
  EmptyState,
  Notice,
  PageHeader,
  SelectField,
  SkeletonRows,
  StatusBadge,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { formatDateTime, t, zoneLabel, type MessageKey } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import {
  integrationErrorMessage,
  jobStatusLabel,
  jobTypeLabel,
  useJob,
  useJobs,
  type JobFilters,
} from './api';
import { Fact, IntegrationsSubNav } from './shared';

const EMPTY: JobFilters = { status: '', type: '', q: '' };

/**
 * SCR-18: failed-job console (FR-048, US-044). Shows jobs that need a person by default; a job that
 * has stopped (dead or quarantined) can be retried or discarded with a reason. The server repeats
 * every check: a second retry or a racing action is refused there.
 */
export function JobsPage() {
  const { id: workspaceId, timezone } = useWorkspace();
  useTitle(t('jobs.title'));
  const [draft, setDraft] = useState<JobFilters>(EMPTY);
  const [filters, setFilters] = useState<JobFilters>(EMPTY);
  const [openJob, setOpenJob] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const list = useJobs(workspaceId, filters);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const filtered = filters.status !== '' || filters.type !== '' || filters.q !== '';

  const apply = (event: FormEvent) => {
    event.preventDefault();
    setFilters({ ...draft, q: draft.q.trim() });
  };

  return (
    <>
      <PageHeader
        eyebrow={t('int.eyebrow')}
        title={t('jobs.title')}
        description={t('jobs.intro')}
      />
      <IntegrationsSubNav current="jobs" />

      <form
        onSubmit={apply}
        aria-label={t('jobs.filtersLabel')}
        className="mb-4 grid gap-3 sm:grid-cols-[12rem_14rem_minmax(0,1fr)_auto] sm:items-end"
      >
        <SelectField
          label={t('jobs.filter.status')}
          value={draft.status}
          onChange={(e) => setDraft({ ...draft, status: e.target.value })}
          options={[
            { value: '', label: t('jobs.filter.needsAction') },
            ...JOB_CONSOLE_FILTERS.map((s) => ({
              value: s,
              label: t(`jobs.status.${s}` as MessageKey),
            })),
          ]}
        />
        <SelectField
          label={t('jobs.filter.type')}
          value={draft.type}
          onChange={(e) => setDraft({ ...draft, type: e.target.value })}
          options={[
            { value: '', label: t('jobs.filter.anyType') },
            ...Object.entries(JOB_TYPE_LABELS).map(([value, label]) => ({ value, label })),
          ]}
        />
        <TextField
          label={t('jobs.filter.q')}
          help={t('jobs.filter.qHelp')}
          type="search"
          maxLength={100}
          value={draft.q}
          onChange={(e) => setDraft({ ...draft, q: e.target.value })}
        />
        <div className="sm:pb-6">
          <Button type="submit" variant="secondary">
            {t('jobs.filter.apply')}
          </Button>
        </div>
      </form>

      {list.isPending ? (
        <SkeletonRows rows={6} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState>{filtered ? t('jobs.emptyFiltered') : t('jobs.empty')}</EmptyState>
      ) : (
        <>
          <DataTable<JobSummary>
            card
            label={t('jobs.tableLabel')}
            rows={rows}
            rowKey={(r) => r.id}
            minWidth="60rem"
            columns={[
              {
                key: 'type',
                header: t('jobs.col.type'),
                nowrap: true,
                cell: (r) => <span className="font-medium">{jobTypeLabel(r.type)}</span>,
              },
              {
                key: 'status',
                header: t('jobs.col.status'),
                cell: (r) => {
                  const s = jobStatusLabel(r);
                  return <StatusBadge meaning={s.meaning} label={s.label} />;
                },
              },
              {
                key: 'attempts',
                header: t('jobs.col.attempts'),
                align: 'end',
                nowrap: true,
                cell: (r) => (
                  <span className="tabular-nums">
                    {t('jobs.attempts', { attempts: r.attempts, max: r.maxAttempts })}
                  </span>
                ),
              },
              {
                key: 'error',
                header: t('jobs.col.error'),
                cell: (r) =>
                  r.lastError ? (
                    <span className="line-clamp-2 break-words font-mono text-sm">
                      {r.lastError}
                    </span>
                  ) : (
                    <span className="text-text-muted">{t('jobs.noError')}</span>
                  ),
              },
              {
                key: 'next',
                header: t('jobs.col.next', { zone: zoneLabel(timezone) }),
                nowrap: true,
                cell: (r) =>
                  r.status === 'QUEUED' ? (
                    <time dateTime={r.runAt}>{formatDateTime(r.runAt, timezone)}</time>
                  ) : (
                    '—'
                  ),
              },
              {
                key: 'open',
                header: t('jobs.details'),
                cell: (r) => (
                  <Button
                    variant="secondary"
                    onClick={(event) => {
                      opener.current = event.currentTarget;
                      setOpenJob(r.id);
                    }}
                  >
                    {t('jobs.details')}
                    <span className="sr-only">: {jobTypeLabel(r.type)}</span>
                  </Button>
                ),
              },
            ]}
          />
          {list.isFetchNextPageError ? (
            <div className="mt-3">
              <Notice tone="danger">{t('state.error.title')}</Notice>
            </div>
          ) : null}
          {list.hasNextPage ? (
            <div className="mt-3">
              <Button
                variant="secondary"
                pending={list.isFetchingNextPage}
                pendingLabel={t('int.loadingMore')}
                onClick={() => void list.fetchNextPage()}
              >
                {t('int.loadMore')}
              </Button>
            </div>
          ) : null}
        </>
      )}
      {openJob ? (
        <JobDialog
          jobId={openJob}
          onClose={() => {
            setOpenJob(null);
            requestAnimationFrame(() => opener.current?.focus());
          }}
        />
      ) : null}
    </>
  );
}

function JobDialog({ jobId, onClose }: { jobId: string; onClose: () => void }) {
  const { id: workspaceId, role, timezone } = useWorkspace();
  const queryClient = useQueryClient();
  const query = useJob(workspaceId, jobId);
  const job = query.data?.data;
  const retryKey = useIdempotencyKey();
  const discardKey = useIdempotencyKey();
  const [discarding, setDiscarding] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [done, setDone] = useState('');

  const settled = (result: { data: JobDetail }) => {
    queryClient.setQueryData(['job', workspaceId, jobId], result);
    void queryClient.invalidateQueries({ queryKey: ['jobs', workspaceId] });
  };
  const refreshOnError = () => {
    void queryClient.invalidateQueries({ queryKey: ['job', workspaceId, jobId] });
    void queryClient.invalidateQueries({ queryKey: ['jobs', workspaceId] });
  };
  const retry = useMutation({
    mutationFn: () =>
      api<{ data: JobDetail }>('POST', `/workspaces/${workspaceId}/jobs/${jobId}/retry`, {
        body: {},
        idempotencyKey: retryKey.keyFor({ retry: jobId }),
      }),
    onSuccess: (res) => {
      retryKey.reset();
      setDone(t('jobs.retried'));
      settled(res);
    },
    onError: refreshOnError,
  });
  const discard = useMutation({
    mutationFn: (body: { reason: string }) =>
      api<{ data: JobDetail }>('POST', `/workspaces/${workspaceId}/jobs/${jobId}/discard`, {
        body,
        idempotencyKey: discardKey.keyFor(body),
      }),
    onSuccess: (res) => {
      discardKey.reset();
      setDiscarding(false);
      setDone(t('jobs.discarded'));
      settled(res);
    },
    onError: (error) => {
      setReasonError(fieldErrorsByName(error).reason ?? '');
      refreshOnError();
    },
  });

  const submitDiscard = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setReasonError(t('jobs.discardReasonHelp'));
      return;
    }
    setReasonError('');
    discard.mutate({ reason: trimmed });
  };
  const failed = retry.isError
    ? retry.error
    : discard.isError && !reasonError
      ? discard.error
      : null;
  const busy = retry.isPending || discard.isPending;

  return (
    <FormDialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={job ? t('jobs.detail.title', { type: jobTypeLabel(job.type) }) : t('jobs.details')}
    >
      {query.isPending ? (
        <SkeletonRows rows={4} />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : job ? (
        <div className="grid gap-4">
          <dl className="grid grid-cols-2 gap-3">
            <Fact label={t('jobs.col.status')}>
              <StatusBadge {...jobStatusLabel(job)} />
            </Fact>
            <Fact label={t('jobs.col.attempts')}>
              <span className="tabular-nums">
                {t('jobs.attempts', { attempts: job.attempts, max: job.maxAttempts })}
              </span>
            </Fact>
            <Fact label={t('jobs.col.created', { zone: zoneLabel(timezone) })}>
              <time dateTime={job.createdAt}>{formatDateTime(job.createdAt, timezone)}</time>
            </Fact>
            <Fact label={t('jobs.detail.id')}>
              <bdi className="break-all font-mono text-sm">{job.id}</bdi>
            </Fact>
          </dl>
          <div>
            <h3 className="text-label font-semibold">{t('jobs.col.error')}</h3>
            <p className="mt-1 break-words rounded-control bg-surface-subtle p-2 font-mono text-sm">
              {job.lastError ?? t('jobs.noError')}
            </p>
          </div>
          <div>
            <h3 className="text-label font-semibold">{t('jobs.detail.references')}</h3>
            {Object.keys(job.references).length === 0 ? (
              <p className="mt-1 text-text-muted">{t('jobs.detail.noReferences')}</p>
            ) : (
              <dl className="mt-1 grid gap-1">
                {Object.entries(job.references).map(([name, id]) => (
                  <div key={name} className="flex flex-wrap gap-x-2">
                    <dt className="text-text-muted">{name}</dt>
                    <dd className="break-all font-mono text-sm">{id}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
          {job.discardedAt ? (
            <Notice tone="info">
              {t('jobs.detail.discarded', {
                time: formatDateTime(job.discardedAt, timezone),
                reason: job.discardReason ?? '',
              })}
            </Notice>
          ) : null}
          {done ? (
            <Notice tone="success" live="polite">
              {done}
            </Notice>
          ) : null}
          {failed ? (
            <Notice tone="danger" live="assertive">
              {integrationErrorMessage(failed)}
            </Notice>
          ) : null}
          {discarding ? (
            <form onSubmit={submitDiscard} noValidate className="grid gap-3">
              <TextAreaField
                label={t('jobs.discardReason')}
                help={t('jobs.discardReasonHelp')}
                maxLength={500}
                rows={3}
                value={reason}
                error={reasonError || undefined}
                onChange={(e) => setReason(e.target.value)}
              />
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="secondary" disabled={busy} onClick={() => setDiscarding(false)}>
                  {t('common.cancel')}
                </Button>
                <Button
                  type="submit"
                  variant="danger"
                  pending={discard.isPending}
                  pendingLabel={t('int.saving')}
                >
                  {t('jobs.discardConfirm')}
                </Button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={onClose}>
                {t('jobs.detail.close')}
              </Button>
              {job.canDiscard && canReach(role, 'jobs.discard') ? (
                <Button
                  variant="ghost"
                  className="text-danger"
                  disabled={busy}
                  onClick={() => setDiscarding(true)}
                >
                  {t('jobs.discard')}
                </Button>
              ) : null}
              {job.canRetry && canReach(role, 'jobs.retry') ? (
                <Button
                  pending={retry.isPending}
                  pendingLabel={t('int.saving')}
                  disabled={busy}
                  onClick={() => retry.mutate()}
                >
                  {t('jobs.retry')}
                </Button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </FormDialog>
  );
}
