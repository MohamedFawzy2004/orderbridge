import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { Outlet, RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  CodAdjustment,
  CodLine,
  CodStatement,
  Order,
  Role,
  Shipment,
  ShipmentSettlement,
} from '@orderbridge/contracts';
import { SessionProvider } from '../../auth/session';
import { t } from '../../i18n';
import type { WorkspaceOutletContext } from '../../layout/AppShell';
import { NAV_ITEMS } from '../../layout/nav';
import { CodAdjustmentsPage } from './CodAdjustmentsPage';
import { CodFeesPage, bpsToPercent, percentToBps } from './CodFeesPage';
import { CodStatementPage } from './CodStatementPage';
import { CodSettlementPanel } from './SettlementPanel';

/** Fictional data only. The API repeats every check here (cod.int.test.ts, access.int.test.ts). */
const WS = '00000000-0000-4000-8000-000000000001';
const ME = '00000000-0000-4000-8000-0000000000aa';
const OTHER = '00000000-0000-4000-8000-0000000000bb';
const STATEMENT_ID = '00000000-0000-4000-8000-0000000000c1';
const LINE_ID = '00000000-0000-4000-8000-0000000000c2';
const CARRIER_ID = '00000000-0000-4000-8000-0000000000c3';
const BATCH_ID = '00000000-0000-4000-8000-0000000000c4';
const ORDER_ID = '00000000-0000-4000-8000-0000000000a1';
const SHIPMENT_ID = '00000000-0000-4000-8000-0000000000b1';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const problem = (status: number, code: string) =>
  new Response(
    JSON.stringify({ type: 'x', title: 'x', status, code, detail: '', instance: 'urn:request:r1' }),
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );

type Call = { url: string; method: string; body: unknown; idempotencyKey: string | null };

function mockFetch(handler: (url: string, method: string) => Response | undefined) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({
        url,
        method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        idempotencyKey: new Headers(init?.headers).get('Idempotency-Key'),
      });
      if (url === '/api/v1/auth/session') {
        return json({
          data: {
            user: { id: ME, email: 'finance@example.test', displayName: 'Fictional Finance' },
            memberships: [],
            csrfToken: 'csrf',
            idleExpiresAt: '2026-11-15T12:00:00.000Z',
            absoluteExpiresAt: '2026-11-15T20:00:00.000Z',
          },
        });
      }
      if (url === `/api/v1/workspaces/${WS}`) {
        return json({
          data: { id: WS, name: 'Fictional Store', timezone: 'Africa/Cairo', version: 1 },
        });
      }
      return handler(url, method) ?? problem(404, 'NOT_FOUND');
    }),
  );
  return calls;
}

