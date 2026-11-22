import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Outlet, RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ExceptionCommand,
  ExceptionDetail,
  ExceptionListItem,
  Role,
} from '@orderbridge/contracts';
import { t } from '../../i18n';
import type { WorkspaceOutletContext } from '../../layout/AppShell';
import { ActionCenterPage } from './ActionCenterPage';

/* Fictional data only. */
const WS = '00000000-0000-4000-8000-000000000001';
const id = (n: number) => `00000000-0000-4000-8000-0000000e00${String(n).padStart(2, '0')}`;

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

function item(n: number, overrides: Partial<ExceptionListItem> = {}): ExceptionListItem {
  return {
    id: id(n),
    exceptionNumber: n,
    type: 'MANUAL',
    category: 'LOGISTICS',
    severity: 'S3',
    status: 'OPEN',
    title: `Fictional issue ${n}`,
    assignee: null,
    slaDueAt: '2026-11-12T10:00:00.000Z',
    breachedAt: null,
    dueSoon: false,
    snoozedUntil: null,
    escalatedAt: null,
    createdAt: '2026-11-09T10:00:00.000Z',
    updatedAt: '2026-11-09T10:00:00.000Z',
    order: { id: '00000000-0000-4000-8000-0000000000a1', orderNumber: 1000 + n },
    shipment: null,
    return: null,
    version: 1,
    ...overrides,
  };
}

function detail(n: number, allowedCommands: ExceptionCommand[]): ExceptionDetail {
  return {
    ...item(n),
    incidentKey: `manual:${n}`,
    evidence: {},
    snoozeReason: null,
    followUpAt: null,
    resolutionCode: null,
    firstActionAt: null,
    resolvedAt: null,
    closedAt: null,
    linkedFromExceptionId: null,
    createdBy: { id: '00000000-0000-4000-8000-0000000000u1', displayName: 'Fictional Owner' },
    actions: [],
    allowedCommands,
    assignableMembers: [],
  };
}

const ROWS = [item(1, { breachedAt: '2026-11-09T12:00:00.000Z' }), item(2), item(3)];
const LIST = {
  data: ROWS,
  counts: { all: 3, mine: 0, unassigned: 3, breached: 1, snoozed: 0 },
  page: { nextCursor: null, hasMore: false, limit: 50 },
  asOf: '2026-11-10T08:00:00.000Z',
};

type Handler = (url: string, method: string, init?: RequestInit) => Response | undefined;

function mockFetch(handler: Handler = () => undefined) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const handled = handler(url, method, init);
      if (handled) return handled;
      if (url === `/api/v1/workspaces/${WS}`)
        return json({
          data: { id: WS, name: 'Fictional Store', timezone: 'Africa/Cairo', version: 1 },
        });
      if (url.startsWith(`/api/v1/workspaces/${WS}/exceptions?`)) return json(LIST);
      if (url === `/api/v1/workspaces/${WS}/carrier-accounts`) return json({ data: [] });
      return problem(404, 'NOT_FOUND');
    }),
  );
  return calls;
}

