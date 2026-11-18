import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { Outlet, RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Return, ReturnPolicy, Returnable, Role } from '@orderbridge/contracts';
import { t } from '../../i18n';
import type { WorkspaceOutletContext } from '../../layout/AppShell';
import { formatMoney } from '../orders/money';
import { ReturnPolicySettings } from '../settings/ReturnPolicySettings';
import { CreateReturnPage } from './CreateReturnPage';
import { ReturnDetailPage } from './ReturnDetailPage';
import { ReturnsListPage } from './ReturnsListPage';

/** Fictional data only. Every check here is repeated by the API (returns.int.test.ts). */
const WS = '00000000-0000-4000-8000-000000000001';
const ORDER_ID = '00000000-0000-4000-8000-0000000000a1';
const RETURN_ID = '00000000-0000-4000-8000-0000000000e1';
const ITEM_A = '00000000-0000-4000-8000-0000000000d1';
const ITEM_B = '00000000-0000-4000-8000-0000000000d2';
const RITEM_A = '00000000-0000-4000-8000-0000000000f1';
const USER_ID = '00000000-0000-4000-8000-0000000000aa';

type Handler = (
  url: string,
  method: string,
  init: RequestInit | undefined,
) => Response | Promise<Response>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const problem = (
  status: number,
  code: string,
  errors: { pointer: string; code: string; message: string }[] = [],
) =>
  new Response(
    JSON.stringify({
      type: 'x',
      title: 'x',
      status,
      code,
      detail: 'x',
      instance: 'urn:request:r1',
      errors,
    }),
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );

function mockFetch(handler: Handler) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (method === 'GET' && url === `/api/v1/workspaces/${WS}`) {
      return json({
        data: {
          id: WS,
          name: 'Fictional Store',
          timezone: 'Africa/Cairo',
          version: 1,
          myRole: 'OWNER',
        },
      });
    }
    return handler(url, method, init);
  });
  vi.stubGlobal('fetch', fetchMock);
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
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

function ret(overrides: Partial<Return> = {}): Return {
  return {
    id: RETURN_ID,
    returnNumber: 1001,
    orderId: ORDER_ID,
    orderNumber: 1042,
    paymentMethod: 'COD',
    status: 'ELIGIBILITY_REVIEW',
    customerName: 'Fictional Customer',
    phoneMasked: '•••• 4567',
    deliveryBasis: 'DELIVERED_SHIPMENT',
    overrideReason: null,
    deliveredAt: '2026-11-05T10:00:00.000Z',
    windowDays: 14,
    outsideWindow: false,
    returnShipment: null,
    receiptMethod: null,
    rejectionReasonCode: null,
    approvedAt: null,
    receivedAt: null,
    inspectedAt: null,
    resolvedAt: null,
    closedAt: null,
    createdByUserId: USER_ID,
    createdByDisplayName: 'Fictional Agent',
    createdAt: '2026-11-08T09:00:00.000Z',
    updatedAt: '2026-11-08T09:00:00.000Z',
    version: 1,
    requireInspection: true,
    items: [
      {
        id: RITEM_A,
        orderItemId: ITEM_A,
        lineNo: 1,
        sku: 'MUG-01',
        name: 'Ceramic mug',
        orderedQty: 2,
        deliveredQty: 2,
        reservedByOtherReturns: 0,
        requestedQty: 1,
        approvedQty: null,
        receivedQty: null,
        condition: null,
        reasonCode: 'DEFECTIVE',
        reasonNote: null,
        unitPriceMinor: '45000',
      },
    ],
    currentResolution: null,
    resolutions: [],
    refundCap: { itemsMinor: '0', shippingMinor: '5000', currency: 'EGP' },
    events: [
      {
        id: '00000000-0000-4000-8000-000000000e01',
        action: 'REQUESTED',
        fromStatus: null,
        toStatus: 'REQUESTED',
        actorType: 'USER',
        actorDisplayName: 'Fictional Agent',
        reason: null,
        occurredAt: '2026-11-08T09:00:00.000Z',
      },
    ],
    notes: [],
    allowedActions: ['APPROVE', 'REJECT', 'CANCEL', 'ADD_NOTE'],
    linkableShipments: [],
    ...overrides,
  };
}

