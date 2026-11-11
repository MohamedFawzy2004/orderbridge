import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Outlet, RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CarrierAccount, StatusMapping } from '@orderbridge/contracts';
import { t } from '../../i18n';
import type { WorkspaceOutletContext } from '../../layout/AppShell';
import { StatusMappingPage } from './CarriersPage';

const WS = '00000000-0000-4000-8000-000000000001';
const CARRIER = '00000000-0000-4000-8000-0000000000c1';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const carrier = (statusMappingVersion: number): CarrierAccount => ({
  id: CARRIER,
  carrierCode: 'GENERIC_CSV',
  displayName: 'Fictional Courier',
  adapterMode: 'CSV',
  statusMappingVersion,
  isActive: true,
  createdAt: '2026-11-01T08:00:00.000Z',
  version: 1,
});

function setup() {
  let current: StatusMapping = {
    carrierAccountId: CARRIER,
    version: 0,
    entries: [],
    createdAt: null,
    unmappedCodes: [],
  };
  const posted: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const base = `/api/v1/workspaces/${WS}/carrier-accounts`;
      if (url === `${base}/${CARRIER}/status-mappings/versions` && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as { entries: StatusMapping['entries'] };
        posted.push(body);
        current = {
          ...current,
          version: current.version + 1,
          entries: [...body.entries].sort((a, b) => a.rawCode.localeCompare(b.rawCode)),
          createdAt: '2026-11-10T08:00:00.000Z',
        };
        return json({ data: current }, 201);
      }
      if (url === `${base}/${CARRIER}/status-mappings`) return json({ data: current });
      if (url === base) return json({ data: [carrier(current.version)] });
      if (url === `/api/v1/workspaces/${WS}`)
        return json({
          data: { id: WS, name: 'Fictional Store', timezone: 'Africa/Cairo', version: 1 },
        });
      return json({ type: 'x', title: 'x', status: 404, code: 'NOT_FOUND', detail: 'x' }, 404);
    }),
  );
  return posted;
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const context: WorkspaceOutletContext = {
    membership: { workspaceId: WS, workspaceName: 'Fictional Store', role: 'OWNER' },
    role: 'OWNER',
  };
  const router = createMemoryRouter(
    [
      {
        path: '/w/:workspaceId',
        element: <Outlet context={context} />,
        children: [
          { path: 'shipments/carriers/:carrierAccountId', element: <StatusMappingPage /> },
        ],
      },
    ],
    { initialEntries: [`/w/${WS}/shipments/carriers/${CARRIER}`] },
  );
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('status code mapping editor (FR-020, US-020)', () => {
  it('confirms the saved version and shows the saved codes with their statuses', async () => {
    const posted = setup();
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(t('map.empty'));

    for (const [code, status] of [
      ['OFD', 'Out for delivery'],
      ['FAILED', 'Delivery failed'],
    ] as const) {
      await user.click(screen.getByRole('button', { name: t('map.add') }));
      const codes = screen.getAllByLabelText(t('map.raw'));
      await user.type(codes[codes.length - 1]!, code);
      const statuses = screen.getAllByLabelText(t('map.status'));
      await user.selectOptions(statuses[statuses.length - 1]!, status);
    }
    await user.click(screen.getByRole('button', { name: t('map.save', { version: 1 }) }));

    // The confirmation survives the reload of the saved version.
    const notice = await screen.findByText(t('map.saved', { version: 1 }));
    expect(notice.closest('[role="status"]')).not.toBeNull();
    expect(posted).toHaveLength(1);
    expect(screen.getByRole('button', { name: t('map.save', { version: 2 }) })).toBeTruthy();

    // The editor shows the saved list (server order) with each code's status selected.
    const rows = screen.getAllByRole('listitem');
    const shown = rows.map((row) => [
      (within(row).getByLabelText(t('map.raw')) as HTMLInputElement).value,
      (within(row).getByLabelText(t('map.status')) as HTMLSelectElement).value,
    ]);
    expect(shown).toEqual([
      ['FAILED', 'DELIVERY_FAILED'],
      ['OFD', 'OUT_FOR_DELIVERY'],
    ]);

    // An edit makes the confirmation stale.
    await user.click(screen.getByRole('button', { name: t('map.add') }));
    expect(screen.queryByText(t('map.saved', { version: 1 }))).toBeNull();
  });
});
