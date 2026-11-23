import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { manualOrderBody } from '../apps/api/test/fixtures/orders';
import { createWorkspace, registerVerified, signIn, workspaceBase } from './support/helpers';

/**
 * Captures M4 evidence screenshots from the RUNNING app with fictional data (CLAUDE.md §9: never
 * fabricate screenshots). Writes PNGs plus metadata.json naming browser, viewport, commit and time.
 * Delivery comes from an invented carrier status file; no provider is contacted and no money moves.
 * Opt-in, and only this file:
 *   E2E_SCREENSHOTS=1 npx playwright test e2e/screenshots-m4.e2e.ts
 */
test.skip(!process.env.E2E_SCREENSHOTS, 'set E2E_SCREENSHOTS=1 to capture evidence screenshots');

const outDir = resolve(import.meta.dirname, '../docs/milestones/m4-screenshots');

const git = (...args: string[]) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
};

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
  expect(res.status(), await res.text()).toBeLessThan(300);
  return (await res.json()).data;
}

test('capture M4 screens at 1440 and 390 px', async ({ page, browser }) => {
  test.setTimeout(240_000);
  mkdirSync(outDir, { recursive: true });
  const shots: { file: string; viewport: string; screen: string }[] = [];
  const settle = (p: Page) => expect(p.getByRole('status', { name: 'Loading…' })).toHaveCount(0);
  const shoot = async (screen: string, width: number, height: number, fullPage = false) => {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    await settle(page);
    const file = `${screen}-${width}.png`;
    await page.screenshot({ path: resolve(outDir, file), fullPage });
    shots.push({ file, viewport: `${width}x${height}${fullPage ? ' (full page)' : ''}`, screen });
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  const { email } = await registerVerified(page, 'shots-m4');
  await signIn(page, email);
  await createWorkspace(page, 'Nile Crafts Demo Store (fictional)');
  const base = workspaceBase(page);
  const api = new URL(base).pathname.replace(/^\/w/, '/api/v1/workspaces');

  // Three delivered orders with invented customers.
  const customers = ['Salma Fictional', 'Karim Example', 'Mona Sample'];
  const orders: { id: string; orderNumber: number; items: { id: string }[] }[] = [];
  for (const [index, name] of customers.entries()) {
    let order = await apiPost(
      page,
      `${api}/orders`,
      manualOrderBody({
        customer: {
          name,
          phone: `0100123456${index}`,
          address: {
            line1: `${index + 3} Example Street`,
            city: 'Nasr City',
            governorate: 'Cairo',
          },
        },
      }),
    );
    for (const to of ['CONFIRMED', 'PROCESSING']) {
      order = await apiPost(page, `${api}/orders/${order.id}/transitions`, {
        to,
        expectedVersion: order.version,
      });
    }
    orders.push(order);
  }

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
  const carrierAccountId = (await (await page.request.get(`${api}/carrier-accounts`)).json())
    .data[0].id as string;

  const now = Date.now();
  const rows = ['tracking_number,status,occurred_at'];
  for (const [index, order] of orders.entries()) {
    const tracking = `FXSHOT${index + 1}`;
    await apiPost(page, `${api}/orders/${order.id}/shipments`, {
      carrierAccountId,
      trackingNumber: tracking,
    });
    const days = index === 2 ? 20 : 2; // the third one is outside the 14-day window
    rows.push(`${tracking},PICKED,${new Date(now - (days + 2) * 86_400_000).toISOString()}`);
    rows.push(`${tracking},OFD,${new Date(now - (days + 1) * 86_400_000).toISOString()}`);
    rows.push(`${tracking},DLV,${new Date(now - days * 86_400_000).toISOString()}`);
  }
  await page.goto(`${base}/shipments/import`);
  await page.getByLabel('Carrier').selectOption({ label: 'Fictional Courier' });
  await page.getByLabel('CSV file').setInputFiles({
    name: 'fictional-statuses.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(rows.join('\n'), 'utf8'),
  });
  await page.getByRole('button', { name: 'Upload and continue' }).click();
  await page.getByRole('button', { name: 'Check the rows' }).click();
  await page.getByRole('button', { name: 'Import events' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Imported 9 events' })).toBeVisible();

  // Returns in several states, through the API (the screens are driven in returns.e2e.ts).
  const request = (order: (typeof orders)[number], reasonCode: string, quantity = 1) =>
    apiPost(page, `${api}/orders/${order.id}/returns`, {
      items: [{ orderItemId: order.items[0]!.id, quantity, reasonCode }],
    });
  const second = await request(orders[1]!, 'DAMAGED_IN_TRANSIT', 2);
  await apiPost(page, `${api}/returns/${second.id}/transitions`, {
    action: 'APPROVE',
    expectedVersion: second.version,
  });
  await request(orders[2]!, 'CHANGED_MIND');

  // Order detail → start a return (1440 and 390).
  await page.goto(`${base}/orders/${orders[0]!.id}/returns/new`);
  await page.getByLabel('Units to return for Fictional mug').fill('1');
  await page.getByLabel('Reason for Fictional mug').selectOption({ label: 'Defective' });
  await shoot('create-return', 1440, 900);
  await shoot('create-return', 390, 844, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Send for review' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'RT-1003' })).toBeVisible();
  await shoot('return-needs-review', 1440, 900, true);

  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Approve: saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Record what arrived…' }).click();
  await shoot('receipt-dialog', 1440, 900);
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Record what arrived: saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Record inspection…' }).click();
  await page.getByRole('dialog').getByLabel('Condition of Fictional mug').selectOption('SELLABLE');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Record inspection: saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Record decision…' }).click();
  const decide = page.getByRole('dialog', { name: 'Record a decision' });
  await decide.getByLabel('Decision').selectOption({ label: 'Refund decision' });
  await decide.getByLabel('Refund for items').fill('427.50');
  await decide.getByLabel('Refund for shipping').fill('50');
  await shoot('decision-dialog', 1440, 900);
  await decide.getByRole('button', { name: 'Save' }).click();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'Decision recorded — no money has been transferred.' }),
  ).toBeVisible();
  await shoot('return-decision-recorded', 1440, 900, true);
  await shoot('return-decision-recorded', 390, 844, true);

  await page.goto(`${base}/returns`);
  await page.getByRole('tab', { name: /^All/ }).click();
  await expect(page.getByRole('link', { name: 'RT-1003' })).toBeVisible();
  await shoot('returns-list', 1440, 900);
  await shoot('returns-list', 390, 844, true);

  await page.goto(`${base}/orders/${orders[0]!.id}?tab=returns`);
  await expect(page.getByRole('link', { name: 'RT-1003' })).toBeVisible();
  await shoot('order-detail-returns', 1440, 900, true);

  await page.goto(`${base}/settings?tab=returns`);
  await expect(page.getByText(/not the customer’s legal rights/)).toBeVisible();
  await shoot('settings-return-policy', 1440, 900);

  // The capture's own output folder does not count as a code change.
  const dirty = git('status', '--porcelain', '--', '.', ':!docs/milestones/m4-screenshots') !== '';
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
        data: 'Fictional user, workspace, three manual orders with invented customers, one fictional carrier and an invented 9-row status file, created by this run against orderbridge_test. No money moved.',
        locale: 'en-GB',
        timezone: 'Africa/Cairo',
        shots,
      },
      null,
      2,
    ),
  );
});
