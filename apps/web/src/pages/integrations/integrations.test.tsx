import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { Outlet, RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InboxEntry, Integration, JobDetail, JobSummary, Role } from '@orderbridge/contracts';
import { SessionProvider } from '../../auth/session';
import { t } from '../../i18n';
import { en } from '../../i18n/en';
import type { WorkspaceOutletContext } from '../../layout/AppShell';
import { NAV_ITEMS } from '../../layout/nav';
import { generateWebhookSecret, jobStatusLabel } from './api';
import { ConnectStorePage } from './ConnectStorePage';
import { IntegrationDetailPage } from './IntegrationDetailPage';
import { IntegrationsPage } from './IntegrationsPage';
import { JobsPage } from './JobsPage';

/** Fictional data only. The API repeats every check (m6-*.int.test.ts, access.int.test.ts). */
const WS = '00000000-0000-4000-8000-000000000001';
const ME = '00000000-0000-4000-8000-0000000000aa';
const INT_ID = '00000000-0000-4000-8000-0000000000d1';
const JOB_ID = '00000000-0000-4000-8000-0000000000e1';
const ORDER_ID = '00000000-0000-4000-8000-0000000000a1';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const problem = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  new Response(
    JSON.stringify({
      type: 'x',
      title: 'x',
      status,
      code,
      detail: '',
      instance: 'urn:request:r1',
      ...extra,
    }),
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );

type Call = { url: string; method: string; body: unknown; idempotencyKey: string | null };