function returnable(overrides: Partial<Returnable> = {}): Returnable {
  return {
    orderId: ORDER_ID,
    orderNumber: 1042,
    eligibility: 'DELIVERED',
    deliveredAt: '2026-11-05T10:00:00.000Z',
    windowDays: 14,
    outsideWindow: false,
    canOverride: false,
    items: [
      {
        orderItemId: ITEM_A,
        lineNo: 1,
        sku: 'MUG-01',
        name: 'Ceramic mug',
        orderedQty: 2,
        deliveredQty: 2,
        reservedQty: 1,
        returnableQty: 1,
      },
      {
        orderItemId: ITEM_B,
        lineNo: 2,
        sku: null,
        name: 'Gift wrap',
        orderedQty: 1,
        deliveredQty: 1,
        reservedQty: 0,
        returnableQty: 1,
      },
    ],
    ...overrides,
  };
}

const DETAIL = `/w/${WS}/returns/${RETURN_ID}`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Return detail (SCR-12)', () => {
  it('shows only the actions the API allows, and nothing to do for a VIEWER', async () => {
    mockFetch(() => json({ data: ret({ allowedActions: [] }) }));
    renderAt(DETAIL, 'VIEWER', 'returns/:returnId', <ReturnDetailPage />);
    expect(await screen.findByText(t('ret.detail.noActions'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('ret.cmd.APPROVE') })).toBeNull();
    // No note form without ADD_NOTE.
    expect(screen.queryByRole('button', { name: t('ret.cmd.ADD_NOTE') })).toBeNull();
  });

  it('before approval says the refund limits are not set yet, not EGP 0.00 (M4 F-14)', async () => {
    mockFetch(() => json({ data: ret({ allowedActions: [] }) }));
    renderAt(DETAIL, 'VIEWER', 'returns/:returnId', <ReturnDetailPage />);
    expect(await screen.findByText(t('ret.res.capsPending'))).toBeInTheDocument();
    expect(screen.queryByText(`${t('ret.res.caps')} · ${t('ret.res.capItems')}`)).toBeNull();
    expect(screen.getAllByText(t('ret.notInspected')).length).toBeGreaterThan(0);
  });

  it('approves with the version it saw and announces the result', async () => {
    const user = userEvent.setup();
    const calls = mockFetch((url, method) =>
      method === 'POST' && url.endsWith('/transitions')
        ? json({ data: ret({ status: 'APPROVED', version: 2, allowedActions: ['RECEIVE'] }) })
        : json({ data: ret() }),
    );
    renderAt(DETAIL, 'OPERATIONS_MANAGER', 'returns/:returnId', <ReturnDetailPage />);
    await user.click(await screen.findByRole('button', { name: t('ret.cmd.APPROVE') }));
    expect(
      await screen.findByText(t('ret.detail.saved', { action: t('ret.cmd.APPROVE') })),
    ).toBeInTheDocument();
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.body).toEqual({ action: 'APPROVE', expectedVersion: 1 });
  });

  it('requires a rejection reason code before sending a rejection', async () => {
    const user = userEvent.setup();
    const calls = mockFetch(() => json({ data: ret() }));
    renderAt(DETAIL, 'OWNER', 'returns/:returnId', <ReturnDetailPage />);
    await user.click(await screen.findByRole('button', { name: t('ret.cmd.REJECT') }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: t('ret.form.save') }));
    expect(within(dialog).getAllByText(t('ret.form.required')).length).toBeGreaterThan(0);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });

  it('on a version conflict says so and loads the latest return', async () => {
    const user = userEvent.setup();
    let gets = 0;
    mockFetch((url, method) => {
      if (method === 'POST') return problem(409, 'VERSION_CONFLICT');
      gets += 1;
      return json({ data: ret({ version: gets }) });
    });
    renderAt(DETAIL, 'OWNER', 'returns/:returnId', <ReturnDetailPage />);
    await user.click(await screen.findByRole('button', { name: t('ret.cmd.APPROVE') }));
    expect(await screen.findByText(t('ret.detail.conflict'))).toBeInTheDocument();
    await waitFor(() => expect(gets).toBeGreaterThanOrEqual(2));
  });

  it('stops a refund decision above the cap before it is sent, in money not piasters', async () => {
    const user = userEvent.setup();
    const inspected = ret({
      status: 'INSPECTED',
      items: [{ ...ret().items[0]!, approvedQty: 1, receivedQty: 1, condition: 'SELLABLE' }],
      refundCap: { itemsMinor: '42750', shippingMinor: '5000', currency: 'EGP' },
      allowedActions: ['RECORD_RESOLUTION', 'ADD_NOTE'],
    });
    const calls = mockFetch(() => json({ data: inspected }));
    renderAt(DETAIL, 'FINANCE', 'returns/:returnId', <ReturnDetailPage />);
    await user.click(await screen.findByRole('button', { name: t('ret.cmd.RECORD_RESOLUTION') }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText(t('ret.res.type')), 'REFUND_DECISION');
    await user.type(within(dialog).getByLabelText(t('ret.res.items')), '427.51');
    await user.click(within(dialog).getByRole('button', { name: t('ret.form.save') }));
    // Intl puts a no-break space after the currency code, so whitespace is matched loosely.
    const capText = t('ret.res.overCap', { cap: formatMoney('42750') });
    const pattern = new RegExp(
      capText
        .split(/\s+/)
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('\\s+'),
    );
    const field = within(dialog).getByLabelText(t('ret.res.items'));
    expect(field).toHaveAccessibleDescription(expect.stringMatching(pattern));
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });

  it('records a refund decision in exact minor units and says no money moved', async () => {
    const user = userEvent.setup();
    const inspected = ret({
      status: 'INSPECTED',
      version: 4,
      items: [{ ...ret().items[0]!, approvedQty: 1, receivedQty: 1, condition: 'SELLABLE' }],
      refundCap: { itemsMinor: '42750', shippingMinor: '5000', currency: 'EGP' },
      allowedActions: ['RECORD_RESOLUTION'],
    });
    const calls = mockFetch((url, method) =>
      method === 'POST' && url.endsWith('/resolution')
        ? json({ data: { ...inspected, status: 'RESOLUTION_RECORDED', version: 5 } })
        : json({ data: inspected }),
    );
    renderAt(DETAIL, 'FINANCE', 'returns/:returnId', <ReturnDetailPage />);
    await user.click(await screen.findByRole('button', { name: t('ret.cmd.RECORD_RESOLUTION') }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText(t('ret.res.type')), 'REFUND_DECISION');
    await user.type(within(dialog).getByLabelText(t('ret.res.items')), '427.50');
    await user.type(within(dialog).getByLabelText(t('ret.res.shipping')), '20');
    await user.click(within(dialog).getByRole('button', { name: t('ret.form.save') }));
    expect(await screen.findByText(t('ret.res.noMoney'))).toBeInTheDocument();
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.body).toEqual({
      type: 'REFUND_DECISION',
      refundDecisionMinor: '42750',
      shippingRefundDecisionMinor: '2000',
      expectedVersion: 4,
    });
  });

  it('will not record more units received than were approved', async () => {
    const user = userEvent.setup();
    const approved = ret({
      status: 'APPROVED',
      items: [{ ...ret().items[0]!, approvedQty: 1 }],
      allowedActions: ['RECEIVE'],
    });
    const calls = mockFetch(() => json({ data: approved }));
    renderAt(DETAIL, 'SUPPORT_AGENT', 'returns/:returnId', <ReturnDetailPage />);
    await user.click(await screen.findByRole('button', { name: t('ret.cmd.RECEIVE') }));
    const dialog = await screen.findByRole('dialog');
    const qty = within(dialog).getByLabelText(t('ret.receipt.qty', { name: 'Ceramic mug' }));
    await user.clear(qty);
    await user.type(qty, '2');
    await user.click(within(dialog).getByRole('button', { name: t('ret.form.save') }));
    expect(within(dialog).getByText(t('ret.receipt.tooMany', { count: 1 }))).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });
});

