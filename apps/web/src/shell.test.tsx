import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PERMISSION_MATRIX, ROLES, canReach } from '@orderbridge/contracts';
import { ApiError, parseProblem } from './api/client';
import { SessionProvider } from './auth/session';
import { StatusBadge } from './components/ui';
import { t } from './i18n';
import { NAV_ITEMS, navFor } from './layout/nav';
import { SignInPage } from './pages/auth';

describe('navigation by role (docs/04 §2)', () => {
  it('matches the UX spec table', () => {
    const keys = (role: (typeof ROLES)[number]) => navFor(role).map((i) => i.key);
    expect(keys('OWNER')).toEqual(NAV_ITEMS.map((i) => i.key));
    expect(keys('VIEWER')).not.toContain('team');
    expect(keys('VIEWER')).not.toContain('audit');
    expect(keys('VIEWER')).not.toContain('cod');
    expect(keys('SUPPORT_AGENT')).not.toContain('overview');
    expect(keys('FINANCE')).toContain('cod');
    expect(keys('OPERATIONS_MANAGER')).not.toContain('team');
  });

  it('never shows an admin item the API would refuse (T-033 mirror)', () => {
    for (const role of ROLES) {
      const keys = navFor(role).map((i) => i.key);
      if (keys.includes('team')) expect(canReach(role, 'member.manage')).toBe(true);
      expect(keys.includes('audit')).toBe(canReach(role, 'audit.read'));
    }
    expect(PERMISSION_MATRIX['member.manage'].OWNER).toBe('Y');
  });

  it('keeps mobile bottom navigation within the 5-item rule', async () => {
    const { MOBILE_PRIMARY } = await import('./layout/nav');
    expect(MOBILE_PRIMARY.length + 1).toBeLessThanOrEqual(5);
  });
});

describe('status badge', () => {
  it('always renders text with a decorative icon (never colour alone)', () => {
    render(<StatusBadge meaning="critical" label="Breached" />);
    const badge = screen.getByText('Breached');
    expect(badge).toBeVisible();
    expect(badge.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('API problem parsing', () => {
  it('keeps code, field errors, request id and Retry-After', async () => {
    const res = new Response(
      JSON.stringify({
        type: 'x',
        title: 'Validation failed',
        status: 422,
        code: 'VALIDATION_FAILED',
        detail: 'Some fields are not valid.',
        instance: 'urn:request:abc-123',
        errors: [{ pointer: '/email', code: 'invalid', message: 'Enter an email.' }],
      }),
      { status: 422, headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '30' } },
    );
    const error = await parseProblem(res);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.requestId).toBe('abc-123');
    expect(error.fieldErrors[0]?.pointer).toBe('/email');
    expect(error.retryAfterSeconds).toBe(30);
  });
});

describe('sign-in form (SCR-01)', () => {
  afterEach(() => vi.unstubAllGlobals());

  function renderSignIn(responses: Response[]) {
    const fetchMock = vi.fn(async (url: string) =>
      // The demo banner asks the server once (FR-053); this is not the demo.
      url === '/api/v1/meta'
        ? new Response(JSON.stringify({ data: { demoMode: false } }), { status: 200 })
        : (responses.shift() ?? new Response('{}', { status: 500 })),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <SessionProvider>
          <MemoryRouter>
            <SignInPage />
          </MemoryRouter>
        </SessionProvider>
      </QueryClientProvider>,
    );
    return fetchMock;
  }

  const problem = (status: number, code: string, headers: Record<string, string> = {}) =>
    new Response(
      JSON.stringify({
        type: 'x',
        title: 'x',
        status,
        code,
        detail: 'x',
        instance: 'urn:request:r1',
      }),
      { status, headers: { 'Content-Type': 'application/problem+json', ...headers } },
    );

  it('has visible labels, keyboard submit and a focused generic error on bad credentials', async () => {
    const user = userEvent.setup();
    // 1st call: GET /auth/session (not signed in); 2nd: POST /auth/login fails.
    renderSignIn([problem(401, 'UNAUTHENTICATED'), problem(401, 'UNAUTHENTICATED')]);
    const email = screen.getByLabelText(t('auth.email'));
    expect(email).toHaveAttribute('autocomplete', 'username');
    expect(screen.getByLabelText(t('auth.password'))).toHaveAttribute('type', 'password');
    await user.click(email);
    await user.keyboard('owner@seed.orderbridge.test');
    await user.tab();
    await user.keyboard('not-the-password{Enter}');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(t('auth.signIn.invalid'));
    await waitFor(() => expect(alert).toHaveFocus());
  });

  it('explains a lockout with the wait time from Retry-After', async () => {
    const user = userEvent.setup();
    renderSignIn([
      problem(401, 'UNAUTHENTICATED'),
      problem(429, 'RATE_LIMITED', { 'Retry-After': '120' }),
    ]);
    await user.type(screen.getByLabelText(t('auth.email')), 'a@example.test');
    await user.type(screen.getByLabelText(t('auth.password')), 'whatever-password{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      t('auth.signIn.locked', { minutes: 2 }),
    );
  });
});

describe('session expiry warning (WCAG 2.2.1, DR-017; final review F-01)', () => {
  afterEach(() => vi.unstubAllGlobals());

  // Fixed instants, as the server returns them: a peek does not move the idle expiry.
  const SOON = Date.now() + 60_000;
  const LATER = Date.now() + 12 * 3600_000;
  const sessionBody = (idleAt: number) =>
    JSON.stringify({
      data: {
        user: { id: 'u1', email: 'owner@example.test', displayName: 'Owner', emailVerified: true },
        memberships: [],
        csrfToken: 'csrf',
        idleExpiresAt: new Date(idleAt).toISOString(),
        absoluteExpiresAt: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
      },
    });
  const ok = (body: string) =>
    new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });

  async function renderWarning(handler: (url: string) => Response) {
    const { SessionExpiryWarning } = await import('./auth/SessionExpiryWarning');
    const fetchMock = vi.fn(async (url: string) => handler(url));
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <SessionProvider>
          <SessionExpiryWarning onSignOut={() => undefined} />
        </SessionProvider>
      </QueryClientProvider>,
    );
    return () => fetchMock.mock.calls.map(([url]) => url);
  }

  it('re-checks with a peek (no activity) and only "Stay signed in" extends the session', async () => {
    let plainReads = 0;
    const urls = await renderWarning((url) => {
      if (url === '/api/v1/auth/session?peek=true') return ok(sessionBody(SOON));
      plainReads += 1;
      return ok(sessionBody(plainReads === 1 ? SOON : LATER));
    });
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(t('auth.expiry.title'));
    // Showing the warning used only peek reads after the initial load: nothing extended the session.
    expect(urls().filter((u) => u === '/api/v1/auth/session')).toHaveLength(1);
    expect(urls()).toContain('/api/v1/auth/session?peek=true');

    await userEvent.click(screen.getByRole('button', { name: t('auth.expiry.stay') }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(urls().filter((u) => u === '/api/v1/auth/session')).toHaveLength(2);
  });

  it('does not warn when the peek shows the session was extended elsewhere', async () => {
    const urls = await renderWarning((url) =>
      ok(sessionBody(url.endsWith('?peek=true') ? LATER : SOON)),
    );
    await waitFor(() => expect(urls()).toContain('/api/v1/auth/session?peek=true'));
    // Give a few ticks for any (wrong) dialog to appear.
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});
