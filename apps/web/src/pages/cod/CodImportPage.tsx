import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  COD_STATEMENT_IMPORT_FIELDS,
  REQUIRED_COD_STATEMENT_IMPORT_FIELDS,
  type CodStatementImport,
  type CodStatementImportField,
  type CodStatementImportRow,
  type CodStatementMapping,
} from '@orderbridge/contracts';
import { ApiError, api, apiUpload } from '../../api/client';
import { useIdempotencyKey } from '../../api/idempotency';
import { DataTable } from '../../components/DataTable';
import {
  Button,
  ErrorSummary,
  Notice,
  PageHeader,
  Panel,
  SelectField,
  TextField,
} from '../../components/ui';
import { t, type MessageKey } from '../../i18n';
import { useTitle, useWorkspace } from '../../layout/workspace';
import { formatMoney, inputToMinor } from '../orders/money';
import { useCarrierAccounts } from '../shipments/api';
import { codErrorMessage } from './api';

const MAX_BYTES = 5 * 1024 * 1024;

interface Options {
  decimalStyle: 'DOT' | 'COMMA';
  mapping: CodStatementMapping;
  statementRef: string;
  statementDate: string;
  headerTotal: string;
}

/**
 * Statement import (FR-038): upload → map and preview → commit whole. The file is parsed only on
 * the server; a statement with any invalid row is never committed in part.
 */