describe('Start a return (SCR-12 create)', () => {
  it('sends only the chosen lines and blocks quantities above what is returnable', async () => {
    const user = userEvent.setup();
    const calls = mockFetch((url, method) => {
      if (method === 'POST') return json({ data: ret() }, 201);
      return json({ data: returnable() });
    });
    const router = renderAt(
      `/w/${WS}/orders/${ORDER_ID}/returns/new`,
      'SUPPORT_AGENT',
      'orders/:orderId/returns/new',
      <CreateReturnPage />,
    );
    const qty = await screen.findByLabelText(t('ret.create.qty', { name: 'Ceramic mug' }));
    await user.clear(qty);
    await user.type(qty, '2');
    await user.selectOptions(
      screen.getByLabelText(t('ret.create.reason', { name: 'Ceramic mug' })),
      'DEFECTIVE',
    );
    await user.click(screen.getByRole('button', { name: t('ret.create.submit') }));
    expect(screen.getByText(t('ret.create.tooMany', { count: 1 }))).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);

    await user.clear(qty);
    await user.type(qty, '1');
    await user.click(screen.getByRole('button', { name: t('ret.create.submit') }));
    await waitFor(() => expect(router.state.location.pathname).toBe(DETAIL));
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.url).toBe(`/api/v1/workspaces/${WS}/orders/${ORDER_ID}/returns`);
    expect(post?.body).toEqual({
      items: [{ orderItemId: ITEM_A, quantity: 1, reasonCode: 'DEFECTIVE' }],
    });
  });

  it('explains why an undelivered order cannot start a return and offers no form', async () => {
    mockFetch(() =>
      json({ data: returnable({ eligibility: 'SHIPMENT_IN_PROGRESS', deliveredAt: null }) }),
    );
    renderAt(
      `/w/${WS}/orders/${ORDER_ID}/returns/new`,
      'SUPPORT_AGENT',
      'orders/:orderId/returns/new',
      <CreateReturnPage />,
    );
    expect(
      await screen.findByText(t('ret.create.eligibility.SHIPMENT_IN_PROGRESS')),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('ret.create.submit') })).toBeNull();
  });

  it('lets a manager override missing delivery evidence only with a reason', async () => {
    const user = userEvent.setup();
    const calls = mockFetch((url, method) =>
      method === 'POST'
        ? json({ data: ret() }, 201)
        : json({
            data: returnable({
              eligibility: 'NOT_DELIVERED',
              deliveredAt: null,
              canOverride: true,
            }),
          }),
    );
    renderAt(
      `/w/${WS}/orders/${ORDER_ID}/returns/new`,
      'OPERATIONS_MANAGER',
      'orders/:orderId/returns/new',
      <CreateReturnPage />,
    );
    const qty = await screen.findByLabelText(t('ret.create.qty', { name: 'Gift wrap' }));
    await user.clear(qty);
    await user.type(qty, '1');
    await user.selectOptions(
      screen.getByLabelText(t('ret.create.reason', { name: 'Gift wrap' })),
      'CHANGED_MIND',
    );
    await user.click(screen.getByRole('button', { name: t('ret.create.submit') }));
    expect(screen.getByText(t('ret.form.required'))).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);

    await user.type(
      screen.getByLabelText(t('ret.create.overrideReason')),
      'Customer brought it to the shop',
    );
    await user.click(screen.getByRole('button', { name: t('ret.create.submit') }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1));
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
      deliveryOverrideReason: 'Customer brought it to the shop',
    });
  });
});