function renderAt(path: string, role: Role, routePath: string, element: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const context: WorkspaceOutletContext = {
    membership: { workspaceId: WS, workspaceName: 'Fictional Store', role },
    role,
  };
  const router = createMemoryRouter(
    [
      {
        path: '/w/:workspaceId',
        element: <Outlet context={context} />,
        children: [
          { path: routePath, element },
          { path: '*', element: <p>other page</p> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <RouterProvider router={router} />
      </SessionProvider>
    </QueryClientProvider>,
  );
}

const total = (count = 0, amountMinor = '0') => ({ count, amountMinor });
const person = (id: string, displayName: string) => ({ id, displayName });

function statement(overrides: Partial<CodStatement> = {}): CodStatement {
  return {
    id: STATEMENT_ID,
    statementNumber: 7,
    carrierAccountId: CARRIER_ID,
    carrierDisplayName: 'Fictional Courier',
    importBatchId: BATCH_ID,
    fileName: 'remittance-fictional.csv',
    statementRef: 'FX-2026-11',
    statementDate: '2026-11-14',
    headerTotalMinor: null,
    linesTotalMinor: '95000',
    currency: 'EGP',
    correctsStatementId: null,
    reviewStatus: 'DRAFT',
    lineCount: 1,
    totals: {
      UNMATCHED: total(),
      CANDIDATE: total(),
      NEEDS_REVIEW: total(1, '95000'),
      MATCHED: total(),
      REJECTED: total(),
    },
    allocatedMinor: '0',
    duplicateLines: 0,
    disputedLines: 0,
    submitBlockers: ['LINES_UNDECIDED'],
    importedBy: person(ME, 'Fictional Finance'),
    submittedBy: null,
    approvedBy: null,
    approvedAt: null,
    finalizedBy: null,
    finalizedAt: null,
    snapshotSha256: null,
    lastRun: null,
    createdAt: '2026-11-14T09:00:00.000Z',
    version: 3,
    ...overrides,
  };
}

function line(overrides: Partial<CodLine> = {}): CodLine {
  return {
    id: LINE_ID,
    statementId: STATEMENT_ID,
    lineNo: 1,
    statementLineKey: 'L-1',
    trackingNumber: 'FX0001',
    shipment: {
      id: SHIPMENT_ID,
      trackingNumber: 'FX0001',
      status: 'DELIVERED',
      orderId: ORDER_ID,
      orderNumber: 1042,
    },
    collectedMinor: '100000',
    feeMinor: '5000',
    adjustmentMinor: null,
    unconfiguredDeductionMinor: null,
    netRemittedMinor: '95000',
    currency: 'EGP',
    carrierFinalFlag: false,
    matchingStatus: 'NEEDS_REVIEW',
    reasonCodes: ['FEE_MISMATCH'],
    expected: {
      collectMinor: '100000',
      feeMinor: '4000',
      remittanceMinor: '96000',
      remainingBeforeMinor: '96000',
      feeAgreementVersion: 1,
    },
    allocatedMinor: '0',
    duplicateOfLineId: null,
    decision: null,
    decisionReason: null,
    decidedBy: null,
    decidedAt: null,
    disputedAt: null,
    version: 5,
    ...overrides,
  };
}

function statementApi(s: CodStatement, lines: CodLine[] = [line()]) {
  return (url: string, method: string) => {
    const base = `/api/v1/workspaces/${WS}/cod/statements/${STATEMENT_ID}`;
    if (method === 'GET' && url === base) return json({ data: s });
    if (method === 'GET' && url.startsWith(`${base}/lines`))
      return json({ data: lines, page: { nextAfter: null, hasMore: false, limit: 100 } });
    if (method === 'GET' && url === `${base}/review-events`) return json({ data: [] });
    return undefined;
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('percent helpers (fee agreements, no floating point)', () => {
  it('converts basis points to a percent string and back', () => {
    expect(bpsToPercent(250)).toBe('2.50%');
    expect(bpsToPercent(0)).toBe('0.00%');
    expect(bpsToPercent(10_000)).toBe('100.00%');
    expect(percentToBps('2.5')).toBe(250);
    expect(percentToBps('2.05')).toBe(205);
    expect(percentToBps('100')).toBe(10_000);
  });

  it('refuses what is not an exact percent between 0 and 100', () => {
    for (const bad of ['', '-1', '2.555', '100.01', '1e2', '2,5', 'abc']) {
      expect(percentToBps(bad), bad).toBeNull();
    }
  });
});

describe('COD navigation', () => {
  it('is a real screen for OWNER and FINANCE (no longer planned)', () => {
    const cod = NAV_ITEMS.find((item) => item.key === 'cod');
    expect(cod?.planned).toBeUndefined();
    expect(cod?.roles).toEqual(['OWNER', 'FINANCE']);
  });
});

describe('statement detail (SCR-14)', () => {
  const path = `/w/${WS}/cod/statements/${STATEMENT_ID}`;
  const routePath = 'cod/statements/:statementId';

  it('does not let the importer approve their own statement (SoD hint), the API decides too', async () => {
    mockFetch(statementApi(statement({ reviewStatus: 'IN_REVIEW', submitBlockers: [] })));
    renderAt(path, 'FINANCE', routePath, <CodStatementPage />);
    const approve = await screen.findByRole('button', { name: t('cod.reviewAction.APPROVE') });
    await waitFor(() => expect(approve).toBeDisabled());
    expect(screen.getAllByText(t('cod.detail.sodHint')).length).toBeGreaterThan(0);
  });

  it('sends APPROVE with the version seen and an idempotency key when someone else imported it', async () => {
    // Submitting does not block approving (DR-006 is about the importer); the API agrees.
    const s = statement({
      reviewStatus: 'IN_REVIEW',
      submitBlockers: [],
      importedBy: person(OTHER, 'Other Finance'),
      submittedBy: person(ME, 'Fictional Finance'),
    });
    const base = statementApi(s);
    const calls = mockFetch((url, method) => {
      if (method === 'POST' && url.endsWith('/review'))
        return json({ data: { ...s, reviewStatus: 'APPROVED', version: 4 } });
      return base(url, method);
    });
    renderAt(path, 'FINANCE', routePath, <CodStatementPage />);
    const user = userEvent.setup();
    const approve = await screen.findByRole('button', { name: t('cod.reviewAction.APPROVE') });
    await waitFor(() => expect(approve).toBeEnabled());
    await user.click(approve);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: t('cod.reviewAction.APPROVE') }));
    await screen.findByText(t('cod.detail.reviewed', { status: t('cod.review.APPROVED') }));
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.body).toEqual({ action: 'APPROVE', expectedVersion: 3 });
    expect(post?.idempotencyKey).toBeTruthy();
  });

  it('shows the reasons a line needs review and records a REJECT with the line version', async () => {
    const base = statementApi(statement());
    const calls = mockFetch((url, method) => {
      if (method === 'POST' && url.endsWith(`/cod/lines/${LINE_ID}/decision`))
        return json({ data: line({ matchingStatus: 'REJECTED', version: 6 }) });
      return base(url, method);
    });
    renderAt(path, 'FINANCE', routePath, <CodStatementPage />);
    const user = userEvent.setup();
    expect(await screen.findByText(t('cod.reason.FEE_MISMATCH'))).toBeVisible();
    await user.click(screen.getByRole('button', { name: t('cod.detail.decide') }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText(t('cod.detail.action')), 'REJECT');
    await user.type(within(dialog).getByLabelText(t('cod.detail.reason')), 'Carrier fee is wrong');
    await user.click(within(dialog).getByRole('button', { name: t('cod.action.REJECT') }));
    await screen.findByText(t('cod.detail.decided', { line: 1, action: t('cod.action.REJECT') }));
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.body).toEqual({
      action: 'REJECT',
      reason: 'Carrier fee is wrong',
      expectedVersion: 5,
    });
  });

  it('will not send MATCH without a chosen shipment', async () => {
    const calls = mockFetch(
      statementApi(statement(), [line({ shipment: null, trackingNumber: null })]),
    );
    renderAt(path, 'FINANCE', routePath, <CodStatementPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: t('cod.detail.decide') }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText(t('cod.detail.action')), 'MATCH');
    await user.type(within(dialog).getByLabelText(t('cod.detail.reason')), 'Found by phone');
    await user.click(within(dialog).getByRole('button', { name: t('cod.action.MATCH') }));
    expect(await within(dialog).findByText(t('cod.detail.shipmentRequired'))).toBeVisible();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('explains a version conflict instead of claiming success', async () => {
    const base = statementApi(statement());
    mockFetch((url, method) => {
      if (method === 'POST') return problem(409, 'VERSION_CONFLICT');
      return base(url, method);
    });
    renderAt(path, 'FINANCE', routePath, <CodStatementPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: t('cod.detail.decide') }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(t('cod.detail.reason')), 'As reported');
    await user.click(
      within(dialog).getByRole('button', { name: t('cod.action.ACCEPT_DISCREPANCY') }),
    );
    expect(await within(dialog).findByText(t('cod.error.conflict'))).toBeVisible();
  });

  it('hides line decisions from roles that cannot match (OWNER sees them, VIEWER never reaches here)', async () => {
    mockFetch(statementApi(statement({ reviewStatus: 'FINALIZED', submitBlockers: [] })));
    renderAt(path, 'OWNER', routePath, <CodStatementPage />);
    expect(await screen.findByText(t('cod.reason.FEE_MISMATCH'))).toBeVisible();
    // Finalized: no Decide button, only dispute flags remain.
    expect(screen.queryByRole('button', { name: t('cod.detail.decide') })).toBeNull();
    expect(screen.getByRole('button', { name: t('cod.detail.dispute') })).toBeVisible();
  });
});

describe('adjustments (SCR-15, DB-06)', () => {
  const adjustment = (overrides: Partial<CodAdjustment>): CodAdjustment => ({
    id: '00000000-0000-4000-8000-0000000000d1',
    adjustmentNumber: 3,
    carrierAccountId: CARRIER_ID,
    shipment: { id: SHIPMENT_ID, trackingNumber: 'FX0001', orderNumber: 1042 },
    originalLineId: LINE_ID,
    originalStatementId: STATEMENT_ID,
    returnId: null,
    amountMinor: '-47750',
    currency: 'EGP',
    reasonCode: 'RETURN_REFUND',
    note: 'Fictional refund decision',
    source: 'RETURN_REFUND_DECISION',
    status: 'IN_REVIEW',
    createdBy: null,
    submittedBy: null,
    approvedBy: null,
    approvedAt: null,
    finalizedAt: null,
    createdAt: '2026-11-14T09:00:00.000Z',
    version: 2,
    ...overrides,
  });
  const show = (row: CodAdjustment) => {
    mockFetch((url, method) =>
      method === 'GET' && url.startsWith(`/api/v1/workspaces/${WS}/cod/adjustments?`)
        ? json({ data: [row] })
        : undefined,
    );
    renderAt(`/w/${WS}/cod/adjustments`, 'FINANCE', 'cod/adjustments', <CodAdjustmentsPage />);
    return screen.findByRole('button', { name: t('cod.reviewAction.APPROVE') });
  };

  it('does not let the submitter approve a system proposal (no creator)', async () => {
    const approve = await show(adjustment({ submittedBy: person(ME, 'Fictional Finance') }));
    await waitFor(() => expect(approve).toBeDisabled());
    expect(approve).toHaveAttribute('title', t('cod.adj.sodHintSubmitted'));
  });

  it('lets the submitter approve when someone else created the adjustment', async () => {
    const approve = await show(
      adjustment({
        source: 'MANUAL',
        createdBy: person(OTHER, 'Other Finance'),
        submittedBy: person(ME, 'Fictional Finance'),
      }),
    );
    await waitFor(() => expect(approve).toBeEnabled());
  });

  it('does not let the creator approve their own adjustment', async () => {
    const approve = await show(
      adjustment({
        source: 'MANUAL',
        createdBy: person(ME, 'Fictional Finance'),
        submittedBy: person(OTHER, 'Other Finance'),
      }),
    );
    await waitFor(() => expect(approve).toBeDisabled());
    expect(approve).toHaveAttribute('title', t('cod.adj.sodHint'));
  });
});

describe('fee agreements', () => {
  it('asks for a carrier before showing versions', async () => {
    mockFetch((url) =>
      url === `/api/v1/workspaces/${WS}/carrier-accounts`
        ? json({ data: [{ id: CARRIER_ID, displayName: 'Fictional Courier' }] })
        : undefined,
    );
    renderAt(`/w/${WS}/cod/fees`, 'FINANCE', 'cod/fees', <CodFeesPage />);
    expect(await screen.findByText(t('cod.fees.pickCarrier'))).toBeVisible();
  });

  it('keeps the confirmation after the list refreshes and bases the next version on it', async () => {
    const agreement = {
      id: '00000000-0000-4000-8000-0000000000e1',
      carrierAccountId: CARRIER_ID,
      version: 1,
      model: 'COLLECT_FULL_DEDUCT_FEES',
      fixedFeeMinor: '5000',
      percentFeeBps: 0,
      failedDeliveryFeeMinor: null,
      feesBorneBy: 'MERCHANT',
      settlementWindowDays: 14,
      effectiveFrom: '2020-01-01',
      effectiveTo: null,
      currency: 'EGP',
      note: null,
      lockedAt: null,
    };
    let saved = false;
    const agreementsUrl = `/api/v1/workspaces/${WS}/carrier-accounts/${CARRIER_ID}/fee-agreements`;
    const calls = mockFetch((url, method) => {
      if (url === `/api/v1/workspaces/${WS}/carrier-accounts`)
        return json({ data: [{ id: CARRIER_ID, displayName: 'Fictional Courier' }] });
      if (url === agreementsUrl && method === 'GET')
        return json({ data: saved ? [agreement] : [] });
      if (url === agreementsUrl && method === 'POST') {
        saved = true;
        return json({ data: agreement }, 201);
      }
      return undefined;
    });
    renderAt(`/w/${WS}/cod/fees`, 'FINANCE', 'cod/fees', <CodFeesPage />);
    const user = userEvent.setup();
    await screen.findByRole('option', { name: 'Fictional Courier' });
    await user.selectOptions(screen.getByLabelText(t('cod.import.carrier')), CARRIER_ID);
    await user.type(await screen.findByLabelText(t('cod.fees.fixed')), '50.00');
    await user.type(screen.getByLabelText(t('cod.fees.from')), '2020-01-01');
    await user.click(screen.getByRole('button', { name: t('cod.fees.addSubmit') }));
    expect(await screen.findByText(t('cod.fees.saved', { version: 1 }))).toBeVisible();
    expect(await screen.findByText('v1')).toBeVisible();
    expect(screen.getByText(t('cod.fees.saved', { version: 1 }))).toBeVisible();
    expect(screen.getByLabelText(t('cod.fees.fixed'))).toHaveValue('');
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
      fixedFeeMinor: '5000',
      percentFeeBps: 0,
      effectiveFrom: '2020-01-01',
      basedOnVersion: 0,
    });
  });
});

