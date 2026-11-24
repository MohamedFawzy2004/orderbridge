import '../../i18n/operations';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import {
  REQUIRED_SHIPMENT_EVENT_IMPORT_FIELDS,
  SHIPMENT_EVENT_IMPORT_FIELDS,
  type ShipmentEventImportBatch,
  type ShipmentEventImportMapping,
  type ShipmentEventImportRow,
} from '@orderbridge/contracts';
import { ApiError, api, apiUpload } from '../../api/client';
import { useIdempotencyKey } from '../../api/idempotency';
import { Button, ErrorSummary, Notice, PageHeader, Panel, SelectField } from '../../components/ui';
import { t, zoneLabel, type MessageKey } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import { useCarrierAccounts } from './api';

type Step = 'upload' | 'columns' | 'preview' | 'result';
const STEPS: Step[] = ['upload', 'columns', 'preview', 'result'];
const STEP_NAME: Record<Step, MessageKey> = {
  upload: 'simp.step.upload',
  columns: 'simp.step.columns',
  preview: 'simp.step.preview',
  result: 'simp.step.result',
};

const errorText = (error: unknown) =>
  error instanceof ApiError ? (error.fieldErrors[0]?.message ?? error.detail) : '';

/**
 * SCR-09, carrier-status kind (FR-019): upload → columns → preview and import → result. The file is
 * parsed on the server only; the browser never reads or evaluates it.
 */
export function StatusImportPage() {
  const { id: workspaceId, timezone } = useWorkspace();
  useTitle(t('simp.title'));
  const [step, setStep] = useState<Step>('upload');
  const [batch, setBatch] = useState<ShipmentEventImportBatch | null>(null);
  const stepRef = useRef<HTMLHeadingElement>(null);
  const base = `/workspaces/${workspaceId}/shipment-event-imports`;

  // Step changes are announced and focus moves to the step heading (SCR-09 SR note).
  useEffect(() => {
    stepRef.current?.focus();
  }, [step]);

  const index = STEPS.indexOf(step) + 1;
  return (
    <>
      <Link
        to=".."
        relative="path"
        className="mb-3 inline-flex min-h-9 items-center gap-1 text-sm font-medium text-action-text underline-offset-2 hover:underline pointer-coarse:min-h-11"
      >
        <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        {t('shp.title')}
      </Link>
      <PageHeader title={t('simp.title')} />
      <h2
        ref={stepRef}
        tabIndex={-1}
        className="mb-4 text-section-title font-semibold"
        aria-live="polite"
      >
        {t('simp.stepOf', { n: index, total: STEPS.length, name: t(STEP_NAME[step]) })}
      </h2>
      {step === 'upload' ? (
        <UploadStep
          workspaceId={workspaceId}
          base={base}
          onUploaded={(b) => {
            setBatch(b);
            setStep('columns');
          }}
        />
      ) : null}
      {step === 'columns' && batch ? (
        <ColumnsStep
          base={base}
          batch={batch}
          timezone={timezone}
          onPreviewed={(b) => {
            setBatch(b);
            setStep('preview');
          }}
        />
      ) : null}
      {step === 'preview' && batch ? (
        <PreviewStep
          base={base}
          batch={batch}
          onBack={() => setStep('columns')}
          onDone={(b) => {
            setBatch(b);
            setStep('result');
          }}
          onDiscarded={() => {
            setBatch(null);
            setStep('upload');
          }}
        />
      ) : null}
      {step === 'result' && batch ? (
        <ResultStep
          batch={batch}
          onAgain={() => {
            setBatch(null);
            setStep('upload');
          }}
        />
      ) : null}
    </>
  );
}

