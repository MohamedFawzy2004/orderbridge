import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BusinessCalendar } from '@orderbridge/contracts';
import { t } from '../../i18n';
import { BusinessHoursSettings } from './BusinessHoursSettings';

const WS = '00000000-0000-4000-8000-000000000001';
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

const open = { open: '10:00', close: '18:00' };
const calendar = (version: number): BusinessCalendar => ({
  timeZone: 'Africa/Cairo',
  hours: { SAT: open, SUN: open, MON: open, TUE: open, WED: open, THU: open, FRI: null },
  holidays: [],
  stuckAfterBusinessDays: 3,
  isDefault: version === 0,
  version,
});

function setup(onPut?: () => Response) {
  let version = 0;
  const calls: { url: string; method: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method });
      if (url.endsWith('/business-calendar') && method === 'PUT' && onPut) {
        version = 1; // someone else saved meanwhile
        return onPut();
      }
      if (url.endsWith('/business-calendar')) return json({ data: calendar(version) });
      if (url.endsWith('/sla-policies'))
        return json({ data: { hours: { S1: 4, S2: 8, S3: 16, S4: 40 }, isDefault: true } });
      return problem(404, 'NOT_FOUND');
    }),
  );
  return calls;
}

function renderSettings(canManage: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <BusinessHoursSettings workspaceId={WS} canManage={canManage} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('business hours and SLA settings (FR-027, DR-020)', () => {
  it('is read-only for everyone but the owner', async () => {
    const calls = setup();
    renderSettings(false);
    expect(await screen.findByText(t('cal.readOnly'))).toBeTruthy();
    await screen.findByText(t('cal.defaults'));
    expect(screen.queryByRole('button', { name: t('cal.save') })).toBeNull();
    expect(screen.queryByRole('button', { name: t('sla.save') })).toBeNull();
    // Disabled through the enclosing <fieldset disabled>, which `.disabled` does not reflect.
    expect(
      screen.getByLabelText(t('cal.opens', { day: t('cal.day.SAT') })).matches(':disabled'),
    ).toBe(true);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('blocks saving with no open day', async () => {
    const calls = setup();
    renderSettings(true);
    const user = userEvent.setup();
    await screen.findByText(t('cal.defaults'));
    for (const day of ['SAT', 'SUN', 'MON', 'TUE', 'WED', 'THU'] as const) {
      await user.click(screen.getByLabelText(t('cal.openDay', { day: t(`cal.day.${day}`) })));
    }
    await user.click(screen.getByRole('button', { name: t('cal.save') }));
    expect(await screen.findByText(t('cal.oneOpenDay'))).toBeTruthy();
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('keeps the conflict notice after the latest version reloads', async () => {
    setup(() => problem(409, 'VERSION_CONFLICT'));
    renderSettings(true);
    const user = userEvent.setup();
    await screen.findByText(t('cal.defaults'));
    await user.click(screen.getByRole('button', { name: t('cal.save') }));
    expect(await screen.findByText(t('cal.conflict'))).toBeTruthy();
    // The refetched version (1) replaced the defaults, and the notice is still there.
    await waitFor(() => expect(screen.queryByText(t('cal.defaults'))).toBeNull());
    expect(screen.getByText(t('cal.conflict'))).toBeTruthy();
  });
});
