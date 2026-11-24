import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { manualOrderBody } from '../apps/api/test/fixtures/orders';
import {
  createWorkspace,
  hasHorizontalOverflow,
  mailLink,
  registerVerified,
  signIn,
  workspaceBase,
  settleAnimations,
} from './support/helpers';

/**
 * M5 journey (docs/10 T-001, T-013 UI path): fee agreement → carrier statement import → strict
 * match → submit → a different FINANCE member approves → finalize → the order shows the shipment
 * as received in full. All data is fictional; the "carrier" is a CSV file (DR-010). The API repeats
 * every rule checked here (cod.int.test.ts); these tests prove the screens use it.
 */
test.describe.configure({ mode: 'serial' });

let ownerEmail = '';
let financeEmail = '';
let base = '';
let api = '';
let orderId = '';
let statementPath = '';

const settled = (page: Page) =>
  expect(page.getByRole('status', { name: 'Loading…' })).toHaveCount(0);

const scan = async (page: Page) => {
  await settleAnimations(page);
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} node(s)`);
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
  const body = await res.json();
  expect(res.status(), JSON.stringify(body)).toBeLessThan(300);
  return body.data;
}

test('fee agreement → statement import → strict match → SoD approval → finalize', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const owner = await registerVerified(page, 'm5-owner');
  ownerEmail = owner.email;
  await signIn(page, ownerEmail);
  await createWorkspace(page, 'COD E2E Store (fictional)');
  base = workspaceBase(page);
  api = new URL(base).pathname.replace(/^\/w/, '/api/v1/workspaces');

  // A COD order of EGP 1,000.00 (fixture), delivered through a fictional carrier status file.
  let order = await apiPost(page, `${api}/orders`, manualOrderBody());
  orderId = order.id;
  for (const to of ['CONFIRMED', 'PROCESSING']) {
    order = await apiPost(page, `${api}/orders/${orderId}/transitions`, {
      to,
      expectedVersion: order.version,
    });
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
  await page.goto(`${base}/orders/${orderId}?tab=shipments`);
  await page.getByRole('button', { name: 'Add shipment' }).click();
  const addShipment = page.getByRole('dialog', { name: 'Add a shipment' });
  await addShipment.getByLabel('Carrier').selectOption({ label: 'Fictional Courier' });
  await addShipment.getByLabel('Tracking number').fill('FXCOD0001');
  await addShipment.getByRole('button', { name: 'Add shipment' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Shipment added.' })).toBeVisible();
  await page.goto(`${base}/shipments/import`);
  await page.getByLabel('Carrier').selectOption({ label: 'Fictional Courier' });
  const now = Date.now();
  await page.getByLabel('CSV file').setInputFiles({
    name: 'fictional-statuses.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'tracking_number,status,occurred_at',
        `FXCOD0001,PICKED,${new Date(now - 4 * 86_400_000).toISOString()}`,
        `FXCOD0001,OFD,${new Date(now - 3 * 86_400_000).toISOString()}`,
        `FXCOD0001,DLV,${new Date(now - 2 * 86_400_000).toISOString()}`,
      ].join('\n'),
      'utf8',
    ),
  });
  await page.getByRole('button', { name: 'Upload and continue' }).click();
  await page.getByRole('button', { name: 'Check the rows' }).click();
  await page.getByRole('button', { name: 'Import events' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Imported 3 events: 3 applied' }),
  ).toBeVisible();

  // A second person with the FINANCE role (separation of duties needs two people), in their own
  // browser context so the owner's session stays signed in.
  const financeContext = await browser.newContext({ baseURL: new URL(base).origin });
  const financePage = await financeContext.newPage();
  const finance = await registerVerified(financePage, 'm5-finance');
  financeEmail = finance.email;
  await page.goto(`${base}/cod`);
  await apiPost(page, `${api}/invitations`, { email: financeEmail, role: 'FINANCE' });
  const inviteLink = await mailLink(financeEmail, 'invitation');
  await signIn(financePage, financeEmail);
  await expect(financePage).not.toHaveURL(/\/sign-in/);
  await financePage.goto(new URL(inviteLink).pathname + new URL(inviteLink).hash);
  await financePage.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(financePage).toHaveURL(/\/w\/[^/]+/);

  // Fee agreement through the UI: EGP 50.00 per shipment from 2020-01-01.
  await page.getByRole('link', { name: 'Fee agreements' }).click();
  await page.getByLabel('Carrier account').selectOption({ label: 'Fictional Courier' });
  await expect(page.getByText(/No fee agreement yet/)).toBeVisible();
  await page.getByLabel('Fixed fee per shipment (EGP)').fill('50.00');
  await page.getByLabel('In effect from').fill('2020-01-01');
  await page.getByRole('button', { name: 'Add version' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Version 1 added.' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'From 2020-01-01' })).toBeVisible();
  expect(await scan(page), 'axe: fee agreements').toEqual([]);

  // Statement import: 1,000.00 collected − 50.00 fee = 950.00, exactly as expected.
  await page.getByRole('link', { name: 'Statements' }).click();
  await expect(page.getByText(/No COD statements yet/)).toBeVisible();
  expect(await scan(page), 'axe: statements (empty)').toEqual([]);
  await page.getByRole('link', { name: 'Import statement' }).click();
  await page.getByLabel('Carrier account').selectOption({ label: 'Fictional Courier' });
  await page.getByLabel('Statement file (CSV)').setInputFiles({
    name: 'fictional-remittance.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'statement_line_id,tracking_number,collected_amount,fee,net_remitted,currency',
        'L-1,FXCOD0001,1000.00,50.00,950.00,EGP',
      ].join('\n'),
      'utf8',
    ),
  });
  await page.getByRole('button', { name: 'Upload' }).click();
  await page.getByRole('button', { name: 'Check rows' }).click();
  await expect(page.getByText(/Ready to import/)).toBeVisible();
  expect(await scan(page), 'axe: import preview').toEqual([]);
  await page.getByRole('button', { name: 'Import 1 lines' }).click();
  await expect(page).toHaveURL(/\/cod\/statements\/[^/]+$/);
  statementPath = new URL(page.url()).pathname;
  await settled(page);
  const lineRow = page.getByRole('row', { name: /FXCOD0001/ });
  await expect(lineRow.getByRole('cell', { name: 'Matched', exact: true })).toBeVisible();
  await expect(lineRow.getByText('EGP 950.00').first()).toBeVisible();
  expect(await scan(page), 'axe: statement draft').toEqual([]);

  // Submit, then the importer cannot approve their own statement.
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await page
    .getByRole('dialog', { name: 'Submit for approval' })
    .getByRole('button', { name: 'Submit for approval' })
    .click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Statement is now In review.' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve' })).toBeDisabled();

  // The FINANCE member approves in their own session.
  await financePage.goto(statementPath);
  await financePage.getByRole('button', { name: 'Approve' }).click();
  await financePage
    .getByRole('dialog', { name: 'Approve' })
    .getByRole('button', { name: 'Approve' })
    .click();
  await expect(
    financePage.getByRole('status').filter({ hasText: 'Statement is now Approved.' }),
  ).toBeVisible();
  await financeContext.close();

  // The owner finalizes; the snapshot hash appears and the order shows the money as received.
  await page.reload();
  await page.getByRole('button', { name: 'Finalize' }).click();
  await page
    .getByRole('dialog', { name: 'Finalize' })
    .getByRole('button', { name: 'Finalize' })
    .click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Statement is now Finalized.' }),
  ).toBeVisible();
  await expect(page.getByText('Finalized snapshot (SHA-256):')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Import corrected statement' })).toBeVisible();
  expect(await scan(page), 'axe: statement finalized').toEqual([]);

  await page.goto(`${base}/orders/${orderId}?tab=cod`);
  const panel = page.getByRole('region', { name: 'COD settlement' });
  await expect(panel.getByText('Received in full')).toBeVisible();
  await expect(panel.getByText('EGP 950.00').first()).toBeVisible();
});

test('the statement screen fits a phone without page-wide horizontal scrolling', async ({
  page,
}) => {
  await signIn(page, ownerEmail);
  await expect(page).toHaveURL(/\/w\/[^/]+/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(statementPath);
  await settled(page);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('ST-');
  expect(await hasHorizontalOverflow(page)).toBe(false);
  expect(await scan(page), 'axe: statement at 390px').toEqual([]);
});

test('the approving FINANCE member sees the statement list', async ({ page }) => {
  // OPS, SUPPORT and VIEWER refusals are covered by unit tests and the API role matrix (T-033).
  await signIn(page, financeEmail);
  await expect(page).toHaveURL(/\/w\/[^/]+/);
  await page.goto(`${base}/cod`);
  await expect(page.getByRole('heading', { name: 'COD statements' })).toBeVisible();
  await expect(page.getByRole('cell', { name: /Fictional Courier/ })).toBeVisible();
});
