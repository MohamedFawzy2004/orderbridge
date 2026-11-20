import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { STORE_URL, facts, readLocalEnv, wp } from '../tools/woocommerce-local/woo.mjs';
import { createWorkspace, registerVerified, signIn, workspaceBase } from './support/helpers';

/**
 * INT-WOO-V01 (docs/08 §2, M6 plan slice 9): a real WooCommerce on this machine with fictional data.
 * Records what the store actually sends and checks OrderBridge against it: ping, signed order
 * webhooks, the D-1 status mapping, backfill over OAuth 1.0a, and WooCommerce disabling a webhook
 * after repeated signature failures.
 *
 * Opt-in only. CI has no WooCommerce, so this spec is skipped there and is never counted as passed.
 * Run:  node tools/woocommerce-local/woo.mjs setup
 *       WOO_LOCAL=1 INTEGRATION_DEV_ALLOWED_ORIGINS=http://localhost:8090 \
 *         npx playwright test e2e/woocommerce-local.e2e.ts
 * Observations go to tools/woocommerce-local/.evidence/ (git-ignored; curated into docs by hand).
 */
test.skip(process.env.WOO_LOCAL !== '1', 'INT-WOO-V01 needs the local store (WOO_LOCAL=1)');
test.describe.configure({ mode: 'serial' });

const E2E_PORT = Number(process.env.E2E_PORT ?? 3100);
const evidenceDir = resolve(import.meta.dirname, '../tools/woocommerce-local/.evidence');
const observations: Record<string, unknown> = {};

type InboxRow = {
  id: string;
  channel: 'WEBHOOK' | 'BACKFILL';
  topic: string;
  resourceId: string | null;
  deliveryId: string | null;
  status: string;
  reason: string | null;
  orderId: string | null;
};

/** The parts of an order this check reads (the API contract has more). */
type StoreOrderView = {
  status: string;
  source: string;
  externalId: string | null;
  paymentMethod: string;
  amounts: Record<string, string | boolean>;
  customer?: { address?: { governorate?: string; city?: string } };
};

function wpOk(args: string[]): string {
  const result = wp(args);
  if (!result.ok) throw new Error(`wp ${args.slice(0, 3).join(' ')}: ${result.err}`);
  return result.out;
}

/** Webhook status and WooCommerce's own consecutive-failure counter (not exposed over REST). */
function hookState(id: string): { status: string; failures: number } {
  return JSON.parse(
    wpOk([
      'eval',
      `$w = new WC_Webhook(${Number(id)}); echo json_encode(['status' => $w->get_status(), 'failures' => $w->get_failure_count()]);`,
    ]),
  );
}

/** Fictional customer (CLAUDE.md §1): invented name, phone and address. */
const billing = {
  first_name: 'Nour',
  last_name: 'Fictional',
  phone: '01001234567',
  email: 'nour.fictional@example.test',
  address_1: '12 Example Street, Apt 4',
  city: 'Nasr City',
  state: 'EGC',
  country: 'EG',
};

function createStoreOrder(status: string, quantity = 1): string {
  const productId = wpOk(['wc', 'product', 'list', '--user=1', '--sku=FIC-LANTERN', '--field=id']);
  return wpOk([
    'wc',
    'shop_order',
    'create',
    '--user=1',
    `--status=${status}`,
    '--currency=EGP',
    '--payment_method=cod',
    '--payment_method_title=Cash on delivery',
    `--billing=${JSON.stringify(billing)}`,
    `--shipping=${JSON.stringify({ ...billing, email: undefined })}`,
    `--line_items=${JSON.stringify([{ product_id: Number(productId), quantity }])}`,
    '--porcelain',
  ]);
}

async function apiGet<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(path);
  const body = await res.json();
  expect(res.status(), JSON.stringify(body)).toBe(200);
  return body as T;
}

async function apiPost(page: Page, path: string, data: unknown) {
  const session = await (await page.request.get('/api/v1/auth/session')).json();
  const res = await page.request.post(path, {
    data,
    headers: {
      'Idempotency-Key': crypto.randomUUID(),
      'X-OB-CSRF': session.data.csrfToken as string,
      Origin: new URL(page.url()).origin,
    },
  });
  const body = await res.json();
  expect(res.status(), JSON.stringify(body)).toBeLessThan(300);
  return body.data;
}

async function waitFor<T>(what: string, probe: () => Promise<T | undefined>, ms = 45_000) {
  const until = Date.now() + ms;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 750));
  }
}

let base = '';
let api = '';
let integrationId = '';
let webhookSecret = '';
let deliveryUrl = '';
const hooks: Record<string, string> = {};

const inbox = async (page: Page) =>
  (await apiGet<{ data: InboxRow[] }>(page, `${api}/integrations/${integrationId}/inbox?limit=100`))
    .data;

const settledRow = (page: Page, match: (row: InboxRow) => boolean, what: string) =>
  waitFor(what, async () =>
    (await inbox(page)).find((row) => match(row) && row.status !== 'RECEIVED'),
  );

