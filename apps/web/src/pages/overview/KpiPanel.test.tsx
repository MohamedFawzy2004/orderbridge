import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KpiOverview, KpiResult } from '@orderbridge/contracts';
import { t } from '../../i18n';
import { Figure, KpiPanel } from './KpiPanel';

/** A KPI value: its digits and units are separate spans inside one <bdi>. */
const figure = (text: string) => (_: string, el: Element | null) =>
  el?.tagName === 'BDI' && el.textContent === text;

/* Fictional data only. Africa/Cairo is UTC+2 in November 2026 (DST ended 29 Oct). */
const WS = '00000000-0000-4000-8000-000000000001';
const WEEK = {
  kind: 'WEEK',
  start: '2026-11-13T22:00:00.000Z',
  end: '2026-11-20T22:00:00.000Z',
} as const;
const PREV_WEEK = {
  kind: 'WEEK',
  start: '2026-11-06T22:00:00.000Z',
  end: '2026-11-13T22:00:00.000Z',
} as const;
const MONTH = {
  kind: 'MONTH',
  start: '2026-10-31T22:00:00.000Z',
  end: '2026-11-30T22:00:00.000Z',
} as const;
const LIVE = {
  kind: 'LIVE',
  start: '2026-11-14T08:00:00.000Z',
  end: '2026-11-14T08:00:00.000Z',
} as const;

const ok = (id: KpiResult['id'], window: KpiResult['window'], value: KpiResult['value']) =>
  ({ id, status: 'OK', reason: null, window, value }) as KpiResult;

const ALL: KpiResult[] = [
  ok('KPI-01', WEEK, { kind: 'RATIO', numerator: 4, denominator: 6 }),
  ok('KPI-02', WEEK, { kind: 'MEDIAN_DURATION', medianSeconds: 2700, sampleSize: 4 }),
  ok('KPI-03', LIVE, { kind: 'RATIO', numerator: 2, denominator: 6 }),
  ok('KPI-04', MONTH, { kind: 'RATIO', numerator: 4, denominator: 5 }),
  ok('KPI-05', MONTH, {
    kind: 'AMOUNT',
    currency: 'EGP',
    amountMinor: '3500',
    lineCount: 2,
    monthExpectedMinor: '37500',
  }),
  ok('KPI-06', MONTH, { kind: 'MEDIAN_DURATION', medianSeconds: 712800, sampleSize: 2 }),
  { id: 'KPI-07', status: 'INSUFFICIENT_DATA', reason: 'NO_DATA', window: MONTH, value: null },
  ok('KPI-08', WEEK, { kind: 'RATIO', numerator: 2, denominator: 4 }),
];

const overview = (kpis: KpiResult[], over: Partial<KpiOverview> = {}): KpiOverview => ({
  timezone: 'Africa/Cairo',
  weekStartsOn: 'SAT',
  period: 'current',
  asOf: '2026-11-14T08:00:00.000Z',
  demoData: false,
  kpis,
  ...over,
});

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

function mockFetch(respond: (url: string) => Response) {
  const urls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      return respond(url);
    }),
  );
  return urls;
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <KpiPanel workspaceId={WS} timezone="Africa/Cairo" />
    </QueryClientProvider>,
  );
}

