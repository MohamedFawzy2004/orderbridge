import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, release, totalmem, type as osType } from 'node:os';
import { resolve } from 'node:path';
import { demoEmail, demoPassword, resetDemo, startDemo, stopDemo } from './demo-server';

/**
 * A-08 (NFR-002, T-073): browser end-to-end time of the Action Center first page, and of the orders
 * list, in the 5,000-order fictional workspace after 600 open issues are added to it. Measured in
 * the built app (demo mode) in desktop Chromium: unthrottled, then with the network and CPU
 * throttled through the DevTools protocol. Each run is a full page load (assets from the browser
 * cache, data from the API). The time is taken INSIDE the page, on the page's own clock: from
 * navigation start until the first data row is in the DOM and the next frame has been painted.
 * (A first version timed `page.goto` plus `expect(row).toBeVisible()` from the test. Playwright
 * re-checks visibility on a 100/250/500/1000 ms backoff, so a row that appeared at ~750 ms was
 * reported at ~1,000 ms; that method measured the polling, not the page.)
 *
 * This is an APPROXIMATION of the `perf-5k` fixture in docs/10 §5: 5,000 orders and 600 issues,
 * but no 3,000 shipments, statements or noisy neighbour, and every added issue is open. The
 * results and the machine go to docs/milestones/m8-perf/perf.json. Fictional data only.
 * The API rate limit (300 a minute) is NOT raised: the issues are created at about 270 a minute,
 * and any 429 during a measurement fails the test instead of being timed.
 * Opt-in:  DEMO_PERF=1 npx playwright test -c playwright.demo.config.ts perf
 */
test.skip(!process.env.DEMO_PERF, 'set DEMO_PERF=1 to measure the Action Center at volume');

const outDir = resolve(import.meta.dirname, '../../docs/milestones/m8-perf');
const ISSUES = 600;
const RUNS = 20;
const THROTTLED_RUNS = 10;
const CATEGORIES = ['LOGISTICS', 'DATA', 'COMMERCIAL', 'RETURNS', 'COD'] as const;
const SEVERITIES = ['S1', 'S2', 'S3', 'S4'] as const;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

const git = (...args: string[]) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
};
const postgresVersion = () => {
  try {
    return execFileSync(
      'docker',
      ['exec', 'orderbridge-db-1', 'psql', '-U', 'postgres', '-tAc', 'SHOW server_version'],
      { encoding: 'utf8' },
    ).trim();
  } catch {
    return 'unknown';
  }
};

function stats(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
  return {
    runs: sorted.length,
    minMs: sorted[0],
    p50Ms: at(0.5),
    p95Ms: at(0.95),
    maxMs: sorted[sorted.length - 1],
    samplesMs: samples,
  };
}

test.beforeAll(async () => {
  resetDemo();
  await startDemo();
});
test.afterAll(async () => {
  await stopDemo();
});