test('INT-WOO-V01: connect, ping, signed webhooks, status mapping, backfill, auto-disable', async ({
  page,
}) => {
  test.setTimeout(10 * 60_000);
  const env = readLocalEnv() as Record<string, string>;
  expect(env.WOO_CONSUMER_KEY, 'run woo.mjs setup first').toMatch(/^ck_/);
  observations.store = JSON.parse(facts());

  await page.setViewportSize({ width: 1440, height: 900 });
  const owner = await registerVerified(page, 'woo-local');
  await signIn(page, owner.email);
  await createWorkspace(page, 'WooCommerce Local Check (fictional)');
  base = workspaceBase(page);
  api = new URL(base).pathname.replace(/^\/w/, '/api/v1/workspaces');

  // 1. Connect through the UI: the API makes one signed read-only call to the real store.
  await page.goto(`${base}/integrations/connect`);
  await page.getByLabel('Name', { exact: true }).fill('Fictional Nile Goods');
  await page.getByLabel('Store address', { exact: true }).fill(STORE_URL);
  await page.getByLabel('Consumer key', { exact: true }).fill(env.WOO_CONSUMER_KEY ?? '');
  await page.getByLabel('Consumer secret', { exact: true }).fill(env.WOO_CONSUMER_SECRET ?? '');
  await page.getByRole('button', { name: 'Generate a secret' }).click();
  webhookSecret = (await page.locator('code').first().textContent())?.trim() ?? '';
  expect(webhookSecret).toMatch(/^[A-Za-z0-9_-]{32}$/);
  await page.getByRole('button', { name: 'Check and connect' }).click();
  await expect(page.getByText('Connected “Fictional Nile Goods”', { exact: false })).toBeVisible({
    timeout: 30_000,
  });
  const webhookUrl = (await page.locator('code').first().textContent())?.trim() ?? '';
  const list = await apiGet<{ data: { id: string; webhookUrl: string }[] }>(
    page,
    `${api}/integrations`,
  );
  integrationId = list.data[0]?.id ?? '';
  expect(list.data[0]?.webhookUrl).toBe(webhookUrl);
  // The store runs in Docker; it reaches this machine's API through host.docker.internal.
  const url = new URL(webhookUrl);
  deliveryUrl = `http://host.docker.internal:${E2E_PORT}${url.pathname}`;

  // Webhooks left by an earlier run would deliver into that run's workspace; start clean.
  for (const id of wpOk(['wc', 'webhook', 'list', '--user=1', '--field=id']).split(/\s+/)) {
    if (id) wpOk(['wc', 'webhook', 'delete', id, '--user=1', '--force=true']);
  }

  // 2. Webhooks as an owner would add them in WooCommerce. Creating one sends a ping.
  for (const topic of ['order.created', 'order.updated', 'order.deleted']) {
    hooks[topic] = wpOk([
      'wc',
      'webhook',
      'create',
      '--user=1',
      `--name=OrderBridge ${topic}`,
      `--topic=${topic}`,
      `--delivery_url=${deliveryUrl}`,
      `--secret=${webhookSecret}`,
      '--status=active',
      '--porcelain',
    ]);
  }
  // WooCommerce 11.3 sends the ping unsigned (form body `webhook_id=N`, no X-WC-Webhook-*
  // headers). OrderBridge answers 200 and stores nothing; the store keeps the webhook active.
  const afterPing = Object.fromEntries(
    Object.entries(hooks).map(([topic, id]) => [topic, hookState(id)]),
  );
  observations.ping = { webhooks: afterPing };
  for (const state of Object.values(afterPing)) {
    expect(state).toEqual({ status: 'active', failures: 0 });
  }
  // (The first backfill, queued on connect, may already have stored earlier fictional orders.)
  expect((await inbox(page)).filter((row) => row.channel === 'WEBHOOK')).toEqual([]);

  // 3. A processing COD order → CONFIRMED, amounts in piasters, governorate code → name.
  const wooId = createStoreOrder('processing', 2);
  // WooCommerce sends order.created and order.updated for one new order, in the same second and
  // with the same revision; which one is processed first varies (M6 O-5 saw updated first, the M7
  // run saw created first). Either way exactly one creates the order and the other is a no-op.
  const pair = await waitFor('order.created and order.updated settled', async () => {
    const rows = (await inbox(page)).filter(
      (row) => row.resourceId === wooId && row.channel === 'WEBHOOK',
    );
    return rows.length === 2 && rows.every((row) => row.status !== 'RECEIVED') ? rows : undefined;
  });
  expect(pair.map((row) => row.topic).sort()).toEqual(['order.created', 'order.updated']);
  const processed = pair.filter((row) => row.status === 'PROCESSED');
  expect(
    processed,
    pair.map((r) => `${r.topic} ${r.status} ${r.reason ?? ''}`).join(' | '),
  ).toHaveLength(1);
  const created = processed[0]!;
  expect(created.orderId).not.toBeNull();
  // The no-op delivery points at the same order (traceability), not at a second one.
  const duplicate = pair.find((row) => row.status !== 'PROCESSED');
  expect(duplicate).toMatchObject({
    status: 'IGNORED',
    reason: 'SAME_REVISION',
    orderId: created.orderId,
  });
  const orderPath = `${api}/orders/${created.orderId}`;
  let order = (await apiGet<{ data: StoreOrderView }>(page, orderPath)).data;
  observations.orderCreated = {
    status: order.status,
    source: order.source,
    externalId: order.externalId,
    paymentMethod: order.paymentMethod,
    amounts: order.amounts,
    governorate: order.customer?.address?.governorate,
    city: order.customer?.address?.city,
  };
  expect(order.status).toBe('CONFIRMED');
  expect(order.paymentMethod).toBe('COD');
  expect(order.amounts.itemsSubtotalMinor).toBe('90000');
  expect(order.amounts.currency).toBe('EGP');
  // The store sends the governorate code EGC; OrderBridge shows the name.
  expect(order.customer?.address?.governorate).toBe('Cairo');
  observations.deliveriesPerCreate = (await inbox(page))
    .filter((row) => row.resourceId === wooId)
    .map((row) => `${row.channel} ${row.topic} ${row.status}`);

  // 4. D-1 mapping on real status changes: on-hold → ON_HOLD; completed without a shipment →
  //    CONFIRMED (+ note); cancelled with no live shipment → CANCELLED.
  const statusResults: Record<string, string> = {};
  for (const [wooStatus, expected] of [
    ['on-hold', 'ON_HOLD'],
    ['completed', 'CONFIRMED'],
    ['cancelled', 'CANCELLED'],
  ] as const) {
    const before = (await inbox(page)).length;
    wpOk(['wc', 'shop_order', 'update', wooId, '--user=1', `--status=${wooStatus}`]);
    await waitFor(`order.updated for ${wooStatus}`, async () => {
      const rows = await inbox(page);
      return rows.length > before && rows.every((row) => row.status !== 'RECEIVED')
        ? rows
        : undefined;
    });
    order = (await apiGet<{ data: StoreOrderView }>(page, orderPath)).data;
    statusResults[wooStatus] = order.status;
    const trail = (await inbox(page))
      .filter((row) => row.resourceId === wooId)
      .map((row) => `${row.channel} ${row.topic} ${row.status} ${row.reason ?? ''}`);
    expect(order.status, `woo ${wooStatus}; inbox: ${trail.join(' | ')}`).toBe(expected);
  }
  observations.statusMapping = statusResults;

  // 5. pending is not ingested (D-1): the inbox records it as IGNORED with a reason.
  const pendingId = createStoreOrder('pending');
  const pending = await settledRow(
    page,
    (row) => row.resourceId === pendingId && row.topic === 'order.created',
    'pending order.created',
  );
  observations.pending = { status: pending.status, reason: pending.reason };
  expect(pending.status).toBe('IGNORED');
  expect(pending.orderId).toBeNull();

  // 6. Backfill: with webhooks paused, a new order arrives only through "Sync now" (OAuth 1.0a).
  for (const id of Object.values(hooks)) {
    wpOk(['wc', 'webhook', 'update', id, '--user=1', '--status=paused']);
  }
  const missedId = createStoreOrder('processing');
  await apiPost(page, `${api}/integrations/${integrationId}/sync`, {});
  const backfilled = await settledRow(
    page,
    (row) => row.resourceId === missedId && row.channel === 'BACKFILL',
    'backfilled order',
  );
  observations.backfill = { status: backfilled.status, topic: backfilled.topic };
  expect(backfilled.status).toBe('PROCESSED');
  expect(backfilled.orderId).not.toBeNull();

  // 7. Wrong secret on the store side: OrderBridge refuses every delivery (no inbox row), and
  //    WooCommerce disables the webhook after more than `max_delivery_failures` failures.
  const created2 = hooks['order.created'] ?? '';
  wpOk([
    'wc',
    'webhook',
    'update',
    created2,
    '--user=1',
    '--status=active',
    `--secret=wrong-${'x'.repeat(26)}`,
  ]);
  const rowsBefore = (await inbox(page)).length;
  const attempts: { status: string; failures: number }[] = [];
  for (let i = 0; i < 8; i += 1) {
    createStoreOrder('processing');
    const state = hookState(created2);
    attempts.push(state);
    if (state.status === 'disabled') break;
  }
  observations.autoDisable = { afterEachFailedDelivery: attempts };
  expect(attempts.at(-1)?.status).toBe('disabled');
  expect((await inbox(page)).length).toBe(rowsBefore);

  // Real delivery headers from WooCommerce's own log (values that identify the secret redacted).
  observations.deliveryLog = wpOk([
    'eval',
    'foreach (glob(WP_CONTENT_DIR . \'/uploads/wc-logs/webhooks-delivery*.log\') as $f) { echo basename($f), "\\n"; }',
  ]);

  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(
    resolve(evidenceDir, 'int-woo-v01.json'),
    `${JSON.stringify({ recordedAt: new Date().toISOString(), ...observations }, null, 2)}\n`,
  );
});
