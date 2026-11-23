import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { referenceCsv } from '../apps/api/test/fixtures/orders';
import { createWorkspace, registerVerified, signIn, workspaceBase } from './support/helpers';

/**
 * Captures M2 evidence screenshots from the RUNNING app with fictional data (CLAUDE.md §9: never
 * fabricate screenshots). Writes PNGs plus metadata.json naming browser, viewport, commit and time.
 * Opt-in, and only this file: E2E_SCREENSHOTS=1 npx playwright test e2e/screenshots-m2.e2e.ts
 */
test.skip(!process.env.E2E_SCREENSHOTS, 'set E2E_SCREENSHOTS=1 to capture evidence screenshots');

const outDir = resolve(import.meta.dirname, '../docs/milestones/m2-screenshots');

const git = (...args: string[]) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
};

test('capture M2 screens at 1440 and 390 px', async ({ page, browser }) => {
  test.setTimeout(180_000);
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
  const { email } = await registerVerified(page, 'shots-m2');
  await signIn(page, email);
  await createWorkspace(page, 'Nile Crafts Demo Store (fictional)');
  const base = workspaceBase(page);

  await page.goto(`${base}/orders`);
  await expect(page.getByText('No orders yet.', { exact: false })).toBeVisible();
  await shoot('orders-empty', 1440, 900);

  await page.goto(`${base}/orders/new`);
  await page.getByLabel('Customer name').fill('Fictional Customer');
  await page.getByLabel('Phone').fill('01001234567');
  await page.getByLabel('Street address').fill('12 Example Street');
  await page.getByLabel('City').fill('Nasr City');
  await page.getByLabel('Governorate').fill('Cairo');
  await page.getByLabel('Item name').fill('Fictional mug');
  await page.getByLabel('Quantity').fill('2');
  await page.getByLabel('Unit price (EGP)').fill('450');
  await page.getByLabel('Shipping charged to customer (EGP)').fill('100');
  await shoot('order-form-mismatch', 1440, 900, true);
  await page.getByRole('button', { name: 'Set COD due to the order total' }).click();
  await shoot('order-form', 390, 844, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Order #\d+$/ })).toBeVisible();
  await page.getByRole('tab', { name: 'Activity' }).click();
  await page.getByLabel('Add a note').fill('Customer asked for evening delivery.');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByText('Note added.')).toBeVisible();
  await shoot('order-detail', 1440, 900, true);
  await shoot('order-detail', 390, 844, true);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/orders/import`);
  const { csv } = referenceCsv('SHOT');
  await page.getByLabel('CSV file').setInputFiles({
    name: 'fictional-reference.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv, 'utf8'),
  });
  await page.getByRole('button', { name: 'Upload file' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Encoding and columns' })).toBeVisible();
  await shoot('import-mapping', 1440, 900, true);
  await page.getByRole('button', { name: 'Check rows' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Preview' })).toBeVisible();
  await shoot('import-preview', 1440, 900, true);
  await page.getByRole('button', { name: 'Continue' }).click();
  await shoot('import-confirm', 1440, 900);
  await page.getByRole('button', { name: 'Import 195 orders' }).click();
  await expect(page.getByText('195 orders imported.', { exact: false })).toBeVisible();
  await shoot('import-result', 1440, 900);

  await page.goto(`${base}/orders`);
  await expect(page.getByText('196 orders match', { exact: false })).toBeVisible();
  await shoot('orders-list', 1440, 900);
  await page.goto(`${base}/orders`);
  await shoot('orders-list', 390, 844);

  // The capture's own output folder does not count as a code change.
  const dirty = git('status', '--porcelain', '--', '.', ':!docs/milestones/m2-screenshots') !== '';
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
        data: 'Fictional user, workspace, one manual order and the 200-row reference CSV, created by this run against orderbridge_test.',
        locale: 'en-GB',
        timezone: 'Africa/Cairo',
        shots,
      },
      null,
      2,
    ),
  );
});
