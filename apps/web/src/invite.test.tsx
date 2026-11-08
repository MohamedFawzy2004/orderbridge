import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useIdempotencyKey } from './api/idempotency';
import { SessionProvider } from './auth/session';
import { t } from './i18n';
import { AcceptInvitationPage } from './pages/onboarding';

describe('Idempotency-Key per request body (docs/07 §1)', () => {
  it('reuses the key for the same input, and issues a new one for edited input or after reset', () => {
    const { result } = renderHook(() => useIdempotencyKey());
    const first = result.current.keyFor({ email: 'a@example.test', role: 'VIEWER' });
    // A retry of the same input (for example after a lost response) is the same request.
    expect(result.current.keyFor({ email: 'a@example.test', role: 'VIEWER' })).toBe(first);
    // Edited input is a different request, so it must not reuse the key (422 KEY_REUSED).
    const edited = result.current.keyFor({ email: 'b@example.test', role: 'VIEWER' });
    expect(edited).not.toBe(first);
    // After success, sending the same input again on purpose is a new request.
    result.current.reset();
    expect(result.current.keyFor({ email: 'b@example.test', role: 'VIEWER' })).not.toBe(edited);
  });
});

describe('invitation page (SCR-03, DR-024)', () => {
  const TOKEN = 'T'.repeat(43);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  const problem = (status: number, code: string) =>
    new Response(
      JSON.stringify({
        type: 'x',
        title: 'x',
        status,
        code,
        detail: 'x',
        instance: 'urn:request:r',
      }),
      { status, headers: { 'Content-Type': 'application/problem+json' } },
    );
  const session = (emailVerified: boolean) =>
    json({
      data: {
        user: { id: 'u1', email: 'invitee@example.test', displayName: 'Invitee', emailVerified },
        memberships: [],
        csrfToken: 'csrf',
        idleExpiresAt: new Date(Date.now() + 12 * 3600_000).toISOString(),
        absoluteExpiresAt: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
      },
    });
  const preview = () =>
    json({
      data: {
        workspaceName: 'Fictional Store',
        role: 'VIEWER',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      },
    });

  beforeEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, '', `/invite#token=${TOKEN}`);
  });
  afterEach(() => vi.unstubAllGlobals());

  function renderPage(handler: (url: string, calls: number) => Response | Promise<Response>) {
    const counts = new Map<string, number>();
    const fetchMock = vi.fn(async (url: string) => {
      const n = (counts.get(url) ?? 0) + 1;
      counts.set(url, n);
      return handler(url, n);
    });
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <SessionProvider>
          <MemoryRouter initialEntries={['/invite']}>
            <AcceptInvitationPage />
          </MemoryRouter>
        </SessionProvider>
      </QueryClientProvider>,
    );
    return (url: string) => counts.get(url) ?? 0;
  }

  it('asks an unverified invitee to verify first, then shows the invitation once verified', async () => {
    const calls = renderPage((url, n) => {
      if (url === '/api/v1/auth/session') return session(n > 1);
      if (url === '/api/v1/invitations/preview') return preview();
      return problem(500, 'INTERNAL');
    });
    expect(await screen.findByText(t('auth.verify.needed'))).toBeVisible();
    expect(screen.queryByText(t('invite.invalid'))).not.toBeInTheDocument();
    expect(calls('/api/v1/invitations/preview')).toBe(0);
    // Verified in another tab: re-check without reloading.
    await userEvent.click(screen.getByRole('button', { name: t('invite.checkAgain') }));
    expect(
      await screen.findByText(
        t('invite.body', { workspace: 'Fictional Store', role: t('role.VIEWER') }),
      ),
    ).toBeVisible();
  });

  it('offers a retry after a network failure instead of calling the invitation invalid', async () => {
    renderPage((url, n) => {
      if (url === '/api/v1/auth/session') return session(true);
      if (url === '/api/v1/invitations/preview') {
        if (n === 1) throw new TypeError('Failed to fetch');
        return preview();
      }
      return problem(500, 'INTERNAL');
    });
    expect(await screen.findByText(t('invite.loadFailed'))).toBeVisible();
    expect(screen.queryByText(t('invite.invalid'))).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('common.retry') }));
    expect(await screen.findByRole('button', { name: t('invite.accept') })).toBeVisible();
  });

  it('forgets a token the server refused, so a later visit cannot reuse it', async () => {
    renderPage((url) => {
      if (url === '/api/v1/auth/session') return session(true);
      if (url === '/api/v1/invitations/preview') return problem(410, 'INVITATION_INVALID');
      return problem(500, 'INTERNAL');
    });
    expect(await screen.findByText(t('invite.invalid'))).toBeVisible();
    await waitFor(() => expect(sessionStorage.getItem('ob.inviteToken')).toBeNull());
  });

  it('keeps the token across a transient failure', async () => {
    renderPage((url) => {
      if (url === '/api/v1/auth/session') return session(true);
      return problem(503, 'INTERNAL');
    });
    expect(await screen.findByText(t('invite.loadFailed'))).toBeVisible();
    expect(sessionStorage.getItem('ob.inviteToken')).toBe(TOKEN);
  });
});
