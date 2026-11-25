import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Outlet, RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { governorateLabel, type ExceptionListItem, type Role } from '@orderbridge/contracts';
import { t } from '../../i18n';
import type { WorkspaceOutletContext } from '../../layout/AppShell';
import { formatMoney } from '../orders/money';
import { OverviewPage } from './OverviewPage';

/* Fictional data only. */
const WS = '00000000-0000-4000-8000-000000000001';
const uid = (prefix: string, n: number) =>
  `00000000-0000-4000-8000-${prefix}${String(n).padStart(12 - prefix.length, '0')}`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const problem = (status: number, code: string) =>
  new Response(
    JSON.stringify({
      type: 'x',
      title: 'x',
      status,
      code,
      detail: code,
      instance: 'urn:request:r1',
    }),
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );

const issue = (n: number, over: Partial<ExceptionListItem> = {}): ExceptionListItem => ({
  id: uid('e', n),
  exceptionNumber: n,
  type: 'DELIVERY_FAILED',
  category: 'LOGISTICS',
  severity: 'S2',
  status: 'OPEN',
  title: `Fictional issue ${n}`,
  assignee: null,
  slaDueAt: '2026-11-15T10:00:00.000Z',
  breachedAt: null,
  dueSoon: false,
  snoozedUntil: null,
  escalatedAt: null,
  createdAt: '2026-11-13T10:00:00.000Z',
  updatedAt: '2026-11-13T10:00:00.000Z',
  order: { id: uid('a', n), orderNumber: 1000 + n },
  shipment: null,
  return: null,
  version: 1,
  ...over,
});

const ISSUES = {
  data: [issue(1, { breachedAt: '2026-11-13T12:00:00.000Z', severity: 'S1' }), issue(2), issue(3)],
  counts: { all: 3, mine: 0, unassigned: 3, breached: 1, snoozed: 0 },
  page: { nextCursor: null, hasMore: false, limit: 100 },
  asOf: '2026-11-14T08:00:00.000Z',
};
const CARRIER = uid('c', 1);
const header = (days: number) => ({
  days,
  window: { start: '2026-10-15T08:00:00.000Z', end: '2026-11-14T08:00:00.000Z' },
  asOf: '2026-11-14T08:00:00.000Z',
  demoData: false,
  carriers: [{ id: CARRIER, displayName: 'Fictional Couriers' }],
});
const daysOf = (url: string) => Number(/[?&]days=(\d+)/.exec(url)?.[1] ?? 0);
/** Server counts per governorate × carrier × status: Cairo 7, Giza 3, one unrecognized. */
const geography = (days: number) => ({
  data: {
    ...header(days),
    cells: [
      {
        region: 'EG-C',
        carrierAccountId: CARRIER,
        status: 'DELIVERED',
        shipments: 5,
        withOpenIssues: 0,
      },
      {
        region: 'EG-C',
        carrierAccountId: CARRIER,
        status: 'IN_TRANSIT',
        shipments: 2,
        withOpenIssues: 1,
      },
      {
        region: 'EG-GZ',
        carrierAccountId: CARRIER,
        status: 'DELIVERY_FAILED',
        shipments: 3,
        withOpenIssues: 3,
      },
      {
        region: 'UNRECOGNIZED',
        carrierAccountId: CARRIER,
        status: 'CREATED',
        shipments: 1,
        withOpenIssues: 0,
      },
    ],
  },
});
const transitions = (days: number) => ({
  data: {
    ...header(days),
    transitions: [
      { from: 'CREATED', to: 'PICKED_UP', carrierAccountId: CARRIER, count: 4 },
      { from: 'PICKED_UP', to: 'IN_TRANSIT', carrierAccountId: CARRIER, count: 3 },
      { from: 'OUT_FOR_DELIVERY', to: 'DELIVERED', carrierAccountId: CARRIER, count: 2 },
    ],
  },
});
const RETURNS = {
  data: [],
  counts: { needs_review: 2, in_progress: 1, received: 0, resolution: 0, closed: 4, all: 7 },
  page: { nextCursor: null, hasMore: false, limit: 1 },
};
const ORDERS = {
  data: [],
  page: { nextCursor: null, hasMore: false, limit: 100, totalCount: 0 },
};
const totals = (matched: number, review: number, reviewMinor: string) => ({
  MATCHED: { count: matched, amountMinor: '0' },
  NEEDS_REVIEW: { count: review, amountMinor: reviewMinor },
  CANDIDATE: { count: 0, amountMinor: '0' },
  UNMATCHED: { count: 0, amountMinor: '0' },
  REJECTED: { count: 0, amountMinor: '0' },
});
const STATEMENTS = {
  data: [
    {
      id: uid('d', 1),
      statementNumber: 7,
      carrierDisplayName: 'Fictional Couriers',
      lineCount: 4,
      linesTotalMinor: '12550',
      totals: totals(3, 1, '12550'),
    },
    {
      id: uid('d', 2),
      statementNumber: 6,
      carrierDisplayName: 'Fictional Couriers',
      lineCount: 2,
      linesTotalMinor: '2000',
      totals: totals(1, 1, '2000'),
    },
  ],
  page: { nextCursor: null, hasMore: false, limit: 6 },
};
const WEEK = { kind: 'WEEK', start: '2026-11-13T22:00:00.000Z', end: '2026-11-20T22:00:00.000Z' };
const KPIS = {
  data: {
    timezone: 'Africa/Cairo',
    weekStartsOn: 'SAT',
    period: 'current',
    asOf: '2026-11-14T08:00:00.000Z',
    demoData: false,
    kpis: [
      {
        id: 'KPI-01',
        status: 'OK',
        reason: null,
        window: WEEK,
        value: { kind: 'RATIO', numerator: 4, denominator: 6 },
      },
    ],
  },
};

