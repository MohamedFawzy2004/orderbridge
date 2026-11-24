import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { Outlet, RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ORDER_IMPORT_TEMPLATE_HEADERS,
  type ImportBatch,
  type MappingProfile,
  type Order,
  type Role,
} from '@orderbridge/contracts';
import { setStepUpHandler } from '../../api/client';
import { t } from '../../i18n';
import type { WorkspaceOutletContext } from '../../layout/AppShell';
import { ImportWizardPage } from './ImportWizardPage';
import { OrderDetailPage } from './OrderDetailPage';
import { OrderCreatePage } from './OrderFormPage';
import { OrdersListPage } from './OrdersListPage';
import { formatMoney, inputToMinor, minorToInput } from './money';
import { isoToZonedLocal, zonedLocalToIso } from './zoned';

const WS = '00000000-0000-4000-8000-000000000001';
const ORDER_ID = '00000000-0000-4000-8000-0000000000a1';
const CUSTOMER_ID = '00000000-0000-4000-8000-0000000000c1';
const BATCH_ID = '00000000-0000-4000-8000-0000000000b1';

type Handler = (
  url: string,
  method: string,
  init: RequestInit | undefined,
) => Response | Promise<Response>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const problem = (status: number, code: string, detail = 'x') =>
  new Response(
    JSON.stringify({ type: 'x', title: 'x', status, code, detail, instance: 'urn:request:r1' }),
    {
      status,
      headers: { 'Content-Type': 'application/problem+json' },
    },
  );