describe('Returns list (SCR-11)', () => {
  it('shows tab counts and sends the chosen tab to the API', async () => {
    const user = userEvent.setup();
    const calls = mockFetch(() =>
      json({
        data: [],
        counts: {
          needs_review: 3,
          in_progress: 1,
          received: 0,
          resolution: 2,
          closed: 5,
          all: 11,
        },
        page: { nextCursor: null, hasMore: false, limit: 50 },
      }),
    );
    renderAt(`/w/${WS}/returns`, 'VIEWER', 'returns', <ReturnsListPage />);
    const tab = await screen.findByRole('tab', {
      name: t('ret.tabCount', { label: t('ret.tab.resolution'), count: 2 }),
    });
    expect(screen.queryByRole('button', { name: new RegExp(t('export.csv')) })).toBeNull();
    await user.click(tab);
    await waitFor(() =>
      expect(
        calls.some((c) => c.url.includes('/returns?') && c.url.includes('view=resolution')),
      ).toBe(true),
    );
  });

  it('says the tab is empty, not the workspace, when other tabs hold returns', async () => {
    mockFetch(() =>
      json({
        data: [],
        counts: { needs_review: 0, in_progress: 1, received: 0, resolution: 0, closed: 0, all: 1 },
        page: { nextCursor: null, hasMore: false, limit: 50 },
      }),
    );
    renderAt(`/w/${WS}/returns`, 'VIEWER', 'returns', <ReturnsListPage />);
    expect(await screen.findByText(t('ret.emptyView', { count: 1 }))).toBeInTheDocument();
    expect(screen.queryByText(t('ret.empty'))).toBeNull();
  });

  it('exports the chosen tab as CSV for a manager, not for a viewer (FR-052)', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: vi.fn(() => 'blob:fictional'),
        revokeObjectURL: vi.fn(),
      }),
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const empty = {
      data: [],
      counts: { needs_review: 0, in_progress: 0, received: 0, resolution: 2, closed: 0, all: 2 },
      page: { nextCursor: null, hasMore: false, limit: 50 },
    };
    const calls = mockFetch((url) =>
      url.includes('/returns/export')
        ? new Response('return_number', {
            status: 200,
            headers: { 'Content-Disposition': 'attachment; filename=returns-2026-11-18.csv' },
          })
        : json(empty),
    );
    renderAt(`/w/${WS}/returns`, 'OPERATIONS_MANAGER', 'returns', <ReturnsListPage />);
    await user.click(
      await screen.findByRole('tab', {
        name: t('ret.tabCount', { label: t('ret.tab.resolution'), count: 2 }),
      }),
    );
    await user.click(screen.getByRole('button', { name: new RegExp(t('export.csv')) }));
    expect(
      await screen.findByText(t('export.done', { file: 'returns-2026-11-18.csv' })),
    ).toBeInTheDocument();
    const exported = calls.find((c) => c.url.includes('/returns/export'));
    const query = new URL(exported?.url ?? '', 'http://x').searchParams;
    expect(query.get('view')).toBe('resolution');
    expect(query.has('limit')).toBe(false);
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
  });
});

