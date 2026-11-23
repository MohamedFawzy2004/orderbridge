import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { manualOrderBody } from '../apps/api/test/fixtures/orders';
import {
  createWorkspace,
  mailLink,
  registerVerified,
  signIn,
  workspaceBase,
} from './support/helpers';

/**
 * Captures M5 evidence screenshots from the RUNNING app with fictional data (CLAUDE.md §9: never
 * fabricate screenshots). Writes PNGs plus metadata.json naming browser, viewport, commit and time.
 * The "carrier" is an invented status file and an invented remittance statement; no provider is
 * contacted and no money moves. Opt-in, and only this file:
 *   E2E_SCREENSHOTS=1 npx playwright test e2e/screenshots-m5.e2e.ts
 */
test.skip(!process.env.E2E_SCREENSHOTS, 'set E2E_SCREENSHOTS=1 to capture evidence screenshots');

const outDir = resolve(import.meta.dirname, '../docs/milestones/m5-screenshots');

const git = (...args: string[]) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
};

async function call(page: Page, method: 'GET' | 'POST', path: string, data?: unknown) {
  const session = await (await page.request.get('/api/v1/auth/session')).json();
  const res = await page.request.fetch(path, {
    method,
    ...(data === undefined ? {} : { data }),
    headers: {
      'Idempotency-Key': crypto.randomUUID(),
      'X-OB-CSRF': session.data.csrfToken as string,
      Origin: new URL(page.url()).origin,
    },
  });
  expect(res.status(), await res.text()).toBeLessThan(300);
  return (await res.json()).data;
}

