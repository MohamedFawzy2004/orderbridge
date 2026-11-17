import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, onUnauthenticated, setStepUpHandler } from './api/client';
import './auth/mfa-shared';
import { StepUpHost } from './auth/StepUpHost';
import { SessionProvider } from './auth/session';
import { t } from './i18n';
import type { Workspace } from './layout/workspace';
import { SignInPage } from './pages/auth';
import { AccountSecurity } from './pages/settings/AccountSecurity';
import { MfaPolicySetting } from './pages/settings/MfaPolicySetting';

/** FR-010 / SEC-032 (M7 D-2): step-up prompt, sign-in second step, enrolment and the policy. */

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const problem = (
  status: number,
  code: string,
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) =>
  new Response(
    JSON.stringify({
      type: 'x',
      title: 'x',
      status,
      code,
      detail: `${code} detail`,
      instance: 'urn:request:r',
      ...extra,
    }),
    { status, headers: { 'Content-Type': 'application/problem+json', ...headers } },
  );
const sessionData = (mfa = { enrolled: false, verifiedUntil: null as string | null }) => ({
  user: { id: 'u1', email: 'owner@example.test', displayName: 'Owner', emailVerified: true },
  memberships: [],
  csrfToken: 'csrf-new',
  idleExpiresAt: new Date(Date.now() + 12 * 3600_000).toISOString(),
  absoluteExpiresAt: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
  mfa,
});
const mfaRequired = (enrolled: boolean) => problem(401, 'MFA_REQUIRED', { mfaEnrolled: enrolled });

interface Call {
  method: string;
  url: string;
  body: unknown;
  headers: Record<string, string>;
}

function mockFetch(handler: (call: Call, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const counts = new Map<string, number>();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const call: Call = {
        method: init.method ?? 'GET',
        url,
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
        headers: (init.headers ?? {}) as Record<string, string>,
      };
      calls.push(call);
      const key = `${call.method} ${url}`;
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return handler(call, n);
    }),
  );
  return calls;
}