const tile = (id: KpiResult['id']) => within(screen.getByRole('region', { name: t(`kpi.${id}`) }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Pilot KPI panel (FR-051, M7 D-1)', () => {
  it('shows every KPI the server returns with its value, definition and window', async () => {
    const urls = mockFetch(() => json({ data: overview(ALL) }));
    renderPanel();
    await screen.findByRole('region', { name: t('kpi.KPI-01') });
    // The previous period is asked for only after the current one, for the comparison.
    await vi.waitFor(() => expect(urls).toHaveLength(2));
    expect(urls).toEqual([
      `/api/v1/workspaces/${WS}/overview/kpis?period=current`,
      `/api/v1/workspaces/${WS}/overview/kpis?period=previous`,
    ]);
    expect(screen.getAllByRole('listitem')).toHaveLength(8);

    expect(tile('KPI-01').getByText(figure('66.7%'))).toBeTruthy();
    expect(
      tile('KPI-01').getByText(t('kpi.ratio.hint', { numerator: 4, denominator: 6 })),
    ).toBeTruthy();
    // The definition is portalled (the strip clips its cells); the tile's button controls it.
    const about = tile('KPI-01').getByRole('button', {
      name: t('px.kpi.about', { name: t('kpi.KPI-01') }),
    });
    const definition = document.getElementById(about.getAttribute('aria-controls') ?? '');
    expect(definition?.textContent).toBe(t('kpi.KPI-01.def'));
    expect(definition?.hidden).toBe(true);
    fireEvent.click(about);
    expect(about.getAttribute('aria-expanded')).toBe('true');
    expect(definition?.hidden).toBe(false);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(definition?.hidden).toBe(true);
    expect(document.activeElement).toBe(about);
    expect(tile('KPI-01').getByText(/Sat.*14.*Fri.*20/)).toBeTruthy();
    expect(tile('KPI-02').getByText(figure('45 min'))).toBeTruthy();
    expect(tile('KPI-03').getByText(t('kpi.window.live'))).toBeTruthy();
    expect(tile('KPI-04').getByText('November 2026')).toBeTruthy();
    expect(tile('KPI-05').getByText(figure('35.00 EGP'))).toBeTruthy();
    expect(
      tile('KPI-05').getByText(t('kpi.amount.hint', { count: 2, percent: '9.3%' })),
    ).toBeTruthy();
    expect(tile('KPI-06').getByText(figure('8 d 6 h'))).toBeTruthy();
    expect(tile('KPI-08').getByText(figure('50.0%'))).toBeTruthy();
    expect(screen.queryByText(t('kpi.demo'))).toBeNull();
  });

  it('says "Insufficient data" with the reason instead of a number', async () => {
    mockFetch(() =>
      json({
        data: overview([
          ...ALL.slice(0, 4),
          {
            id: 'KPI-05',
            status: 'INSUFFICIENT_DATA',
            reason: 'NON_EGP_LINES',
            window: MONTH,
            value: null,
          },
          ...ALL.slice(5),
        ]),
      }),
    );
    renderPanel();
    await screen.findByRole('region', { name: t('kpi.KPI-05') });
    expect(tile('KPI-05').getByText(t('kpi.insufficient'))).toBeTruthy();
    expect(tile('KPI-05').getByText(t('kpi.reason.NON_EGP_LINES'))).toBeTruthy();
    expect(tile('KPI-05').queryByText(/EGP$/)).toBeNull();
    expect(tile('KPI-07').getByText(t('kpi.insufficient'))).toBeTruthy();
    expect(tile('KPI-07').getByText(t('kpi.reason.NO_DATA'))).toBeTruthy();
  });

  it('a VIEWER sees the variance KPI as restricted, never the amount', async () => {
    mockFetch(() =>
      json({
        data: overview(
          ALL.map((r) =>
            r.id === 'KPI-05' ? { ...r, status: 'RESTRICTED' as const, value: null } : r,
          ),
        ),
      }),
    );
    renderPanel();
    await screen.findByRole('region', { name: t('kpi.KPI-05') });
    expect(tile('KPI-05').getByText(t('kpi.restricted'))).toBeTruthy();
    expect(tile('KPI-05').queryByText(/35\.00/)).toBeNull();
  });

  it('FINANCE gets only the three COD KPIs the server sends', async () => {
    mockFetch(() => json({ data: overview(ALL.slice(3, 6)) }));
    renderPanel();
    await screen.findByRole('region', { name: t('kpi.KPI-04') });
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.queryByRole('region', { name: t('kpi.KPI-01') })).toBeNull();
  });

  it('the period toggle asks the server for the previous week and month', async () => {
    const urls = mockFetch((url) =>
      url.endsWith('period=previous')
        ? json({
            data: overview(
              [ok('KPI-01', PREV_WEEK, { kind: 'RATIO', numerator: 1, denominator: 3 })],
              {
                period: 'previous',
              },
            ),
          })
        : json({ data: overview(ALL) }),
    );
    renderPanel();
    await screen.findByText(figure('66.7%'));
    const group = within(screen.getByRole('group', { name: t('kpi.period') }));
    const current = group.getByRole('button', { name: t('kpi.period.current') });
    const previous = group.getByRole('button', { name: t('kpi.period.previous') });
    expect(current.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(previous);
    expect(await screen.findByText(figure('33.3%'))).toBeTruthy();
    expect(previous.getAttribute('aria-pressed')).toBe('true');
    expect(tile('KPI-01').getByText(/Sat.*7.*Fri.*13/)).toBeTruthy();
    expect(urls.at(-1)).toBe(`/api/v1/workspaces/${WS}/overview/kpis?period=previous`);
  });

  it('labels a demo workspace', async () => {
    mockFetch(() => json({ data: overview(ALL, { demoData: true }) }));
    renderPanel();
    expect(await screen.findByText(t('kpi.demo'))).toBeTruthy();
  });

  it('hides the panel for a role without report access (403)', async () => {
    const urls = mockFetch(() => problem(403, 'FORBIDDEN'));
    const { container } = renderPanel();
    await vi.waitFor(() => expect(urls).toHaveLength(1));
    await vi.waitFor(() => expect(container.textContent).toBe(''));
  });

  it('a failed request offers a retry', async () => {
    let calls = 0;
    mockFetch(() => {
      calls += 1;
      return calls === 1 ? problem(500, 'INTERNAL') : json({ data: overview(ALL) });
    });
    renderPanel();
    expect(await screen.findByText(t('kpi.failed'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('kpi.retry') }));
    expect(await screen.findByText(figure('66.7%'))).toBeTruthy();
  });
});

describe('KPI figure', () => {
  it('sets digits large and units small, keeping the sign with the number', () => {
    const { container } = render(<Figure text="−12.50 EGP" />);
    const spans = [...container.querySelectorAll('span')];
    expect(spans.map((span) => span.textContent)).toEqual(['−12.50', ' EGP']);
    expect(spans[0]?.className).toContain('text-[1.5rem]');
    expect(spans[1]?.className).toContain('text-text-muted');
    expect(container.textContent).toBe('−12.50 EGP');
  });

  it('splits a duration into its numbers and units', () => {
    const { container } = render(<Figure text="23 h 0 min" />);
    const big = [...container.querySelectorAll('span')].filter((span) =>
      span.className.includes('text-[1.5rem]'),
    );
    expect(big.map((span) => span.textContent)).toEqual(['23', '0']);
  });
});