/** Routes the page's fetches; the workspace lookup is answered for every test. */
function mockFetch(handler: Handler, options: { exceptions?: unknown[] } = {}) {
  const calls: { url: string; method: string; init: RequestInit | undefined }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ url, method, init });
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
    // M3 panels on these screens (shipments, open issues, carrier filter): empty unless a test says otherwise.
    if (method === 'GET' && url.startsWith(`/api/v1/workspaces/${WS}/shipments?`)) {
      return json({ data: [], page: { nextCursor: null, hasMore: false, limit: 50 } });
    }
    if (method === 'GET' && url.startsWith(`/api/v1/workspaces/${WS}/exceptions?`)) {
      return json({
        data: options.exceptions ?? [],
        counts: { all: 0, mine: 0, unassigned: 0, breached: 0, snoozed: 0 },
        page: { nextCursor: null, hasMore: false, limit: 50 },
        asOf: new Date().toISOString(),
      });
    }
    // M4 returns panel on the order detail: empty unless a test says otherwise.
    if (method === 'GET' && url.startsWith(`/api/v1/workspaces/${WS}/returns?`)) {
      return json({
        data: [],
        counts: {
          needs_review: 0,
          in_progress: 0,
          received: 0,
          resolution: 0,
          closed: 0,
          all: 0,
        },
        page: { nextCursor: null, hasMore: false, limit: 50 },
      });
    }
    if (method === 'GET' && url === `/api/v1/workspaces/${WS}/carrier-accounts`) {
      return json({ data: [] });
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
  // A data router, as in the app (router.tsx), so navigation blockers work in tests.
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

function order(overrides: Partial<Order> = {}): Order {
  return {
    id: ORDER_ID,
    orderNumber: 1001,
    source: 'MANUAL',
    externalId: null,
    importBatchId: null,
    status: 'DRAFT',
    heldFromStatus: null,
    paymentMethod: 'COD',
    placedAt: '2026-11-01T08:00:00.000Z',
    createdAt: '2026-11-01T08:00:00.000Z',
    updatedAt: '2026-11-01T08:00:00.000Z',
    version: 1,
    customer: {
      id: CUSTOMER_ID,
      displayName: 'Fictional Customer',
      phoneMasked: '+20 1•• ••• •678',
      address: { city: 'Cairo', governorate: 'Cairo', hasStreetLine: true },
      addressFromOrder: true,
    },
    items: [
      {
        id: '00000000-0000-4000-8000-0000000000d1',
        lineNo: 1,
        sku: 'FX-1',
        name: 'Fictional mug',
        quantity: 1,
        unitPriceMinor: '100000',
        lineTotalMinor: '100000',
      },
    ],
    amounts: {
      itemsSubtotalMinor: '100000',
      shippingChargedToCustomerMinor: '0',
      discountMinor: '0',
      orderTotalMinor: '100000',
      codAmountDueMinor: '100000',
      prepaidAmountMinor: '0',
      currency: 'EGP',
      totalsConsistent: true,
    },
    allowedTransitions: ['CONFIRMED', 'CANCELLED'],
    reasonRequiredFor: ['CANCELLED'],
    capabilities: {
      canEdit: true,
      canAddNote: true,
      canRevealPii: true,
      canAddShipment: true,
      canCreateReturn: false,
      canAnonymizeCustomer: false,
    },
    ...overrides,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('money on screen (NFR-019)', () => {
  it('shows EGP 1,000.00 for 100000 minor units and parses typed amounts exactly', () => {
    expect(formatMoney('100000')).toMatch(/1,000\.00/);
    expect(formatMoney('100000')).toMatch(/EGP/);
    expect(formatMoney('123456789012345')).toMatch(/1,234,567,890,123\.45/);
    expect(inputToMinor('1,000.50')).toEqual({ ok: true, minor: '100050' });
    expect(inputToMinor('0.1')).toEqual({ ok: true, minor: '10' });
    expect(inputToMinor('1.005')).toEqual({ ok: false, message: t('orderForm.tooManyDecimals') });
    expect(inputToMinor('-5')).toMatchObject({ ok: false });
    expect(inputToMinor('', false)).toEqual({ ok: true, minor: '0' });
    expect(minorToInput('100050')).toBe('1000.50');
  });
});

describe('workspace time zone', () => {
  it('reads wall-clock input in Africa/Cairo, including summer time', () => {
    expect(zonedLocalToIso('2026-11-01T10:00', 'Africa/Cairo')).toBe('2026-11-01T10:00:00+02:00');
    expect(zonedLocalToIso('2026-07-01T10:00', 'Africa/Cairo')).toBe('2026-07-01T10:00:00+03:00');
    expect(zonedLocalToIso('not a date', 'Africa/Cairo')).toBeNull();
    expect(isoToZonedLocal('2026-11-01T08:00:00Z', 'Africa/Cairo')).toBe('2026-11-01T10:00');
  });
});

describe('create order (SCR-07)', () => {
  it('sends exact minor units once, with an idempotency key, however often Save is pressed', async () => {
    const user = userEvent.setup();
    let release: (r: Response) => void = () => {};
    const calls = mockFetch((url, method) => {
      if (method === 'POST' && url.endsWith(`/workspaces/${WS}/orders`)) {
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      }
      return json({ data: order() });
    });
    renderAt(`/w/${WS}/orders/new`, 'OWNER', 'orders/new', <OrderCreatePage />);

    await user.type(await screen.findByLabelText(t('orderForm.name')), 'Fictional Customer');
    await user.type(screen.getByLabelText(t('orderForm.itemName')), 'Fictional mug');
    await user.type(screen.getByLabelText(t('orderForm.itemPrice')), '1,000');
    expect(screen.getByText(/but the order total is/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('orderForm.useTotal') }));
    expect(screen.getByText(t('orderForm.summaryOk'))).toBeInTheDocument();

    const save = screen.getByRole('button', { name: t('orderForm.save') });
    await user.click(save);
    await user.click(screen.getByRole('button', { name: t('orderForm.saving') }));
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts).toHaveLength(1);
    const body = JSON.parse(String(posts[0]?.init?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      items: [{ name: 'Fictional mug', quantity: 1, unitPriceMinor: '100000' }],
      codAmountDueMinor: '100000',
      prepaidAmountMinor: '0',
      currency: 'EGP',
    });
    expect(String(body.placedAt)).toMatch(/[+-]0[23]:00$/);
    const headers = posts[0]?.init?.headers as Record<string, string>;
    expect(headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    release(json({ data: order() }, 201));
    expect(await screen.findByText('other page')).toBeInTheDocument();
  });

  it('refuses a third decimal place without rounding and without calling the API', async () => {
    const user = userEvent.setup();
    const calls = mockFetch(() => json({}));
    renderAt(`/w/${WS}/orders/new`, 'OWNER', 'orders/new', <OrderCreatePage />);
    await user.type(await screen.findByLabelText(t('orderForm.name')), 'Fictional Customer');
    await user.type(screen.getByLabelText(t('orderForm.itemName')), 'Fictional mug');
    await user.type(screen.getByLabelText(t('orderForm.itemPrice')), '10.005');
    await user.click(screen.getByRole('button', { name: t('orderForm.save') }));
    const summary = await screen.findByRole('alert');
    expect(summary).toHaveTextContent(t('orderForm.tooManyDecimals'));
    await waitFor(() => expect(summary).toHaveFocus());
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });
});

describe('order detail (SCR-08)', () => {
  it('shows masked contact details only, and no actions, when the server grants none', async () => {
    mockFetch((url) =>
      url.includes('/timeline')
        ? json({ data: [], page: { nextCursor: null, hasMore: false, limit: 50 } })
        : json({
            data: order({
              status: 'CONFIRMED',
              allowedTransitions: [],
              capabilities: {
                canEdit: false,
                canAddNote: false,
                canRevealPii: false,
                canAddShipment: false,
                canCreateReturn: false,
                canAnonymizeCustomer: false,
              },
            }),
          }),
    );
    renderAt(`/w/${WS}/orders/${ORDER_ID}`, 'VIEWER', 'orders/:orderId', <OrderDetailPage />);
    expect(await screen.findByText('+20 1•• ••• •678')).toBeInTheDocument();
    expect(
      screen.getByText(t('order.addressMasked', { place: 'Cairo, Cairo' })),
    ).toBeInTheDocument();
    expect(screen.getByText(t('order.revealDenied'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('order.reveal') })).toBeNull();
    expect(screen.getByText(t('order.noActions'))).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: t('order.edit') })).toBeNull();
    // Money panel: three amounts of 1,000.00. The phone item card (a list item) repeats the unit
    // price and line total, so it is counted on its own.
    const money = within(screen.getByRole('region', { name: t('order.money') }));
    expect(money.getAllByText(/^EGP\s1,000\.00$/, { selector: 'dd' })).toHaveLength(3);
    const items = within(screen.getByRole('region', { name: t('order.items') }));
    const lines = items.getAllByText(/^EGP\s1,000\.00$/, { selector: 'dd' });
    expect(lines.filter((el) => el.closest('li'))).toHaveLength(2);
    // The header summary repeats the order total from the same server field.
    const summary = within(screen.getByRole('group', { name: t('px.order.summary') }));
    expect(summary.getByText(t('px.order.total')).nextSibling).toHaveTextContent('EGP 1,000.00');
    // The Activity tab: no note form for a role that cannot add notes.
    await userEvent.click(screen.getByRole('tab', { name: t('px.order.tab.activity') }));
    expect(await screen.findByRole('tabpanel', { name: t('px.order.tab.activity') })).toBeTruthy();
    expect(screen.queryByLabelText(t('order.notes.add'))).toBeNull();
  });

  it('reveals on request only, through the audited endpoint', async () => {
    const user = userEvent.setup();
    const calls = mockFetch((url, method) => {
      // D-5: from an order page the reveal names the order, so its own delivery address comes back.
      if (
        method === 'POST' &&
        url.endsWith(`/customers/${CUSTOMER_ID}/reveal?orderId=${ORDER_ID}`)
      ) {
        return json({
          data: {
            phone: '+20 10 0123 4678',
            phoneRaw: '01001234678',
            address: { line1: '1 Fictional St', city: 'Cairo', governorate: 'Cairo' },
          },
        });
      }
      return url.includes('/timeline')
        ? json({ data: [], page: { nextCursor: null, hasMore: false, limit: 50 } })
        : json({ data: order() });
    });
    renderAt(`/w/${WS}/orders/${ORDER_ID}`, 'OWNER', 'orders/:orderId', <OrderDetailPage />);
    await user.click(await screen.findByRole('button', { name: t('order.reveal') }));
    expect(await screen.findByText('+20 10 0123 4678')).toBeInTheDocument();
    expect(screen.getByText(t('order.revealNote'))).toBeInTheDocument();
    expect(calls.filter((c) => c.url.includes('/reveal'))).toHaveLength(1);
    // This order has its own delivery address: no "customer's current address" label.
    expect(screen.queryByText(t('order.addressFromCustomer'))).toBeNull();
  });

  it('labels the address of an order created before per-order addresses (D-5)', async () => {
    mockFetch((url) =>
      url.includes('/timeline')
        ? json({ data: [], page: { nextCursor: null, hasMore: false, limit: 50 } })
        : json({
            data: order({ customer: { ...order().customer, addressFromOrder: false } }),
          }),
    );
    renderAt(`/w/${WS}/orders/${ORDER_ID}`, 'OWNER', 'orders/:orderId', <OrderDetailPage />);
    expect(await screen.findByText(t('order.addressFromCustomer'))).toBeInTheDocument();
  });

  it('anonymizes the customer only after ANONYMIZE is typed, once, with an idempotency key (FR-054)', async () => {
    const user = userEvent.setup();
    let anonymized = false;
    const base = order();
    const calls = mockFetch((url, method) => {
      if (method === 'POST' && url.endsWith(`/customers/${CUSTOMER_ID}/anonymize`)) {
        anonymized = true;
        return json({
          data: {
            customerId: CUSTOMER_ID,
            anonymizedAt: '2026-11-18T08:00:00.000Z',
            alreadyAnonymized: false,
            orders: 2,
            inboxRedacted: 1,
            inboxPending: 1,
            importRowsCleared: 0,
          },
        });
      }
      if (url.includes('/timeline'))
        return json({ data: [], page: { nextCursor: null, hasMore: false, limit: 50 } });
      return json({
        data: order({
          customer: anonymized
            ? {
                id: CUSTOMER_ID,
                displayName: 'Anonymized customer',
                phoneMasked: null,
                address: null,
                addressFromOrder: true,
              }
            : base.customer,
          capabilities: { ...base.capabilities, canAnonymizeCustomer: !anonymized },
        }),
      });
    });
    renderAt(`/w/${WS}/orders/${ORDER_ID}`, 'OWNER', 'orders/:orderId', <OrderDetailPage />);
    await user.click(await screen.findByRole('button', { name: t('privacy.anonymize') }));
    const dialog = await screen.findByRole('dialog', { name: t('privacy.anonymize.title') });
    await user.type(
      within(dialog).getByLabelText(t('privacy.anonymize.confirmLabel')),
      'anonymize',
    );
    await user.click(within(dialog).getByRole('button', { name: t('privacy.anonymize.submit') }));
    expect(
      await within(dialog).findByText(t('privacy.anonymize.confirmError')),
    ).toBeInTheDocument();
    expect(calls.filter((c) => c.url.endsWith('/anonymize'))).toHaveLength(0);

    const field = within(dialog).getByLabelText(t('privacy.anonymize.confirmLabel'));
    await user.clear(field);
    await user.type(field, 'ANONYMIZE');
    await user.click(within(dialog).getByRole('button', { name: t('privacy.anonymize.submit') }));
    expect(
      await screen.findByText(t('privacy.anonymize.done', { orders: 2, payloads: 1 })),
    ).toBeInTheDocument();
    expect(
      screen.getByText(t('privacy.anonymize.pendingPayloads', { count: 1 })),
    ).toBeInTheDocument();
    const sent = calls.filter((c) => c.url.endsWith('/anonymize'));
    expect(sent).toHaveLength(1);
    expect(JSON.parse(String(sent[0]!.init?.body))).toEqual({ confirm: 'ANONYMIZE' });
    expect(new Headers(sent[0]!.init?.headers).get('Idempotency-Key')).toMatch(/.{16,}/);
    // The order reloads with the tombstone.
    expect(await screen.findByText('Anonymized customer')).toBeInTheDocument();
  });

  it('offers no anonymization when the server does not grant it', async () => {
    mockFetch((url) =>
      url.includes('/timeline')
        ? json({ data: [], page: { nextCursor: null, hasMore: false, limit: 50 } })
        : json({ data: order() }),
    );
    renderAt(
      `/w/${WS}/orders/${ORDER_ID}`,
      'OPERATIONS_MANAGER',
      'orders/:orderId',
      <OrderDetailPage />,
    );
    expect(await screen.findByRole('button', { name: t('order.reveal') })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('privacy.anonymize') })).toBeNull();
  });

  it('on a version conflict says so and loads the latest order', async () => {
    const user = userEvent.setup();
    let gets = 0;
    mockFetch((url, method) => {
      if (method === 'POST' && url.endsWith('/transitions'))
        return problem(409, 'VERSION_CONFLICT');
      if (url.includes('/timeline'))
        return json({ data: [], page: { nextCursor: null, hasMore: false, limit: 50 } });
      gets += 1;
      return json({ data: order({ version: gets }) });
    });
    renderAt(`/w/${WS}/orders/${ORDER_ID}`, 'OWNER', 'orders/:orderId', <OrderDetailPage />);
    const confirm = await screen.findByRole('button', {
      name: t('order.transition.to', { status: t('status.CONFIRMED') }),
    });
    await user.click(confirm);
    expect(await screen.findByText(t('order.conflict'))).toBeInTheDocument();
    await waitFor(() => expect(gets).toBeGreaterThanOrEqual(2));
  });

  it('shows an unresolved storefront conflict above the order, with a link to the issue', async () => {
    const issue = (n: number, status: string, title: string) => ({
      id: `00000000-0000-7000-8000-00000000000${n}`,
      exceptionNumber: n,
      type: 'STOREFRONT_CONFLICT',
      category: 'COMMERCIAL',
      severity: 'S2',
      status,
      title,
      assignee: null,
      slaDueAt: '2026-11-22T10:00:00.000Z',
      breachedAt: null,
      dueSoon: false,
      snoozedUntil: null,
      escalatedAt: null,
      createdAt: '2026-11-21T10:00:00.000Z',
      updatedAt: '2026-11-21T10:00:00.000Z',
      order: { id: ORDER_ID, orderNumber: 1001 },
      shipment: null,
      return: null,
      version: 1,
    });
    mockFetch(
      (url) =>
        url.includes('/timeline')
          ? json({ data: [], page: { nextCursor: null, hasMore: false, limit: 50 } })
          : json({ data: order({ status: 'PROCESSING' }) }),
      {
        exceptions: [
          issue(
            7,
            'OPEN',
            'The storefront cancelled an order that cannot be cancelled automatically',
          ),
          issue(8, 'RESOLVED', 'Two storefront versions share one modification time'),
        ],
      },
    );
    renderAt(
      `/w/${WS}/orders/${ORDER_ID}`,
      'OPERATIONS_MANAGER',
      'orders/:orderId',
      <OrderDetailPage />,
    );
    expect(await screen.findByText(t('exc.order.conflictTitle'))).toBeInTheDocument();
    const link = screen.getByRole('link', { name: t('exc.order.conflictLink', { number: 7 }) });
    expect(link).toHaveAttribute(
      'href',
      `/w/${WS}/action-center/00000000-0000-7000-8000-000000000007`,
    );
    expect(
      screen.queryByRole('link', { name: t('exc.order.conflictLink', { number: 8 }) }),
    ).toBeNull();
    expect(screen.getAllByText(t('exc.order.conflictTitle'))).toHaveLength(1);
  });

  it('shows no conflict banner when the order has no storefront conflict', async () => {
    mockFetch((url) =>
      url.includes('/timeline')
        ? json({ data: [], page: { nextCursor: null, hasMore: false, limit: 50 } })
        : json({ data: order({ status: 'PROCESSING' }) }),
    );
    renderAt(
      `/w/${WS}/orders/${ORDER_ID}`,
      'OPERATIONS_MANAGER',
      'orders/:orderId',
      <OrderDetailPage />,
    );
    expect(await screen.findByText(t('exc.order.none'))).toBeInTheDocument();
    expect(screen.queryByText(t('exc.order.conflictTitle'))).toBeNull();
  });

  it('asks for a reason before cancelling', async () => {
    const user = userEvent.setup();
    const calls = mockFetch((url) =>
      url.includes('/timeline')
        ? json({ data: [], page: { nextCursor: null, hasMore: false, limit: 50 } })
        : json({ data: order() }),
    );
    renderAt(`/w/${WS}/orders/${ORDER_ID}`, 'OWNER', 'orders/:orderId', <OrderDetailPage />);
    await user.click(
      await screen.findByRole('button', {
        name: t('order.transition.to', { status: t('status.CANCELLED') }),
      }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(t('order.transition.cancelWarning'));
    await user.click(within(dialog).getByRole('button', { name: t('order.transition.confirm') }));
    expect(within(dialog).getByText(t('order.transition.reasonRequired'))).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });
});