function UploadStep({
  workspaceId,
  base,
  onUploaded,
}: {
  workspaceId: string;
  base: string;
  onUploaded: (batch: ShipmentEventImportBatch) => void;
}) {
  const carriers = useCarrierAccounts(workspaceId);
  const [carrierAccountId, setCarrierAccountId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const fileId = useId();
  const upload = useMutation({
    mutationFn: (input: { carrierAccountId: string; file: File }) =>
      apiUpload<{ data: ShipmentEventImportBatch }>(
        `${base}?${new URLSearchParams({ carrierAccountId: input.carrierAccountId, fileName: input.file.name })}`,
        input.file,
        { idempotencyKey: crypto.randomUUID() },
      ),
    onSuccess: (res) => onUploaded(res.data),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const e: Record<string, string> = {};
    if (!carrierAccountId) e.carrier = t('exc.form.required');
    if (!file) e.file = t('exc.form.required');
    setErrors(e);
    if (file && carrierAccountId) upload.mutate({ carrierAccountId, file });
  };
  return (
    <Panel>
      <form onSubmit={submit} noValidate className="flex max-w-lg flex-col gap-4">
        {upload.isError ? (
          <ErrorSummary
            messages={[errorText(upload.error)]}
            requestId={upload.error instanceof ApiError ? upload.error.requestId : undefined}
          />
        ) : null}
        {carriers.data && carriers.data.data.length === 0 ? (
          <Notice tone="info">{t('shp.order.noCarrier')}</Notice>
        ) : null}
        <SelectField
          label={t('simp.carrier')}
          error={errors.carrier}
          value={carrierAccountId}
          onChange={(e) => setCarrierAccountId(e.target.value)}
          options={[
            { value: '', label: t('simp.chooseCarrier') },
            ...(carriers.data?.data ?? []).map((c) => ({ value: c.id, label: c.displayName })),
          ]}
        />
        <div className="flex flex-col gap-1">
          <label htmlFor={fileId} className="text-label font-medium">
            {t('simp.file')}
          </label>
          <input
            id={fileId}
            type="file"
            accept=".csv,text/csv"
            aria-describedby={`${fileId}-help${errors.file ? ` ${fileId}-error` : ''}`}
            aria-invalid={errors.file ? true : undefined}
            className="min-h-11"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          {errors.file ? (
            <p id={`${fileId}-error`} className="text-helper text-danger">
              {errors.file}
            </p>
          ) : null}
          <p id={`${fileId}-help`} className="text-helper text-text-muted">
            {t('simp.fileHelp')}
          </p>
        </div>
        <div>
          <Button type="submit" pending={upload.isPending} pendingLabel={t('common.saving')}>
            {t('simp.upload')}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function ColumnsStep({
  base,
  batch,
  timezone,
  onPreviewed,
}: {
  base: string;
  batch: ShipmentEventImportBatch;
  timezone: string;
  onPreviewed: (batch: ShipmentEventImportBatch) => void;
}) {
  const [encoding, setEncoding] = useState(batch.options?.encoding ?? batch.detectedEncoding);
  const [delimiter, setDelimiter] = useState(batch.options?.delimiter ?? batch.detectedDelimiter);
  const [dateFormat, setDateFormat] = useState(batch.options?.dateFormat ?? 'ISO');
  const [mapping, setMapping] = useState<ShipmentEventImportMapping>(
    batch.options?.mapping ?? batch.suggestedMapping,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const idempotency = useIdempotencyKey();
  const preview = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ data: ShipmentEventImportBatch }>('POST', `${base}/${batch.id}/preview`, {
        body,
        idempotencyKey: idempotency.keyFor(body),
      }),
    onSuccess: (res) => {
      idempotency.reset();
      onPreviewed(res.data);
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const e: Record<string, string> = {};
    for (const field of REQUIRED_SHIPMENT_EVENT_IMPORT_FIELDS) {
      if (!mapping[field]) e[field] = t('exc.form.required');
    }
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    const clean = Object.fromEntries(Object.entries(mapping).filter(([, v]) => Boolean(v)));
    preview.mutate({
      encoding,
      delimiter,
      dateFormat,
      mapping: clean,
      expectedVersion: batch.version,
    });
  };
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {batch.fileErrors.length > 0 ? (
        <Notice tone="danger">
          <p className="font-semibold">{t('simp.fileErrors')}</p>
          <ul className="list-disc ps-5">
            {batch.fileErrors.map((f) => (
              <li key={f.code}>{f.message}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      {preview.isError ? (
        <ErrorSummary
          messages={[errorText(preview.error)]}
          requestId={preview.error instanceof ApiError ? preview.error.requestId : undefined}
        />
      ) : null}
      <Panel>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <SelectField
            label={t('simp.encoding')}
            value={encoding}
            onChange={(e) => setEncoding(e.target.value as typeof encoding)}
            options={[
              { value: 'utf-8', label: 'UTF-8' },
              { value: 'utf-8-bom', label: 'UTF-8 (BOM)' },
              { value: 'windows-1256', label: 'Windows-1256 (Arabic)' },
            ]}
          />
          <SelectField
            label={t('simp.delimiter')}
            value={delimiter}
            onChange={(e) => setDelimiter(e.target.value as typeof delimiter)}
            options={[
              { value: ',', label: t('simp.delimiter.comma') },
              { value: ';', label: t('simp.delimiter.semicolon') },
              { value: '\t', label: t('simp.delimiter.tab') },
            ]}
          />
          <SelectField
            label={t('simp.dateFormat')}
            help={t('simp.zoneNote', { zone: zoneLabel(batch.assumedTimeZone || timezone) })}
            value={dateFormat}
            onChange={(e) => setDateFormat(e.target.value as typeof dateFormat)}
            options={[
              { value: 'ISO', label: t('simp.date.ISO') },
              { value: 'DMY', label: t('simp.date.DMY') },
            ]}
          />
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {SHIPMENT_EVENT_IMPORT_FIELDS.map((field) => (
            <SelectField
              key={field}
              label={t(`simp.field.${field}` as MessageKey)}
              error={errors[field]}
              value={mapping[field] ?? ''}
              onChange={(e) => setMapping({ ...mapping, [field]: e.target.value || undefined })}
              options={[
                { value: '', label: t('simp.notInFile') },
                ...batch.headers.map((h) => ({ value: h, label: h })),
              ]}
            />
          ))}
        </div>
      </Panel>
      {batch.sampleRows.length > 0 ? (
        <div
          role="region"
          aria-label={t('simp.columnsTable')}
          tabIndex={0}
          className="relative overflow-x-auto"
        >
          <table className="w-full min-w-[40rem] text-label">
            <caption className="mb-1 text-start font-medium">{t('simp.sample')}</caption>
            <thead>
              <tr className="border-b border-border-divider">
                {batch.headers.map((h) => (
                  <th key={h} scope="col" className="py-1 pe-3 text-start font-medium">
                    <bdi>{h}</bdi>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {batch.sampleRows.map((row, i) => (
                <tr key={i} className="border-b border-border-divider last:border-0">
                  {row.map((cell, j) => (
                    <td key={j} className="py-1 pe-3 font-mono">
                      <bdi>{cell}</bdi>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <div>
        <Button type="submit" pending={preview.isPending} pendingLabel={t('common.saving')}>
          {t('simp.toPreview')}
        </Button>
      </div>
    </form>
  );
}

/** Exported for its unit test only. */
export function PreviewStep({
  base,
  batch,
  onBack,
  onDone,
  onDiscarded,
}: {
  base: string;
  batch: ShipmentEventImportBatch;
  onBack: () => void;
  onDone: (batch: ShipmentEventImportBatch) => void;
  onDiscarded: () => void;
}) {
  const [mode, setMode] = useState<'ALL_OR_NOTHING' | 'VALID_ROWS_ONLY'>('VALID_ROWS_ONLY');
  const c = batch.counts;
  const problems = useQuery({
    queryKey: ['shipment-import-rows', batch.id, batch.previewRevision],
    queryFn: () =>
      api<{ data: ShipmentEventImportRow[] }>(
        'GET',
        `${base}/${batch.id}/rows?filter=PROBLEMS&limit=100`,
      ),
  });
  // A retry of the same commit or discard reuses its key, so a lost response is replayed.
  const commitKey = useIdempotencyKey();
  const discardKey = useIdempotencyKey();
  const commit = useMutation({
    mutationFn: () => {
      const body = { mode, previewRevision: batch.previewRevision, expectedVersion: batch.version };
      return api<{ data: ShipmentEventImportBatch }>('POST', `${base}/${batch.id}/commit`, {
        body,
        idempotencyKey: commitKey.keyFor({ batch: batch.id, ...body }),
      });
    },
    onSuccess: (res) => onDone(res.data),
  });
  const discard = useMutation({
    mutationFn: () => {
      const body = { expectedVersion: batch.version };
      return api('POST', `${base}/${batch.id}/discard`, {
        body,
        idempotencyKey: discardKey.keyFor({ batch: batch.id, ...body }),
      });
    },
    onSuccess: onDiscarded,
  });
  const stale = commit.error instanceof ApiError && commit.error.code === 'STALE_PREVIEW';
  return (
    <div className="flex flex-col gap-4">
      <Notice tone={c.invalid > 0 ? 'warning' : 'info'} live="polite">
        {t('simp.counts', {
          rows: c.rows,
          valid: c.valid,
          invalid: c.invalid,
          duplicates: c.duplicates,
        })}
      </Notice>
      {c.unmapped > 0 ? (
        <Notice tone="warning">{t('simp.unmapped', { count: c.unmapped })}</Notice>
      ) : null}
      {commit.isError ? (
        <ErrorSummary
          messages={[stale ? t('simp.stale') : errorText(commit.error)]}
          requestId={commit.error instanceof ApiError ? commit.error.requestId : undefined}
        />
      ) : null}
      <Panel title={t('simp.problems')} titleId="simp-problems">
        {/* M8: one line while the rows load, so the panel does not grow under the pointer and
            move Import events away from a click (a lost click found by the Firefox E2E run). */}
        {problems.isPending ? (
          <p role="status" className="text-text-muted">
            {t('simp.problemsLoading')}
          </p>
        ) : (problems.data?.data.length ?? 0) === 0 ? (
          <p className="text-text-muted">{t('simp.noProblems')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {problems.data?.data.map((row) => (
              <li key={row.rowNo}>
                <span className="font-medium">{t('simp.row', { n: row.rowNo })}</span>
                {row.trackingNumber ? (
                  <>
                    {' · '}
                    <bdi className="font-mono">{row.trackingNumber}</bdi>
                  </>
                ) : null}
                <ul className="list-disc ps-5 text-text-muted">
                  {[...row.errors, ...row.warnings].map((e, i) => (
                    <li key={i}>{e.message}</li>
                  ))}
                  {row.errors.length === 0 && row.warnings.length === 0 ? (
                    <li>{row.outcome}</li>
                  ) : null}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-label font-medium">{t('simp.mode')}</legend>
        {(['VALID_ROWS_ONLY', 'ALL_OR_NOTHING'] as const).map((m) => (
          <label key={m} className="flex min-h-11 items-center gap-2">
            <input
              type="radio"
              name="mode"
              className="size-5"
              checked={mode === m}
              onChange={() => setMode(m)}
            />
            {t(`simp.mode.${m}` as MessageKey)}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button
          // Not before the problem rows are shown: you see what will be skipped before importing.
          disabled={c.valid === 0 || discard.isPending || problems.isPending}
          pending={commit.isPending}
          pendingLabel={t('common.saving')}
          onClick={() => commit.mutate()}
        >
          {t('simp.commit')}
        </Button>
        <Button variant="secondary" disabled={commit.isPending} onClick={onBack}>
          {t('simp.back')}
        </Button>
        <Button
          variant="ghost"
          disabled={commit.isPending}
          pending={discard.isPending}
          pendingLabel={t('common.saving')}
          onClick={() => discard.mutate()}
        >
          {t('simp.discard')}
        </Button>
      </div>
    </div>
  );
}

function ResultStep({ batch, onAgain }: { batch: ShipmentEventImportBatch; onAgain: () => void }) {
  const c = batch.counts;
  return (
    <div className="flex flex-col gap-4">
      <Notice tone="success" live="polite">
        {t('simp.result', {
          imported: c.imported,
          applied: c.applied,
          outOfOrder: c.notApplied.OUT_OF_ORDER,
          unmapped: c.notApplied.UNMAPPED,
          illegal: c.notApplied.ILLEGAL_TRANSITION,
        })}
      </Notice>
      <div className="flex flex-wrap gap-2">
        <Link
          to=".."
          relative="path"
          className="inline-flex min-h-11 items-center rounded-control bg-action px-4 font-medium text-white hover:bg-action-strong"
        >
          {t('simp.toShipments')}
        </Link>
        {c.notApplied.UNMAPPED > 0 ? (
          <Link
            to={`../carriers/${batch.carrierAccountId}`}
            relative="path"
            className="inline-flex min-h-11 items-center rounded-control border border-border-control px-4 font-medium hover:bg-surface-subtle"
          >
            {t('simp.toMapping')}
          </Link>
        ) : null}
        <Button variant="secondary" size="lg" onClick={onAgain}>
          {t('simp.again')}
        </Button>
      </div>
    </div>
  );
}
