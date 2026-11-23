import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { manualOrderBody } from '../apps/api/test/fixtures/orders';
import {
  createWorkspace,
  mailLink,
  registerVerified,
  settleAnimations,
  signIn,
  workspaceBase,
} from './support/helpers';

/**
 * M7 slice 11 — one cross-module journey on one order (docs/10 §3, M7 plan slice 11):
 * order → shipment → carrier statuses → failed delivery raises an issue in the Action Center →
 * re-attempt and delivery clear it → COD statement matched, approved by a second FINANCE person
 * and finalized → a return is decided after the money was settled → FINANCE gets a draft
 * adjustment proposal (DR-052 h) and nothing is paid. The COD settlement runs before the return so
 * the cross-module refund proposal is exercised. All people, goods and money are fictional; the
 * carrier is a CSV file (DR-010). Each module's own rules are covered by its own spec; this one
 * checks that their hand-offs line up.
 */
test.describe.configure({ mode: 'serial' });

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

async function importStatuses(page: Page, base: string, rows: [string, number][]) {
  await page.goto(`${base}/shipments/import`);
  await page.getByLabel('Carrier').selectOption({ label: 'Fictional Courier' });
  const now = Date.now();
  const csv = [
    'tracking_number,status,occurred_at',
    ...rows.map(([code, hoursAgo]) =>
      [`FXJRN0001`, code, new Date(now - hoursAgo * 3_600_000).toISOString()].join(','),
    ),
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
    page
      .getByRole('status')
      .filter({ hasText: `Imported ${rows.length} events: ${rows.length} applied` }),
  ).toBeVisible();
}

/** Reloads the open Action Center list until it shows `count` delivery-failed issues. */
async function deliveryIssues(page: Page, base: string, count: number) {
  await page.goto(`${base}/action-center`);
  await expect(async () => {
    await page.reload();
    await settled(page);
    await expect(page.getByRole('row', { name: /Delivery failed/ })).toHaveCount(count, {
      timeout: 3_000,
    });
  }).toPass({ timeout: 30_000 });
}

