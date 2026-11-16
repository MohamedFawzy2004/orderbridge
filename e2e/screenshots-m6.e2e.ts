import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { resolve } from 'node:path';
import { createWorkspace, registerVerified, signIn, workspaceBase } from './support/helpers';

/**
 * Captures M6 evidence screenshots from the RUNNING app with fictional data (CLAUDE.md §9: never
 * fabricate screenshots). Writes PNGs plus metadata.json naming browser, viewport, commit and time.
 *
 * The "store" is a stand-in WooCommerce REST endpoint started by this file on localhost: it answers
 * the read-only order list with fictional orders shaped like the real WooCommerce 11.3.0 order in
 * `apps/api/test/fixtures/woocommerce/`. Webhooks are signed here with the generated secret. No real
 * store is contacted. Generated secrets and webhook addresses are masked in every image.
 * Opt-in, and only this file (the development origin must match exactly, DR-053 D-3):
 *   E2E_SCREENSHOTS=1 INTEGRATION_DEV_ALLOWED_ORIGINS=http://localhost:8091 \
 *     npx playwright test e2e/screenshots-m6.e2e.ts
 */
test.skip(!process.env.E2E_SCREENSHOTS, 'set E2E_SCREENSHOTS=1 to capture evidence screenshots');

const STORE_PORT = 8091;
const STORE_URL = `http://localhost:${STORE_PORT}`;
const outDir = resolve(import.meta.dirname, '../docs/milestones/m6-screenshots');
const realOrder = JSON.parse(
  readFileSync(
    resolve(
      import.meta.dirname,
      '../apps/api/test/fixtures/woocommerce/order-processing-cod.11.3.0.json',
    ),
    'utf8',
  ),
) as Record<string, unknown>;

const git = (...args: string[]) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
};

/** A fictional order in WooCommerce 11.3.0 shape (the real fixture with invented values). */
function storeOrder(id: number, overrides: Record<string, unknown> = {}) {
  const { _comment: _ignored, ...order } = realOrder;
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString().slice(0, 19);
  return {
    ...order,
    id,
    number: String(id),
    order_key: `wc_order_fictional${id}`,
    date_created_gmt: minutesAgo(90 - id),
    date_modified_gmt: minutesAgo(60 - id),
    ...overrides,
  };
}

const backfillOrders = [
  storeOrder(41),
  storeOrder(42, {
    billing: {
      ...(realOrder.billing as object),
      first_name: 'Yara',
      last_name: 'Example',
      phone: '01001234568',
      email: 'yara.example@example.test',
      address_1: '7 Sample Road',
      city: 'Dokki',
      state: 'EGGZ',
    },
    shipping: {
      ...(realOrder.shipping as object),
      first_name: 'Yara',
      last_name: 'Example',
      address_1: '7 Sample Road',
      city: 'Dokki',
      state: 'EGGZ',
    },
    status: 'on-hold',
  }),
];

async function apiGet<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(path);
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as T;
}