function mockFetch(handler: (url: string, method: string, body: unknown) => Response | undefined) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({
        url,
        method,
        body,
        idempotencyKey: new Headers(init?.headers).get('Idempotency-Key'),
      });
      if (url === '/api/v1/auth/session') {
        return json({
          data: {
            user: { id: ME, email: 'owner@example.test', displayName: 'Fictional Owner' },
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
      return handler(url, method, body) ?? problem(404, 'NOT_FOUND');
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

function integration(overrides: Partial<Integration> = {}): Integration {
  return {
    id: INT_ID,
    kind: 'WOOCOMMERCE',
    name: 'Fictional Linen Shop',
    storeUrl: 'https://shop.example',
    status: 'ACTIVE',
    webhookUrl: 'https://app.example/api/v1/webhooks/woocommerce/pub_fictional',
    credentialsSet: { restApiKeys: true, webhookSecret: true },
    previousWebhookSecretValidUntil: null,
    lastWebhookAt: '2026-11-15T10:00:00.000Z',
    lastSyncAt: '2026-11-15T10:30:00.000Z',
    lastSyncError: null,
    lastTestedAt: '2026-11-15T09:00:00.000Z',
    consecutiveFailures: 0,
    // `received` is every inbox entry in the window, whatever its outcome (API: service.ts view).
    inbox: { received: 47, processed: 40, ignored: 3, conflict: 2, quarantined: 1 },
    version: 3,
    createdAt: '2026-11-14T09:00:00.000Z',
    ...overrides,
  };
}

function job(overrides: Partial<JobDetail> = {}): JobDetail {
  return {
    id: JOB_ID,
    type: 'integration.backfill',
    status: 'DEAD',
    attempts: 8,
    maxAttempts: 8,
    lastError: 'BackfillRetryError: The store answered 503.',
    runAt: '2026-11-15T10:00:00.000Z',
    createdAt: '2026-11-15T09:00:00.000Z',
    updatedAt: '2026-11-15T10:00:00.000Z',
    finishedAt: '2026-11-15T10:00:00.000Z',
    references: { integrationId: INT_ID },
    discardedAt: null,
    discardedByUserId: null,
    discardReason: null,
    canRetry: true,
    canDiscard: true,
    ...overrides,
  };
}

const page = (data: unknown[], nextCursor: string | null = null) =>
  json({ data, page: { nextCursor, hasMore: nextCursor !== null, limit: 50 } });

afterEach(() => vi.unstubAllGlobals());

describe('integrations navigation and strings', () => {
  it('is a real screen for OWNER and OPERATIONS_MANAGER (no longer planned)', () => {
    const item = NAV_ITEMS.find((i) => i.key === 'integrations');
    expect(item?.planned).toBeUndefined();
    expect(item?.roles).toEqual(['OWNER', 'OPERATIONS_MANAGER']);
  });

  it('keeps integration strings out of the first download', () => {
    expect((en as Record<string, string>)['int.title']).toBeUndefined();
    expect(t('int.title')).toBe('Store connections'); // registered by ./api above
  });

  it('generates a webhook secret long enough for the API, from the CSPRNG', () => {
    const a = generateWebhookSecret();
    const b = generateWebhookSecret();
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(a).not.toBe(b);
  });

  it('shows a queued job that failed before as Retrying', () => {
    expect(jobStatusLabel({ status: 'QUEUED', attempts: 2, lastError: 'x' }).label).toBe(
      'Retrying',
    );
    expect(jobStatusLabel({ status: 'QUEUED', attempts: 0, lastError: null }).label).toBe('Queued');
  });
});

describe('store connections (SCR-17)', () => {
  const path = `/w/${WS}/integrations`;

  it('shows health, counts and the webhook URL; never a secret', async () => {
    mockFetch((url) =>
      url === `/api/v1/workspaces/${WS}/integrations` ? json({ data: [integration()] }) : undefined,
    );
    renderAt(path, 'OWNER', 'integrations', <IntegrationsPage />);
    const card = await screen.findByRole('region', { name: 'Fictional Linen Shop' });
    expect(within(card).getByText('Active')).toBeInTheDocument();
    expect(
      within(card).getByText('https://app.example/api/v1/webhooks/woocommerce/pub_fictional'),
    ).toBeInTheDocument();
    expect(within(card).getAllByText('Set')).toHaveLength(2);
    // The first tile is the total received, not a waiting count (found by the M6 screenshots).
    const tile = (label: string) => within(card).getByText(label, { selector: 'dt' }).nextSibling;
    expect(tile('Received')).toHaveTextContent('47');
    expect(tile('Applied')).toHaveTextContent('40');
    expect(within(card).queryByText('Waiting', { selector: 'dt' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Connect a store' })).toHaveAttribute(
      'href',
      `/w/${WS}/integrations/connect`,
    );
    expect(within(card).getByRole('button', { name: 'Sync now' })).toBeInTheDocument();
  });

  it('OPERATIONS_MANAGER reads health but gets no management actions', async () => {
    mockFetch((url) =>
      url === `/api/v1/workspaces/${WS}/integrations` ? json({ data: [integration()] }) : undefined,
    );
    renderAt(path, 'OPERATIONS_MANAGER', 'integrations', <IntegrationsPage />);
    const card = await screen.findByRole('region', { name: 'Fictional Linen Shop' });
    expect(within(card).queryByRole('button', { name: 'Sync now' })).toBeNull();
    expect(within(card).queryByRole('button', { name: 'Disable' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Connect a store' })).toBeNull();
  });

  it('warns about refused keys and repeated failures', async () => {
    mockFetch((url) =>
      url === `/api/v1/workspaces/${WS}/integrations`
        ? json({
            data: [
              integration({ status: 'CREDENTIAL_ERROR', consecutiveFailures: 1 }),
              integration({
                id: '00000000-0000-4000-8000-0000000000d2',
                name: 'Second fictional shop',
                consecutiveFailures: 3,
                lastSyncError: 'The store answered 503.',
              }),
            ],
          })
        : undefined,
    );
    renderAt(path, 'OWNER', 'integrations', <IntegrationsPage />);
    expect(await screen.findByText(/refused the REST API keys/)).toBeInTheDocument();
    expect(screen.getByText(/The last 3 syncs failed/)).toBeInTheDocument();
    expect(screen.getByText('Last sync error: The store answered 503.')).toBeInTheDocument();
    // Sync is not offered while the keys are refused.
    const refused = screen.getByRole('region', { name: 'Fictional Linen Shop' });
    expect(within(refused).getByRole('button', { name: 'Sync now' })).toBeDisabled();
  });

  it('sync now: idempotent POST; the result is shown only after the server confirms', async () => {
    const calls = mockFetch((url, method) => {
      if (url === `/api/v1/workspaces/${WS}/integrations`) return json({ data: [integration()] });
      if (method === 'POST' && url.endsWith(`/integrations/${INT_ID}/sync`)) {
        return json({ data: { jobId: JOB_ID, alreadyQueued: false } }, 202);
      }
      return undefined;
    });
    renderAt(path, 'OWNER', 'integrations', <IntegrationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Sync now' }));
    expect(await screen.findByText(/Sync queued/)).toBeInTheDocument();
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('disable asks first, sends the version, and reports a conflict', async () => {
    const calls = mockFetch((url, method) => {
      if (url === `/api/v1/workspaces/${WS}/integrations`) return json({ data: [integration()] });
      if (method === 'POST' && url.endsWith('/disable')) return problem(409, 'VERSION_CONFLICT');
      return undefined;
    });
    renderAt(path, 'OWNER', 'integrations', <IntegrationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Disable' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/cannot be undone/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disable connection' }));
    expect(await within(dialog).findByText(/changed since you opened it/)).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ expectedVersion: 3 });
  });

  it('replace credentials: both REST keys together, field errors from the store check', async () => {
    const calls = mockFetch((url, method) => {
      if (url === `/api/v1/workspaces/${WS}/integrations`) return json({ data: [integration()] });
      if (method === 'PUT') {
        return problem(422, 'VALIDATION_FAILED', {
          errors: [
            {
              pointer: '/consumerKey',
              code: 'CREDENTIALS_REJECTED',
              message: 'The store refused these REST API keys.',
            },
          ],
        });
      }
      return undefined;
    });
    renderAt(path, 'OWNER', 'integrations', <IntegrationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Replace credentials' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Replace' }));
    expect(await within(dialog).findByText('Choose what to replace.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByLabelText('Replace REST API keys'));
    await userEvent.type(
      within(dialog).getByLabelText('Consumer key'),
      'ck_fictional0000000000000000',
    );
    await userEvent.type(
      within(dialog).getByLabelText('Consumer secret'),
      'cs_fictional0000000000000000',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Replace' }));
    expect(
      await within(dialog).findByText('The store refused these REST API keys.'),
    ).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
      expectedVersion: 3,
      consumerKey: 'ck_fictional0000000000000000',
      consumerSecret: 'cs_fictional0000000000000000',
    });
  });
});

describe('connect a store', () => {
  const path = `/w/${WS}/integrations/connect`;

  it('checks required fields, then shows the webhook URL and drops the secrets', async () => {
    const calls = mockFetch((url, method) =>
      method === 'POST' && url === `/api/v1/workspaces/${WS}/integrations/woocommerce`
        ? json({ data: integration() }, 201)
        : undefined,
    );
    renderAt(path, 'OWNER', 'integrations/connect', <ConnectStorePage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Check and connect' }));
    expect(screen.getAllByText('Enter a value.').length).toBeGreaterThanOrEqual(4);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await userEvent.type(screen.getByLabelText('Name'), 'Fictional Linen Shop');
    const url = screen.getByLabelText('Store address');
    await userEvent.clear(url);
    await userEvent.type(url, 'https://shop.example');
    await userEvent.type(screen.getByLabelText('Consumer key'), 'ck_fictional0000000000000000');
    await userEvent.type(screen.getByLabelText('Consumer secret'), 'cs_fictional0000000000000000');
    await userEvent.click(screen.getByRole('button', { name: 'Generate a secret' }));
    expect(screen.getByText(/Copy it into WooCommerce/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Check and connect' }));

    expect(await screen.findByText(/Connected “Fictional Linen Shop”/)).toBeInTheDocument();
    expect(
      screen.getByText('https://app.example/api/v1/webhooks/woocommerce/pub_fictional'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Consumer secret')).toBeNull();
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(post?.body).toMatchObject({
      name: 'Fictional Linen Shop',
      storeUrl: 'https://shop.example',
      consumerKey: 'ck_fictional0000000000000000',
    });
    expect((post?.body as { webhookSecret: string }).webhookSecret).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it('shows a refused address next to the field', async () => {
    mockFetch((url, method) =>
      method === 'POST'
        ? problem(422, 'VALIDATION_FAILED', {
            errors: [
              { pointer: '/storeUrl', code: 'UNSAFE_URL', message: 'Use a public https address.' },
            ],
          })
        : undefined,
    );
    renderAt(path, 'OWNER', 'integrations/connect', <ConnectStorePage />);
    await userEvent.type(await screen.findByLabelText('Name'), 'Shop');
    const url = screen.getByLabelText('Store address');
    await userEvent.clear(url);
    await userEvent.type(url, 'https://10.0.0.5');
    await userEvent.type(screen.getByLabelText('Consumer key'), 'ck_fictional0000000000000000');
    await userEvent.type(screen.getByLabelText('Consumer secret'), 'cs_fictional0000000000000000');
    await userEvent.type(screen.getByLabelText('Webhook secret'), 'x'.repeat(30));
    await userEvent.click(screen.getByRole('button', { name: 'Check and connect' }));
    expect(await screen.findByText('Use a public https address.')).toBeInTheDocument();
    expect(screen.getByLabelText('Store address')).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('store health and inbox', () => {
  const path = `/w/${WS}/integrations/${INT_ID}`;
  const entry = (overrides: Partial<InboxEntry> = {}): InboxEntry => ({
    id: '00000000-0000-4000-8000-0000000000f1',
    channel: 'WEBHOOK',
    topic: 'order.updated',
    resourceId: '1042',
    deliveryId: 'd1',
    status: 'PROCESSED',
    reason: null,
    attempts: 1,
    receivedAt: '2026-11-15T10:00:00.000Z',
    processedAt: '2026-11-15T10:00:01.000Z',
    orderId: ORDER_ID,
    ...overrides,
  });

  it('lists inbox items without payloads and filters by outcome', async () => {
    const calls = mockFetch((url) => {
      if (url === `/api/v1/workspaces/${WS}/integrations/${INT_ID}`) {
        return json({ data: integration() });
      }
      if (url.startsWith(`/api/v1/workspaces/${WS}/integrations/${INT_ID}/inbox`)) {
        return url.includes('status=QUARANTINED')
          ? page([
              entry({
                id: '00000000-0000-4000-8000-0000000000f2',
                status: 'QUARANTINED',
                reason: 'UNSUPPORTED_CURRENCY',
                orderId: null,
              }),
            ])
          : page([entry()]);
      }
      return undefined;
    });
    renderAt(path, 'OPERATIONS_MANAGER', 'integrations/:integrationId', <IntegrationDetailPage />);
    expect(await screen.findByText('#1042')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Open order' })[0]).toHaveAttribute(
      'href',
      `/w/${WS}/orders/${ORDER_ID}`,
    );
    await userEvent.click(screen.getByRole('tab', { name: 'Quarantined' }));
    expect(await screen.findAllByText('UNSUPPORTED_CURRENCY')).not.toHaveLength(0);
    expect(calls.some((c) => c.url.includes('status=QUARANTINED'))).toBe(true);
  });

  it('another workspace’s connection is simply not found', async () => {
    mockFetch(() => undefined);
    renderAt(path, 'OWNER', 'integrations/:integrationId', <IntegrationDetailPage />);
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });
});

describe('failed jobs (SCR-18)', () => {
  const path = `/w/${WS}/integrations/jobs`;
  const summary = (overrides: Partial<JobSummary> = {}): JobSummary => {
    const {
      references: _r,
      discardedAt: _d,
      discardedByUserId: _u,
      discardReason: _x,
      canRetry: _c,
      canDiscard: _cd,
      ...rest
    } = job();
    return { ...rest, ...overrides };
  };

  it('lists jobs that need a person and applies filters', async () => {
    const calls = mockFetch((url) =>
      url.startsWith(`/api/v1/workspaces/${WS}/jobs?`) ? page([summary()]) : undefined,
    );
    renderAt(path, 'OPERATIONS_MANAGER', 'integrations/jobs', <JobsPage />);
    const rows = await screen.findByRole('region', { name: 'Jobs' });
    expect(within(rows).getByText('Store sync')).toBeInTheDocument();
    expect(within(rows).getByText('Dead')).toBeInTheDocument();
    expect(within(rows).getByText('8 of 8')).toBeInTheDocument();
    expect(screen.getByText('BackfillRetryError: The store answered 503.')).toBeInTheDocument();
    expect(calls.filter((c) => c.url.includes('/jobs?')).at(-1)?.url).toBe(
      `/api/v1/workspaces/${WS}/jobs?limit=50`,
    );

    await userEvent.selectOptions(screen.getByLabelText('Status'), 'QUARANTINED');
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'integration.process_inbox');
    await userEvent.type(screen.getByLabelText('Search'), ' 503 ');
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(calls.filter((c) => c.url.includes('/jobs?')).at(-1)?.url).toBe(
        `/api/v1/workspaces/${WS}/jobs?limit=50&status=QUARANTINED&type=integration.process_inbox&q=503`,
      ),
    );
  });

  it('retry: sanitized details, one idempotent POST, success only after the server', async () => {
    let retried = false;
    const calls = mockFetch((url, method) => {
      if (url.startsWith(`/api/v1/workspaces/${WS}/jobs?`)) return page([summary()]);
      if (url === `/api/v1/workspaces/${WS}/jobs/${JOB_ID}`) {
        return json({
          data: retried
            ? job({ status: 'QUEUED', attempts: 0, canRetry: false, canDiscard: false })
            : job(),
        });
      }
      if (method === 'POST' && url.endsWith('/retry')) {
        retried = true;
        return json({
          data: job({ status: 'QUEUED', attempts: 0, canRetry: false, canDiscard: false }),
        });
      }
      return undefined;
    });
    renderAt(path, 'OWNER', 'integrations/jobs', <JobsPage />);
    await userEvent.click(await screen.findByRole('button', { name: /Details/ }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(INT_ID)).toBeInTheDocument();
    expect(within(dialog).getByText('integrationId')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));
    expect(await within(dialog).findByText(/Queued again/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Retry' })).toBeNull();
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(posts[0]?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('discard needs a reason and shows a refusal from the server', async () => {
    const calls = mockFetch((url, method) => {
      if (url.startsWith(`/api/v1/workspaces/${WS}/jobs?`)) return page([summary()]);
      if (url === `/api/v1/workspaces/${WS}/jobs/${JOB_ID}`) return json({ data: job() });
      if (method === 'POST' && url.endsWith('/discard')) {
        return new Response(
          JSON.stringify({
            type: 'x',
            title: 'x',
            status: 409,
            code: 'ILLEGAL_TRANSITION',
            detail: 'This job is already queued or running.',
            instance: 'urn:request:r2',
            currentState: 'QUEUED',
            allowedTransitions: [],
          }),
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      return undefined;
    });
    renderAt(path, 'OWNER', 'integrations/jobs', <JobsPage />);
    await userEvent.click(await screen.findByRole('button', { name: /Details/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Discard' }));
    await userEvent.type(within(dialog).getByLabelText('Why discard this job?'), 'no');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard job' }));
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await userEvent.type(within(dialog).getByLabelText('Why discard this job?'), 't needed');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard job' }));
    expect(
      await within(dialog).findByText('This job is already queued or running.'),
    ).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ reason: 'not needed' });
  });

  it('shows the empty state when nothing needs attention', async () => {
    mockFetch((url) => (url.startsWith(`/api/v1/workspaces/${WS}/jobs?`) ? page([]) : undefined));
    renderAt(path, 'OWNER', 'integrations/jobs', <JobsPage />);
    expect(await screen.findByText('No job needs attention.')).toBeInTheDocument();
  });
});