describe('order settlement panel (FR-040)', () => {
  const order = { id: ORDER_ID, paymentMethod: 'COD' } as Order;
  const shipment = {
    id: SHIPMENT_ID,
    trackingNumber: 'FX0001',
    carrierDisplayName: 'Fictional Courier',
  } as Shipment;
  const settlement: ShipmentSettlement = {
    shipmentId: SHIPMENT_ID,
    orderId: ORDER_ID,
    isCod: true,
    expected: null,
    expectationReasons: ['FEE_UNKNOWN'],
    settlement: { status: 'EXPECTATION_UNKNOWN', allocatedMinor: '0' },
    provisional: { status: 'EXPECTATION_UNKNOWN', allocatedMinor: '0' },
    finalSettlement: false,
    windowElapsed: false,
    deliveredOn: '2026-11-10',
    entries: [],
  };
  const panelApi = (url: string) => {
    if (url.startsWith(`/api/v1/workspaces/${WS}/shipments?`))
      return json({ data: [shipment], page: { nextCursor: null, limit: 50 } });
    if (url === `/api/v1/workspaces/${WS}/shipments/${SHIPMENT_ID}/settlement`)
      return json({ data: settlement });
    return undefined;
  };

  it('shows OPERATIONS_MANAGER the shipment settlement and why the expectation is unknown', async () => {
    mockFetch(panelApi);
    renderAt(
      `/w/${WS}/orders/${ORDER_ID}`,
      'OPERATIONS_MANAGER',
      'orders/:orderId',
      <CodSettlementPanel order={order} />,
    );
    expect(await screen.findByText(t('cod.settlement.EXPECTATION_UNKNOWN'))).toBeVisible();
    expect(
      screen.getByText(t('cod.settle.unknownBecause', { reasons: t('cod.reason.FEE_UNKNOWN') })),
    ).toBeVisible();
  });

  it('is absent for SUPPORT_AGENT and never asks the API', async () => {
    const calls = mockFetch(panelApi);
    renderAt(
      `/w/${WS}/orders/${ORDER_ID}`,
      'SUPPORT_AGENT',
      'orders/:orderId',
      <CodSettlementPanel order={order} />,
    );
    await waitFor(() => expect(calls.some((c) => c.url.includes('/auth/session'))).toBe(true));
    expect(screen.queryByText(t('cod.settle.title'))).toBeNull();
    expect(calls.some((c) => c.url.includes('/settlement'))).toBe(false);
  });
});