describe('orders list (SCR-06)', () => {
  it('asks the server to filter and count, and hides the phone filter from roles that cannot reveal', async () => {
    const calls = mockFetch(() =>
      json({
        data: [
          {
            id: ORDER_ID,
            orderNumber: 1001,
            source: 'CSV',
            externalId: 'FX-1',
            status: 'CONFIRMED',
            paymentMethod: 'COD',
            placedAt: '2026-11-01T08:00:00.000Z',
            updatedAt: '2026-11-01T08:00:00.000Z',
            customerName: 'Fictional Customer',
            phoneMasked: null,
            itemsCount: 1,
            codAmountDueMinor: '100000',
            orderTotalMinor: '100000',
            currency: 'EGP',
          },
        ],
        page: { nextCursor: null, hasMore: false, limit: 50, totalCount: 1 },
      }),
    );
    renderAt(
      `/w/${WS}/orders?status=CONFIRMED&from=2026-11-01`,
      'SUPPORT_AGENT',
      'orders',
      <OrdersListPage />,
    );
    expect(
      await screen.findByText(t('orders.resultCount', { count: 1 }), { exact: false }),
    ).toBeInTheDocument();
    const listCall = calls.find((c) => c.url.includes('/orders?'));
    const query = new URL(listCall?.url ?? '', 'http://x').searchParams;
    expect(query.get('status')).toBe('CONFIRMED');
    expect(query.get('limit')).toBe('50');
    expect(query.get('includeCount')).toBe('true');
    expect(query.get('from')).toBe('2026-11-01T00:00:00+02:00');
    expect(screen.queryByLabelText(t('orders.phoneLast4'))).toBeNull();
    expect(screen.getAllByText('#1001').length).toBeGreaterThan(0);
  });
});

