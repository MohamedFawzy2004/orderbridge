import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { referenceCsv } from '../apps/api/test/fixtures/orders';
import {
  createWorkspace,
  hasHorizontalOverflow,
  registerVerified,
  signIn,
  workspaceBase,
  settleAnimations,
} from './support/helpers';

/**
 * M2 journeys (docs/10 §3) through the built app against the `_test` database. Fictional data only.
 * One owner works through create → edit → confirm → note → history, then the reference CSV import
 * (200 rows: 195 valid, 3 invalid, 2 sharing an order ID), a re-import, and the error report.
 */
test.describe.configure({ mode: 'serial' });

const scan = async (page: Page) => {
  await settleAnimations(page);
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} node(s)`);
};

let ownerEmail = '';
let workspaceUrl = '';
let orderUrl = '';

/** Signs in and waits until the app has left the sign-in page (the session cookie is set). */
async function signedIn(page: Page, email: string) {
  await signIn(page, email);
  await expect(page).not.toHaveURL(/\/sign-in/);
}

const settled = (page: Page) =>
  expect(page.getByRole('status', { name: 'Loading…' })).toHaveCount(0);

test('owner creates, edits, confirms and annotates a manual order', async ({ page }) => {
  const owner = await registerVerified(page, 'orders-owner');
  ownerEmail = owner.email;
  await signedIn(page, ownerEmail);
  await createWorkspace(page, 'Orders E2E Store (fictional)');
  workspaceUrl = workspaceBase(page);

  await page.goto(`${workspaceUrl}/orders`);
  await expect(page.getByRole('heading', { level: 1, name: 'Orders' })).toBeVisible();
  await expect(page.getByText('No orders yet.', { exact: false })).toBeVisible();
  expect(await scan(page), 'empty orders list').toEqual([]);

  await page.getByRole('link', { name: 'New order' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'New order' })).toBeVisible();
  expect(await scan(page), 'order form').toEqual([]);
  await page.getByLabel('Customer name').fill('Fictional Customer');
  await page.getByLabel('Phone').fill('01001234567');
  await page.getByLabel('Street address').fill('12 Example Street');
  await page.getByLabel('City').fill('Nasr City');
  await page.getByLabel('Governorate').fill('Cairo');
  await page.getByLabel('Item name').fill('Fictional mug');
  await page.getByLabel('Quantity').fill('2');
  await page.getByLabel('Unit price (EGP)').fill('450');
  await page.getByLabel('Shipping charged to customer (EGP)').fill('100');
  await page.getByRole('button', { name: 'Set COD due to the order total' }).click();
  await expect(page.getByText('COD due plus prepaid equals the order total.')).toBeVisible();

  // Double click: one order, one request (the button is disabled while the first is in flight).
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/orders$/.test(new URL(r.url()).pathname)) posts.push(r.url());
  });
  await page.getByRole('button', { name: 'Save draft' }).dblclick();
  await expect(page.getByRole('heading', { level: 1, name: /^Order #\d+$/ })).toBeVisible();
  expect(posts).toHaveLength(1);
  orderUrl = page.url();

  // EGP 1,000.00 = 2 × 450.00 + 100.00, stored as 100000 piasters.
  const money = page.getByRole('region', { name: 'Money' });
  await expect(money.getByText('EGP 1,000.00').first()).toBeVisible();
  await expect(page.getByText('Draft', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('+20 1•• ••• •567')).toBeVisible();
  await settled(page);
  expect(await scan(page), 'order detail').toEqual([]);

  // Edit the draft: change the shipping fee and COD due.
  await page.getByRole('link', { name: 'Edit draft' }).click();
  await page.getByLabel('Shipping charged to customer (EGP)').fill('50');
  await page.getByRole('button', { name: 'Set COD due to the order total' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page).toHaveURL(orderUrl);
  await expect(
    page.getByRole('region', { name: 'Money' }).getByText('EGP 950.00').first(),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Move to Confirmed' }).click();
  await expect(page.getByText('Status changed to Confirmed.')).toBeVisible();

  await page.getByRole('tab', { name: 'Activity' }).click();
  await page.getByLabel('Add a note').fill('Customer asked for evening delivery. <b>not html</b>');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByText('Note added.')).toBeVisible();

  const timeline = page.getByRole('region', { name: 'Timeline' });
  await expect(timeline.getByText('Created as Draft')).toBeVisible();
  await expect(timeline.getByText(/^Draft edited: /)).toBeVisible();
  await expect(timeline.getByText('Draft → Confirmed')).toBeVisible();
  await expect(
    timeline.getByText('Customer asked for evening delivery. <b>not html</b>'),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit draft' })).toHaveCount(0);

  // The owner may reveal; the reveal is shown once and not cached.
  await page.getByRole('button', { name: 'Show full contact details' }).click();
  await expect(page.getByText('12 Example Street, Nasr City, Cairo')).toBeVisible();
  await expect(
    page.getByText('This view was recorded in the audit log.', { exact: false }),
  ).toBeVisible();
});

test('reference CSV: preview counts, import 195, error report, re-import adds nothing', async ({
  page,
}) => {
  await signedIn(page, ownerEmail);
  await page.goto(`${workspaceUrl}/orders/import`);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Import orders from CSV' }),
  ).toBeVisible();
  expect(await scan(page), 'import upload').toEqual([]);

  const { csv } = referenceCsv('E2E');
  const file = {
    name: 'fictional-reference.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv, 'utf8'),
  };
  await page.getByLabel('CSV file').setInputFiles(file);
  await page.getByRole('button', { name: 'Upload file' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Encoding and columns' })).toBeVisible();
  await expect(page.getByText('Detected UTF-8', { exact: false })).toBeVisible();
  expect(await scan(page), 'import mapping').toEqual([]);

  await page.getByRole('button', { name: 'Check rows' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Preview' })).toBeVisible();
  const counts = page.getByRole('definition');
  await expect(counts.nth(0)).toHaveText('200');
  await expect(counts.nth(1)).toHaveText('195');
  await expect(counts.nth(2)).toHaveText('3');
  await expect(counts.nth(3)).toHaveText('2');
  await expect(page.getByText('E2E-BAD-DATE')).toBeVisible();
  await expect(page.getByText('E2E-BAD-CUR')).toBeVisible();
  await expect(page.getByText('E2E-NO-NAME')).toBeVisible();
  await expect(page.getByText('E2E-DUP-1')).toHaveCount(2);
  await settled(page);
  expect(await scan(page), 'import preview').toEqual([]);

  // Nothing is persisted by the preview.
  const listBefore = await page.request.get(
    `/api/v1${new URL(workspaceUrl).pathname.replace(/^\/w/, '/workspaces')}/orders?source=CSV&includeCount=true`,
  );
  expect((await listBefore.json()).page.totalCount).toBe(0);

  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('button', { name: 'Import 195 orders' })).toBeVisible();
  expect(await scan(page), 'import confirm').toEqual([]);
  await page.getByRole('button', { name: 'Import 195 orders' }).click();
  await expect(page.getByText('195 orders imported.', { exact: false })).toBeVisible();
  await expect(page.getByText('5 rows were not imported.', { exact: false })).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Download the rows that were not imported (CSV)' }).click(),
  ]);
  const report = await readFile((await download.path())!, 'utf8');
  for (const id of ['E2E-BAD-DATE', 'E2E-BAD-CUR', 'E2E-NO-NAME', 'E2E-DUP-1'])
    expect(report).toContain(id);
  expect(report).not.toContain('E2E-0001');

  await page.getByRole('link', { name: 'View imported orders' }).click();
  await expect(page.getByText('195 orders match', { exact: false })).toBeVisible();

  // Same file again: rows already exist, nothing is ready, nothing is imported.
  await page.goto(`${workspaceUrl}/orders/import`);
  await page.getByLabel('CSV file').setInputFiles(file);
  await page.getByRole('button', { name: 'Upload file' }).click();
  await expect(
    page.getByText('This exact file was already imported.', { exact: false }).first(),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Check rows' }).click();
  await expect(page.getByRole('definition').nth(1)).toHaveText('0');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('button', { name: 'Import 0 orders' })).toBeDisabled();

  await page.goto(`${workspaceUrl}/orders?source=CSV`);
  await expect(page.getByText('195 orders match', { exact: false })).toBeVisible();
});

test('orders list is usable at 390 px (cards) and 1440 px (table)', async ({ page }) => {
  await signedIn(page, ownerEmail);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${workspaceUrl}/orders`);
  await expect(page.getByRole('list', { name: 'Orders' })).toBeVisible();
  expect(await hasHorizontalOverflow(page)).toBe(false);
  // Only search is shown until the other filters are opened (they would fill the first screen).
  await expect(page.getByLabel('Status')).toBeHidden();
  const more = page.getByRole('button', { name: 'More filters' });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(page.getByLabel('Status')).toBeVisible();
  await page.getByRole('button', { name: 'Hide filters' }).click();
  await expect(page.getByRole('button', { name: 'Load more' })).toBeVisible();
  await settled(page);
  expect(await scan(page), 'orders list 390').toEqual([]);

  await page.getByRole('button', { name: 'Table' }).click();
  await expect(
    page.getByRole('region', { name: 'Orders (scrolls sideways on small screens)' }),
  ).toBeVisible();
  expect(await hasHorizontalOverflow(page)).toBe(false);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${workspaceUrl}/orders`);
  await expect(
    page.getByRole('region', { name: 'Orders (scrolls sideways on small screens)' }),
  ).toBeVisible();
  await expect(page.getByText('Showing 50 of 196', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(page.getByText('Showing 100 of 196', { exact: false })).toBeVisible();
  await settled(page);
  expect(await scan(page), 'orders list 1440').toEqual([]);
});

test('exports the filtered orders list as a CSV download, masked by default (FR-052)', async ({
  page,
}) => {
  await signedIn(page, ownerEmail);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${workspaceUrl}/orders?status=CONFIRMED`);
  await expect(page.getByText('Showing', { exact: false })).toBeVisible();
  await settled(page);

  await page.getByRole('button', { name: 'Export CSV' }).click();
  const masked = page.getByRole('menuitem', { name: /Contact details masked/ });
  await expect(masked).toBeVisible();
  expect(await scan(page), 'export menu open').toEqual([]);
  const downloading = page.waitForEvent('download');
  await masked.click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^orders-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = await readFile((await download.path()) ?? '', 'utf8');
  const lines = text.split('\r\n').filter(Boolean);
  expect(lines[0]).toBe(
    '﻿order_number,source,external_id,status,payment_method,placed_at_utc,updated_at_utc,customer_name,phone_masked,city,governorate,items,currency,order_total,cod_amount_due,open_exception',
  );
  expect(lines.length).toBeGreaterThan(1);
  for (const line of lines.slice(1)) expect(line).toContain(',CONFIRMED,');
  expect(text).not.toContain('12 Example Street');
  await expect(page.getByRole('status').filter({ hasText: 'Downloaded orders-' })).toBeVisible();
});