type Handler = (url: string) => Response | undefined;

function mockFetch(handler: Handler = () => undefined) {
  const urls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      const handled = handler(url);
      if (handled) return handled;
      if (url === `/api/v1/workspaces/${WS}`)
        return json({
          data: { id: WS, name: 'Fictional Store', timezone: 'Africa/Cairo', version: 1 },
        });
      if (url.startsWith(`/api/v1/workspaces/${WS}/exceptions?`)) return json(ISSUES);
      if (url.startsWith(`/api/v1/workspaces/${WS}/reports/shipments-by-governorate?`))
        return json(geography(daysOf(url)));
      if (url.startsWith(`/api/v1/workspaces/${WS}/reports/shipment-transitions?`))
        return json(transitions(daysOf(url)));
      if (url.startsWith(`/api/v1/workspaces/${WS}/returns?`)) return json(RETURNS);
      if (url.startsWith(`/api/v1/workspaces/${WS}/orders?`)) return json(ORDERS);
      if (url.startsWith(`/api/v1/workspaces/${WS}/overview/kpis?`)) return json(KPIS);
      if (url.startsWith(`/api/v1/workspaces/${WS}/cod/statements?`)) return json(STATEMENTS);
      return problem(404, 'NOT_FOUND');
    }),
  );
  return urls;
}

function renderOverview(role: Role) {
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
        children: [{ path: 'overview', element: <OverviewPage /> }],
      },
    ],
    { initialEntries: [`/w/${WS}/overview`] },
  );
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