const listItem = {
  id: ORDER_ID,
  orderNumber: 1001,
  source: 'CSV',
  externalId: 'FX-1',
  status: 'CONFIRMED',
  paymentMethod: 'COD',
  placedAt: '2026-11-01T08:00:00.000Z',
  updatedAt: '2026-11-01T08:00:00.000Z',
  customerName: 'Fictional Customer',
  phoneMasked: null,
  itemsCount: 1,
  codAmountDueMinor: '100000',
  orderTotalMinor: '100000',
  currency: 'EGP',
};
const listPage = {
  data: [listItem],
  page: { nextCursor: null, hasMore: false, limit: 50, totalCount: 1 },
};

describe('orders list: CSV export (FR-052, M7 D-6)', () => {
  const csv = () =>
    new Response('﻿order_number\r\n1001\r\n', {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename=orders-2026-11-18.csv',
      },
    });

  function stubDownload() {
    const created = vi.fn(() => 'blob:fictional');
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() }),
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    return { created, click };
  }

  it('exports with the screen’s filters, masked by default, contact details only on the audited opt-in', async () => {
    const user = userEvent.setup();
    const { click } = stubDownload();
    const calls = mockFetch((url) => (url.includes('/orders/export') ? csv() : json(listPage)));
    renderAt(
      `/w/${WS}/orders?status=CONFIRMED`,
      'OPERATIONS_MANAGER',
      'orders',
      <OrdersListPage />,
    );
    const trigger = await screen.findByRole('button', { name: new RegExp(t('export.csv')) });

    await user.click(trigger);
    await user.click(await screen.findByRole('menuitem', { name: new RegExp(t('export.masked')) }));
    expect(
      await screen.findByText(t('export.done', { file: 'orders-2026-11-18.csv' })),
    ).toBeInTheDocument();
    const masked = calls.filter((c) => c.url.includes('/orders/export'));
    expect(masked).toHaveLength(1);
    const maskedQuery = new URL(masked[0]?.url ?? '', 'http://x').searchParams;
    expect(maskedQuery.get('status')).toBe('CONFIRMED');
    expect(maskedQuery.has('includeContact')).toBe(false);
    expect(maskedQuery.has('limit')).toBe(false);
    expect(maskedQuery.has('cursor')).toBe(false);
    expect(click).toHaveBeenCalledTimes(1);

    await user.click(trigger);
    await user.click(
      await screen.findByRole('menuitem', { name: new RegExp(t('export.withContact')) }),
    );
    await waitFor(() =>
      expect(calls.filter((c) => c.url.includes('/orders/export'))).toHaveLength(2),
    );
    const full = calls.filter((c) => c.url.includes('/orders/export'))[1];
    expect(new URL(full?.url ?? '', 'http://x').searchParams.get('includeContact')).toBe('true');
    click.mockRestore();
  });

  it('asks for the authenticator code when the full-contact export needs step-up, then downloads', async () => {
    const user = userEvent.setup();
    const { click } = stubDownload();
    let exportCalls = 0;
    mockFetch((url) => {
      if (!url.includes('/orders/export')) return json(listPage);
      exportCalls += 1;
      return exportCalls === 1 ? problem(401, 'MFA_REQUIRED', 'Enter your code.') : csv();
    });
    const handler = vi.fn(async () => true);
    setStepUpHandler(handler);
    try {
      renderAt(`/w/${WS}/orders`, 'OWNER', 'orders', <OrdersListPage />);
      await user.click(await screen.findByRole('button', { name: new RegExp(t('export.csv')) }));
      await user.click(
        await screen.findByRole('menuitem', { name: new RegExp(t('export.withContact')) }),
      );
      expect(
        await screen.findByText(t('export.done', { file: 'orders-2026-11-18.csv' })),
      ).toBeInTheDocument();
      expect(handler).toHaveBeenCalledTimes(1);
      expect(exportCalls).toBe(2);
      expect(click).toHaveBeenCalledTimes(1);
    } finally {
      setStepUpHandler(null);
      click.mockRestore();
    }
  });

  it('shows the server’s reason when it refuses, and downloads nothing', async () => {
    const user = userEvent.setup();
    const { click } = stubDownload();
    mockFetch((url) =>
      url.includes('/orders/export')
        ? problem(422, 'EXPORT_TOO_LARGE', 'More than 5,000 orders match these filters.')
        : json(listPage),
    );
    renderAt(`/w/${WS}/orders`, 'OWNER', 'orders', <OrdersListPage />);
    await user.click(await screen.findByRole('button', { name: new RegExp(t('export.csv')) }));
    await user.click(await screen.findByRole('menuitem', { name: new RegExp(t('export.masked')) }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'More than 5,000 orders match these filters.',
    );
    expect(click).not.toHaveBeenCalled();
    click.mockRestore();
  });

  it.each(['FINANCE', 'SUPPORT_AGENT', 'VIEWER'] as const)(
    'offers no list export to %s',
    async (role) => {
      mockFetch(() => json(listPage));
      renderAt(`/w/${WS}/orders`, role, 'orders', <OrdersListPage />);
      expect(
        await screen.findByText(t('orders.resultCount', { count: 1 }), { exact: false }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: new RegExp(t('export.csv')) })).toBeNull();
    },
  );
});

