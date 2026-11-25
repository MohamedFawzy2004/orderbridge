import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Download } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useBlocker, useSearchParams } from 'react-router';
import {
  IMPORT_DELIMITERS,
  IMPORT_ENCODINGS,
  IMPORT_LIMITS,
  ORDER_IMPORT_FIELDS,
  ORDER_IMPORT_TEMPLATE_HEADERS,
  REQUIRED_ORDER_IMPORT_FIELDS,
  sameMappingConfig,
  type ImportBatch,
  type ImportDateFormat,
  type ImportDelimiter,
  type ImportEncoding,
  type ImportMapping,
  type ImportRow,
  type ImportRowOutcome,
  type MappingProfile,
  type MappingProfileConfig,
} from '@orderbridge/contracts';
import { ApiError, api, apiUpload } from '../../api/client';
import { useIdempotencyKey } from '../../api/idempotency';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ErrorState } from '../../components/states';
import {
  Button,
  ErrorSummary,
  Notice,
  PageHeader,
  Panel,
  SelectField,
  SkeletonRows,
  StatusBadge,
  TextField,
} from '../../components/ui';
import { t, zoneLabel, type MessageKey } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import { useImportBatch, useMappingProfiles } from './api';

type Step = 'upload' | 'mapping' | 'preview' | 'confirm' | 'result';
const STEPS: Step[] = ['upload', 'mapping', 'preview', 'confirm', 'result'];
const DELIMITER_KEY: Record<ImportDelimiter, MessageKey> = {
  ',': 'import.delimiter.comma',
  ';': 'import.delimiter.semicolon',
  '\t': 'import.delimiter.tab',
};
const OUTCOME_MEANING: Record<
  ImportRowOutcome,
  'critical' | 'attention' | 'progress' | 'done' | 'inactive'
> = {
  VALID: 'progress',
  INVALID: 'critical',
  DUPLICATE_IN_FILE: 'attention',
  ALREADY_EXISTS: 'attention',
  IMPORTED: 'done',
  SKIPPED: 'inactive',
};

function problemMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return '';
  if (error.status === 413) return t('import.tooLarge');
  if (error.code === 'VERSION_CONFLICT') return t('import.stale');
  if (error.code === 'DUPLICATE') return t('import.alreadyImported');
  return error.fieldErrors[0]?.message ?? error.detail;
}

