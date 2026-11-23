import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { manualOrderBody } from '../apps/api/test/fixtures/orders';
import {
  createWorkspace,
  registerVerified,
  signIn,
  workspaceBase,
  settleAnimations,
} from './support/helpers';

/**
 * M3 journeys (docs/10 T-023 UI path, T-054, T-055, T-056). The API runs the outbox relay and
 * exception rules in process (WORKER_IN_PROCESS, e2e/support/server.mjs), so a carrier status
 * imported through the UI raises a real DELIVERY_FAILED issue. Fictional data only; no provider is
 * contacted. The screen-reader part of T-056 is manual and NOT covered here: these tests check the
 * live-region roles and text, not what a screen reader speaks.
 */
test.describe.configure({ mode: 'serial' });

let ownerEmail = '';
let base = '';
let issuePath = '';

const settled = (page: Page) =>
  expect(page.getByRole('status', { name: 'Loading…' })).toHaveCount(0);

const scan = async (page: Page) => {
  await settleAnimations(page);
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} node(s)`);
};

async function tabTo(page: Page, target: Locator, max = 80) {
  for (let i = 0; i < max; i += 1) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target, 'reachable with Tab').toBeFocused();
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
  expect(res.status(), await res.text()).toBeLessThan(300);
  return (await res.json()).data;
}

test('carrier status import through the UI raises a delivery-failed issue (T-023 UI path)', async ({
  page,
}) => {
  const owner = await registerVerified(page, 'm3-owner');
  ownerEmail = owner.email;
  await signIn(page, ownerEmail);
  await createWorkspace(page, 'Action Center E2E Store (fictional)');
  // Onboarding lands on Team; the workspace index then opens the Action Center (M3).
  await expect(page).toHaveURL(/\/team$/);
  await page.goto(workspaceBase(page));
  await expect(page).toHaveURL(/\/action-center$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Action Center' })).toBeVisible();
  await settled(page);
  expect(await scan(page), 'empty Action Center').toEqual([]);
  base = workspaceBase(page);
  const api = new URL(base).pathname.replace(/^\/w/, '/api/v1/workspaces');

  // A confirmed order (API set-up; the order screens are covered by orders.e2e.ts).
  const created = await apiPost(page, `${api}/orders`, manualOrderBody());
  await apiPost(page, `${api}/orders/${created.id}/transitions`, {
    to: 'CONFIRMED',
    expectedVersion: created.version,
  });

  // Carrier and its status codes, through the UI.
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
  expect(await scan(page), 'status mapping editor').toEqual([]);

  // Shipment on the order.
  await page.goto(`${base}/orders/${created.id}?tab=shipments`);
  await page.getByRole('button', { name: 'Add shipment' }).click();
  const addShipment = page.getByRole('dialog', { name: 'Add a shipment' });
  await addShipment.getByLabel('Carrier').selectOption({ label: 'Fictional Courier' });
  await addShipment.getByLabel('Tracking number').fill('FXE2E0001');
  await addShipment.getByRole('button', { name: 'Add shipment' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Shipment added.' })).toBeVisible();

  // Carrier status file through the import wizard: picked up, out for delivery, then failed (a new
  // shipment cannot jump from CREATED straight to OUT_FOR_DELIVERY, docs/02 §6.2).
  await page.goto(`${base}/shipments/import`);
  await page.getByLabel('Carrier').selectOption({ label: 'Fictional Courier' });
  const now = Date.now();
  const csv = [
    'tracking_number,status,occurred_at',
    `FXE2E0001,PICKED,${new Date(now - 3 * 3_600_000).toISOString()}`,
    `FXE2E0001,OFD,${new Date(now - 2 * 3_600_000).toISOString()}`,
    `FXE2E0001,FAILED,${new Date(now - 3_600_000).toISOString()}`,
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
  await page.getByRole('button', { name: 'Import events' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Imported 3 events: 3 applied' }),
  ).toBeVisible();

  // The in-process worker raises the issue; the Action Center shows it after a refresh.
  await page.goto(`${base}/action-center`);
  // Reload until the worker's issue is listed; each reload waits for the list to load before
  // counting (a bare count() right after reload always sees the loading state).
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('row', { name: /Delivery failed/ })).toHaveCount(1, {
      timeout: 3_000,
    });
  }).toPass({ timeout: 30_000 });
  expect(await scan(page), 'Action Center with one issue').toEqual([]);
});

test('keyboard-only triage: open, focus return, claim, start, resolve (T-054, T-055, T-056)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, ownerEmail);
  await expect(page).toHaveURL(/\/action-center$/);
  await settled(page);
  const row = page.getByRole('row', { name: /Delivery failed/ });
  await expect(row).toBeVisible();

  // j focuses the first issue; Enter opens it in the drawer with focus on its heading.
  await page.keyboard.press('j');
  await expect(row).toBeFocused();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog', { name: /^Issue EX-\d+$/ });
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(/\/action-center\/[0-9a-f-]{36}$/);
  issuePath = new URL(page.url()).pathname;
  // The visible issue title, not the drawer's visually hidden dialog label.
  await expect(drawer.getByRole('heading', { level: 2, name: /Delivery failed/ })).toBeFocused();
  expect(await scan(page), 'drawer').toEqual([]);

  // T-055: focus stays inside the drawer, Esc closes it and focus returns to the row.
  for (let i = 0; i < 30; i += 1) {
    await page.keyboard.press('Tab');
    expect(
      await drawer.evaluate((el) => el.contains(document.activeElement)),
      'focus trapped in the drawer',
    ).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(/\/action-center$/);
  await expect(row).toBeFocused();

  // Reopen and work the issue with the keyboard only.
  await page.keyboard.press('Enter');
  await expect(drawer).toBeVisible();
  await tabTo(page, drawer.getByRole('button', { name: 'Claim' }));
  await page.keyboard.press('Enter');
  // T-056: results are announced in a polite status region (role=status), never only by colour.
  await expect(drawer.getByRole('status').filter({ hasText: 'Saved: Claim.' })).toBeVisible();

  await tabTo(page, drawer.getByRole('button', { name: 'Start work' }));
  await page.keyboard.press('Enter');
  await expect(drawer.getByRole('status').filter({ hasText: 'Saved: Start work.' })).toBeVisible();

  await tabTo(page, drawer.getByRole('button', { name: 'Resolve…' }));
  await page.keyboard.press('Enter');
  const resolve = page.getByRole('dialog', { name: 'Resolve the issue' });
  await expect(resolve).toBeVisible();
  // T-055: focus moves into the dialog when it opens.
  expect(await resolve.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await tabTo(page, resolve.getByLabel('Resolution'));
  await resolve
    .getByLabel('Resolution')
    .selectOption({ label: 'Customer contacted, redelivery arranged' });
  await tabTo(page, resolve.getByLabel('Note'));
  await page.keyboard.type('Fictional customer reached by phone; redelivery booked.');
  await tabTo(page, resolve.getByRole('button', { name: 'Save' }));
  await page.keyboard.press('Enter');
  await expect(resolve).toBeHidden();
  await expect(drawer.getByRole('status').filter({ hasText: /^Saved: Resolve/ })).toBeVisible();
  await expect(drawer.getByText('Resolved', { exact: true }).first()).toBeVisible();

  // Esc returns to the list; the resolved issue has left "All open".
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(page.getByRole('row', { name: /Delivery failed/ })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'All open (0)' })).toBeVisible();
});

test('below 1024 px an issue opens as its own page and the shortcut list is a labelled dialog', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, ownerEmail);
  await expect(page).toHaveURL(/\/action-center$/);
  // The URL changes before the lazy page renders (a router transition keeps the redirect's empty
  // outlet on screen meanwhile). Shortcuts belong to the page, so wait for the page, not the URL.
  await expect(page.getByRole('heading', { level: 1, name: 'Action Center' })).toBeVisible();
  await settled(page);
  await page.keyboard.press('?');
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(help).toBeVisible();
  expect(await scan(page), 'shortcut dialog').toEqual([]);
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
    'no horizontal page scroll at 390 px',
  ).toBe(false);

  // The same deep link opens a page, not a drawer: the issue title is the page's h1, with focus.
  await page.goto(issuePath);
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await settled(page);
  expect(await scan(page), 'issue page at 390 px').toEqual([]);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
    'no horizontal page scroll on the issue page',
  ).toBe(false);
  await page.getByRole('link', { name: 'Back to Action Center' }).click();
  await expect(page).toHaveURL(/\/action-center$/);
});