describe('orders list: columns and failure (SCR-06, M2 final review P2)', () => {
  it('shows and hides columns from the keyboard-operable Columns menu', async () => {
    const user = userEvent.setup();
    mockFetch(() => json(listPage));
    renderAt(`/w/${WS}/orders`, 'OWNER', 'orders', <OrdersListPage />);
    const table = await screen.findByRole('table');
    const header = (name: string) => within(table).queryByRole('columnheader', { name });
    expect(header(t('orders.col.customer'))).not.toBeNull();
    expect(header(t('orders.col.phone'))).toBeNull();
    expect(header(t('orders.col.source'))).toBeNull();

    const trigger = screen.getByRole('button', { name: t('orders.columns') });
    trigger.focus();
    await user.keyboard('{Enter}');
    const phone = await screen.findByRole('menuitemcheckbox', { name: t('orders.col.phone') });
    expect(phone).toHaveAttribute('aria-checked', 'false');
    await user.click(phone);
    await user.click(screen.getByRole('menuitemcheckbox', { name: t('orders.col.customer') }));
    // The menu stays open so several columns can be changed; Escape closes it.
    expect(screen.getByRole('menuitemcheckbox', { name: t('orders.col.phone') })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(header(t('orders.col.phone'))).not.toBeNull();
    expect(header(t('orders.col.customer'))).toBeNull();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('shows an error with the request ID when the list fails, and Try again reloads it', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    mockFetch((url) => {
      if (url.includes('/orders?')) {
        attempts += 1;
        if (attempts === 1) return problem(500, 'INTERNAL');
      }
      return json(listPage);
    });
    renderAt(`/w/${WS}/orders`, 'OWNER', 'orders', <OrdersListPage />);
    expect(await screen.findByText(t('state.error.title'))).toBeInTheDocument();
    expect(screen.getByText('r1', { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    await user.click(screen.getByRole('button', { name: t('common.retry') }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.queryByText(t('state.error.title'))).toBeNull();
    expect(attempts).toBe(2);
  });
});

describe('order timeline pages (SCR-08, DR-035b)', () => {
  const note = (n: number) => ({
    id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
    kind: 'NOTE',
    occurredAt: '2026-11-01T08:00:00.000Z',
    source: 'USER',
    channel: 'MANUAL',
    actorUserId: null,
    actorDisplayName: null,
    note: {
      id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
      body: `Fictional note ${n}`,
      revisionOfNoteId: null,
      authorUserId: '00000000-0000-4000-8000-0000000000f1',
      authorDisplayName: null,
      createdAt: '2026-11-01T08:00:00.000Z',
    },
  });

  it('loads older events on request with the server cursor and announces the new count', async () => {
    const user = userEvent.setup();
    const calls = mockFetch((url) => {
      if (url.includes('/timeline')) {
        return url.includes('cursor=')
          ? json({ data: [note(3)], page: { nextCursor: null, hasMore: false, limit: 50 } })
          : json({
              data: [note(1), note(2)],
              page: { nextCursor: 'opaque.sig', hasMore: true, limit: 50 },
            });
      }
      return json({ data: order() });
    });
    renderAt(
      `/w/${WS}/orders/${ORDER_ID}?tab=activity`,
      'OWNER',
      'orders/:orderId',
      <OrderDetailPage />,
    );
    expect(await screen.findByText('Fictional note 2')).toBeInTheDocument();
    expect(screen.queryByText('Fictional note 3')).toBeNull();
    await user.click(screen.getByRole('button', { name: t('order.timelineMore') }));
    expect(await screen.findByText('Fictional note 3')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('order.timelineMore') })).toBeNull();
    expect(screen.getByText(t('order.timelineShown', { count: 3 }))).toHaveAttribute(
      'role',
      'status',
    );
    const older = calls.find((c) => c.url.includes('/timeline') && c.url.includes('cursor='));
    expect(new URL(older?.url ?? '', 'http://x').searchParams.get('cursor')).toBe('opaque.sig');
  });

  it('says what the store sent; store revisions are never shown as draft edits (M6)', async () => {
    const revision = (n: number, extra: Record<string, unknown>) => ({
      id: `00000000-0000-4000-8000-0000000002${String(n).padStart(2, '0')}`,
      kind: 'REVISION',
      occurredAt: '2026-11-01T08:00:00.000Z',
      source: 'STOREFRONT',
      channel: 'WOOCOMMERCE',
      actorUserId: null,
      actorDisplayName: null,
      changedFields: [],
      ...extra,
    });
    mockFetch((url) =>
      url.includes('/timeline')
        ? json({
            data: [
              revision(1, {
                storeRevision: { kind: 'CREATED', storeStatus: 'processing', changedFields: [] },
              }),
              revision(2, {
                storeRevision: { kind: 'UPDATED', storeStatus: 'on-hold', changedFields: [] },
              }),
              revision(3, {
                storeRevision: {
                  kind: 'UPDATED',
                  storeStatus: 'processing',
                  changedFields: ['itemsSubtotalMinor', 'items'],
                },
              }),
              { ...revision(4, { source: 'USER', channel: 'MANUAL' }), changedFields: ['items'] },
            ],
            page: { nextCursor: null, hasMore: false, limit: 50 },
          })
        : json({ data: order() }),
    );
    renderAt(
      `/w/${WS}/orders/${ORDER_ID}?tab=activity`,
      'OWNER',
      'orders/:orderId',
      <OrderDetailPage />,
    );
    expect(
      await screen.findByText(t('order.timeline.storeCreated', { status: 'processing' })),
    ).toBeInTheDocument();
    expect(
      screen.getByText(t('order.timeline.storeUpdated', { status: 'on-hold' })),
    ).toBeInTheDocument();
    expect(
      screen.getByText(t('order.timeline.storeEdited', { fields: 'items subtotal, items' })),
    ).toBeInTheDocument();
    // Only the manual edit is a draft edit.
    expect(screen.getAllByText(/^Draft edited/)).toHaveLength(1);
    expect(screen.getByText(t('order.timeline.revision', { fields: 'items' }))).toBeInTheDocument();
  });
});

describe('import wizard (SCR-09)', () => {
  const parsed = (overrides: Partial<ImportBatch> = {}): ImportBatch => ({
    id: BATCH_ID,
    kind: 'ORDERS',
    status: 'PARSED',
    fileName: 'fictional-orders.csv',
    fileSize: 20_000,
    fileSha256: 'a'.repeat(64),
    detectedEncoding: 'utf-8',
    detectedDelimiter: ',',
    encoding: 'utf-8',
    options: { delimiter: ',', dateFormat: 'ISO', mapping: {} },
    headers: ['external_id'],
    sampleRows: [],
    suggestedMapping: {},
    previewRevision: 1,
    counts: { rows: 200, valid: 195, invalid: 3, duplicates: 2, imported: 0 },
    ignoredColumns: [],
    fileErrors: [],
    alreadyCommittedBatchId: null,
    mappingProfile: null,
    commitMode: null,
    createdAt: '2026-11-08T08:00:00.000Z',
    committedAt: null,
    version: 2,
    ...overrides,
  });

  it('commits the 195 valid rows, and a retry after a dropped connection reuses the key', async () => {
    const user = userEvent.setup();
    let commits = 0;
    const calls = mockFetch((url, method) => {
      if (url.includes('/rows?'))
        return json({ data: [], page: { nextAfter: null, hasMore: false, limit: 50 } });
      if (method === 'POST' && url.endsWith('/commit')) {
        commits += 1;
        if (commits === 1) throw new TypeError('Failed to fetch');
        return json({
          data: parsed({
            status: 'COMMITTED',
            counts: { rows: 200, valid: 195, invalid: 3, duplicates: 2, imported: 195 },
          }),
        });
      }
      return json({ data: parsed() });
    });
    renderAt(
      `/w/${WS}/orders/import?batch=${BATCH_ID}`,
      'OWNER',
      'orders/import',
      <ImportWizardPage />,
    );

    expect(await screen.findByText('195')).toBeInTheDocument();
    // Counts are announced through a live region that exists before the text arrives.
    expect(
      screen.getByText(
        t('import.announce.preview', { rows: 200, valid: 195, invalid: 3, duplicates: 2 }),
      ),
    ).toHaveAttribute('role', 'status');
    await user.click(screen.getByRole('button', { name: t('import.continue') }));
    const confirm = await screen.findByRole('button', {
      name: t('import.confirm', { count: 195 }),
    });

    await user.click(screen.getByLabelText(t('import.mode.ALL_OR_NOTHING'), { exact: false }));
    expect(screen.getByRole('button', { name: t('import.confirm', { count: 0 }) })).toBeDisabled();
    await user.click(
      screen.getByLabelText(t('import.mode.VALID_ROWS_ONLY', { valid: 195, skipped: 5 }), {
        exact: false,
      }),
    );

    await user.click(confirm);
    expect(await screen.findByRole('alert')).toHaveTextContent(t('import.retryNote'));
    await user.click(screen.getByRole('button', { name: t('import.confirm', { count: 195 }) }));
    expect(
      await screen.findByText(t('import.done', { count: 195 }), { exact: false }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(t('import.announce.result', { imported: 195, rows: 200 })),
    ).toHaveAttribute('role', 'status');

    const posts = calls.filter((c) => c.url.endsWith('/commit'));
    expect(posts).toHaveLength(2);
    const key = (i: number) =>
      (posts[i]?.init?.headers as Record<string, string>)['Idempotency-Key'];
    expect(key(0)).toBe(key(1));
    expect(JSON.parse(String(posts[0]?.init?.body))).toEqual({
      mode: 'VALID_ROWS_ONLY',
      previewRevision: 1,
      expectedVersion: 2,
    });
    expect(screen.getByRole('link', { name: t('import.errorReport') })).toHaveAttribute(
      'href',
      `/api/v1/workspaces/${WS}/imports/${BATCH_ID}/error-report`,
    );
  });

  it('asks before leaving an unfinished import (SCR-09) and stays when the user cancels', async () => {
    const user = userEvent.setup();
    mockFetch((url) => {
      if (url.includes('/rows?'))
        return json({ data: [], page: { nextAfter: null, hasMore: false, limit: 50 } });
      return json({ data: parsed() });
    });
    const router = renderAt(
      `/w/${WS}/orders/import?batch=${BATCH_ID}`,
      'OWNER',
      'orders/import',
      <ImportWizardPage />,
    );
    expect(await screen.findByText('195')).toBeInTheDocument();

    void router.navigate(`/w/${WS}/orders`);
    const dialog = await screen.findByRole('dialog', { name: t('import.leave.title') });
    expect(dialog).toHaveTextContent(t('import.leave.body'));
    await user.click(within(dialog).getByRole('button', { name: t('common.cancel') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(router.state.location.pathname).toBe(`/w/${WS}/orders/import`);

    void router.navigate(`/w/${WS}/orders`);
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: t('import.leave.confirm'),
      }),
    );
    expect(await screen.findByText('other page')).toBeInTheDocument();
  });

  describe('saved mappings (DR-034)', () => {
    const headers = Object.values(ORDER_IMPORT_TEMPLATE_HEADERS);
    const template = { ...ORDER_IMPORT_TEMPLATE_HEADERS };
    const uploaded = parsed({
      status: 'UPLOADED',
      options: null,
      headers,
      suggestedMapping: {},
      version: 1,
    });
    const profile = (overrides: Partial<MappingProfile> = {}): MappingProfile => ({
      id: '00000000-0000-4000-8000-0000000000e1',
      kind: 'ORDERS',
      name: 'Shop export',
      version: 2,
      config: { delimiter: ',', dateFormat: 'DMY', mapping: template },
      createdAt: '2026-11-08T08:00:00.000Z',
      ...overrides,
    });

    it('applies a saved mapping, links it to the preview only while unchanged, and saves a new one', async () => {
      const user = userEvent.setup();
      const calls = mockFetch((url, method) => {
        if (url.endsWith('/mapping-profiles') && method === 'GET')
          return json({ data: [profile()] });
        if (url.endsWith('/mapping-profiles') && method === 'POST')
          return json(
            {
              data: profile({
                id: '00000000-0000-4000-8000-0000000000e2',
                name: 'Mine',
                version: 1,
              }),
            },
            201,
          );
        if (url.endsWith('/preview')) return problem(422, 'VALIDATION_FAILED');
        return json({ data: uploaded });
      });
      renderAt(
        `/w/${WS}/orders/import?batch=${BATCH_ID}`,
        'OWNER',
        'orders/import',
        <ImportWizardPage />,
      );

      const select = await screen.findByLabelText(t('import.saved.select'));
      await user.selectOptions(select, 'Shop export (version 2)');
      expect(
        screen.getByText(t('import.saved.using', { name: 'Shop export', version: '2' })),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(t('import.dateFormat'))).toHaveValue('DMY');

      await user.click(screen.getByRole('button', { name: t('import.preview') }));
      const previews = () => calls.filter((c) => c.url.endsWith('/preview'));
      await waitFor(() => expect(previews()).toHaveLength(1));
      expect(JSON.parse(String(previews()[0]?.init?.body))).toMatchObject({
        dateFormat: 'DMY',
        mappingProfileId: '00000000-0000-4000-8000-0000000000e1',
      });

      // An edit after choosing means the preview no longer claims the saved version.
      await user.selectOptions(screen.getByLabelText(t('import.dateFormat')), 'ISO');
      expect(
        screen.getByText(t('import.saved.changed', { name: 'Shop export' })),
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: t('import.preview') }));
      await waitFor(() => expect(previews()).toHaveLength(2));
      expect(JSON.parse(String(previews()[1]?.init?.body))).not.toHaveProperty('mappingProfileId');

      await user.type(screen.getByLabelText(t('import.saved.name'), { exact: false }), '  Mine ');
      await user.click(screen.getByRole('button', { name: t('import.saved.save') }));
      expect(
        await screen.findByText(t('import.saved.saved', { name: 'Mine', version: '1' })),
      ).toBeInTheDocument();
      const save = calls.find((c) => c.url.endsWith('/mapping-profiles') && c.method === 'POST');
      expect(JSON.parse(String(save?.init?.body))).toEqual({
        kind: 'ORDERS',
        name: 'Mine',
        config: { delimiter: ',', dateFormat: 'ISO', mapping: template },
      });
      expect((save?.init?.headers as Record<string, string>)['Idempotency-Key']).toBeTruthy();
    });

    it('holds the saved-mapping place while the list loads, then shows the select (F-M8-6)', async () => {
      let answer: (response: Response) => void = () => {};
      mockFetch((url) => {
        if (url.endsWith('/mapping-profiles'))
          return new Promise<Response>((resolve) => {
            answer = resolve;
          });
        return json({ data: uploaded });
      });
      renderAt(
        `/w/${WS}/orders/import?batch=${BATCH_ID}`,
        'OWNER',
        'orders/import',
        <ImportWizardPage />,
      );

      // While loading: a placeholder in the select's place, announced, and not a control to use.
      expect(
        await screen.findByRole('status', { name: t('import.saved.loading') }),
      ).toBeInTheDocument();
      expect(screen.queryByLabelText(t('import.saved.select'))).not.toBeInTheDocument();
      expect(screen.getByLabelText(t('import.saved.name'), { exact: false })).toBeInTheDocument();

      answer(json({ data: [profile()] }));
      expect(await screen.findByLabelText(t('import.saved.select'))).toBeEnabled();
      expect(
        screen.queryByRole('status', { name: t('import.saved.loading') }),
      ).not.toBeInTheDocument();
    });

    it('says which saved columns this file lacks and leaves those fields unmapped', async () => {
      const user = userEvent.setup();
      mockFetch((url) => {
        if (url.endsWith('/mapping-profiles'))
          return json({
            data: [
              profile({
                config: {
                  delimiter: ',',
                  dateFormat: 'ISO',
                  mapping: { ...template, codAmountDue: 'cod_total' },
                },
              }),
            ],
          });
        return json({ data: uploaded });
      });
      renderAt(
        `/w/${WS}/orders/import?batch=${BATCH_ID}`,
        'OWNER',
        'orders/import',
        <ImportWizardPage />,
      );
      await user.selectOptions(
        await screen.findByLabelText(t('import.saved.select')),
        'Shop export (version 2)',
      );
      // Announced politely: the notice sits in a status live region.
      expect(
        screen
          .getByText(t('import.saved.missingColumns', { fields: t('import.field.codAmountDue') }))
          .closest('[role="status"]'),
      ).not.toBeNull();
      expect(
        screen.getByLabelText(
          t('import.requiredSuffix', { label: t('import.field.codAmountDue') }),
        ),
      ).toHaveValue('');
    });

    it('still lets the user match columns by hand when saved mappings fail to load', async () => {
      mockFetch((url) => {
        if (url.endsWith('/mapping-profiles')) return problem(500, 'INTERNAL');
        return json({ data: uploaded });
      });
      renderAt(
        `/w/${WS}/orders/import?batch=${BATCH_ID}`,
        'OWNER',
        'orders/import',
        <ImportWizardPage />,
      );
      expect(await screen.findByText(t('import.saved.loadError'))).toBeInTheDocument();
      expect(screen.getByRole('button', { name: t('import.preview') })).toBeEnabled();
    });
  });
});