export function ImportWizardPage() {
  useTitle(t('import.title'));
  const { id: workspaceId } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const batchId = params.get('batch');
  const batch = useImportBatch(workspaceId, batchId);
  const [localStep, setLocalStep] = useState<'mapping' | 'preview' | 'confirm' | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const data = batch.data?.data;
  const step: Step = !batchId
    ? 'upload'
    : !data
      ? 'upload'
      : data.status === 'COMMITTED' || data.status === 'DISCARDED'
        ? 'result'
        : data.status === 'UPLOADED'
          ? 'mapping'
          : (localStep ?? 'preview');

  // Each step change moves focus to its heading so screen-reader and keyboard users know where they are.
  const previous = useRef(step);
  useEffect(() => {
    if (previous.current !== step) headingRef.current?.focus();
    previous.current = step;
  }, [step]);

  const startOver = () => {
    setLocalStep(null);
    setParams(new URLSearchParams());
  };

  // SCR-09: leaving steps 2–4 asks first. Nothing is imported until the commit step, but choices
  // not yet checked are lost. In-app navigation uses a confirmation dialog; closing the tab or
  // reloading gets the browser's own prompt.
  const unfinished = step === 'mapping' || step === 'preview' || step === 'confirm';
  // The control that started the navigation gets focus back if the user stays.
  const leaveFrom = useRef<HTMLElement | null>(null);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    const block = unfinished && currentLocation.pathname !== nextLocation.pathname;
    if (block && document.activeElement instanceof HTMLElement) {
      leaveFrom.current = document.activeElement;
    }
    return block;
  });
  useEffect(() => {
    if (!unfinished) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unfinished]);

  return (
    <>
      <PageHeader title={t('import.title')} description={t('import.intro')} />
      <nav aria-label={t('import.steps')} className="mb-4">
        <ol className="flex flex-wrap gap-x-4 gap-y-2 text-label">
          {STEPS.map((s, i) => {
            const index = STEPS.indexOf(step);
            const state = i < index ? 'done' : i === index ? 'current' : 'todo';
            return (
              <li
                key={s}
                aria-current={state === 'current' ? 'step' : undefined}
                className={`flex items-center gap-1 ${state === 'current' ? 'font-semibold text-text' : 'text-text-muted'}`}
              >
                <span
                  aria-hidden="true"
                  className={`inline-flex size-6 items-center justify-center rounded-full border ${state === 'current' ? 'border-action text-action-text' : 'border-border-control'}`}
                >
                  {state === 'done' ? <Check className="size-3.5" /> : i + 1}
                </span>
                {t(`import.step.${s}` as MessageKey)}
                {state === 'done' ? (
                  <span className="sr-only"> ({t('import.stepDone')})</span>
                ) : null}
              </li>
            );
          })}
        </ol>
      </nav>
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="mb-3 text-section-title font-semibold focus:outline-none"
      >
        {t(`import.step.${step}` as MessageKey)}
      </h2>

      {batchId && batch.isPending ? (
        <SkeletonRows rows={5} />
      ) : batchId && batch.isError ? (
        <ErrorState error={batch.error} onRetry={() => void batch.refetch()} />
      ) : step === 'upload' ? (
        <UploadStep
          workspaceId={workspaceId}
          onUploaded={(b) => {
            setLocalStep(null);
            setParams(new URLSearchParams({ batch: b.id }));
          }}
        />
      ) : data && step === 'mapping' ? (
        <MappingStep
          workspaceId={workspaceId}
          batch={data}
          onPreviewed={() => setLocalStep('preview')}
        />
      ) : data && step === 'preview' ? (
        <PreviewStep
          workspaceId={workspaceId}
          batch={data}
          onBack={() => setLocalStep('mapping')}
          onContinue={() => setLocalStep('confirm')}
        />
      ) : data && step === 'confirm' ? (
        <ConfirmStep
          workspaceId={workspaceId}
          batch={data}
          onBack={() => setLocalStep('preview')}
          onStale={() => setLocalStep('preview')}
        />
      ) : data ? (
        <ResultStep workspaceId={workspaceId} batch={data} onStartOver={startOver} />
      ) : null}
      {/* Always mounted, so a change of text is announced (SCR-09: counts announced). */}
      <p role="status" className="sr-only">
        {data && (step === 'preview' || step === 'result') && data.counts.rows > 0
          ? t(step === 'result' ? 'import.announce.result' : 'import.announce.preview', {
              rows: data.counts.rows,
              valid: data.counts.valid,
              invalid: data.counts.invalid,
              duplicates: data.counts.duplicates,
              imported: data.counts.imported,
            })
          : ''}
      </p>
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onOpenChange={(open) => {
          if (!open && blocker.state === 'blocked') blocker.reset();
        }}
        title={t('import.leave.title')}
        confirmLabel={t('import.leave.confirm')}
        tone="primary"
        returnFocusTo={() => leaveFrom.current}
        onConfirm={() => blocker.proceed?.()}
      >
        <p>{t('import.leave.body')}</p>
      </ConfirmDialog>
    </>
  );
}

/* ---------- 1. Upload ---------- */

