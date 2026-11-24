import '../../i18n/operations';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Link } from 'react-router';
import {
  EXCEPTION_SEVERITIES,
  OTHER_NOTE_MIN,
  REOPEN_WINDOW_DAYS,
  SNOOZE_MAX_DAYS,
  USER_RESOLUTION_CODES,
  type ExceptionCommand,
  type ExceptionDetail,
  type ExceptionSeverity,
  type ResolutionCode,
} from '@orderbridge/contracts';
import { ApiError, api } from '../../api/client';
import { useIdempotencyKey } from '../../api/idempotency';
import { FormDialog } from '../../components/ConfirmDialog';
import { ErrorState } from '../../components/states';
import {
  Button,
  ErrorSummary,
  Notice,
  SelectField,
  SkeletonRows,
  StatusBadge,
  TextAreaField,
  TextField,
} from '../../components/ui';
import {
  formatDateTime,
  formatRelative,
  hasMessage,
  t,
  zoneLabel,
  type MessageKey,
} from '../../i18n';
import { formatMoney } from '../orders/money';
import { zonedLocalToIso } from '../orders/zoned';
import { shipmentStatusLabel } from '../shipments/api';
import {
  EXCEPTION_STATUS_MEANING,
  SEVERITY_MEANING,
  categoryLabel,
  commandErrorMessage,
  exceptionStatusLabel,
  isStale,
  priorityOf,
  severityLabel,
  typeLabel,
  useException,
} from './api';

type Dialog = 'assign' | 'wait' | 'resolve' | 'reopen' | 'snooze' | 'escalate' | 'create' | null;

/** One request per command; the body always carries the version the user saw (optimistic lock). */
interface CommandRequest {
  path: string;
  body: Record<string, unknown>;
  label: string;
}

export function ExceptionDetailView({
  workspaceId,
  exceptionId,
  timezone,
  headingId,
  asPage = false,
}: {
  workspaceId: string;
  exceptionId: string;
  timezone: string;
  headingId: string;
  /** Full page (below 1024 px): the title is the page's h1; in the drawer it is an h2. */
  asPage?: boolean;
}) {
  const query = useException(workspaceId, exceptionId);
  if (query.isPending) return <SkeletonRows rows={8} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return (
    <HeadingLevel.Provider value={asPage ? 1 : 2}>
      <DetailBody
        exception={query.data.data}
        workspaceId={workspaceId}
        timezone={timezone}
        headingId={headingId}
      />
    </HeadingLevel.Provider>
  );
}

/** Level of the issue title; sections sit one level below it. */
const HeadingLevel = createContext<1 | 2>(2);

