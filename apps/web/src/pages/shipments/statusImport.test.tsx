import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ShipmentEventImportBatch } from '@orderbridge/contracts';
import { t } from '../../i18n';
import { PreviewStep } from './StatusImportPage';

const WS = '00000000-0000-4000-8000-000000000001';
const BATCH = '00000000-0000-4000-8000-0000000000b1';
const base = `/workspaces/${WS}/shipment-event-imports`;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const batch: ShipmentEventImportBatch = {
  id: BATCH,
  kind: 'SHIPMENT_EVENTS',
  carrierAccountId: '00000000-0000-4000-8000-0000000000c1',
  carrierDisplayName: 'Fictional Courier',
  status: 'PARSED',
  fileName: 'fictional-statuses.csv',
  fileSize: 120,
  detectedEncoding: 'utf-8',
  detectedDelimiter: ',',
  options: null,
  headers: ['tracking_number', 'status', 'occurred_at'],
  sampleRows: [],
  suggestedMapping: {},
  assumedTimeZone: 'Africa/Cairo',
  previewRevision: 1,
  counts: {
    rows: 3,
    valid: 3,
    invalid: 0,
    duplicates: 0,
    imported: 0,
    applied: 0,
    notApplied: { UNMAPPED: 0, OUT_OF_ORDER: 0, ILLEGAL_TRANSITION: 0 },
    unmapped: 0,
  },
  fileErrors: [],
  alreadyCommittedBatchId: null,
  commitMode: null,
  createdAt: '2026-11-22T08:00:00.000Z',
  committedAt: null,
  version: 2,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('carrier status import, preview step (FR-021, SCR-09)', () => {
  it('offers Import only once the problem rows are shown, so the button cannot move under a click', async () => {
    let release: (r: Response) => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith(`/api/v1${base}/${BATCH}/rows`))
          return new Promise<Response>((done) => {
            release = done;
          });
        return json({ type: 'x', title: 'x', status: 404, code: 'NOT_FOUND', detail: 'x' }, 404);
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <PreviewStep
          base={base}
          batch={batch}
          onBack={() => {}}
          onDone={() => {}}
          onDiscarded={() => {}}
        />
      </QueryClientProvider>,
    );

    // While the rows load: a placeholder line where the list will be, and no Import yet.
    expect(screen.getByText(t('simp.problemsLoading'))).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: t('simp.commit') })).toBeDisabled();

    release(json({ data: [] }));
    expect(await screen.findByText(t('simp.noProblems'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('simp.commit') })).toBeEnabled();
  });
});