export function CodImportPage() {
  const { id: workspaceId } = useWorkspace();
  useTitle(t('cod.import.title'));
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const corrects = search.get('corrects');
  const carriers = useCarrierAccounts(workspaceId);
  const [carrierAccountId, setCarrierAccountId] = useState(search.get('carrier') ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | undefined>();
  const [batch, setBatch] = useState<CodStatementImport | null>(null);
  const [options, setOptions] = useState<Options | null>(null);
  const [headerTotalError, setHeaderTotalError] = useState<string | undefined>();
  const uploadKey = useIdempotencyKey();
  const commitKey = useIdempotencyKey();
  const base = `/workspaces/${workspaceId}/cod/statement-imports`;

  const upload = useMutation({
    mutationFn: (input: { file: File; carrierAccountId: string }) => {
      const q = new URLSearchParams({
        carrierAccountId: input.carrierAccountId,
        fileName: input.file.name,
      });
      if (corrects) q.set('correctsStatementId', corrects);
      return apiUpload<{ data: CodStatementImport }>(`${base}?${q}`, input.file, {
        idempotencyKey: uploadKey.keyFor({
          name: input.file.name,
          size: input.file.size,
          q: `${q}`,
        }),
      });
    },
    onSuccess: (res) => {
      uploadKey.reset();
      setBatch(res.data);
      setOptions({
        decimalStyle: 'DOT',
        mapping: res.data.suggestedMapping,
        statementRef: '',
        statementDate: '',
        headerTotal: '',
      });
    },
  });

  const preview = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ data: CodStatementImport }>('POST', `${base}/${batch?.id}/preview`, { body }),
    onSuccess: (res) => setBatch(res.data),
  });

  const problems = useQuery({
    queryKey: ['cod-import-rows', workspaceId, batch?.id, batch?.previewRevision],
    enabled: !!batch && batch.status === 'PARSED' && batch.counts.invalid > 0,
    queryFn: ({ signal }) =>
      api<{ data: CodStatementImportRow[] }>(
        'GET',
        `${base}/${batch?.id}/rows?filter=PROBLEMS&limit=100`,
        {
          signal,
        },
      ),
  });

  const commit = useMutation({
    mutationFn: (body: { previewRevision: number; expectedVersion: number }) =>
      api<{ data: CodStatementImport }>('POST', `${base}/${batch?.id}/commit`, {
        body,
        idempotencyKey: commitKey.keyFor({ id: batch?.id, ...body }),
      }),
    onSuccess: (res) => {
      commitKey.reset();
      if (res.data.statementId)
        navigate(`/w/${workspaceId}/cod/statements/${res.data.statementId}`);
    },
  });

  const discard = useMutation({
    mutationFn: () =>
      api('POST', `${base}/${batch?.id}/discard`, { body: { expectedVersion: batch?.version } }),
    onSuccess: () => {
      setBatch(null);
      setOptions(null);
      setFile(null);
    },
  });

  const start = (event: FormEvent) => {
    event.preventDefault();
    if (!file) return setFileError(t('cod.import.fileRequired'));
    if (file.size > MAX_BYTES) return setFileError(t('cod.import.fileTooLarge'));
    if (!carrierAccountId) return setFileError(t('cod.import.carrierRequired'));
    setFileError(undefined);
    upload.mutate({ file, carrierAccountId });
  };

  const runPreview = (event: FormEvent) => {
    event.preventDefault();
    if (!batch || !options) return;
    let headerTotalMinor: string | undefined;
    if (options.headerTotal.trim()) {
      const parsed = inputToMinor(options.headerTotal);
      if (!parsed.ok) return setHeaderTotalError(parsed.message);
      headerTotalMinor = parsed.minor;
    }
    setHeaderTotalError(undefined);
    const mapping = Object.fromEntries(
      Object.entries(options.mapping).filter(([, header]) => header),
    ) as CodStatementMapping;
    preview.mutate({
      encoding: batch.options?.encoding ?? batch.detectedEncoding,
      delimiter: batch.options?.delimiter ?? batch.detectedDelimiter,
      decimalStyle: options.decimalStyle,
      mapping,
      ...(options.statementRef.trim() ? { statementRef: options.statementRef.trim() } : {}),
      ...(options.statementDate ? { statementDate: options.statementDate } : {}),
      ...(headerTotalMinor ? { headerTotalMinor } : {}),
      expectedVersion: batch.version,
    });
  };

  const missingRequired = options
    ? REQUIRED_COD_STATEMENT_IMPORT_FIELDS.filter((field) => !options.mapping[field])
    : [];
  const parsed = batch?.status === 'PARSED';

  return (
    <>
      <PageHeader
        eyebrow={t('cod.eyebrow')}
        title={t('cod.import.title')}
        description={corrects ? t('cod.import.correctionIntro') : t('cod.import.intro')}
        actions={
          <Link
            to={`/w/${workspaceId}/cod`}
            className="inline-flex min-h-9 items-center rounded-control border border-border-control bg-surface px-3 text-sm font-medium hover:bg-surface-subtle pointer-coarse:min-h-11"
          >
            {t('cod.backToStatements')}
          </Link>
        }
      />

      {!batch ? (
        <Panel title={t('cod.import.step1')} titleId="cod-import-step1">
          <form onSubmit={start} noValidate className="grid max-w-xl gap-4">
            <SelectField
              label={t('cod.import.carrier')}
              value={carrierAccountId}
              onChange={(e) => setCarrierAccountId(e.target.value)}
              options={[
                { value: '', label: t('cod.import.chooseCarrier') },
                ...(carriers.data?.data ?? []).map((c) => ({ value: c.id, label: c.displayName })),
              ]}
            />
            <div className="flex flex-col gap-1">
              <label htmlFor="cod-file" className="text-label font-medium">
                {t('cod.import.file')}
              </label>
              <input
                id="cod-file"
                type="file"
                accept=".csv,text/csv"
                aria-describedby="cod-file-help"
                aria-invalid={fileError ? true : undefined}
                className="min-h-11 text-base"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <p id="cod-file-help" className="text-helper text-text-muted">
                {t('cod.import.fileHelp')}
              </p>
            </div>
            {fileError ? <Notice tone="danger">{fileError}</Notice> : null}
            {upload.isError ? (
              <Notice tone="danger" live="assertive">
                {codErrorMessage(upload.error)}
              </Notice>
            ) : null}
            <div>
              <Button
                type="submit"
                pending={upload.isPending}
                pendingLabel={t('cod.import.uploading')}
              >
                {t('cod.import.upload')}
              </Button>
            </div>
          </form>
        </Panel>
      ) : (
        <div className="grid gap-4">
          <Panel
            title={t('cod.import.step2')}
            titleId="cod-import-step2"
            subtitle={t('cod.import.fileSummary', {
              name: batch.fileName,
              carrier: batch.carrierDisplayName,
            })}
          >
            {options ? (
              <form onSubmit={runPreview} noValidate className="grid gap-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {COD_STATEMENT_IMPORT_FIELDS.map((field: CodStatementImportField) => (
                    <SelectField
                      key={field}
                      label={`${t(`cod.field.${field}` as MessageKey)}${REQUIRED_COD_STATEMENT_IMPORT_FIELDS.includes(field) ? ` (${t('cod.import.required')})` : ''}`}
                      value={options.mapping[field] ?? ''}
                      onChange={(e) =>
                        setOptions({
                          ...options,
                          mapping: { ...options.mapping, [field]: e.target.value || undefined },
                        })
                      }
                      options={[
                        { value: '', label: t('cod.import.notInFile') },
                        ...batch.headers.map((h) => ({ value: h, label: h })),
                      ]}
                    />
                  ))}
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <SelectField
                    label={t('cod.import.decimalStyle')}
                    value={options.decimalStyle}
                    onChange={(e) =>
                      setOptions({ ...options, decimalStyle: e.target.value as 'DOT' | 'COMMA' })
                    }
                    options={[
                      { value: 'DOT', label: t('cod.import.decimalDot') },
                      { value: 'COMMA', label: t('cod.import.decimalComma') },
                    ]}
                  />
                  <TextField
                    label={t('cod.import.statementRef')}
                    maxLength={100}
                    value={options.statementRef}
                    onChange={(e) => setOptions({ ...options, statementRef: e.target.value })}
                  />
                  <TextField
                    type="date"
                    label={t('cod.import.statementDate')}
                    value={options.statementDate}
                    onChange={(e) => setOptions({ ...options, statementDate: e.target.value })}
                  />
                  <TextField
                    label={t('cod.import.headerTotal')}
                    help={t('cod.import.headerTotalHelp')}
                    inputMode="decimal"
                    value={options.headerTotal}
                    error={headerTotalError}
                    onChange={(e) => setOptions({ ...options, headerTotal: e.target.value })}
                  />
                </div>
                {missingRequired.length > 0 ? (
                  <Notice tone="warning">
                    {t('cod.import.missingRequired', {
                      fields: missingRequired
                        .map((f) => t(`cod.field.${f}` as MessageKey))
                        .join(', '),
                    })}
                  </Notice>
                ) : null}
                {preview.isError ? (
                  <ErrorSummary
                    messages={[codErrorMessage(preview.error) || t('cod.import.previewFailed')]}
                    requestId={
                      preview.error instanceof ApiError ? preview.error.requestId : undefined
                    }
                  />
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="submit"
                    variant={parsed ? 'secondary' : 'primary'}
                    disabled={missingRequired.length > 0}
                    pending={preview.isPending}
                    pendingLabel={t('cod.import.checking')}
                  >
                    {parsed ? t('cod.import.recheck') : t('cod.import.check')}
                  </Button>
                  <Button
                    variant="ghost"
                    pending={discard.isPending}
                    onClick={() => discard.mutate()}
                  >
                    {t('cod.import.discard')}
                  </Button>
                </div>
              </form>
            ) : null}
          </Panel>

          {parsed ? (
            <Panel title={t('cod.import.step3')} titleId="cod-import-step3">
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Figure label={t('cod.import.rows')} value={batch.counts.rows} />
                <Figure label={t('cod.import.valid')} value={batch.counts.valid} />
                <Figure label={t('cod.import.invalid')} value={batch.counts.invalid} />
                <Figure label={t('cod.import.duplicates')} value={batch.counts.duplicates} />
                <Figure label={t('cod.import.missingId')} value={batch.counts.missingIdentifier} />
                <Figure label={t('cod.import.otherCurrency')} value={batch.counts.otherCurrency} />
                <Figure
                  label={t('cod.import.linesTotal')}
                  value={formatMoney(batch.linesTotalMinor)}
                />
              </dl>
              <div className="mt-4 grid gap-2">
                {batch.totalMismatch ? (
                  <Notice tone="warning">{t('cod.import.totalMismatch')}</Notice>
                ) : null}
                {batch.alreadyCommittedStatementId ? (
                  <Notice tone="danger">
                    {t('cod.import.alreadyCommitted')}{' '}
                    <Link
                      className="text-action underline underline-offset-2"
                      to={`/w/${workspaceId}/cod/statements/${batch.alreadyCommittedStatementId}`}
                    >
                      {t('cod.import.openExisting')}
                    </Link>
                  </Notice>
                ) : null}
                {batch.counts.invalid > 0 ? (
                  <Notice tone="danger">
                    {t('cod.import.blocked', { count: batch.counts.invalid })}
                  </Notice>
                ) : (
                  <Notice tone="info">{t('cod.import.ready')}</Notice>
                )}
              </div>
              {problems.data && problems.data.data.length > 0 ? (
                <div className="mt-4">
                  <DataTable<CodStatementImportRow>
                    label={t('cod.import.problemsLabel')}
                    rows={problems.data.data}
                    rowKey={(r) => String(r.rowNo)}
                    minWidth="40rem"
                    columns={[
                      {
                        key: 'row',
                        header: t('cod.import.col.row'),
                        cell: (r) => <span className="tabular-nums">{r.rowNo}</span>,
                      },
                      {
                        key: 'tracking',
                        header: t('cod.field.trackingNumber'),
                        cell: (r) => <bdi className="font-mono">{r.trackingNumber ?? '—'}</bdi>,
                      },
                      {
                        key: 'problems',
                        header: t('cod.import.col.problems'),
                        cell: (r) => (
                          <ul className="list-disc ps-4">
                            {[...r.errors, ...r.warnings].map((issue, i) => (
                              <li key={i}>{issue.message}</li>
                            ))}
                          </ul>
                        ),
                      },
                    ]}
                  />
                </div>
              ) : null}
              {commit.isError ? (
                <div className="mt-3">
                  <Notice tone="danger" live="assertive">
                    {codErrorMessage(commit.error)}
                  </Notice>
                </div>
              ) : null}
              <div className="mt-4">
                <Button
                  disabled={batch.counts.invalid > 0 || !!batch.alreadyCommittedStatementId}
                  pending={commit.isPending}
                  pendingLabel={t('cod.import.committing')}
                  onClick={() =>
                    commit.mutate({
                      previewRevision: batch.previewRevision,
                      expectedVersion: batch.version,
                    })
                  }
                >
                  {t('cod.import.commit', { count: batch.counts.valid })}
                </Button>
              </div>
            </Panel>
          ) : null}
        </div>
      )}
    </>
  );
}

function Figure({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-control border border-border-divider p-3">
      <dt className="text-helper text-text-muted">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