function renderAt(path: string, role: Role) {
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
        children: [{ path: 'action-center/:exceptionId?', element: <ActionCenterPage /> }],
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

const rowFor = (n: number) => screen.getByRole('row', { name: new RegExp(`Fictional issue ${n}`) });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Action Center (SCR-05)', () => {
  it('shows each view with its server count and keeps the server order', async () => {
    mockFetch();
    renderAt(`/w/${WS}/action-center`, 'OWNER');
    await screen.findByText('Fictional issue 1');
    const tabs = within(screen.getByRole('tablist', { name: t('exc.tabsLabel') }));
    expect(
      tabs.getByRole('tab', {
        name: t('exc.tabCount', { label: t('exc.tab.breached'), count: 1 }),
      }),
    ).toBeTruthy();
    expect(tabs.getByRole('tab', { selected: true }).textContent).toBe(
      t('exc.tabCount', { label: t('exc.tab.all'), count: 3 }),
    );
    const titles = screen.getAllByText(/^Fictional issue \d$/).map((el) => el.textContent);
    expect(titles).toEqual(['Fictional issue 1', 'Fictional issue 2', 'Fictional issue 3']);
  });

  it('moves with j/k and opens the focused issue with Enter (deep link)', async () => {
    mockFetch((url) =>
      url === `/api/v1/workspaces/${WS}/exceptions/${id(2)}`
        ? json({ data: detail(2, ['claim', 'addNote']) })
        : undefined,
    );
    const router = renderAt(`/w/${WS}/action-center`, 'OWNER');
    await screen.findByText('Fictional issue 1');
    const user = userEvent.setup();
    await user.keyboard('j');
    expect(document.activeElement).toBe(rowFor(2));
    await user.keyboard('j');
    expect(document.activeElement).toBe(rowFor(3));
    await user.keyboard('k');
    expect(document.activeElement).toBe(rowFor(2));
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/w/${WS}/action-center/${id(2)}`),
    );
    // The drawer shows only the commands the server allows for this caller and state.
    const drawer = await screen.findByRole('dialog');
    expect(await within(drawer).findByRole('button', { name: t('exc.cmd.claim') })).toBeTruthy();
    // The issue loads after the drawer opens; its visible title then takes focus (T-055, F-17).
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(drawer).getByRole('heading', { level: 2, name: /Fictional issue 2/ }),
      ),
    );
    expect(within(drawer).queryByRole('button', { name: t('exc.cmd.resolve') })).toBeNull();
    expect(within(drawer).queryByRole('button', { name: t('exc.cmd.close') })).toBeNull();
  });

  it('names the drawer from the issue itself when it is not in the current list (F-18)', async () => {
    mockFetch((url) =>
      url === `/api/v1/workspaces/${WS}/exceptions/${id(7)}`
        ? json({ data: detail(7, ['addNote']) })
        : undefined,
    );
    renderAt(`/w/${WS}/action-center/${id(7)}`, 'OWNER');
    // Issue 7 is not among the three listed rows; the label still carries its number.
    expect(await screen.findByRole('dialog', { name: 'Issue EX-7' })).toBeTruthy();
  });

  it('shows the rule evidence with readable labels and values, not raw keys (M3 F-20)', async () => {
    mockFetch((url) =>
      url === `/api/v1/workspaces/${WS}/exceptions/${id(8)}`
        ? json({
            data: {
              ...detail(8, ['addNote']),
              createdBy: null,
              evidence: {
                trackingNumber: 'FX0008',
                orderNumber: 1042,
                status: 'DELIVERY_FAILED',
                sourceEventId: 'evt-fictional-8',
                expectedMinor: '95000',
                ingested: true,
                lastProgressAt: '2026-11-09T10:00:00.000Z',
                reason: 'CANCELLED_AFTER_SHIPMENT',
                someNewKey: null,
              },
            },
          })
        : undefined,
    );
    renderAt(`/w/${WS}/action-center/${id(8)}`, 'OWNER');
    const drawer = await screen.findByRole('dialog', { name: 'Issue EX-8' });
    const evidence = await within(drawer).findByText(t('exc.evidence.trackingNumber'));
    const list = within(evidence.closest('dl') as HTMLElement);
    const valueOf = (label: string) => list.getByText(label).nextElementSibling?.textContent;
    expect(valueOf(t('exc.evidence.trackingNumber'))).toBe('FX0008');
    expect(valueOf(t('exc.evidence.orderNumber'))).toBe('#1042');
    expect(valueOf(t('exc.evidence.status'))).toBe(t('shp.status.DELIVERY_FAILED'));
    expect(valueOf(t('exc.evidence.sourceEventId'))).toBe('evt-fictional-8');
    expect(valueOf(t('exc.evidence.expectedMinor'))).toMatch(/EGP\s950\.00/);
    expect(valueOf(t('exc.evidence.ingested'))).toBe(t('exc.evidence.yes'));
    expect(valueOf(t('exc.evidence.lastProgressAt'))).toMatch(/2026/);
    expect(valueOf(t('exc.evidence.reason'))).toBe('Cancelled after shipment');
    // A key without a label yet still reads as words.
    expect(valueOf('Some new key')).toBe('—');
    for (const raw of ['trackingNumber', 'sourceEventId', 'DELIVERY_FAILED', 'expectedMinor']) {
      expect(list.queryByText(raw)).toBeNull();
    }
  });

  it('selects with x and reports a per-item bulk result', async () => {
    const calls = mockFetch((url, method) =>
      method === 'POST' && url === `/api/v1/workspaces/${WS}/exceptions/bulk`
        ? json({
            data: {
              results: [
                { id: id(1), ok: true, version: 2 },
                {
                  id: id(2),
                  ok: false,
                  code: 'VERSION_CONFLICT',
                  detail: 'Changed by someone else.',
                },
              ],
              succeeded: 1,
              failed: 1,
            },
          })
        : undefined,
    );
    renderAt(`/w/${WS}/action-center`, 'OWNER');
    await screen.findByText('Fictional issue 1');
    const user = userEvent.setup();
    await user.keyboard('x');
    await user.keyboard('j');
    await user.keyboard('x');
    const bar = screen.getByRole('region', { name: t('exc.bulk.label') });
    expect(within(bar).getByText(t('exc.bulk.selected', { count: 2 }))).toBeTruthy();
    await user.click(within(bar).getByRole('button', { name: t('exc.bulk.claim') }));

    const result = await screen.findByRole('dialog', { name: t('exc.bulk.resultTitle') });
    expect(within(result).getByText(t('exc.bulk.result', { ok: 1, failed: 1 }))).toBeTruthy();
    expect(within(result).getByText(t('exc.bulk.ok'))).toBeTruthy();
    expect(within(result).getByText('Changed by someone else.')).toBeTruthy();
    const bulk = calls.find((c) => c.url.endsWith('/exceptions/bulk'));
    expect(bulk?.body).toEqual({
      action: 'assign',
      assigneeUserId: null,
      items: [
        { id: id(1), expectedVersion: 1 },
        { id: id(2), expectedVersion: 1 },
      ],
    });
  });

  it('bulk-resolves with a resolution and note, and bulk-closes', async () => {
    const ok = (ids: string[]) =>
      json({
        data: {
          results: ids.map((i) => ({ id: i, ok: true, version: 2 })),
          succeeded: ids.length,
          failed: 0,
        },
      });
    const calls = mockFetch((url, method) =>
      method === 'POST' && url === `/api/v1/workspaces/${WS}/exceptions/bulk`
        ? ok([id(1), id(2)])
        : undefined,
    );
    renderAt(`/w/${WS}/action-center`, 'OWNER');
    await screen.findByText('Fictional issue 1');
    const user = userEvent.setup();
    await user.keyboard('xjx');
    const bar = screen.getByRole('region', { name: t('exc.bulk.label') });

    await user.click(within(bar).getByRole('button', { name: t('exc.bulk.resolve') }));
    const dialog = await screen.findByRole('dialog', {
      name: t('exc.bulk.resolveTitle', { count: 2 }),
    });
    // A write-off is offered only when every selected issue is a COD issue.
    expect(
      within(dialog).queryByRole('option', { name: t('exc.resolution.WRITE_OFF_APPROVED') }),
    ).toBeNull();
    await user.selectOptions(within(dialog).getByLabelText(t('exc.form.code')), 'OTHER');
    await user.type(within(dialog).getByLabelText(t('exc.form.note')), 'Too short');
    await user.click(within(dialog).getByRole('button', { name: t('exc.form.save') }));
    expect(await within(dialog).findByText(t('exc.form.otherTooShort', { min: 20 }))).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith('/exceptions/bulk'))).toBe(false);

    await user.type(within(dialog).getByLabelText(t('exc.form.note')), ' to explain anything');
    await user.click(within(dialog).getByRole('button', { name: t('exc.form.save') }));
    const result = await screen.findByRole('dialog', { name: t('exc.bulk.resultTitle') });
    expect(within(result).getByText(t('exc.bulk.result', { ok: 2, failed: 0 }))).toBeTruthy();
    expect(calls.find((c) => c.url.endsWith('/exceptions/bulk'))?.body).toEqual({
      action: 'resolve',
      resolutionCode: 'OTHER',
      note: 'Too short to explain anything',
      items: [
        { id: id(1), expectedVersion: 1 },
        { id: id(2), expectedVersion: 1 },
      ],
    });
    await user.click(within(result).getByRole('button', { name: t('exc.bulk.close') }));

    await user.keyboard('xjx');
    await user.click(
      within(screen.getByRole('region', { name: t('exc.bulk.label') })).getByRole('button', {
        name: t('exc.bulk.closeIssues'),
      }),
    );
    await screen.findByRole('dialog', { name: t('exc.bulk.resultTitle') });
    expect(calls.filter((c) => c.url.endsWith('/exceptions/bulk')).at(-1)?.body).toMatchObject({
      action: 'close',
    });
  });

  it('names who claimed the issue first (409 ALREADY_CLAIMED, US-024)', async () => {
    let claimed = false;
    mockFetch((url, method) => {
      if (method === 'POST' && url === `/api/v1/workspaces/${WS}/exceptions/${id(1)}/assign`) {
        claimed = true;
        return problem(409, 'ALREADY_CLAIMED');
      }
      // After the refused claim the list reloads with the other agent as assignee.
      if (claimed && url.startsWith(`/api/v1/workspaces/${WS}/exceptions?`)) {
        const winner = {
          id: '00000000-0000-4000-8000-0000000000u2',
          displayName: 'Fictional Agent',
        };
        return json({
          ...LIST,
          data: [
            { ...ROWS[0], assignee: winner, status: 'ASSIGNED', version: 2 },
            ...ROWS.slice(1),
          ],
        });
      }
      return undefined;
    });
    renderAt(`/w/${WS}/action-center`, 'SUPPORT_AGENT');
    await screen.findByText('Fictional issue 1');
    await userEvent.setup().keyboard('a');
    expect(
      await screen.findByText(t('exc.detail.alreadyClaimedBy', { name: 'Fictional Agent' })),
    ).toBeTruthy();
  });

  it('gives VIEWER no selection, bulk bar or create button', async () => {
    mockFetch();
    renderAt(`/w/${WS}/action-center`, 'VIEWER');
    await screen.findByText('Fictional issue 1');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: t('exc.new') })).toBeNull();
    await userEvent.setup().keyboard('x');
    expect(screen.queryByRole('region', { name: t('exc.bulk.label') })).toBeNull();
  });

  it('opens the shortcut list with ?', async () => {
    mockFetch();
    renderAt(`/w/${WS}/action-center`, 'OWNER');
    await screen.findByText('Fictional issue 1');
    await userEvent.setup().keyboard('?');
    const help = await screen.findByRole('dialog', { name: t('exc.keys.title') });
    expect(within(help).getByText(t('exc.keys.x'))).toBeTruthy();
  });

  it('Report a problem asks for the order and links the issue to it (FR-023)', async () => {
    const ORDER_ID = '00000000-0000-4000-8000-0000000a1004';
    const calls = mockFetch((url, method) => {
      if (url.startsWith(`/api/v1/workspaces/${WS}/orders?q=9999`)) return json({ data: [] });
      if (url.startsWith(`/api/v1/workspaces/${WS}/orders?q=1004`))
        return json({
          data: [
            { id: '00000000-0000-4000-8000-0000000a1005', orderNumber: 10040 },
            { id: ORDER_ID, orderNumber: 1004 },
          ],
        });
      if (url === `/api/v1/workspaces/${WS}/exceptions` && method === 'POST')
        return json({ data: detail(12, []) }, 201);
      return undefined;
    });
    renderAt(`/w/${WS}/action-center`, 'OWNER');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: t('exc.new') }));
    const dialog = await screen.findByRole('dialog', { name: t('exc.form.dialogTitle.create') });
    await user.type(within(dialog).getByLabelText(t('exc.form.title')), 'Customer wants a receipt');
    await user.selectOptions(within(dialog).getByLabelText(t('exc.form.category')), 'COMMERCIAL');
    const create = within(dialog).getByRole('button', { name: t('exc.form.create') });
    await user.click(create);
    expect(await within(dialog).findByText(t('exc.form.required'))).toBeTruthy();

    const field = within(dialog).getByLabelText(t('exc.form.orderNumber'));
    await user.type(field, 'abc');
    await user.click(create);
    expect(await within(dialog).findByText(t('exc.form.orderNumberFormat'))).toBeTruthy();

    await user.clear(field);
    await user.type(field, '9999');
    await user.click(create);
    expect(
      await within(dialog).findByText(t('exc.form.orderNotFound', { number: '9999' })),
    ).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await user.clear(field);
    await user.type(field, '#1004');
    await user.click(create);
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.body).toMatchObject({
      title: 'Customer wants a receipt',
      category: 'COMMERCIAL',
      orderId: ORDER_ID,
    });
  });
});