test('A-08: Action Center and orders list at volume, end to end in the browser', async ({
  page,
  browser,
}) => {
  test.setTimeout(900_000);
  await page.goto('/sign-in');
  await page.getByLabel('Email', { exact: true }).fill(demoEmail('owner'));
  await page.getByLabel('Password', { exact: true }).fill(demoPassword());
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/w\/[^/]+/);
  const session = (await (await page.request.get('/api/v1/auth/session')).json()).data;
  const sahara = (session.memberships as { workspaceId: string; workspaceName: string }[]).find(
    (m) => m.workspaceName.startsWith('Sahara'),
  );
  expect(sahara, 'volume workspace').toBeTruthy();
  const ws = sahara!.workspaceId;
  const api = `/api/v1/workspaces/${ws}`;
  const headers = {
    'X-OB-CSRF': session.csrfToken as string,
    Origin: new URL(page.url()).origin,
  };

  // Orders to link the issues to (FR-023), then 600 open issues at about 270 a minute.
  const orderIds: string[] = [];
  let cursor: string | undefined;
  while (orderIds.length < ISSUES) {
    const res = await page.request.get(
      `${api}/orders?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    expect(res.status()).toBe(200);
    const body = await res.json();
    orderIds.push(...(body.data as { id: string }[]).map((o) => o.id));
    cursor = body.page.nextCursor as string | undefined;
    if (!cursor) break;
  }
  expect(orderIds.length).toBeGreaterThanOrEqual(ISSUES);
  const started = Date.now();
  for (let i = 0; i < ISSUES; i += 1) {
    const due = started + i * 222;
    if (Date.now() < due) await pause(due - Date.now());
    const res = await page.request.post(`${api}/exceptions`, {
      data: {
        title: `Volume check issue ${i + 1} (fictional)`,
        category: CATEGORIES[i % CATEGORIES.length],
        severity: SEVERITIES[i % SEVERITIES.length],
        orderId: orderIds[i],
      },
      headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() },
    });
    expect(res.status(), await res.text()).toBe(201);
  }
  const open = await (await page.request.get(`${api}/exceptions?view=all&limit=1`)).json();
  await pause(61_000); // a fresh rate-limit window before measuring

  const limited: string[] = [];
  page.on('response', (r) => {
    if (r.status() === 429) limited.push(r.url());
  });

  // Records, on the page's clock (0 = navigation start), when the first data row (the second row,
  // after the header, as `getByRole('row').nth(1)` counts) is in the DOM and when the next frame
  // after that has been painted.
  await page.addInitScript(() => {
    const w = window as unknown as { __firstRow?: { dom: number; painted?: number } };
    const rows = () => document.querySelectorAll('tr, [role="row"]');
    const check = () => {
      if (w.__firstRow || rows().length < 2) return;
      w.__firstRow = { dom: performance.now() };
      observer.disconnect();
      requestAnimationFrame(() =>
        setTimeout(() => {
          w.__firstRow!.painted = performance.now();
        }, 0),
      );
    };
    const observer = new MutationObserver(check);
    observer.observe(document, { childList: true, subtree: true });
  });
  const firstRow = (p: Page) =>
    p.evaluate(
      () => (window as unknown as { __firstRow?: { painted?: number } }).__firstRow?.painted,
    );

  async function measure(p: Page, path: string, runs: number, gapMs: number) {
    const samples: number[] = [];
    await p.goto(path); // warm-up: fills the asset cache
    await expect(p.getByRole('row').nth(1)).toBeVisible({ timeout: 60_000 });
    for (let i = 0; i < runs; i += 1) {
      await p.goto('about:blank');
      await p.goto(path);
      // The row must really be visible (not only in the DOM) for the sample to count.
      await expect(p.getByRole('row').nth(1)).toBeVisible({ timeout: 60_000 });
      await expect.poll(() => firstRow(p), { timeout: 10_000 }).toBeGreaterThan(0);
      samples.push(Math.round((await firstRow(p))!));
      await pause(gapMs);
    }
    return stats(samples);
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  const actionCenter = await measure(page, `/w/${ws}/action-center`, RUNS, 1_500);
  await pause(61_000);
  const orders = await measure(page, `/w/${ws}/orders`, RUNS, 1_500);
  await pause(61_000);

  // Throttled: Lighthouse-style "slow 4G" (150 ms RTT, 1.6 Mbit/s down, 750 kbit/s up) and 4x CPU.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: (1.6 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const actionCenterThrottled = await measure(
    page,
    `/w/${ws}/action-center`,
    THROTTLED_RUNS,
    2_000,
  );
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });

  expect(limited, 'a measured request was rate limited').toEqual([]);

  const cpu = cpus();
  const result = {
    measuredAt: new Date().toISOString(),
    commit: git('rev-parse', '--short', 'HEAD'),
    workingTreeDirty: git('status', '--porcelain', '--', '.', ':!docs/milestones/m8-perf') !== '',
    method:
      'Full page load in the built app (demo mode, `npm run demo:start`): from navigation start (performance.timeOrigin) until the first data row is in the DOM and the next frame is painted, measured inside the page (MutationObserver, requestAnimationFrame); Playwright then checks the row is visible. Assets from the browser cache after one warm-up load; 1440x900.',
    data: {
      workspace: 'Sahara Home Goods (fictional)',
      orders: 5000,
      openIssues: open.counts?.all ?? null,
      note: 'Approximates docs/10 §5 perf-5k: no shipments, statements or noisy neighbour; all added issues are open.',
    },
    thresholds: {
      'Action Center first page p95': 'baseline <= 1000 ms, aspirational <= 600 ms (docs/10 §5)',
    },
    results: {
      actionCenterUnthrottled: actionCenter,
      ordersListUnthrottled: orders,
      actionCenterThrottled: {
        ...actionCenterThrottled,
        throttling: '150 ms RTT, 1.6 Mbit/s down, 750 kbit/s up, CPU x4 (CDP)',
      },
    },
    machine: {
      cpu: cpu[0]?.model.trim() ?? 'unknown',
      logicalCpus: cpu.length,
      memoryGiB: Math.round((totalmem() / 1024 ** 3) * 10) / 10,
      os: `${osType()} ${release()}`,
      node: process.version,
      browser: `Chromium ${browser.version()}`,
      postgres: postgresVersion(),
      note: 'Browser, API and PostgreSQL (Docker) on the same machine; local loopback network.',
    },
  };
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'perf.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(
    `Action Center p50/p95 ${actionCenter.p50Ms}/${actionCenter.p95Ms} ms; ` +
      `throttled ${actionCenterThrottled.p50Ms}/${actionCenterThrottled.p95Ms} ms; ` +
      `orders ${orders.p50Ms}/${orders.p95Ms} ms`,
  );
});