describe('Return policy settings (FR-036)', () => {
  const policy = (overrides: Partial<ReturnPolicy> = {}): ReturnPolicy => ({
    windowDays: 14,
    requireInspection: true,
    isDefault: true,
    version: 0,
    updatedAt: null,
    canEdit: false,
    ...overrides,
  });

  it('is read-only for roles other than OWNER and never claims legal rights', async () => {
    mockFetch(() => json({ data: policy() }));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ReturnPolicySettings workspaceId={WS} timezone="Africa/Cairo" />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(t('policy.readOnly'))).toBeInTheDocument();
    expect(screen.getByText(t('policy.intro'))).toBeInTheDocument();
    expect(screen.getByLabelText(t('policy.windowDays'))).toBeDisabled();
    expect(screen.queryByRole('button', { name: t('policy.save') })).toBeNull();
  });

  it('lets the OWNER save with the version they saw', async () => {
    const user = userEvent.setup();
    const calls = mockFetch((url, method) =>
      method === 'PUT'
        ? json({ data: policy({ windowDays: 30, isDefault: false, version: 1, canEdit: true }) })
        : json({ data: policy({ canEdit: true }) }),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ReturnPolicySettings workspaceId={WS} timezone="Africa/Cairo" />
      </QueryClientProvider>,
    );
    const days = await screen.findByLabelText(t('policy.windowDays'));
    await user.clear(days);
    await user.type(days, '30');
    await user.click(screen.getByRole('button', { name: t('policy.save') }));
    expect(await screen.findByText(t('policy.saved'))).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
      windowDays: 30,
      requireInspection: true,
      expectedVersion: 0,
    });
  });
});
