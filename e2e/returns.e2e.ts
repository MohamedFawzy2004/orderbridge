import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { manualOrderBody } from '../apps/api/test/fixtures/orders';
import {
  createWorkspace,
  hasHorizontalOverflow,
  registerVerified,
  signIn,
  workspaceBase,
  settleAnimations,
} from './support/helpers';

/**
 * M4 journey (docs/10 T-045…T-052 UI path): create order → deliver → request return → approve →
 * receive → inspect → record a decision → close, then invalid and conflicting flows. Delivery comes
 * from a fictional carrier status file through the import wizard (no live provider; DR-010). The
 * API repeats every rule checked here (returns.int.test.ts); these tests prove the screens use it.
 */
test.describe.configure({ mode: 'serial' });

let ownerEmail = '';
let base = '';
let api = '';
let orderId = '';
let returnPath = '';

const settled = (page: Page) =>
  expect(page.getByRole('status', { name: 'Loading…' })).toHaveCount(0);

const scan = async (page: Page) => {
  await settleAnimations(page);
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} node(s)`);
};

async function apiCall(page: Page, method: 'post' | 'get', path: string, data?: unknown) {
  const session = await (await page.request.get('/api/v1/auth/session')).json();
  const res =
    method === 'get'
      ? await page.request.get(path)
      : await page.request.post(path, {
          data,
          headers: {
            'Idempotency-Key': crypto.randomUUID(),
            'X-OB-CSRF': session.data.csrfToken as string,
            Origin: new URL(page.url()).origin,
          },
        });
  return { status: res.status(), body: await res.json() };
}

async function apiPost(page: Page, path: string, data: unknown) {
  const res = await apiCall(page, 'post', path, data);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body.data;
}

test('delivered order → return requested, approved, received, inspected, decided, closed', async ({
  page,
}) => {
  // The whole lifecycle with 12 axe scans takes about 30 s on WebKit (trace: every
  // step passes, no single wait near its own timeout), so the 30 s default is too
  // tight for this journey. Per-step timeouts are unchanged.
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const owner = await registerVerified(page, 'm4-owner');
  ownerEmail = owner.email;
  await signIn(page, ownerEmail);
  await createWorkspace(page, 'Returns E2E Store (fictional)');
  base = workspaceBase(page);
  api = new URL(base).pathname.replace(/^\/w/, '/api/v1/workspaces');

  // Order: 2 mugs at 450.00, gift wrap 100.00, discount 50.00, shipping 50.00 (fixture).
  let order = await apiPost(page, `${api}/orders`, manualOrderBody());
  orderId = order.id;
  for (const to of ['CONFIRMED', 'PROCESSING']) {
    order = await apiPost(page, `${api}/orders/${orderId}/transitions`, {
      to,
      expectedVersion: order.version,
    });
  }

  // Carrier, status codes and shipment through the UI, then a fictional delivery file.
  await page.goto(`${base}/shipments/carriers`);
  await page.getByRole('button', { name: 'Add carrier' }).click();
  const addCarrier = page.getByRole('dialog', { name: 'Add a carrier' });
  await addCarrier.getByLabel('Name shown to your team').fill('Fictional Courier');
  await addCarrier.getByRole('button', { name: 'Add carrier' }).click();
  await expect(addCarrier).toBeHidden();
  await page.getByRole('link', { name: 'Status codes for Fictional Courier' }).click();
  for (const [code, status] of [
    ['PICKED', 'Picked up'],
    ['OFD', 'Out for delivery'],
    ['DLV', 'Delivered'],
  ] as const) {
    await page.getByRole('button', { name: 'Add a code' }).click();
    await page.getByLabel('Carrier code').last().fill(code);
    await page.getByLabel('OrderBridge status').last().selectOption({ label: status });
  }
  await page.getByRole('button', { name: 'Save as version 1' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Version 1 saved.' })).toBeVisible();

  await page.goto(`${base}/orders/${orderId}?tab=shipments`);
  await page.getByRole('button', { name: 'Add shipment' }).click();
  const addShipment = page.getByRole('dialog', { name: 'Add a shipment' });
  await addShipment.getByLabel('Carrier').selectOption({ label: 'Fictional Courier' });
  await addShipment.getByLabel('Tracking number').fill('FXRET0001');
  await addShipment.getByRole('button', { name: 'Add shipment' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Shipment added.' })).toBeVisible();

  await page.goto(`${base}/shipments/import`);
  await page.getByLabel('Carrier').selectOption({ label: 'Fictional Courier' });
  const now = Date.now();
  const csv = [
    'tracking_number,status,occurred_at',
    `FXRET0001,PICKED,${new Date(now - 3 * 86_400_000).toISOString()}`,
    `FXRET0001,OFD,${new Date(now - 2 * 86_400_000).toISOString()}`,
    `FXRET0001,DLV,${new Date(now - 86_400_000).toISOString()}`,
  ].join('\n');
  await page.getByLabel('CSV file').setInputFiles({
    name: 'fictional-statuses.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv, 'utf8'),
  });
  await page.getByRole('button', { name: 'Upload and continue' }).click();
  await page.getByRole('button', { name: 'Check the rows' }).click();
  await page.getByRole('button', { name: 'Import events' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Imported 3 events: 3 applied' }),
  ).toBeVisible();

  // Request: from the order's returns panel, one mug, defective.
  await page.goto(`${base}/orders/${orderId}?tab=returns`);
  await settled(page);
  await expect(page.getByText('No returns for this order.')).toBeVisible();
  await page.getByRole('link', { name: 'Start a return' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Start a return/ })).toBeVisible();
  await expect(page.getByText(/return window is 14 days/)).toBeVisible();
  expect(await scan(page), 'create return').toEqual([]);

  // Invalid: more units than were delivered is stopped on the page (the API refuses it too).
  const mugQty = page.getByLabel('Units to return for Fictional mug');
  await mugQty.fill('3');
  await page.getByLabel('Reason for Fictional mug').selectOption({ label: 'Defective' });
  await page.getByRole('button', { name: 'Send for review' }).click();
  await expect(page.getByText('Only 2 can still be returned.')).toBeVisible();
  await mugQty.fill('1');
  await page.getByRole('button', { name: 'Send for review' }).click();

  await expect(page).toHaveURL(/\/returns\/[0-9a-f-]{36}$/);
  returnPath = new URL(page.url()).pathname;
  await expect(page.getByRole('heading', { level: 1, name: 'RT-1001' })).toBeFocused();
  await expect(
    page.getByText('Return RT-1001 was created and is waiting for review.'),
  ).toBeVisible();
  await expect(page.getByText('Needs review', { exact: true }).first()).toBeVisible();
  expect(await scan(page), 'return detail, needs review').toEqual([]);

  // Review → receive (drop-off) → inspect.
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Approve: saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Record what arrived…' }).click();
  const receipt = page.getByRole('dialog', { name: 'Record what arrived' });
  await expect(receipt.getByLabel('Units received for Fictional mug')).toHaveValue('1');
  expect(await scan(page), 'receipt dialog').toEqual([]);
  await receipt.getByRole('button', { name: 'Save' }).click();
  await expect(receipt).toBeHidden();
  await expect(page.getByText('Record what arrived: saved.')).toBeVisible();
  await expect(page.getByText('Drop-off', { exact: true })).toBeVisible();
  // Policy default: inspection first, so no decision button yet.
  await expect(page.getByText(/asks for an inspection before a decision/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Record decision…' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Record inspection…' }).click();
  const inspect = page.getByRole('dialog', { name: 'Record the inspection' });
  await inspect.getByLabel('Condition of Fictional mug').selectOption({ label: 'Sellable' });
  await inspect.getByRole('button', { name: 'Save' }).click();
  await expect(inspect).toBeHidden();

  // Decision: the cap is one mug at the price paid after its discount share (450.00 − 22.50).
  await page.getByRole('button', { name: 'Record decision…' }).click();
  const decide = page.getByRole('dialog', { name: 'Record a decision' });
  await expect(decide.getByText(/OrderBridge records what was decided/)).toBeVisible();
  await decide.getByLabel('Decision').selectOption({ label: 'Refund decision' });
  await decide.getByLabel('Refund for items').fill('427.51');
  await decide.getByRole('button', { name: 'Save' }).click();
  await expect(decide.getByText(/At most EGP\s427\.50\./)).toBeVisible();
  await decide.getByLabel('Refund for items').fill('427.50');
  expect(await scan(page), 'decision dialog').toEqual([]);
  await decide.getByRole('button', { name: 'Save' }).click();
  await expect(decide).toBeHidden();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'Decision recorded — no money has been transferred.' }),
  ).toBeVisible();
  await expect(page.getByText(/Items: EGP\s427\.50/)).toBeVisible();

  await page.getByRole('button', { name: 'Close return' }).click();
  await expect(page.getByText('Close return: saved.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reopen decision…' })).toBeVisible();
  expect(await scan(page), 'closed return').toEqual([]);

  // History is in order and nothing was paid.
  const history = page.getByRole('region', { name: 'History' });
  for (const entry of [
    'Return requested',
    'Approved',
    'Goods received',
    'Inspection recorded',
    'Decision recorded',
    'Closed',
  ]) {
    await expect(history.getByText(entry, { exact: false }).first()).toBeVisible();
  }

  // The order shows the return in its panel and timeline.
  await page.getByRole('link', { name: 'Order #' + order.orderNumber }).click();
  await settled(page);
  await page.getByRole('tab', { name: 'Returns' }).click();
  const panel = page.getByRole('region', { name: 'Returns' });
  await expect(panel.getByRole('link', { name: 'RT-1001' })).toBeVisible();
  // M4 F-10: the timeline entry links to the return.
  await page.getByRole('tab', { name: 'Activity' }).click();
  await expect(page.getByRole('link', { name: 'RT-1001: Closed' })).toHaveAttribute(
    'href',
    /\/returns\/[0-9a-f-]{36}$/,
  );
});

test('a second request sees only the units left; a stale screen gets a conflict, not a lost update', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, ownerEmail);
  await expect(page).toHaveURL(/\/w\//);

  await page.goto(`${base}/orders/${orderId}/returns/new`);
  await settled(page);
  await expect(page.getByLabel('Units to return for Fictional mug')).toBeVisible();
  await expect(page.getByText('Up to 1 can still be returned.').first()).toBeVisible();

  // Over-allocation through the API is refused with the cap (FR-030), whatever the screen shows.
  const over = await apiCall(page, 'post', `${api}/orders/${orderId}/returns`, {
    items: [
      {
        orderItemId: (await apiCall(page, 'get', `${api}/orders/${orderId}/returnable`)).body.data
          .items[0].orderItemId,
        quantity: 2,
        reasonCode: 'CHANGED_MIND',
      },
    ],
  });
  expect(over.status).toBe(422);
  expect(JSON.stringify(over.body)).toContain('QUANTITY_CAP_EXCEEDED');

  await page.getByLabel('Units to return for Fictional mug').fill('1');
  await page.getByLabel('Reason for Fictional mug').selectOption({ label: 'Other' });
  await page.getByRole('button', { name: 'Send for review' }).click();
  await expect(page.getByText('This is required.')).toBeVisible();
  await page.getByLabel('Details for Fictional mug').fill('Customer found a cheaper one');
  await page.getByRole('button', { name: 'Send for review' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'RT-1002' })).toBeVisible();
  const second = new URL(page.url()).pathname.split('/').pop()!;

  // Someone else approves it while this screen still shows version 1.
  const current = (await apiCall(page, 'get', `${api}/returns/${second}`)).body.data;
  await apiPost(page, `${api}/returns/${second}/transitions`, {
    action: 'APPROVE',
    expectedVersion: current.version,
  });
  await page.getByRole('button', { name: 'Cancel return…' }).click();
  const cancel = page.getByRole('dialog', { name: 'Cancel this return' });
  await cancel.getByLabel('Reason').fill('Customer changed their mind again');
  await cancel.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/Someone changed this return while you were working/)).toBeVisible();
  // The latest version is loaded: approved, so receiving is now offered.
  await expect(page.getByRole('button', { name: 'Record what arrived…' })).toBeVisible();

  // Cancel now works on the fresh version and releases the unit.
  await page.getByRole('button', { name: 'Cancel return…' }).click();
  const retry = page.getByRole('dialog', { name: 'Cancel this return' });
  await retry.getByLabel('Reason').fill('Customer changed their mind again');
  await retry.getByRole('button', { name: 'Save' }).click();
  await expect(retry).toBeHidden();
  await expect(page.getByText('Cancel return: saved.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reopen…' })).toBeVisible();
});

test('returns list, policy settings and narrow screens', async ({ page }) => {
  await signIn(page, ownerEmail);
  await expect(page).toHaveURL(/\/w\//);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('link', { name: 'Returns' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Returns' })).toBeVisible();
  await settled(page);
  await page.getByRole('tab', { name: /^Finished \(2\)$/ }).click();
  await expect(page.getByRole('link', { name: 'RT-1001' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'RT-1002' })).toBeVisible();
  expect(await scan(page), 'returns list').toEqual([]);

  await page.getByLabel('Return or order number').fill('RT-1002');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('link', { name: 'RT-1002' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'RT-1001' })).toHaveCount(0);

  // Policy: the OWNER's own rule, not the customer's legal rights.
  await page.goto(`${base}/settings?tab=returns`);
  await expect(page.getByText(/not the customer’s legal rights/)).toBeVisible();
  await page.getByLabel('Return window (days after delivery)').fill('30');
  await page.getByRole('button', { name: 'Save return policy' }).click();
  await expect(page.getByText(/Return policy saved/)).toBeVisible();
  expect(await scan(page), 'return policy').toEqual([]);

  for (const width of [360, 390, 768]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of [`${base}/returns`, `${new URL(base).origin}${returnPath}`]) {
      await page.goto(path);
      await settled(page);
      expect(await hasHorizontalOverflow(page), `${path} at ${width}px`).toBe(false);
    }
  }
});