test('order → failed delivery issue → delivered → COD finalized → return → refund proposal', async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const owner = await registerVerified(page, 'm7-journey-owner');
  await signIn(page, owner.email);
  await createWorkspace(page, 'Journey E2E Store (fictional)');
  const base = workspaceBase(page);
  const api = new URL(base).pathname.replace(/^\/w/, '/api/v1/workspaces');

  // 1. Order (fixture: 2 mugs at 450.00, gift wrap 100.00, discount 50.00, shipping 50.00;
  //    EGP 1,000.00 cash on delivery), confirmed and in processing.
  let order = await apiPost(page, `${api}/orders`, manualOrderBody());
  const orderId = order.id as string;
  for (const to of ['CONFIRMED', 'PROCESSING']) {
    order = await apiPost(page, `${api}/orders/${orderId}/transitions`, {
      to,
      expectedVersion: order.version,
    });
  }

  // 2. Carrier, its status codes and the shipment, through the UI.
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
  await addShipment.getByLabel('Tracking number').fill('FXJRN0001');
  await addShipment.getByRole('button', { name: 'Add shipment' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Shipment added.' })).toBeVisible();

  // 3. Picked up, out for delivery, failed: the worker raises one issue in the Action Center.
  await importStatuses(page, base, [
    ['PICKED', 96],
    ['OFD', 90],
    ['FAILED', 84],
  ]);
  await deliveryIssues(page, base, 1);
  expect(await scan(page), 'axe: Action Center with the issue').toEqual([]);

  // 4. Re-attempt and delivery: the issue clears by itself (docs/02 §6.3, auto-resolvable).
  await importStatuses(page, base, [
    ['OFD', 72],
    ['DLV', 60],
  ]);
  await deliveryIssues(page, base, 0);

  // 5. COD: a FINANCE colleague (separation of duties), fee agreement EGP 50.00, statement
  //    1,000.00 − 50.00 = 950.00 matched, submitted by the owner, approved by FINANCE, finalized.
  const financeContext = await browser.newContext({ baseURL: new URL(base).origin });
  const financePage = await financeContext.newPage();
  const finance = await registerVerified(financePage, 'm7-journey-finance');
  await page.goto(`${base}/cod`);
  await apiPost(page, `${api}/invitations`, { email: finance.email, role: 'FINANCE' });
  const inviteLink = await mailLink(finance.email, 'invitation');
  await signIn(financePage, finance.email);
  // Wait for the sign-in to land before opening the invitation (otherwise the invitation page
  // can render signed out and ask to sign in again).
  await expect(financePage).not.toHaveURL(/\/sign-in/);
  await financePage.goto(new URL(inviteLink).pathname + new URL(inviteLink).hash);
  await financePage.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(financePage).toHaveURL(/\/w\/[^/]+/);

  await page.getByRole('link', { name: 'Fee agreements' }).click();
  await page.getByLabel('Carrier account').selectOption({ label: 'Fictional Courier' });
  await page.getByLabel('Fixed fee per shipment (EGP)').fill('50.00');
  await page.getByLabel('In effect from').fill('2020-01-01');
  await page.getByRole('button', { name: 'Add version' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Version 1 added.' })).toBeVisible();

  await page.getByRole('link', { name: 'Statements' }).click();
  await page.getByRole('link', { name: 'Import statement' }).click();
  await page.getByLabel('Carrier account').selectOption({ label: 'Fictional Courier' });
  await page.getByLabel('Statement file (CSV)').setInputFiles({
    name: 'fictional-remittance.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'statement_line_id,tracking_number,collected_amount,fee,net_remitted,currency',
        'J-1,FXJRN0001,1000.00,50.00,950.00,EGP',
      ].join('\n'),
      'utf8',
    ),
  });
  await page.getByRole('button', { name: 'Upload' }).click();
  await page.getByRole('button', { name: 'Check rows' }).click();
  await page.getByRole('button', { name: 'Import 1 lines' }).click();
  await expect(page).toHaveURL(/\/cod\/statements\/[^/]+$/);
  const statementPath = new URL(page.url()).pathname;
  await settled(page);
  const lineRow = page.getByRole('row', { name: /FXJRN0001/ });
  await expect(lineRow.getByRole('cell', { name: 'Matched', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await page
    .getByRole('dialog', { name: 'Submit for approval' })
    .getByRole('button', { name: 'Submit for approval' })
    .click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Statement is now In review.' }),
  ).toBeVisible();

  await financePage.goto(statementPath);
  await financePage.getByRole('button', { name: 'Approve' }).click();
  await financePage
    .getByRole('dialog', { name: 'Approve' })
    .getByRole('button', { name: 'Approve' })
    .click();
  await expect(
    financePage.getByRole('status').filter({ hasText: 'Statement is now Approved.' }),
  ).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'Finalize' }).click();
  await page
    .getByRole('dialog', { name: 'Finalize' })
    .getByRole('button', { name: 'Finalize' })
    .click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Statement is now Finalized.' }),
  ).toBeVisible();

  // 6. Return after settlement: one mug, approved, received, inspected, refund decision of
  //    EGP 427.50 (its price after the discount share), closed. No money moves.
  await page.goto(`${base}/orders/${orderId}?tab=returns`);
  await settled(page);
  await page.getByRole('link', { name: 'Start a return' }).click();
  await page.getByLabel('Units to return for Fictional mug').fill('1');
  await page.getByLabel('Reason for Fictional mug').selectOption({ label: 'Defective' });
  await page.getByRole('button', { name: 'Send for review' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'RT-1001' })).toBeFocused();
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Approve: saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Record what arrived…' }).click();
  const receipt = page.getByRole('dialog', { name: 'Record what arrived' });
  await receipt.getByRole('button', { name: 'Save' }).click();
  await expect(receipt).toBeHidden();
  await page.getByRole('button', { name: 'Record inspection…' }).click();
  const inspect = page.getByRole('dialog', { name: 'Record the inspection' });
  await inspect.getByLabel('Condition of Fictional mug').selectOption({ label: 'Sellable' });
  await inspect.getByRole('button', { name: 'Save' }).click();
  await expect(inspect).toBeHidden();
  await page.getByRole('button', { name: 'Record decision…' }).click();
  const decide = page.getByRole('dialog', { name: 'Record a decision' });
  await decide.getByLabel('Decision').selectOption({ label: 'Refund decision' });
  await decide.getByLabel('Refund for items').fill('427.50');
  await decide.getByRole('button', { name: 'Save' }).click();
  await expect(decide).toBeHidden();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'Decision recorded — no money has been transferred.' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close return' }).click();
  await expect(page.getByText('Close return: saved.')).toBeVisible();

  // 7. FINANCE sees a draft adjustment proposal of minus the decided amount, created by the
  //    system from the return; the finalized statement itself is unchanged.
  await financePage.goto(`${base}/cod/adjustments`);
  await expect(async () => {
    await financePage.reload();
    await settled(financePage);
    await expect(
      financePage.getByRole('row', { name: /From a return refund decision/ }),
    ).toHaveCount(1, { timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  const proposal = financePage.getByRole('row', { name: /From a return refund decision/ });
  await expect(proposal).toContainText('427.50');
  await expect(proposal).toContainText('FXJRN0001');
  expect(await scan(financePage), 'axe: adjustments with the proposal').toEqual([]);
  await financePage.goto(statementPath);
  await expect(
    financePage
      .getByRole('row', { name: /FXJRN0001/ })
      .getByText('EGP 950.00')
      .first(),
  ).toBeVisible();
  await financeContext.close();

  // 8. The order brings it together: delivered, settled in full, return closed, no open issue.
  await page.goto(`${base}/orders/${orderId}`);
  await settled(page);
  expect(await scan(page), 'axe: order overview after the journey').toEqual([]);
  await page.getByRole('tab', { name: 'COD' }).click();
  await expect(
    page.getByRole('region', { name: 'COD settlement' }).getByText('Received in full'),
  ).toBeVisible();
  await page.getByRole('tab', { name: 'Returns' }).click();
  await expect(
    page.getByRole('region', { name: 'Returns' }).getByRole('link', { name: 'RT-1001' }),
  ).toBeVisible();
  // M4 F-10: the timeline entry links to the return.
  await page.getByRole('tab', { name: 'Activity' }).click();
  await expect(page.getByRole('link', { name: 'RT-1001: Closed' })).toHaveAttribute(
    'href',
    /\/returns\/[0-9a-f-]{36}$/,
  );
  expect(await scan(page), 'axe: order after the journey').toEqual([]);
});