const panel = (titleKey: Parameters<typeof t>[0]) =>
  screen.getByRole('heading', { name: t(titleKey) }).closest('section') as HTMLElement;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Operations overview (SCR-04 operational snapshot)', () => {
  it('builds every module from the list endpoints plus the one server-side KPI request', async () => {
    const urls = mockFetch();
    renderOverview('OWNER');
    await screen.findByRole('heading', { level: 1, name: t('ov.title') });
    await screen.findByText(t('ov.sla.share', { percent: 66 }));
    await screen.findByRole('region', { name: t('kpi.KPI-01') });
    const paths = new Set(urls.map((u) => u.split('?')[0]));
    expect([...paths].sort()).toEqual(
      [
        `/api/v1/workspaces/${WS}`,
        `/api/v1/workspaces/${WS}/cod/statements`,
        `/api/v1/workspaces/${WS}/exceptions`,
        `/api/v1/workspaces/${WS}/orders`,
        `/api/v1/workspaces/${WS}/overview/kpis`,
        `/api/v1/workspaces/${WS}/reports/shipment-transitions`,
        `/api/v1/workspaces/${WS}/reports/shipments-by-governorate`,
        `/api/v1/workspaces/${WS}/returns`,
      ].sort(),
    );
  });

  it('shows exact server counts in the KPI row', async () => {
    mockFetch();
    renderOverview('OWNER');
    const kpis = within(await screen.findByRole('region', { name: t('ov.kpi.label') }));
    await kpis.findByText(t('ov.kpi.openIssues'));
    const tile = (label: Parameters<typeof t>[0]) =>
      kpis.getByText(t(label)).closest('a, div') as HTMLElement;
    expect(within(tile('ov.kpi.openIssues').parentElement!).getByText('3')).toBeTruthy();
    expect(within(tile('ov.kpi.returns').parentElement!).getByText('2')).toBeTruthy();
  });

  it('a module the role cannot read says so; the rest still loads', async () => {
    mockFetch((url) =>
      url.includes('/reports/shipments-by-governorate?') ? problem(403, 'FORBIDDEN') : undefined,
    );
    renderOverview('FINANCE');
    await screen.findByText(t('ov.sla.share', { percent: 66 }));
    const deck = panel('sg.deck.title');
    expect(await within(deck).findByText(t('ov.unavailable'))).toBeTruthy();
    // The status flow reads its own aggregate and still draws.
    const flow = panel('sg.flow.title');
    // The table is rendered once for phones and once inside a disclosure for wider screens; CSS
    // shows one of them (jsdom applies no CSS, so both are found).
    expect(await within(flow).findAllByRole('table', { name: t('sg.flow.table') })).toHaveLength(2);
  });

  it('the deck ranks every governorate by the chosen mode; unrecognized text stays separate', async () => {
    mockFetch();
    renderOverview('OPERATIONS_MANAGER');
    const deck = panel('sg.deck.title');
    const ranked = () => within(within(deck).getByRole('list', { name: t('sg.rank.shipments') }));
    await within(deck).findByRole('list', { name: t('sg.rank.shipments') });
    const row = (code: 'EG-C' | 'EG-GZ') =>
      ranked().getByRole('button', { name: new RegExp(governorateLabel(code)) });
    expect(within(row('EG-C')).getByText('7')).toBeTruthy();
    expect(within(row('EG-GZ')).getByText('3')).toBeTruthy();
    expect(
      within(deck).getByRole('button', { name: new RegExp(t('sg.map.unrecognized')) }),
    ).toBeTruthy();
    // 7 + 3 + 1: the headline is the sum of the server cells, nothing extrapolated.
    expect(within(deck).getByText('11')).toBeTruthy();

    // Open-issues mode ranks by shipments with open issues: Cairo has 1.
    fireEvent.click(within(deck).getByRole('button', { name: t('sg.mode.exceptions') }));
    const issues = within(
      within(deck).getByRole('list', { name: t('sg.rank.exceptions') }),
    ).getByRole('button', { name: new RegExp(governorateLabel('EG-C')) });
    expect(within(issues).getByText('1')).toBeTruthy();

    // Choosing a governorate opens its breakdown with a link to its filtered shipments.
    fireEvent.click(issues);
    expect(issues.getAttribute('aria-pressed')).toBe('true');
    const drill = within(deck).getByRole('link', { name: t('sg.detail.open') });
    expect(drill.getAttribute('href')).toMatch(/\/shipments\?governorate=EG-C&/);
  });

  it('the shipment window asks the server again for that window', async () => {
    const urls = mockFetch();
    renderOverview('OWNER');
    await within(panel('sg.deck.title')).findByRole('list', { name: t('sg.rank.shipments') });
    expect(urls.some((u) => u.includes('shipments-by-governorate?days=30'))).toBe(true);
    const seven = screen.getByRole('button', { name: t('sg.window.7') });
    fireEvent.click(seven);
    expect(seven.getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => {
      expect(urls.some((u) => u.includes('shipments-by-governorate?days=7'))).toBe(true);
      expect(urls.some((u) => u.includes('shipment-transitions?days=7'))).toBe(true);
    });
    expect(
      screen.getAllByText(new RegExp(t('sg.flow.sub', { days: '7' }).slice(0, 30))).length,
    ).toBeGreaterThan(0);
  });

  it('the status flow table lists each recorded change with its count', async () => {
    mockFetch();
    renderOverview('VIEWER');
    const flow = panel('sg.flow.title');
    const [first] = await within(flow).findAllByRole('table', { name: t('sg.flow.table') });
    const table = within(first!);
    expect(table.getAllByRole('row')).toHaveLength(4);
    expect(table.getByText('4')).toBeTruthy();
  });

  it('a failed module offers a retry without blanking the page', async () => {
    mockFetch((url) =>
      url.startsWith(`/api/v1/workspaces/${WS}/returns?`) ? problem(500, 'INTERNAL') : undefined,
    );
    renderOverview('OWNER');
    await screen.findByText(t('ov.sla.share', { percent: 66 }));
    const returns = panel('ov.ret.title');
    expect(await within(returns).findByText(t('ov.failed'))).toBeTruthy();
    expect(within(returns).getByRole('button', { name: t('ov.retry') })).toBeTruthy();
  });

  it('COD insights add up the server totals of recent statements, for OWNER and FINANCE only', async () => {
    mockFetch();
    renderOverview('OWNER');
    const cod = await screen.findByRole('heading', { name: t('px.cod.title') });
    const panelEl = cod.closest('section') as HTMLElement;
    // 125.50 + 20.00 EGP on 2 lines; never a recalculated amount.
    expect(
      await within(panelEl).findByText(
        t('px.cod.reviewAmount', { amount: formatMoney('14550'), count: 2 }).replace(/\s+/g, ' '),
      ),
    ).toBeTruthy();
    expect(within(panelEl).getByRole('link', { name: /Statement #7/ })).toBeTruthy();
    // Money by matching status: exact sums of the server amounts, formatted, never recalculated.
    const amounts = within(
      within(panelEl).getByRole('heading', { name: t('px.cod.amounts') }).parentElement!,
    );
    expect(amounts.getAllByText(formatMoney('14550').replace(/\s+/g, ' '))).toHaveLength(2);
    expect(within(panelEl).queryByText(t('px.cod.amountsDiffer'))).toBeNull();
  });

  it('exception mix counts open, past-SLA and unowned issues per severity', async () => {
    mockFetch();
    renderOverview('OWNER');
    const mix = panel('ov.exc.title');
    const table = within(await within(mix).findByRole('table', { name: t('ov.exc.bySeverity') }));
    const row = (sev: 'S1' | 'S2') =>
      within(table.getByRole('rowheader', { name: new RegExp(sev) }).closest('tr')!);
    // Fixtures: issue 1 is S1 and breached; issues 2 and 3 are S2; none has an owner.
    expect(row('S1').getAllByText('1')).toHaveLength(3);
    expect(row('S2').getByText('0')).toBeTruthy();
    expect(row('S2').getAllByText('2')).toHaveLength(2);
  });

  it('a role without full COD access does not ask for statements', async () => {
    const urls = mockFetch();
    renderOverview('OPERATIONS_MANAGER');
    await screen.findByText(t('ov.sla.share', { percent: 66 }));
    expect(urls.some((u) => u.includes('/cod/'))).toBe(false);
    const cod = panel('px.cod.title');
    expect(within(cod).getByText(t('ov.unavailable'))).toBeTruthy();
  });
});