test('capture M5 screens at 1440 and 390 px', async ({ page, browser }) => {
  test.setTimeout(300_000);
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
  const { email } = await registerVerified(page, 'shots-m5');
  await signIn(page, email);
  await createWorkspace(page, 'Nile Crafts Demo Store (fictional)');
  const base = workspaceBase(page);
  const api = new URL(base).pathname.replace(/^\/w/, '/api/v1/workspaces');

  // Three COD orders of EGP 1,000.00 with invented customers.
  const customers = ['Salma Fictional', 'Karim Example', 'Mona Sample'];
  const orders: { id: string }[] = [];
  for (const [index, name] of customers.entries()) {
    let order = await call(
      page,
      'POST',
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
      order = await call(page, 'POST', `${api}/orders/${order.id}/transitions`, {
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
  const carrierAccountId = (await call(page, 'GET', `${api}/carrier-accounts`))[0].id as string;

  const now = Date.now();
  const rows = ['tracking_number,status,occurred_at'];
  const shipmentIds: string[] = [];
  for (const [index, order] of orders.entries()) {
    const tracking = `FXSHOT${index + 1}`;
    const shipment = await call(page, 'POST', `${api}/orders/${order.id}/shipments`, {
      carrierAccountId,
      trackingNumber: tracking,
    });
    shipmentIds.push(shipment.id);
    rows.push(`${tracking},PICKED,${new Date(now - 4 * 86_400_000).toISOString()}`);
    rows.push(`${tracking},OFD,${new Date(now - 3 * 86_400_000).toISOString()}`);
    rows.push(`${tracking},DLV,${new Date(now - 2 * 86_400_000).toISOString()}`);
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

  // A FINANCE member (separation of duties needs two people), in their own browser context.
  const financeContext = await browser.newContext({ baseURL: new URL(base).origin });
  const financePage = await financeContext.newPage();
  const finance = await registerVerified(financePage, 'shots-m5-finance');
  await page.goto(`${base}/cod`);
  await call(page, 'POST', `${api}/invitations`, { email: finance.email, role: 'FINANCE' });
  const inviteLink = await mailLink(finance.email, 'invitation');
  await signIn(financePage, finance.email);
  await expect(financePage).not.toHaveURL(/\/sign-in/);
  await financePage.goto(new URL(inviteLink).pathname + new URL(inviteLink).hash);
  await financePage.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(financePage).toHaveURL(/\/w\/[^/]+/);

  // Fee agreement: EGP 50.00 per shipment.
  await page.getByRole('link', { name: 'Fee agreements' }).click();
  await page.getByLabel('Carrier account').selectOption({ label: 'Fictional Courier' });
  await page.getByLabel('Fixed fee per shipment (EGP)').fill('50.00');
  await page.getByLabel('In effect from').fill('2020-01-01');
  await page.getByRole('button', { name: 'Add version' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Version 1 added.' })).toBeVisible();
  await shoot('fee-agreements', 1440, 900);

  // Statement: one exact line, one short line, one unknown tracking number.
  await page.goto(`${base}/cod/import`);
  await page.getByLabel('Carrier account').selectOption({ label: 'Fictional Courier' });
  await page.getByLabel('Statement file (CSV)').setInputFiles({
    name: 'fictional-remittance-2026-11.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'statement_line_id,tracking_number,collected_amount,fee,net_remitted,currency',
        'L-1,FXSHOT1,1000.00,50.00,950.00,EGP',
        'L-2,FXSHOT2,1000.00,50.00,600.00,EGP',
        'L-3,FXTYPO999,1000.00,50.00,950.00,EGP',
      ].join('\n'),
      'utf8',
    ),
  });
  await page.getByRole('button', { name: 'Upload' }).click();
  await page.getByRole('button', { name: 'Check rows' }).click();
  await expect(page.getByText(/Ready to import/)).toBeVisible();
  await shoot('statement-import-preview', 1440, 900, true);
  await page.getByRole('button', { name: 'Import 3 lines' }).click();
  await expect(page).toHaveURL(/\/cod\/statements\/[^/]+$/);
  const statementPath = new URL(page.url()).pathname;
  const statementId = statementPath.split('/').pop() as string;
  await expect(page.getByRole('row', { name: /FXSHOT1/ })).toBeVisible();
  await shoot('statement-draft-needs-review', 1440, 900, true);
  await shoot('statement-draft-needs-review', 390, 844, true);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page
    .getByRole('row', { name: /FXSHOT2/ })
    .getByRole('button', { name: 'Decide' })
    .click();
  const decideDialog = page.getByRole('dialog');
  await decideDialog.getByLabel('Decision').selectOption('ACCEPT_DISCREPANCY');
  await decideDialog.getByLabel('Reason').fill('Carrier confirmed a partial payout; rest follows');
  await shoot('line-decision-dialog', 1440, 900);
  await decideDialog.getByRole('button', { name: 'Accept as reported' }).click();
  await expect(decideDialog).toBeHidden();

  const lines = await call(page, 'GET', `${api}/cod/statements/${statementId}/lines?limit=200`);
  const typo = lines.find((l: { trackingNumber: string }) => l.trackingNumber === 'FXTYPO999');
  await call(page, 'POST', `${api}/cod/lines/${typo.id}/decision`, {
    action: 'REJECT',
    reason: 'Not one of our shipments; raised with the carrier',
    expectedVersion: typo.version,
  });
  let statement = await call(page, 'GET', `${api}/cod/statements/${statementId}`);
  statement = await call(page, 'POST', `${api}/cod/statements/${statementId}/review`, {
    action: 'SUBMIT',
    expectedVersion: statement.version,
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Approve' })).toBeDisabled();
  await shoot('statement-in-review-importer', 1440, 900, true);

  await financePage.goto(statementPath);
  await call(financePage, 'POST', `${api}/cod/statements/${statementId}/review`, {
    action: 'APPROVE',
    expectedVersion: statement.version,
  });
  statement = await call(page, 'GET', `${api}/cod/statements/${statementId}`);
  await call(page, 'POST', `${api}/cod/statements/${statementId}/review`, {
    action: 'FINALIZE',
    expectedVersion: statement.version,
  });
  await page.reload();
  await expect(page.getByText('Finalized snapshot (SHA-256):')).toBeVisible();
  await shoot('statement-finalized', 1440, 900, true);

  await page.goto(`${base}/cod`);
  await expect(page.getByRole('cell', { name: /Fictional Courier/ })).toBeVisible();
  await shoot('statements-list', 1440, 900);
  await shoot('statements-list', 390, 844, true);

  // A carrier correction proposed by FINANCE, waiting for review by someone else.
  await call(financePage, 'POST', `${api}/cod/adjustments`, {
    shipmentId: shipmentIds[1],
    amountMinor: '35000',
    reasonCode: 'CARRIER_LATE_REMITTANCE',
    note: 'Fictional: carrier remitted the remaining EGP 350.00 outside the statement',
  });
  await page.goto(`${base}/cod/adjustments`);
  await expect(page.getByText('ADJ-1')).toBeVisible();
  await shoot('adjustments', 1440, 900);
  await financeContext.close();

  // Orders: settlement panel and the COD lane of the order journey.
  for (const [index, label] of ['complete', 'partial'].entries()) {
    await page.goto(`${base}/orders/${orders[index]!.id}?tab=cod`);
    await expect(page.getByRole('region', { name: 'COD settlement' })).toBeVisible();
    await shoot(`order-cod-${label}`, 1440, 900, true);
  }
  await shoot('order-cod-partial', 390, 844, true);

  // The capture's own output folder does not count as a code change.
  const dirty = git('status', '--porcelain', '--', '.', ':!docs/milestones/m5-screenshots') !== '';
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
        data: 'Fictional owner and FINANCE users, workspace, three COD orders with invented customers, one fictional carrier, an invented 9-row status file and an invented 3-line remittance statement, created by this run against orderbridge_test. No money moved.',
        locale: 'en-GB',
        timezone: 'Africa/Cairo',
        shots,
      },
      null,
      2,
    ),
  );
});