test('order screens fit 320–1920 px, including 200 % and 400 % zoom widths, without page overflow', async ({
  page,
}) => {
  await signedIn(page, ownerEmail);
  // 640 and 320 CSS px are what 1280 px windows show at 200 % and 400 % zoom (WCAG 1.4.10).
  const widths = [320, 360, 390, 640, 768, 1024, 1440, 1920];
  for (const path of ['/orders', '/orders/new', '/orders/import', new URL(orderUrl).pathname]) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path.startsWith('/w/') ? path : `${workspaceUrl}${path}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await settled(page);
      expect(await hasHorizontalOverflow(page), `${path} at ${width}px`).toBe(false);
    }
  }
});

test('audit log on a phone lists every field per event (M1 UI audit P2-2)', async ({ page }) => {
  await signedIn(page, ownerEmail);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(`${workspaceUrl}/audit`);
  await expect(page.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();
  const events = page.getByRole('list', { name: 'Audit events' });
  await expect(events).toBeVisible();
  const first = events.getByRole('listitem').first();
  for (const field of ['Actor', 'Action', 'Target', 'Request ID']) {
    await expect(first.getByRole('term').filter({ hasText: field })).toBeVisible();
  }
  await expect(events.getByText('Order created').first()).toBeVisible();
  expect(await hasHorizontalOverflow(page)).toBe(false);
  await settled(page);
  expect(await scan(page), 'audit 360').toEqual([]);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole('region', { name: 'Audit events' })).toBeVisible();
});

test('another workspace cannot see the order, in the UI or through the API', async ({ page }) => {
  const outsider = await registerVerified(page, 'orders-outsider');
  await signIn(page, outsider.email);
  await createWorkspace(page, 'Outsider Store (fictional)');

  await page.goto(orderUrl);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  const apiPath = new URL(orderUrl).pathname.replace(/^\/w/, '/api/v1/workspaces');
  const res = await page.request.get(apiPath);
  expect(res.status()).toBe(404);
  const list = await page.request.get(`${apiPath.replace(/\/orders\/.*$/, '')}/orders`);
  expect(list.status()).toBe(404);
});