function DetailBody({
  exception: x,
  workspaceId,
  timezone,
  headingId,
}: {
  exception: ExceptionDetail;
  workspaceId: string;
  timezone: string;
  headingId: string;
}) {
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [saved, setSaved] = useState<string | null>(null);
  // The title exists only once the issue has loaded, so it takes focus here, when it appears
  // (drawer and full page alike, SCR-06 / T-055), not when the drawer or page opens (F-17).
  useEffect(() => {
    document.getElementById(headingId)?.focus();
  }, [headingId, x.id]);
  const idempotency = useIdempotencyKey();
  const base = `/workspaces/${workspaceId}/exceptions/${x.id}`;
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['exception', workspaceId, x.id] });
    void queryClient.invalidateQueries({ queryKey: ['exceptions', workspaceId] });
  };

  const command = useMutation({
    mutationFn: (request: CommandRequest) =>
      api<{ data: ExceptionDetail }>('POST', `${base}/${request.path}`, {
        body: request.body,
        idempotencyKey: idempotency.keyFor({ path: request.path, body: request.body }),
      }),
    onSuccess: (res, request) => {
      idempotency.reset();
      setDialog(null);
      queryClient.setQueryData(['exception', workspaceId, x.id], { data: res.data });
      setSaved(t('exc.detail.saved', { action: request.label }));
      refresh();
    },
    onError: (error) => {
      // Our copy is stale: load the latest so the next attempt starts from the truth.
      if (isStale(error)) {
        setDialog(null);
        refresh();
      }
    },
  });

  const run = (path: string, body: Record<string, unknown>, label: string) => {
    setSaved(null);
    command.mutate({ path, body: { ...body, expectedVersion: x.version }, label });
  };
  const label = (cmd: ExceptionCommand) => t(`exc.cmd.${cmd}` as MessageKey).replace(/…$/, '');

  const direct: Partial<Record<ExceptionCommand, () => void>> = {
    claim: () => run('assign', { assigneeUserId: null }, label('claim')),
    unassign: () => run('unassign', {}, label('unassign')),
    start: () => run('transitions', { to: 'IN_PROGRESS' }, label('start')),
    resume: () => run('transitions', { to: 'IN_PROGRESS' }, label('resume')),
    close: () => run('transitions', { to: 'CLOSED' }, label('close')),
    unsnooze: () => run('snooze', { until: null }, label('unsnooze')),
  };
  const withDialog: Partial<Record<ExceptionCommand, Dialog>> = {
    assign: 'assign',
    wait: 'wait',
    resolve: 'resolve',
    reopen: 'reopen',
    snooze: 'snooze',
    escalate: 'escalate',
  };
  const buttons = x.allowedCommands.filter((cmd) => cmd !== 'addNote');
  // After a lost claim the issue reloads; its assignee is who claimed it first.
  const error = command.isError ? commandErrorMessage(command.error, x.assignee?.displayName) : '';
  const priority = priorityOf(x);
  const Title = useContext(HeadingLevel) === 1 ? 'h1' : 'h2';
  const reopenExpired =
    x.status === 'CLOSED' && !x.allowedCommands.includes('reopen') && x.closedAt !== null;

  return (
    <div className="flex flex-col gap-4">
      <header>
        <p className="font-mono text-label text-text-muted">
          {t('exc.number', { number: x.exceptionNumber })}
        </p>
        <Title id={headingId} className="text-page-title font-semibold" tabIndex={-1}>
          <bdi>{x.title}</bdi>
        </Title>
        <div className="mt-2 flex flex-wrap gap-2">
          <StatusBadge
            meaning={EXCEPTION_STATUS_MEANING[x.status]}
            label={exceptionStatusLabel(x.status)}
          />
          <StatusBadge meaning={SEVERITY_MEANING[x.severity]} label={severityLabel(x.severity)} />
          <StatusBadge meaning={priority.meaning} label={priority.label} />
        </div>
        <p className="mt-2 text-text-muted">
          {typeLabel(x.type)} · {categoryLabel(x.category)}
        </p>
        <p className="mt-1">
          {t('exc.detail.due', {
            due: `${formatDateTime(x.slaDueAt, timezone)} (${formatRelative(x.slaDueAt)})`,
          })}
        </p>
        {x.breachedAt ? (
          <p className="text-danger">
            {t('exc.detail.breachedAt', { time: formatDateTime(x.breachedAt, timezone) })}
          </p>
        ) : null}
        {x.snoozedUntil ? (
          <p className="text-text-muted">
            {t('exc.detail.snoozed', { time: formatDateTime(x.snoozedUntil, timezone) })}
            {x.snoozeReason ? (
              <>
                {' '}
                <bdi>{x.snoozeReason}</bdi>
              </>
            ) : null}
          </p>
        ) : null}
        {x.followUpAt ? (
          <p className="text-text-muted">
            {t('exc.detail.followUp', { time: formatDateTime(x.followUpAt, timezone) })}
          </p>
        ) : null}
      </header>

      <Section title={t('exc.detail.actions')}>
        {saved ? (
          <div className="mb-3">
            <Notice tone="success" live="polite">
              {saved}
            </Notice>
          </div>
        ) : null}
        {error && dialog === null ? (
          <div className="mb-3">
            <Notice tone="warning" live="assertive">
              {error}
            </Notice>
          </div>
        ) : null}
        {buttons.length === 0 ? (
          <p className="text-text-muted">{t('exc.detail.noActions')}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {buttons.map((cmd) => (
              <Button
                key={cmd}
                variant={cmd === 'claim' || cmd === 'resolve' ? 'primary' : 'secondary'}
                disabled={command.isPending}
                pending={command.isPending && command.variables?.label === label(cmd)}
                pendingLabel={t('common.saving')}
                onClick={() => {
                  setSaved(null);
                  command.reset();
                  const open = withDialog[cmd];
                  if (open) setDialog(open);
                  else direct[cmd]?.();
                }}
              >
                {t(`exc.cmd.${cmd}` as MessageKey)}
              </Button>
            ))}
          </div>
        )}
        {reopenExpired ? (
          <div className="mt-3 flex flex-col items-start gap-2">
            <p className="text-text-muted">
              {t('exc.detail.closedLong', { days: REOPEN_WINDOW_DAYS })}
            </p>
            <Button variant="secondary" onClick={() => setDialog('create')}>
              {t('exc.detail.createLinked')}
            </Button>
          </div>
        ) : null}
      </Section>

      <Section title={t('exc.detail.why')}>
        <p className="text-text-muted">
          {x.createdBy
            ? t('exc.detail.createdBy', { name: x.createdBy.displayName })
            : t('exc.detail.raisedBySystem')}
        </p>
        <Evidence evidence={x.evidence} timezone={timezone} />
      </Section>

      <Section title={t('exc.detail.linked')}>
        <ul className="flex flex-col gap-1">
          {x.order ? (
            <li>
              <Link
                className="font-medium text-action-text underline underline-offset-2"
                to={`/w/${workspaceId}/orders/${x.order.id}`}
              >
                {t('exc.orderRef', { number: x.order.orderNumber })}
              </Link>
            </li>
          ) : null}
          {x.return ? (
            <li>
              <Link
                className="font-medium text-action-text underline underline-offset-2"
                to={`/w/${workspaceId}/returns/${x.return.id}`}
              >
                {t('exc.detail.returnRef', { number: x.return.returnNumber })}
              </Link>
            </li>
          ) : null}
          {x.shipment ? (
            <li>
              <bdi className="font-mono">{x.shipment.trackingNumber}</bdi> (
              <bdi>{x.shipment.carrierDisplayName}</bdi>)
            </li>
          ) : null}
        </ul>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-text-muted">{t('exc.detail.assignee')}</dt>
          <dd>{x.assignee ? <bdi>{x.assignee.displayName}</bdi> : t('exc.unassigned')}</dd>
          {x.resolutionCode ? (
            <>
              <dt className="text-text-muted">{t('exc.detail.resolution')}</dt>
              <dd>{t(`exc.resolution.${x.resolutionCode}` as MessageKey)}</dd>
            </>
          ) : null}
        </dl>
      </Section>

      {x.allowedCommands.includes('addNote') ? (
        <NoteForm workspaceId={workspaceId} exceptionId={x.id} onSaved={refresh} />
      ) : null}

      <Section title={t('exc.detail.history')}>
        <ol className="flex flex-col gap-3 border-s border-border-divider ps-4">
          {[...x.actions].reverse().map((action) => (
            <li key={action.id}>
              <p className="font-medium">
                {t(`exc.history.${action.action}` as MessageKey)}
                {action.toStatus && action.fromStatus && action.toStatus !== action.fromStatus
                  ? ` · ${exceptionStatusLabel(action.fromStatus)} → ${exceptionStatusLabel(action.toStatus)}`
                  : ''}
              </p>
              {action.note ? (
                <p className="whitespace-pre-wrap break-words">
                  <bdi>{action.note}</bdi>
                </p>
              ) : null}
              <p className="text-helper text-text-muted">
                <time dateTime={action.occurredAt}>
                  {formatDateTime(action.occurredAt, timezone)}
                </time>{' '}
                ·{' '}
                {action.actor
                  ? t('exc.detail.by', { name: action.actor.displayName })
                  : t('exc.detail.system')}
              </p>
            </li>
          ))}
        </ol>
      </Section>

      <CommandDialogs
        dialog={dialog}
        onClose={() => {
          if (!command.isPending) setDialog(null);
        }}
        exception={x}
        timezone={timezone}
        pending={command.isPending}
        error={dialog !== null ? error : ''}
        requestId={command.error instanceof ApiError ? command.error.requestId : undefined}
        run={run}
        label={label}
        workspaceId={workspaceId}
      />
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  const Heading = useContext(HeadingLevel) === 1 ? 'h2' : 'h3';
  return (
    <section aria-labelledby={id} className="border-t border-border-divider pt-3">
      <Heading id={id} className="mb-2 text-section-title font-semibold">
        {title}
      </Heading>
      {children}
    </section>
  );
}

