import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { manualOrderBody } from '../apps/api/test/fixtures/orders';
import { createWorkspace, registerVerified, signIn, workspaceBase } from './support/helpers';

/**
 * Captures M3 evidence screenshots from the RUNNING app with fictional data (CLAUDE.md §9: never
 * fabricate screenshots). Writes PNGs plus metadata.json naming browser, viewport, commit and time.
 * The issues are raised by the in-process worker from an imported carrier status file; no provider
 * is contacted. Opt-in, and only this file:
 *   E2E_SCREENSHOTS=1 npx playwright test e2e/screenshots-m3.e2e.ts
 */
test.skip(!process.env.E2E_SCREENSHOTS, 'set E2E_SCREENSHOTS=1 to capture evidence screenshots');

const outDir = resolve(import.meta.dirname, '../docs/milestones/m3-screenshots');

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

test('capture M3 screens at 1440 and 390 px', async ({ page, browser }) => {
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
  const { email } = await registerVerified(page, 'shots-m3');
  await signIn(page, email);
  await createWorkspace(page, 'Nile Crafts Demo Store (fictional)');
  const base = workspaceBase(page);
  const api = new URL(base).pathname.replace(/^\/w/, '/api/v1/workspaces');

  await page.goto(base);
  await expect(page).toHaveURL(/\/action-center$/);
  await shoot('action-center-empty', 1440, 900);

  // Three confirmed fictional orders.
  const orders: { id: string }[] = [];
  for (let i = 0; i < 3; i += 1) {
    const created = await apiPost(page, `${api}/orders`, manualOrderBody());
    await apiPost(page, `${api}/orders/${created.id}/transitions`, {
      to: 'CONFIRMED',
      expectedVersion: created.version,
    });
    orders.push(created);
  }

  // Carrier and status codes through the UI.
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
    ['FAILED', 'Delivery failed'],
  ] as const) {
    await page.getByRole('button', { name: 'Add a code' }).click();
    await page.getByLabel('Carrier code').last().fill(code);
    await page.getByLabel('OrderBridge status').last().selectOption({ label: status });
  }
  await page.getByRole('button', { name: 'Save as version 1' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Version 1 saved.' })).toBeVisible();
  await shoot('carrier-status-codes', 1440, 900, true);

  // One shipment per order.
  for (const [i, order] of orders.entries()) {
    await page.goto(`${base}/orders/${order.id}?tab=shipments`);
    await page.getByRole('button', { name: 'Add shipment' }).click();
    const addShipment = page.getByRole('dialog', { name: 'Add a shipment' });
    await addShipment.getByLabel('Carrier').selectOption({ label: 'Fictional Courier' });
    await addShipment.getByLabel('Tracking number').fill(`FXSHOT000${i + 1}`);
    await addShipment.getByRole('button', { name: 'Add shipment' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Shipment added.' })).toBeVisible();
  }

  // Status file: two failed deliveries, one still out for delivery.
  await page.goto(`${base}/shipments/import`);
  await page.getByLabel('Carrier').selectOption({ label: 'Fictional Courier' });
  const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  const csv = [
    'tracking_number,status,occurred_at',
    `FXSHOT0001,PICKED,${at(5)}`,
    `FXSHOT0001,OFD,${at(3)}`,
    `FXSHOT0001,FAILED,${at(2)}`,
    `FXSHOT0002,PICKED,${at(4)}`,
    `FXSHOT0002,OFD,${at(3)}`,
    `FXSHOT0002,FAILED,${at(1)}`,
    `FXSHOT0003,PICKED,${at(4)}`,
    `FXSHOT0003,OFD,${at(1)}`,
  ].join('\n');
  await page.getByLabel('CSV file').setInputFiles({
    name: 'fictional-statuses.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv, 'utf8'),
  });
  await page.getByRole('button', { name: 'Upload and continue' }).click();
  await expect(page.getByRole('heading', { name: /Columns/ })).toBeFocused();
  await page.getByRole('button', { name: 'Check the rows' }).click();
  await expect(page.getByRole('heading', { name: /Preview and import/ })).toBeFocused();
  await shoot('shipment-import-preview', 1440, 900, true);
  await page.getByRole('button', { name: 'Import events' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Imported 8 events: 8 applied' }),
  ).toBeVisible();

  // The in-process worker raises the issues.
  await page.goto(`${base}/action-center`);
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('row', { name: /Delivery failed/ })).toHaveCount(2, {
      timeout: 3_000,
    });
  }).toPass({ timeout: 30_000 });
  await shoot('action-center', 1440, 900);

  await page.keyboard.press('j');
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog', { name: /^Issue EX-\d+$/ });
  await expect(drawer).toBeVisible();
  const issueUrl = page.url();
  await shoot('action-center-drawer', 1440, 900);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();

  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await shoot('action-center-shortcuts', 1440, 900);
  await page.keyboard.press('Escape');

  await page.goto(`${base}/action-center`);
  await shoot('action-center', 390, 844, true);
  await page.goto(issueUrl);
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await shoot('issue-page', 390, 844, true);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/shipments`);
  await expect(page.getByText('FXSHOT0003')).toBeVisible();
  await shoot('shipments-list', 1440, 900);
  await page.goto(`${base}/shipments`);
  await shoot('shipments-list', 390, 844, true);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/orders/${orders[0]!.id}?tab=shipments`);
  await expect(page.getByText('FXSHOT0001').first()).toBeVisible();
  await shoot('order-detail-shipment', 1440, 900, true);

  await page.goto(`${base}/settings`);
  await page.getByRole('tab', { name: 'Business hours and SLA' }).click();
  await expect(page.getByRole('tabpanel', { name: 'Business hours and SLA' })).toBeVisible();
  await shoot('settings-business-hours', 1440, 900, true);

  // The capture's own output folder does not count as a code change.
  const dirty = git('status', '--porcelain', '--', '.', ':!docs/milestones/m3-screenshots') !== '';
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
        data: 'Fictional user, workspace, three manual orders, one fictional carrier and an invented 8-row status file, created by this run against orderbridge_test. Issues raised by the in-process worker.',
        locale: 'en-GB',
        timezone: 'Africa/Cairo',
        shots,
      },
      null,
      2,
    ),
  );
});