function UploadStep({
  workspaceId,
  onUploaded,
}: {
  workspaceId: string;
  onUploaded: (b: ImportBatch) => void;
}) {
  const inputId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const idempotency = useIdempotencyKey();
  const upload = useMutation({
    mutationFn: (f: File) =>
      apiUpload<{ data: ImportBatch }>(
        `/workspaces/${workspaceId}/imports?fileName=${encodeURIComponent(f.name.slice(0, 255))}`,
        f,
        {
          idempotencyKey: idempotency.keyFor({
            name: f.name,
            size: f.size,
            lastModified: f.lastModified,
          }),
        },
      ),
    onSuccess: (res) => {
      idempotency.reset();
      onUploaded(res.data);
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (!file) return setError(t('import.chooseFile'));
    // A convenience only: the server enforces the same limit before reading the body.
    if (file.size > IMPORT_LIMITS.maxBytes) return setError(t('import.tooLarge'));
    upload.mutate(file);
  };

  const message = error || (upload.isError ? problemMessage(upload.error) : '');
  return (
    <Panel>
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        {message ? (
          <ErrorSummary
            messages={[message]}
            requestId={upload.error instanceof ApiError ? upload.error.requestId : undefined}
          />
        ) : null}
        <div className="flex flex-col gap-1">
          <label htmlFor={inputId} className="text-label font-medium">
            {t('import.file')}
          </label>
          <input
            id={inputId}
            type="file"
            accept=".csv,text/csv"
            aria-describedby={`${inputId}-help`}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="min-h-11 rounded-control border border-border-control bg-surface p-2 text-base file:me-3 file:rounded-control file:border-0 file:bg-surface-subtle file:px-3 file:py-1"
          />
          <p id={`${inputId}-help`} className="text-helper text-text-muted">
            {t('import.fileHelp')}
          </p>
        </div>
        <p className="break-words text-helper text-text-muted">
          {t('import.templateHeaders', {
            headers: Object.values(ORDER_IMPORT_TEMPLATE_HEADERS).join(', '),
          })}
        </p>
        <div>
          <Button type="submit" pending={upload.isPending} pendingLabel={t('import.uploading')}>
            {t('import.upload')}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

/* ---------- 2. Encoding and mapping ---------- */

function MappingStep({
  workspaceId,
  batch,
  onPreviewed,
}: {
  workspaceId: string;
  batch: ImportBatch;
  onPreviewed: () => void;
}) {
  const { timezone } = useWorkspace();
  const queryClient = useQueryClient();
  const [encoding, setEncoding] = useState<ImportEncoding>(
    batch.encoding ?? batch.detectedEncoding,
  );
  const [delimiter, setDelimiter] = useState<ImportDelimiter>(
    batch.options?.delimiter ?? batch.detectedDelimiter,
  );
  const [dateFormat, setDateFormat] = useState<ImportDateFormat>(
    batch.options?.dateFormat ?? 'ISO',
  );
  const [mapping, setMapping] = useState<ImportMapping>(
    batch.options?.mapping ?? batch.suggestedMapping,
  );
  const [missing, setMissing] = useState<string[]>([]);
  const profiles = useMappingProfiles(workspaceId);
  // null = not chosen in this visit yet: show the saved mapping the last preview used, if any.
  const [choice, setChoice] = useState<string | null>(null);
  const [absentFields, setAbsentFields] = useState<string[]>([]);
  const list = profiles.data?.data ?? [];
  const selected = list.find((p) => p.id === (choice ?? batch.mappingProfile?.id ?? '')) ?? null;
  const current: MappingProfileConfig = { delimiter, dateFormat, mapping };
  // The batch records a saved mapping only when the settings are exactly that version (DR-034).
  const linked = selected && sameMappingConfig(selected.config, current) ? selected : null;

  const applyProfile = (id: string) => {
    setChoice(id);
    setAbsentFields([]);
    const profile = list.find((p) => p.id === id);
    if (!profile) return;
    const next: ImportMapping = {};
    const absent: string[] = [];
    for (const field of ORDER_IMPORT_FIELDS) {
      const header = profile.config.mapping[field];
      if (!header) continue;
      if (batch.headers.includes(header)) next[field] = header;
      else absent.push(t(`import.field.${field}` as MessageKey));
    }
    setDelimiter(profile.config.delimiter);
    setDateFormat(profile.config.dateFormat);
    setMapping(next);
    setAbsentFields(absent);
  };

  const preview = useMutation({
    mutationFn: () =>
      api<{ data: ImportBatch }>('POST', `/workspaces/${workspaceId}/imports/${batch.id}/preview`, {
        body: {
          encoding,
          delimiter,
          dateFormat,
          mapping,
          ...(linked ? { mappingProfileId: linked.id } : {}),
          expectedVersion: batch.version,
        },
      }),
    onSuccess: (res) => {
      queryClient.setQueryData(['import', workspaceId, batch.id], res);
      void queryClient.invalidateQueries({ queryKey: ['import-rows', workspaceId, batch.id] });
      if (res.data.fileErrors.length === 0) onPreviewed();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
        void queryClient.invalidateQueries({ queryKey: ['import', workspaceId, batch.id] });
      }
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const absent = REQUIRED_ORDER_IMPORT_FIELDS.filter((f) => !mapping[f]).map((f) =>
      t('import.requiredSuffix', { label: t(`import.field.${f}` as MessageKey) }),
    );
    setMissing(absent);
    if (absent.length === 0) preview.mutate();
  };

  const headerOptions = [
    { value: '', label: t('import.notMapped') },
    ...batch.headers.map((h) => ({ value: h, label: h })),
  ];
  const messages = [...missing, ...(preview.isError ? [problemMessage(preview.error)] : [])];

  return (
    <div className="flex flex-col gap-4">
      <SavedMappings
        workspaceId={workspaceId}
        profiles={profiles}
        selected={selected}
        linked={linked}
        absentFields={absentFields}
        current={current}
        onChoose={applyProfile}
        onSaved={(profile) => setChoice(profile.id)}
      />
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        {messages.length > 0 ? (
          <ErrorSummary
            messages={messages}
            requestId={preview.error instanceof ApiError ? preview.error.requestId : undefined}
          />
        ) : null}
        {batch.alreadyCommittedBatchId ? (
          <Notice tone="warning">{t('import.alreadyImported')}</Notice>
        ) : null}
        {batch.fileErrors.length > 0 ? (
          <Notice tone="danger" live="assertive">
            <p className="font-semibold">{t('import.fileErrors')}</p>
            <ul className="list-disc ps-5">
              {batch.fileErrors.map((e) => (
                <li key={e.code + e.message}>{e.message}</li>
              ))}
            </ul>
          </Notice>
        ) : null}

        <Panel>
          <p className="mb-3 text-text-muted">
            {t('import.detected', {
              encoding: t(`import.encoding.${batch.detectedEncoding}` as MessageKey),
              delimiter: t(DELIMITER_KEY[batch.detectedDelimiter]),
            })}
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <SelectField
              label={t('import.encoding')}
              value={encoding}
              onChange={(e) => setEncoding(e.target.value as ImportEncoding)}
              options={IMPORT_ENCODINGS.map((v) => ({
                value: v,
                label: t(`import.encoding.${v}` as MessageKey),
              }))}
            />
            <SelectField
              label={t('import.delimiter')}
              value={delimiter}
              onChange={(e) => setDelimiter(e.target.value as ImportDelimiter)}
              options={IMPORT_DELIMITERS.map((v) => ({ value: v, label: t(DELIMITER_KEY[v]) }))}
            />
            <SelectField
              label={t('import.dateFormat')}
              help={t('import.dateZone', { timezone: zoneLabel(timezone) })}
              value={dateFormat}
              onChange={(e) => setDateFormat(e.target.value as ImportDateFormat)}
              options={(['ISO', 'DMY'] as const).map((v) => ({
                value: v,
                label: t(`import.dateFormat.${v}`),
              }))}
            />
          </div>
        </Panel>

        {batch.headers.length > 0 ? (
          <Panel title={t('import.sample')} titleId={`sample-${batch.id}`}>
            <div
              role="region"
              aria-label={t('import.sampleLabel')}
              tabIndex={0}
              className="-mx-5 overflow-x-auto px-5"
            >
              <table className="w-max min-w-full text-label">
                <thead>
                  <tr className="border-b border-border-divider">
                    {batch.headers.map((h, i) => (
                      <th
                        key={`${h}-${i}`}
                        scope="col"
                        className="py-2 pe-4 text-start font-medium"
                      >
                        <bdi>{h}</bdi>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {batch.sampleRows.map((row, r) => (
                    <tr key={r} className="border-b border-border-divider last:border-0">
                      {row.map((cell, c) => (
                        <td key={c} className="max-w-[16rem] truncate py-1.5 pe-4">
                          <bdi>{cell}</bdi>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        ) : null}

        <Panel title={t('import.mapping')} titleId={`mapping-${batch.id}`}>
          <p className="mb-3 text-text-muted">{t('import.mappingHelp')}</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {ORDER_IMPORT_FIELDS.map((field) => {
              const label = t(`import.field.${field}` as MessageKey);
              const required = REQUIRED_ORDER_IMPORT_FIELDS.includes(field);
              return (
                <SelectField
                  key={field}
                  label={required ? t('import.requiredSuffix', { label }) : label}
                  value={mapping[field] ?? ''}
                  onChange={(e) =>
                    setMapping((m) => {
                      const next = { ...m };
                      if (e.target.value) next[field] = e.target.value;
                      else delete next[field];
                      return next;
                    })
                  }
                  options={headerOptions}
                />
              );
            })}
          </div>
        </Panel>

        <div className="flex flex-wrap gap-2">
          <Button type="submit" pending={preview.isPending} pendingLabel={t('import.previewing')}>
            {t('import.preview')}
          </Button>
          <DiscardButton workspaceId={workspaceId} batch={batch} />
        </div>
      </form>
    </div>
  );
}

/** Choose a saved mapping or save the current one (DR-034). A separate form from the preview. */
/**
 * Keeps the saved-mapping row at least one field tall (label and control), whether it shows the
 * loading placeholder, the "none yet" line or the select, so the form below does not move when the
 * list arrives (F-M8-6). An invisible copy of the field's shape sets the height.
 */
function OneFieldTall({ children }: { children: ReactNode }) {
  return (
    <div className="grid">
      <div aria-hidden="true" className="invisible col-start-1 row-start-1 flex flex-col gap-1">
        <span className="text-label font-medium">&nbsp;</span>
        <span className="min-h-11" />
      </div>
      <div className="col-start-1 row-start-1 min-w-0">{children}</div>
    </div>
  );
}

function SavedMappings({
  workspaceId,
  profiles,
  selected,
  linked,
  absentFields,
  current,
  onChoose,
  onSaved,
}: {
  workspaceId: string;
  profiles: ReturnType<typeof useMappingProfiles>;
  selected: MappingProfile | null;
  linked: MappingProfile | null;
  absentFields: string[];
  current: MappingProfileConfig;
  onChoose: (id: string) => void;
  onSaved: (profile: MappingProfile) => void;
}) {
  const queryClient = useQueryClient();
  const idempotency = useIdempotencyKey();
  const nameId = useId();
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState('');
  const [savedMessage, setSavedMessage] = useState('');
  const list = profiles.data?.data ?? [];

  const save = useMutation({
    mutationFn: (body: { kind: 'ORDERS'; name: string; config: MappingProfileConfig }) =>
      api<{ data: MappingProfile }>('POST', `/workspaces/${workspaceId}/mapping-profiles`, {
        body,
        idempotencyKey: idempotency.keyFor(body),
      }),
    onSuccess: (res) => {
      idempotency.reset();
      queryClient.setQueryData<{ data: MappingProfile[] }>(
        ['mapping-profiles', workspaceId],
        (old) => ({
          data: [...(old?.data ?? []).filter((p) => p.name !== res.data.name), res.data].sort(
            (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
          ),
        }),
      );
      setSavedMessage(
        t('import.saved.saved', { name: res.data.name, version: String(res.data.version) }),
      );
      onSaved(res.data);
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSavedMessage('');
    const trimmed = name.trim();
    if (!trimmed) return setNameError(t('import.saved.nameRequired'));
    setNameError('');
    save.mutate({ kind: 'ORDERS', name: trimmed, config: current });
  };

  const status = linked
    ? t('import.saved.using', { name: linked.name, version: String(linked.version) })
    : selected
      ? t('import.saved.changed', { name: selected.name })
      : undefined;

  return (
    <Panel title={t('import.saved.title')} titleId={`saved-${nameId}`}>
      <p className="mb-3 text-text-muted">{t('import.saved.help')}</p>
      <div className="flex flex-col gap-3">
        <OneFieldTall>
          {profiles.isError ? (
            <Notice tone="warning">{t('import.saved.loadError')}</Notice>
          ) : profiles.isPending ? (
            // In the select's place while the list loads. Not a form control: there is nothing
            // to choose until the list is here.
            <div
              role="status"
              aria-label={t('import.saved.loading')}
              className="flex flex-col gap-1"
            >
              <span aria-hidden="true" className="text-label font-medium text-text">
                {t('import.saved.select')}
              </span>
              <div aria-hidden="true" className="skeleton min-h-11 w-full rounded-control" />
            </div>
          ) : list.length === 0 ? (
            <p className="text-helper text-text-muted">{t('import.saved.empty')}</p>
          ) : (
            <SelectField
              label={t('import.saved.select')}
              help={status}
              value={selected?.id ?? ''}
              onChange={(e) => onChoose(e.target.value)}
              options={[
                { value: '', label: t('import.saved.none') },
                ...list.map((p) => ({
                  value: p.id,
                  label: t('import.saved.option', { name: p.name, version: String(p.version) }),
                })),
              ]}
            />
          )}
        </OneFieldTall>
        {absentFields.length > 0 ? (
          <Notice tone="warning" live="polite">
            {t('import.saved.missingColumns', { fields: absentFields.join(', ') })}
          </Notice>
        ) : null}
        <form onSubmit={submit} noValidate className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="sm:max-w-sm sm:flex-1">
            <TextField
              id={nameId}
              label={t('import.saved.name')}
              help={t('import.saved.nameHelp')}
              error={nameError || (save.isError ? problemMessage(save.error) : undefined)}
              value={name}
              maxLength={80}
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div>
            <Button
              type="submit"
              variant="secondary"
              pending={save.isPending}
              pendingLabel={t('import.saved.saving')}
            >
              {t('import.saved.save')}
            </Button>
          </div>
        </form>
        <p role="status" className="text-helper text-text">
          {savedMessage}
        </p>
      </div>
    </Panel>
  );
}

/* ---------- 3. Preview ---------- */

function Counts({ batch }: { batch: ImportBatch }) {
  const items: [MessageKey, number][] = [
    ['import.count.rows', batch.counts.rows],
    ['import.count.valid', batch.counts.valid],
    ['import.count.invalid', batch.counts.invalid],
    ['import.count.duplicates', batch.counts.duplicates],
  ];
  if (batch.status === 'COMMITTED') items.push(['import.count.imported', batch.counts.imported]);
  return (
    <dl aria-label={t('import.counts')} className="grid grid-cols-2 gap-3 sm:grid-cols-5">
      {items.map(([key, value]) => (
        <div key={key} className="rounded-panel border border-border-divider p-3">
          <dt className="text-label text-text-muted">{t(key)}</dt>
          <dd className="text-page-title font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function RowsTable({ workspaceId, batch }: { workspaceId: string; batch: ImportBatch }) {
  const [filter, setFilter] = useState<'PROBLEMS' | 'ALL' | 'VALID'>('PROBLEMS');
  const rows = useInfiniteQuery({
    queryKey: ['import-rows', workspaceId, batch.id, batch.previewRevision, batch.status, filter],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      api<{ data: ImportRow[]; page: { nextAfter: number | null; hasMore: boolean } }>(
        'GET',
        `/workspaces/${workspaceId}/imports/${batch.id}/rows?filter=${filter}&limit=50&after=${pageParam}`,
        { signal },
      ),
    getNextPageParam: (last) =>
      last.page.hasMore ? (last.page.nextAfter ?? undefined) : undefined,
  });
  const list = rows.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <div className="flex flex-col gap-3">
      <div className="max-w-xs">
        <SelectField
          label={t('import.rowsFilter')}
          value={filter}
          onChange={(e) => setFilter(e.target.value as typeof filter)}
          options={(['PROBLEMS', 'ALL', 'VALID'] as const).map((f) => ({
            value: f,
            label: t(`import.rowsFilter.${f}`),
          }))}
        />
      </div>
      {rows.isPending ? (
        <SkeletonRows rows={4} />
      ) : rows.isError ? (
        <ErrorState error={rows.error} onRetry={() => void rows.refetch()} />
      ) : list.length === 0 ? (
        <p className="text-text-muted">{t('import.noRows')}</p>
      ) : (
        <div
          role="region"
          aria-label={t('import.rowsLabel')}
          tabIndex={0}
          className="-mx-5 overflow-x-auto px-5"
        >
          <table className="w-full min-w-[36rem]">
            <thead className="text-label text-text-muted">
              <tr className="border-b border-border-divider">
                <th scope="col" className="py-2 pe-3 text-end font-medium">
                  {t('import.col.row')}
                </th>
                <th scope="col" className="py-2 pe-3 text-start font-medium">
                  {t('import.col.outcome')}
                </th>
                <th scope="col" className="py-2 pe-3 text-start font-medium">
                  {t('import.col.orderId')}
                </th>
                <th scope="col" className="py-2 text-start font-medium">
                  {t('import.col.problems')}
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((row) => (
                <tr
                  key={row.rowNo}
                  className="border-b border-border-divider align-top last:border-0"
                >
                  <th scope="row" className="py-2 pe-3 text-end font-normal tabular-nums">
                    {row.rowNo}
                  </th>
                  <td className="py-2 pe-3">
                    <StatusBadge
                      meaning={OUTCOME_MEANING[row.outcome]}
                      label={t(`import.outcome.${row.outcome}`)}
                    />
                  </td>
                  <td className="py-2 pe-3 font-mono text-[0.8125rem]">
                    <bdi>{row.externalId ?? '—'}</bdi>
                  </td>
                  <td className="py-2">
                    {row.errors.length + row.warnings.length === 0 ? (
                      '—'
                    ) : (
                      <ul className="flex flex-col gap-0.5">
                        {row.errors.map((e, i) => (
                          <li key={`e${i}`} className="text-danger">
                            {e.message}
                          </li>
                        ))}
                        {row.warnings.map((w, i) => (
                          <li key={`w${i}`} className="text-text-muted">
                            {w.message}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.hasNextPage ? (
        <div>
          <Button
            variant="secondary"
            pending={rows.isFetchingNextPage}
            pendingLabel={t('app.loading')}
            onClick={() => void rows.fetchNextPage()}
          >
            {t('common.loadMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function PreviewStep({
  workspaceId,
  batch,
  onBack,
  onContinue,
}: {
  workspaceId: string;
  batch: ImportBatch;
  onBack: () => void;
  onContinue: () => void;
}) {
  const blocked = batch.fileErrors.length > 0;
  return (
    <div className="flex flex-col gap-4">
      <Counts batch={batch} />
      {batch.ignoredColumns.length > 0 ? (
        <Notice tone="info">
          {t('import.ignored', { columns: batch.ignoredColumns.join(', ') })}
        </Notice>
      ) : null}
      {batch.alreadyCommittedBatchId ? (
        <Notice tone="warning">{t('import.alreadyImported')}</Notice>
      ) : null}
      <Panel>
        <RowsTable workspaceId={workspaceId} batch={batch} />
      </Panel>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={onBack}>
          {t('import.back')}
        </Button>
        <Button onClick={onContinue} disabled={blocked}>
          {t('import.continue')}
        </Button>
      </div>
    </div>
  );
}

/* ---------- 4. Confirm ---------- */

function ConfirmStep({
  workspaceId,
  batch,
  onBack,
  onStale,
}: {
  workspaceId: string;
  batch: ImportBatch;
  onBack: () => void;
  onStale: () => void;
}) {
  const queryClient = useQueryClient();
  const groupId = useId();
  const problems = batch.counts.invalid + batch.counts.duplicates;
  const [mode, setMode] = useState<'VALID_ROWS_ONLY' | 'ALL_OR_NOTHING'>('VALID_ROWS_ONLY');
  const idempotency = useIdempotencyKey();
  const commit = useMutation({
    mutationFn: (body: { mode: typeof mode; previewRevision: number; expectedVersion: number }) =>
      api<{ data: ImportBatch }>('POST', `/workspaces/${workspaceId}/imports/${batch.id}/commit`, {
        body,
        // Same body, same key: a retry after a dropped connection replays the first result (never doubles).
        idempotencyKey: idempotency.keyFor({ batch: batch.id, ...body }),
      }),
    onSuccess: (res) => {
      idempotency.reset();
      queryClient.setQueryData(['import', workspaceId, batch.id], res);
      void queryClient.invalidateQueries({ queryKey: ['orders', workspaceId] });
    },
    onError: (error) => {
      if (
        error instanceof ApiError &&
        (error.code === 'VERSION_CONFLICT' || error.code === 'ILLEGAL_TRANSITION')
      ) {
        void queryClient.invalidateQueries({ queryKey: ['import', workspaceId, batch.id] });
        if (error.code === 'VERSION_CONFLICT') onStale();
      }
    },
  });

  const willImport =
    mode === 'VALID_ROWS_ONLY' ? batch.counts.valid : problems > 0 ? 0 : batch.counts.valid;
  const blocked = willImport === 0;
  const networkLost = commit.error instanceof ApiError && commit.error.isNetwork;

  return (
    <div className="flex flex-col gap-4">
      {commit.isError ? (
        <ErrorSummary
          messages={[
            networkLost
              ? `${commit.error.message} ${t('import.retryNote')}`
              : problemMessage(commit.error),
          ]}
          requestId={commit.error instanceof ApiError ? commit.error.requestId : undefined}
        />
      ) : null}
      <Counts batch={batch} />
      <Panel>
        <fieldset aria-describedby={`${groupId}-blocked`}>
          <legend className="mb-2 font-semibold">{t('import.mode')}</legend>
          {(['VALID_ROWS_ONLY', 'ALL_OR_NOTHING'] as const).map((m) => (
            <label key={m} className="mb-2 flex items-start gap-2">
              <input
                type="radio"
                name={`${groupId}-mode`}
                value={m}
                checked={mode === m}
                onChange={() => setMode(m)}
                className="mt-1 size-4"
                disabled={commit.isPending}
              />
              <span>
                <span className="block">
                  {t(`import.mode.${m}`, { valid: batch.counts.valid, skipped: problems })}
                </span>
                <span className="block text-helper text-text-muted">
                  {t(`import.mode.${m}.help`)}
                </span>
              </span>
            </label>
          ))}
          <p id={`${groupId}-blocked`} className="text-helper text-text-muted">
            {mode === 'ALL_OR_NOTHING' && problems > 0
              ? t('import.mode.blocked')
              : batch.counts.valid === 0
                ? t('import.nothingToImport')
                : t('import.retryNote')}
          </p>
        </fieldset>
      </Panel>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={onBack} disabled={commit.isPending}>
          {t('import.back')}
        </Button>
        <Button
          disabled={blocked}
          pending={commit.isPending}
          pendingLabel={t('import.confirming')}
          onClick={() =>
            commit.mutate({
              mode,
              previewRevision: batch.previewRevision,
              expectedVersion: batch.version,
            })
          }
        >
          {t('import.confirm', { count: willImport })}
        </Button>
        <DiscardButton workspaceId={workspaceId} batch={batch} disabled={commit.isPending} />
      </div>
    </div>
  );
}

/** Discarding imports nothing; the batch moves to DISCARDED and the result step says so. */
function DiscardButton({
  workspaceId,
  batch,
  disabled,
}: {
  workspaceId: string;
  batch: ImportBatch;
  disabled?: boolean;
}) {
  const queryClient = useQueryClient();
  const discard = useMutation({
    mutationFn: () =>
      api<{ data: ImportBatch }>('POST', `/workspaces/${workspaceId}/imports/${batch.id}/discard`, {
        body: { expectedVersion: batch.version },
      }),
    onSuccess: (res) => queryClient.setQueryData(['import', workspaceId, batch.id], res),
    onError: () =>
      void queryClient.invalidateQueries({ queryKey: ['import', workspaceId, batch.id] }),
  });
  return (
    <Button
      variant="ghost"
      disabled={disabled}
      pending={discard.isPending}
      pendingLabel={t('common.saving')}
      onClick={() => discard.mutate()}
    >
      {t('import.discard')}
    </Button>
  );
}

/* ---------- 5. Result ---------- */

function ResultStep({
  workspaceId,
  batch,
  onStartOver,
}: {
  workspaceId: string;
  batch: ImportBatch;
  onStartOver: () => void;
}) {
  const skipped = batch.counts.rows - batch.counts.imported;
  return (
    <div className="flex flex-col gap-4">
      {batch.status === 'DISCARDED' ? (
        <Notice tone="info" live="polite">
          {t('import.discarded')}
        </Notice>
      ) : (
        <>
          <Notice tone="success" live="polite">
            {t('import.done', { count: batch.counts.imported })}
            {skipped > 0 ? ` ${t('import.doneSkipped', { count: skipped })}` : ''}
          </Notice>
          <Counts batch={batch} />
          {skipped > 0 ? (
            <a
              href={`/api/v1/workspaces/${workspaceId}/imports/${batch.id}/error-report`}
              download
              className="inline-flex min-h-11 w-fit items-center gap-2 font-medium text-action-text underline underline-offset-2"
            >
              <Download aria-hidden="true" className="size-4" />
              {t('import.errorReport')}
            </a>
          ) : null}
          {skipped > 0 ? (
            <Panel>
              <RowsTable workspaceId={workspaceId} batch={batch} />
            </Panel>
          ) : null}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {batch.status === 'COMMITTED' && batch.counts.imported > 0 ? (
          <Link
            to="../?source=CSV"
            relative="path"
            className="inline-flex min-h-11 items-center rounded-control bg-action px-4 font-medium text-white hover:bg-action-strong"
          >
            {t('import.viewOrders')}
          </Link>
        ) : null}
        <Button variant="secondary" size="lg" onClick={onStartOver}>
          {t('import.another')}
        </Button>
      </div>
    </div>
  );
}