/** Evidence keys whose values are identifiers: kept as written, in the monospace face. */
const EVIDENCE_IDS = new Set([
  'trackingNumber',
  'firstTrackingNumber',
  'sourceEventId',
  'inboxId',
  'externalOrderId',
  'rawStatus',
]);
const EVIDENCE_TIMES = new Set(['lastProgressAt', 'approvedAt', 'sourceModifiedAt']);

/** "sourceEventId" → "Source event id"; "DELIVERY_FAILED" → "Delivery failed". */
const sentence = (text: string) => {
  const words = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const labelled = (key: string, fallback: string) =>
  hasMessage(key) ? t(key as MessageKey) : fallback;
const codeText = (prefix: string, code: string) =>
  labelled(`${prefix}${code}`, /^[A-Z][A-Z0-9_]*$/.test(code) ? sentence(code) : code);

/** M3 F-20: the rule's evidence with readable labels and values (raw codes only for IDs). */
function evidenceValue(key: string, value: string | number | boolean, timezone: string) {
  if (typeof value === 'boolean') return t(value ? 'exc.evidence.yes' : 'exc.evidence.no');
  const text = String(value);
  if (EVIDENCE_IDS.has(key)) return text;
  if (key.endsWith('Minor') && /^-?\d+$/.test(text)) return formatMoney(text);
  if (EVIDENCE_TIMES.has(key)) return formatDateTime(text, timezone);
  switch (key) {
    case 'orderNumber':
      return `#${text}`;
    case 'returnNumber':
      return `RT-${text}`;
    case 'status':
      return shipmentStatusLabel(text);
    case 'orderStatus':
      return codeText('status.', text);
    case 'settlementStatus':
      return codeText('cod.settlement.', text);
    case 'connectionStatus':
      return codeText('int.status.', text);
    case 'expectationReasons':
      return text
        .split(' ')
        .map((code) => codeText('cod.reason.', code))
        .join(', ');
    default:
      return /^[A-Z][A-Z0-9_]*$/.test(text) ? sentence(text) : text;
  }
}

function Evidence({
  evidence,
  timezone,
}: {
  evidence: ExceptionDetail['evidence'];
  timezone: string;
}) {
  const entries = Object.entries(evidence);
  if (entries.length === 0) return <p className="text-text-muted">{t('exc.detail.noEvidence')}</p>;
  return (
    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-label">
      {entries.map(([key, value]) => (
        <div key={key} className="contents">
          <dt className="text-text-muted">{labelled(`exc.evidence.${key}`, sentence(key))}</dt>
          <dd className={`min-w-0 break-words${EVIDENCE_IDS.has(key) ? ' font-mono' : ''}`}>
            <bdi>{value === null ? '—' : evidenceValue(key, value, timezone)}</bdi>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function NoteForm({
  workspaceId,
  exceptionId,
  onSaved,
}: {
  workspaceId: string;
  exceptionId: string;
  onSaved: () => void;
}) {
  const [body, setBody] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);
  const idempotency = useIdempotencyKey();
  const note = useMutation({
    mutationFn: (payload: { body: string }) =>
      api('POST', `/workspaces/${workspaceId}/exceptions/${exceptionId}/notes`, {
        body: payload,
        idempotencyKey: idempotency.keyFor(payload),
      }),
    onSuccess: () => {
      idempotency.reset();
      setBody('');
      setSaved(true);
      onSaved();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSaved(false);
    if (!body.trim()) {
      setFieldError(t('exc.form.required'));
      return;
    }
    setFieldError(undefined);
    note.mutate({ body: body.trim() });
  };
  return (
    <Section title={t('exc.detail.notes')}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-2">
        {note.isError ? (
          <ErrorSummary
            messages={[commandErrorMessage(note.error)]}
            requestId={note.error instanceof ApiError ? note.error.requestId : undefined}
          />
        ) : null}
        {saved ? (
          <Notice tone="success" live="polite">
            {t('exc.detail.saved', { action: t('exc.cmd.addNote') })}
          </Notice>
        ) : null}
        <TextAreaField
          label={t('exc.form.note')}
          help={t('exc.form.noteHelp')}
          error={fieldError}
          maxLength={4000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        <div>
          <Button
            type="submit"
            variant="secondary"
            pending={note.isPending}
            pendingLabel={t('common.saving')}
          >
            {t('exc.cmd.addNote')}
          </Button>
        </div>
      </form>
    </Section>
  );
}

/* ---------- Dialogs for commands that need input ---------- */

function CommandDialogs({
  dialog,
  onClose,
  exception: x,
  timezone,
  pending,
  error,
  requestId,
  run,
  label,
  workspaceId,
}: {
  dialog: Dialog;
  onClose: () => void;
  exception: ExceptionDetail;
  timezone: string;
  pending: boolean;
  error: string;
  requestId: string | undefined;
  run: (path: string, body: Record<string, unknown>, label: string) => void;
  label: (cmd: ExceptionCommand) => string;
  workspaceId: string;
}) {
  const [note, setNote] = useState('');
  const [when, setWhen] = useState('');
  const [code, setCode] = useState<ResolutionCode | ''>('');
  const [severity, setSeverity] = useState<ExceptionSeverity | ''>('');
  const [assignee, setAssignee] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const zone = zoneLabel(timezone);

  // Resolving before work starts is only for "not a real problem" (E8).
  const codes = (USER_RESOLUTION_CODES as readonly ResolutionCode[]).filter((c) =>
    x.status === 'OPEN' || x.status === 'ASSIGNED'
      ? c === 'FALSE_POSITIVE'
      : c !== 'WRITE_OFF_APPROVED' || x.category === 'COD',
  );
  const higher = EXCEPTION_SEVERITIES.filter((s) => s < x.severity);

  const reset = () => {
    setNote('');
    setWhen('');
    setCode('');
    setSeverity('');
    setAssignee('');
    setErrors({});
  };
  const close = () => {
    reset();
    onClose();
  };

  const future = (local: string): string | null => {
    const iso = local ? zonedLocalToIso(local, timezone) : null;
    return iso && new Date(iso).getTime() > Date.now() ? iso : null;
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const e: Record<string, string> = {};
    const trimmed = note.trim();
    switch (dialog) {
      case 'assign':
        if (!assignee) e.assignee = t('exc.form.required');
        if (Object.keys(e).length === 0)
          run('assign', { assigneeUserId: assignee }, label('assign'));
        break;
      case 'wait': {
        const iso = future(when);
        if (!trimmed) e.note = t('exc.form.required');
        if (!iso) e.when = when ? t('exc.form.future') : t('exc.form.required');
        if (Object.keys(e).length === 0)
          run(
            'transitions',
            { to: 'WAITING_EXTERNAL', note: trimmed, followUpAt: iso },
            label('wait'),
          );
        break;
      }
      case 'resolve':
        if (!code) e.code = t('exc.form.required');
        if (!trimmed) e.note = t('exc.form.required');
        else if (code === 'OTHER' && trimmed.length < OTHER_NOTE_MIN)
          e.note = t('exc.form.otherTooShort', { min: OTHER_NOTE_MIN });
        if (Object.keys(e).length === 0)
          run(
            'transitions',
            { to: 'RESOLVED', resolutionCode: code, note: trimmed },
            label('resolve'),
          );
        break;
      case 'reopen':
        if (!trimmed) e.note = t('exc.form.required');
        if (Object.keys(e).length === 0)
          run(
            'transitions',
            // E10 from RESOLVED back to work; E11 from CLOSED back to the queue.
            { to: x.status === 'CLOSED' ? 'OPEN' : 'IN_PROGRESS', note: trimmed },
            label('reopen'),
          );
        break;
      case 'snooze': {
        const iso = future(when);
        if (!iso) e.when = when ? t('exc.form.future') : t('exc.form.required');
        else if (new Date(iso).getTime() - Date.now() > SNOOZE_MAX_DAYS * 86_400_000)
          e.when = t('exc.form.untilHelp', { days: SNOOZE_MAX_DAYS });
        if (Object.keys(e).length === 0)
          run('snooze', { until: iso, ...(trimmed ? { reason: trimmed } : {}) }, label('snooze'));
        break;
      }
      case 'escalate':
        if (!severity) e.severity = t('exc.form.required');
        if (!trimmed) e.note = t('exc.form.required');
        if (Object.keys(e).length === 0)
          run('escalate', { severity, reason: trimmed }, label('escalate'));
        break;
      default:
        break;
    }
    setErrors(e);
  };

  if (dialog === 'create') {
    return (
      <CreateExceptionDialog
        open
        onClose={close}
        workspaceId={workspaceId}
        defaults={{
          title: x.title,
          category: x.category,
          severity: x.severity,
          ...(x.order ? { orderId: x.order.id } : {}),
          ...(x.shipment ? { shipmentId: x.shipment.id } : {}),
          linkedFromExceptionId: x.id,
        }}
      />
    );
  }

  return (
    <FormDialog
      open={dialog !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={dialog ? t(`exc.form.dialogTitle.${dialog}` as MessageKey) : ''}
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        {error ? <ErrorSummary messages={[error]} requestId={requestId} /> : null}
        {dialog === 'assign' ? (
          <SelectField
            label={t('exc.form.assignee')}
            error={errors.assignee}
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
            options={[
              { value: '', label: t('exc.form.chooseAssignee') },
              ...x.assignableMembers.map((m) => ({ value: m.id, label: m.displayName })),
            ]}
          />
        ) : null}
        {dialog === 'resolve' ? (
          <SelectField
            label={t('exc.form.code')}
            help={t('exc.form.codeHelp', { min: OTHER_NOTE_MIN })}
            error={errors.code}
            value={code}
            onChange={(e) => setCode(e.target.value as ResolutionCode)}
            options={[
              { value: '', label: t('exc.form.chooseCode') },
              ...codes.map((c) => ({ value: c, label: t(`exc.resolution.${c}` as MessageKey) })),
            ]}
          />
        ) : null}
        {dialog === 'escalate' ? (
          <SelectField
            label={t('exc.form.severity')}
            help={t('exc.form.severityHelp')}
            error={errors.severity}
            value={severity}
            onChange={(e) => setSeverity(e.target.value as ExceptionSeverity)}
            options={[
              { value: '', label: t('exc.form.chooseSeverity') },
              ...higher.map((s) => ({ value: s, label: severityLabel(s) })),
            ]}
          />
        ) : null}
        {dialog === 'wait' || dialog === 'snooze' ? (
          <TextField
            type="datetime-local"
            label={
              dialog === 'wait' ? t('exc.form.followUp', { zone }) : t('exc.form.until', { zone })
            }
            help={
              dialog === 'snooze' ? t('exc.form.untilHelp', { days: SNOOZE_MAX_DAYS }) : undefined
            }
            error={errors.when}
            value={when}
            onChange={(e) => setWhen(e.target.value)}
          />
        ) : null}
        <TextAreaField
          label={
            dialog === 'escalate' || dialog === 'snooze' ? t('exc.form.reason') : t('exc.form.note')
          }
          help={dialog === 'snooze' ? undefined : t('exc.form.noteHelp')}
          error={errors.note}
          maxLength={dialog === 'escalate' || dialog === 'snooze' ? 500 : 4000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={pending} onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" pending={pending} pendingLabel={t('common.saving')}>
            {t('exc.form.save')}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

/* ---------- Report a problem (MANUAL exception, E1) ---------- */

export function CreateExceptionDialog({
  open,
  onClose,
  workspaceId,
  defaults,
  categories,
}: {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  defaults: {
    title?: string;
    category?: string;
    severity?: string;
    orderId?: string;
    shipmentId?: string;
    linkedFromExceptionId?: string;
  };
  categories?: readonly string[];
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(defaults.title ?? '');
  const [category, setCategory] = useState(defaults.category ?? '');
  const [severity, setSeverity] = useState(defaults.severity ?? 'S3');
  const [note, setNote] = useState('');
  // FR-023: a manual issue is always about something. Opened from the Action Center there is no
  // order yet, so the person names it by its number (found through the orders search).
  const needsOrder = !defaults.orderId && !defaults.shipmentId;
  const [orderNumber, setOrderNumber] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [created, setCreated] = useState<number | null>(null);
  const idempotency = useIdempotencyKey();
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ data: ExceptionDetail }>('POST', `/workspaces/${workspaceId}/exceptions`, {
        body,
        idempotencyKey: idempotency.keyFor(body),
      }),
    onSuccess: (res) => {
      idempotency.reset();
      setCreated(res.data.exceptionNumber);
      void queryClient.invalidateQueries({ queryKey: ['exceptions', workspaceId] });
      void queryClient.invalidateQueries({ queryKey: ['order-timeline', workspaceId] });
    },
  });
  const allowed = categories ?? [
    'LOGISTICS',
    'DATA',
    'COMMERCIAL',
    'RETURNS',
    'COD',
    'INTEGRATION',
  ];
  const findOrder = async (number: number): Promise<string | undefined> => {
    const res = await api<{ data: { id: string; orderNumber: number }[] }>(
      'GET',
      `/workspaces/${workspaceId}/orders?q=${number}&limit=5`,
    );
    return res.data.find((order) => order.orderNumber === number)?.id;
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const e: Record<string, string> = {};
    if (!title.trim()) e.title = t('exc.form.required');
    if (!category) e.category = t('exc.form.required');
    const number = /^#?([0-9]{1,9})$/.exec(orderNumber.trim());
    if (needsOrder && !number) {
      e.orderNumber = orderNumber.trim() ? t('exc.form.orderNumberFormat') : t('exc.form.required');
    }
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    let orderId = defaults.orderId;
    if (needsOrder && number) {
      setLookingUp(true);
      try {
        orderId = await findOrder(Number(number[1]));
      } catch {
        setErrors({ orderNumber: t('exc.form.orderLookupFailed') });
        return;
      } finally {
        setLookingUp(false);
      }
      if (!orderId) {
        setErrors({ orderNumber: t('exc.form.orderNotFound', { number: number[1] ?? '' }) });
        return;
      }
    }
    create.mutate({
      title: title.trim(),
      category,
      severity,
      ...(orderId ? { orderId } : {}),
      ...(defaults.shipmentId ? { shipmentId: defaults.shipmentId } : {}),
      ...(defaults.linkedFromExceptionId
        ? { linkedFromExceptionId: defaults.linkedFromExceptionId }
        : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !create.isPending) onClose();
      }}
      title={t('exc.form.dialogTitle.create')}
    >
      {created !== null ? (
        <div className="flex flex-col gap-3">
          <Notice tone="success" live="polite">
            {t('exc.form.created', { number: created })}
          </Notice>
          <div className="flex justify-end">
            <Button onClick={onClose}>{t('exc.bulk.close')}</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-3">
          {create.isError ? (
            <ErrorSummary
              messages={[commandErrorMessage(create.error)]}
              requestId={create.error instanceof ApiError ? create.error.requestId : undefined}
            />
          ) : null}
          <TextField
            label={t('exc.form.title')}
            error={errors.title}
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          {needsOrder ? (
            <TextField
              label={t('exc.form.orderNumber')}
              help={t('exc.form.orderNumberHelp')}
              error={errors.orderNumber}
              inputMode="numeric"
              autoComplete="off"
              maxLength={10}
              value={orderNumber}
              onChange={(e) => setOrderNumber(e.target.value)}
            />
          ) : null}
          <SelectField
            label={t('exc.form.category')}
            error={errors.category}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            options={[
              { value: '', label: t('exc.form.chooseCategory') },
              ...allowed.map((c) => ({ value: c, label: categoryLabel(c) })),
            ]}
          />
          <SelectField
            label={t('exc.filter.severity')}
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
            options={EXCEPTION_SEVERITIES.map((s) => ({ value: s, label: severityLabel(s) }))}
          />
          <TextAreaField
            label={t('exc.form.note')}
            help={t('exc.form.noteHelp')}
            maxLength={4000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" disabled={create.isPending || lookingUp} onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              pending={create.isPending || lookingUp}
              pendingLabel={t('common.saving')}
            >
              {t('exc.form.create')}
            </Button>
          </div>
        </form>
      )}
    </FormDialog>
  );
}