function renderWith(ui: ReactNode, path = '/w/ws1/settings') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/w/:workspaceId/*" element={ui} />
            <Route path="/sign-in" element={ui} />
            <Route path="/" element={<p>Home screen</p>} />
          </Routes>
        </MemoryRouter>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  setStepUpHandler(null);
});

describe('API client step-up (M7 D-2)', () => {
  it('retries the refused request once, with the same Idempotency-Key, after a verified step-up', async () => {
    const calls = mockFetch((call, n) =>
      call.url === '/api/v1/x' && n === 1 ? mfaRequired(true) : json({ data: { ok: true } }),
    );
    const handler = vi.fn(async () => true);
    setStepUpHandler(handler);
    const key = crypto.randomUUID();
    await expect(api('POST', '/x', { body: { a: 1 }, idempotencyKey: key })).resolves.toEqual({
      data: { ok: true },
    });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(calls.map((c) => c.headers['Idempotency-Key'])).toEqual([key, key]);
  });

  it('asks at most once per request and never ends the session for MFA_REQUIRED', async () => {
    mockFetch(() => mfaRequired(true));
    const ended = vi.fn();
    const stop = onUnauthenticated(ended);
    setStepUpHandler(async () => true);
    const error = await api('POST', '/x', { body: {} }).catch((e: unknown) => e);
    stop();
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('MFA_REQUIRED');
    expect((error as ApiError).mfaEnrolled).toBe(true);
    expect(ended).not.toHaveBeenCalled();
  });

  it('shares one prompt between requests refused at the same time', async () => {
    mockFetch((call, n) => (n === 1 ? mfaRequired(true) : json({ data: call.url })));
    let release: (verified: boolean) => void = () => undefined;
    const handler = vi.fn(() => new Promise<boolean>((resolve) => (release = resolve)));
    setStepUpHandler(handler);
    const both = Promise.all([api('POST', '/a', { body: {} }), api('POST', '/b', { body: {} })]);
    await waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
    release(true);
    await expect(both).resolves.toEqual([{ data: '/api/v1/a' }, { data: '/api/v1/b' }]);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('a declined step-up surfaces the original error', async () => {
    mockFetch(() => mfaRequired(true));
    setStepUpHandler(async () => false);
    await expect(api('POST', '/x', { body: {} })).rejects.toMatchObject({ code: 'MFA_REQUIRED' });
  });
});

describe('step-up dialog (StepUpHost)', () => {
  it('asks for a code, verifies the session, then the original request goes through', async () => {
    const calls = mockFetch((call, n) => {
      if (call.url === '/api/v1/auth/session') return json({ data: sessionData() });
      if (call.url === '/api/v1/x') return n === 1 ? mfaRequired(true) : json({ data: 'done' });
      if (call.url === '/api/v1/auth/mfa/verify')
        return n === 1
          ? problem(422, 'VALIDATION', {
              errors: [{ pointer: '/code', code: 'MFA_CODE_INVALID', message: 'Invalid code.' }],
            })
          : json({ data: { verifiedUntil: new Date().toISOString(), recoveryCodesRemaining: 10 } });
      return problem(500, 'INTERNAL');
    });
    renderWith(<StepUpHost />);
    const pending = api('POST', '/x', { body: {} });

    const dialog = await screen.findByRole('dialog', { name: t('mfa.stepUp.title') });
    await userEvent.type(within(dialog).getByLabelText(t('mfa.code')), '000000');
    await userEvent.click(within(dialog).getByRole('button', { name: t('mfa.stepUp.submit') }));
    expect(await within(dialog).findByText(t('mfa.codeInvalid'))).toBeVisible();

    await userEvent.clear(within(dialog).getByLabelText(t('mfa.code')));
    await userEvent.type(within(dialog).getByLabelText(t('mfa.code')), '123456');
    await userEvent.click(within(dialog).getByRole('button', { name: t('mfa.stepUp.submit') }));
    await expect(pending).resolves.toEqual({ data: 'done' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls.filter((c) => c.url === '/api/v1/auth/mfa/verify').at(-1)?.body).toEqual({
      code: '123456',
    });
  });

  it('accepts a recovery code instead of an app code', async () => {
    const calls = mockFetch((call, n) => {
      if (call.url === '/api/v1/auth/session') return json({ data: sessionData() });
      if (call.url === '/api/v1/x') return n === 1 ? mfaRequired(true) : json({ data: 'done' });
      return json({ data: { verifiedUntil: new Date().toISOString(), recoveryCodesRemaining: 9 } });
    });
    renderWith(<StepUpHost />);
    const pending = api('POST', '/x', { body: {} });
    const dialog = await screen.findByRole('dialog', { name: t('mfa.stepUp.title') });
    await userEvent.click(within(dialog).getByRole('button', { name: t('mfa.useRecovery') }));
    await userEvent.type(within(dialog).getByLabelText(t('mfa.recoveryCode')), 'abcde-23456');
    await userEvent.click(within(dialog).getByRole('button', { name: t('mfa.stepUp.submit') }));
    await expect(pending).resolves.toEqual({ data: 'done' });
    expect(calls.find((c) => c.url === '/api/v1/auth/mfa/verify')?.body).toEqual({
      recoveryCode: 'abcde-23456',
    });
  });

  it('settles a waiting request as declined when the shell unmounts (sign-out)', async () => {
    mockFetch((call) =>
      call.url === '/api/v1/auth/session' ? json({ data: sessionData() }) : mfaRequired(true),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <StepUpHost />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const pending = api('POST', '/x', { body: {} }).catch((e: unknown) => e);
    await screen.findByRole('dialog', { name: t('mfa.stepUp.title') });
    view.unmount();
    expect(await pending).toMatchObject({ code: 'MFA_REQUIRED' });
  });

  it('tells a user without an authenticator app to set one up, and cancelling keeps the error', async () => {
    mockFetch((call) =>
      call.url === '/api/v1/auth/session' ? json({ data: sessionData() }) : mfaRequired(false),
    );
    renderWith(<StepUpHost />);
    const pending = api('POST', '/x', { body: {} }).catch((e: unknown) => e);
    const dialog = await screen.findByRole('dialog', { name: t('mfa.stepUp.notEnrolled.title') });
    expect(within(dialog).getByRole('link', { name: t('mfa.stepUp.goSetup') })).toHaveAttribute(
      'href',
      '/w/ws1/settings?tab=account',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: t('common.cancel') }));
    expect(await pending).toMatchObject({ code: 'MFA_REQUIRED', mfaEnrolled: false });
  });
});

describe('sign-in second step (SCR-01, M7 D-2)', () => {
  const challenge = {
    mfaRequired: true,
    challengeToken: 'c'.repeat(60),
    expiresAt: new Date(Date.now() + 300_000).toISOString(),
  };
  async function enterPassword() {
    await userEvent.type(await screen.findByLabelText(t('auth.email')), 'owner@example.test');
    await userEvent.type(screen.getByLabelText(t('auth.password')), 'fictional-password');
    await userEvent.click(screen.getByRole('button', { name: t('auth.signIn.submit') }));
  }

  it('asks for the code after the password and signs in with it', async () => {
    const calls = mockFetch((call) => {
      if (call.url === '/api/v1/auth/session') return problem(401, 'UNAUTHENTICATED');
      if (call.url === '/api/v1/auth/login') return json({ data: challenge });
      if (call.url === '/api/v1/auth/mfa/challenge')
        return json({ data: sessionData({ enrolled: true, verifiedUntil: null }) });
      return problem(500, 'INTERNAL');
    });
    renderWith(<SignInPage />, '/sign-in');
    await enterPassword();
    expect(await screen.findByRole('heading', { name: t('mfa.challenge.title') })).toBeVisible();
    await userEvent.type(screen.getByLabelText(t('mfa.code')), '123456');
    await userEvent.click(screen.getByRole('button', { name: t('mfa.challenge.submit') }));
    expect(await screen.findByText('Home screen')).toBeVisible();
    expect(calls.find((c) => c.url === '/api/v1/auth/mfa/challenge')?.body).toEqual({
      challengeToken: challenge.challengeToken,
      code: '123456',
    });
  });

  it('shows the lock-out time after too many wrong codes', async () => {
    mockFetch((call) => {
      if (call.url === '/api/v1/auth/session') return problem(401, 'UNAUTHENTICATED');
      if (call.url === '/api/v1/auth/login') return json({ data: challenge });
      return problem(429, 'RATE_LIMITED', {}, { 'Retry-After': '120' });
    });
    renderWith(<SignInPage />, '/sign-in');
    await enterPassword();
    await userEvent.type(await screen.findByLabelText(t('mfa.code')), '123456');
    await userEvent.click(screen.getByRole('button', { name: t('mfa.challenge.submit') }));
    expect(await screen.findByText(t('mfa.locked', { minutes: 2 }))).toBeVisible();
  });

  it('starts again when the challenge has expired (410)', async () => {
    mockFetch((call) => {
      if (call.url === '/api/v1/auth/session') return problem(401, 'UNAUTHENTICATED');
      if (call.url === '/api/v1/auth/login') return json({ data: challenge });
      return problem(410, 'MFA_CHALLENGE_EXPIRED');
    });
    renderWith(<SignInPage />, '/sign-in');
    await enterPassword();
    await userEvent.type(await screen.findByLabelText(t('mfa.code')), '123456');
    await userEvent.click(screen.getByRole('button', { name: t('mfa.challenge.submit') }));
    expect(await screen.findByText(t('mfa.challenge.expired'))).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: t('mfa.challenge.restart') }));
    expect(await screen.findByRole('button', { name: t('auth.signIn.submit') })).toBeVisible();
  });
});

describe('My account → two-step verification', () => {
  it('sets up an app: password, key, code, then recovery codes shown once', async () => {
    const codes = Array.from({ length: 10 }, (_, i) => `AAAA${i}-BBBBB`);
    let enrolled = false;
    const calls = mockFetch((call) => {
      if (call.url === '/api/v1/auth/session') return json({ data: sessionData() });
      if (call.url === '/api/v1/auth/mfa')
        return json({
          data: {
            enrolled,
            enrolledAt: enrolled ? new Date().toISOString() : null,
            recoveryCodesRemaining: enrolled ? 10 : 0,
            verifiedUntil: null,
          },
        });
      if (call.url === '/api/v1/auth/mfa/totp/enroll')
        return json({
          data: {
            secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
            otpauthUri: 'otpauth://totp/OrderBridge:owner%40example.test?secret=JBSWY3DPEHPK3PXP',
            issuer: 'OrderBridge',
            accountName: 'owner@example.test',
          },
        });
      if (call.url === '/api/v1/auth/mfa/totp/confirm') {
        enrolled = true;
        return json({
          data: {
            recoveryCodes: codes,
            session: sessionData({ enrolled: true, verifiedUntil: new Date().toISOString() }),
          },
        });
      }
      return problem(500, 'INTERNAL');
    });
    renderWith(<AccountSecurity timezone="Africa/Cairo" />);
    await userEvent.click(await screen.findByRole('button', { name: t('mfa.setup') }));
    await userEvent.type(screen.getByLabelText(t('auth.password')), 'fictional-password');
    await userEvent.click(screen.getByRole('button', { name: t('mfa.setup.start') }));
    expect(await screen.findByTestId('mfa-secret')).toHaveTextContent(
      'JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP',
    );
    expect(screen.getByRole('link', { name: t('mfa.setup.link') })).toHaveAttribute(
      'href',
      expect.stringMatching(/^otpauth:\/\/totp\//),
    );
    await userEvent.type(screen.getByLabelText(t('mfa.code')), '123456');
    await userEvent.click(screen.getByRole('button', { name: t('mfa.setup.confirm') }));

    const list = await screen.findByRole('list', { name: t('mfa.codes.listLabel') });
    expect(within(list).getAllByRole('listitem')).toHaveLength(10);
    expect(screen.getByText(t('mfa.setup.done'))).toBeVisible();
    // The rotated session's CSRF token is used from now on.
    await userEvent.click(screen.getByRole('button', { name: t('mfa.codes.saved') }));
    expect(await screen.findByRole('button', { name: t('mfa.disable') })).toBeVisible();
    expect(screen.queryByRole('list', { name: t('mfa.codes.listLabel') })).not.toBeInTheDocument();
    expect(calls.find((c) => c.url === '/api/v1/auth/mfa/totp/enroll')?.body).toEqual({
      password: 'fictional-password',
    });
  });

  it('turns MFA off with the password and a code, and adopts the rotated session', async () => {
    let enrolled = true;
    const calls = mockFetch((call) => {
      if (call.url === '/api/v1/auth/session') return json({ data: sessionData() });
      if (call.url === '/api/v1/auth/mfa')
        return json({
          data: {
            enrolled,
            enrolledAt: enrolled ? '2026-11-01T08:00:00.000Z' : null,
            recoveryCodesRemaining: enrolled ? 2 : 0,
            verifiedUntil: null,
          },
        });
      if (call.url === '/api/v1/auth/mfa/disable') {
        enrolled = false;
        return json({ data: { ...sessionData(), csrfToken: 'csrf-rotated' } });
      }
      return json({ data: [] });
    });
    renderWith(<AccountSecurity timezone="Africa/Cairo" />);
    // Two codes left: the low-codes warning shows.
    expect(await screen.findByText(t('mfa.status.codesLow'))).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: t('mfa.disable') }));
    const dialog = await screen.findByRole('dialog', { name: t('mfa.disable.title') });
    await userEvent.type(within(dialog).getByLabelText(t('auth.password')), 'fictional-password');
    await userEvent.type(within(dialog).getByLabelText(t('mfa.code')), '654321');
    await userEvent.click(within(dialog).getByRole('button', { name: t('mfa.disable') }));
    expect(await screen.findByText(t('mfa.disable.done'))).toBeVisible();
    expect(await screen.findByRole('button', { name: t('mfa.setup') })).toBeVisible();
    expect(calls.find((c) => c.url === '/api/v1/auth/mfa/disable')?.body).toEqual({
      password: 'fictional-password',
      code: '654321',
    });
    // Later writes carry the CSRF token of the rotated session.
    await api('POST', '/after', { body: {} });
    expect(calls.at(-1)?.headers['X-OB-CSRF']).toBe('csrf-rotated');
  });
});

describe('workspace policy: require two-step verification (OWNER)', () => {
  const workspace: Workspace = {
    id: 'ws1',
    name: 'Fictional Store',
    timezone: 'Africa/Cairo',
    version: 4,
    myRole: 'OWNER',
    requireMfa: false,
  };

  it('saves the policy with the workspace version; the step-up prompt guards the change', async () => {
    const calls = mockFetch((call, n) => {
      if (call.url === '/api/v1/auth/session') return json({ data: sessionData() });
      if (call.url === '/api/v1/workspaces/ws1/settings')
        return n === 1
          ? mfaRequired(true)
          : json({ data: { ...workspace, requireMfa: true, version: 5 } });
      return json({
        data: { verifiedUntil: new Date().toISOString(), recoveryCodesRemaining: 10 },
      });
    });
    renderWith(
      <>
        <MfaPolicySetting workspace={workspace} />
        <StepUpHost />
      </>,
    );
    const save = await screen.findByRole('button', { name: t('mfa.policy.save') });
    expect(save).toBeDisabled();
    await userEvent.click(screen.getByLabelText(t('mfa.policy.label')));
    await userEvent.click(save);
    const dialog = await screen.findByRole('dialog', { name: t('mfa.stepUp.title') });
    await userEvent.type(within(dialog).getByLabelText(t('mfa.code')), '123456');
    await userEvent.click(within(dialog).getByRole('button', { name: t('mfa.stepUp.submit') }));
    expect(await screen.findByText(t('mfa.policy.saved'))).toBeVisible();
    const patches = calls.filter((c) => c.url === '/api/v1/workspaces/ws1/settings');
    expect(patches.map((c) => c.body)).toEqual([
      { requireMfa: true, expectedVersion: 4 },
      { requireMfa: true, expectedVersion: 4 },
    ]);
  });
});