test('capture M6 screens at 1440 and 390 px', async ({ page, browser }) => {
  test.setTimeout(300_000);
  expect(
    process.env.INTEGRATION_DEV_ALLOWED_ORIGINS,
    'start with INTEGRATION_DEV_ALLOWED_ORIGINS=http://localhost:8091',
  ).toBe(STORE_URL);
  mkdirSync(outDir, { recursive: true });

  const store = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', STORE_URL);
    if (req.method === 'GET' && url.pathname === '/wp-json/wc/v3/orders') {
      const body =
        url.searchParams.get('per_page') === '1' ? backfillOrders.slice(0, 1) : backfillOrders;
      res.setHeader('content-type', 'application/json; charset=UTF-8');
      res.setHeader('x-wp-total', String(backfillOrders.length));
      res.setHeader('x-wp-totalpages', '1');
      res.end(JSON.stringify(body));
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((done) => store.listen(STORE_PORT, '127.0.0.1', done));

  try {
    const shots: { file: string; viewport: string; screen: string }[] = [];
    const settle = (p: Page) => expect(p.getByRole('status', { name: 'Loading…' })).toHaveCount(0);
    const shoot = async (screen: string, width: number, height: number, fullPage = false) => {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(200);
      await settle(page);
      const file = `${screen}-${width}.png`;
      // Generated webhook secrets and webhook addresses are never shown in evidence.
      await page.screenshot({
        path: resolve(outDir, file),
        fullPage,
        mask: [page.locator('code')],
      });
      shots.push({ file, viewport: `${width}x${height}${fullPage ? ' (full page)' : ''}`, screen });
    };

    await page.setViewportSize({ width: 1440, height: 900 });
    const { email } = await registerVerified(page, 'shots-m6');
    await signIn(page, email);
    await createWorkspace(page, 'Nile Crafts Demo Store (fictional)');
    const base = workspaceBase(page);
    const api = new URL(base).pathname.replace(/^\/w/, '/api/v1/workspaces');

    await page.goto(`${base}/integrations`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await shoot('integrations-empty', 1440, 900);
    await shoot('integrations-empty', 390, 844, true);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto(`${base}/integrations/connect`);
    await page.getByLabel('Name', { exact: true }).fill('Fictional Nile Goods');
    await page.getByLabel('Store address', { exact: true }).fill(STORE_URL);
    await page
      .getByLabel('Consumer key', { exact: true })
      .fill('ck_0000fictionalshotkey0000000000000000000');
    await page
      .getByLabel('Consumer secret', { exact: true })
      .fill('cs_0000fictionalshotsecret00000000000000000');
    await page.getByRole('button', { name: 'Generate a secret' }).click();
    const secret = (await page.locator('code').first().textContent())?.trim() ?? '';
    expect(secret).toMatch(/^[A-Za-z0-9_-]{32}$/);
    await shoot('connect-form', 1440, 900, true);

    await page.getByRole('button', { name: 'Check and connect' }).click();
    await expect(page.getByText('Connected “Fictional Nile Goods”', { exact: false })).toBeVisible({
      timeout: 30_000,
    });
    await shoot('connected-webhook-setup', 1440, 900, true);

    const list = await apiGet<{ data: { id: string; webhookUrl: string }[] }>(
      page,
      `${api}/integrations`,
    );
    const integrationId = list.data[0]!.id;
    const webhookPath = new URL(list.data[0]!.webhookUrl).pathname;

    // Signed deliveries as WooCommerce sends them: one new COD order, one in another currency.
    const deliver = async (order: Record<string, unknown>, deliveryId: string) => {
      const body = JSON.stringify(order);
      const res = await page.request.post(webhookPath, {
        data: body,
        headers: {
          'content-type': 'application/json',
          'x-wc-webhook-source': `${STORE_URL}/`,
          'x-wc-webhook-topic': 'order.created',
          'x-wc-webhook-resource': 'order',
          'x-wc-webhook-event': 'created',
          'x-wc-webhook-id': '1',
          'x-wc-webhook-delivery-id': deliveryId,
          'x-wc-webhook-signature': createHmac('sha256', secret).update(body).digest('base64'),
        },
      });
      expect(res.status()).toBe(200);
    };
    await deliver(
      storeOrder(43, {
        billing: {
          ...(realOrder.billing as object),
          first_name: 'Omar',
          last_name: 'Sample',
          phone: '01001234569',
        },
        shipping: {
          ...(realOrder.shipping as object),
          first_name: 'Omar',
          last_name: 'Sample',
          address_1: '3 Example Lane',
        },
      }),
      'f1c7100000000000000000000000a001',
    );
    await deliver(storeOrder(44, { currency: 'USD' }), 'f1c7100000000000000000000000a002');

    // Wait for the worker: two backfilled orders and one webhook order become orders.
    await expect
      .poll(
        async () => (await apiGet<{ data: unknown[] }>(page, `${api}/orders?limit=10`)).data.length,
        { timeout: 60_000 },
      )
      .toBe(3);
    await expect
      .poll(
        async () =>
          (
            await apiGet<{ data: { status: string }[] }>(
              page,
              `${api}/integrations/${integrationId}/inbox?limit=10`,
            )
          ).data.map((row) => row.status),
        { timeout: 60_000 },
      )
      .toContain('QUARANTINED');

    await page.goto(`${base}/integrations`);
    await expect(page.getByText('Fictional Nile Goods').first()).toBeVisible();
    await shoot('integrations-list', 1440, 900);

    await page.goto(`${base}/integrations/${integrationId}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await shoot('integration-health', 1440, 900, true);
    await shoot('integration-health', 390, 844, true);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto(`${base}/integrations/jobs`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await shoot('jobs-console', 1440, 900);

    const orders = await apiGet<{ data: { id: string }[] }>(page, `${api}/orders?limit=10`);
    await page.goto(`${base}/orders`);
    await expect(page.getByRole('table').first()).toBeVisible();
    await shoot('orders-from-store', 1440, 900);
    await page.goto(`${base}/orders/${orders.data[0]!.id}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await shoot('order-from-store', 1440, 900, true);

    // The capture's own output folder does not count as a code change.
    const dirty =
      git('status', '--porcelain', '--', '.', ':!docs/milestones/m6-screenshots') !== '';
    writeFileSync(
      resolve(outDir, 'metadata.json'),
      JSON.stringify(
        {
          capturedAt: new Date().toISOString(),
          browser: `${browser.browserType().name()} ${browser.version()}`,
          channel: process.env.E2E_CHANNEL || 'playwright-bundled-chromium',
          commit: git('rev-parse', '--short', 'HEAD'),
          workingTreeDirty: dirty,
          note: dirty
            ? 'Captured from an uncommitted working tree on top of the commit above.'
            : 'Captured from a clean checkout of the commit above.',
          data: 'Fictional owner, workspace and store. A stand-in WooCommerce order endpoint on localhost:8091 (started by the capture) served two invented orders shaped like the real WooCommerce 11.3.0 fixture; two signed webhooks (one EGP, one USD) were sent by the capture. Fictional REST keys. Generated webhook secrets and webhook addresses are masked. Database orderbridge_test. No real store was contacted.',
          locale: 'en-GB',
          timezone: 'Africa/Cairo',
          shots,
        },
        null,
        2,
      ),
    );
  } finally {
    await new Promise<void>((done) => store.close(() => done()));
  }
});
