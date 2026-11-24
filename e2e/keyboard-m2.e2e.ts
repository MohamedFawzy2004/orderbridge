import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { smallCsv } from '../apps/api/test/fixtures/orders';
import {
  createWorkspace,
  hasHorizontalOverflow,
  registerVerified,
  signIn,
  workspaceBase,
  settleAnimations,
} from './support/helpers';

/**
 * M2 keyboard-only journeys and RTL / text-size smoke checks (M2 final hardening, docs/10 §3).
 * After the starting page load, every step below uses the keyboard only (Tab, typing, Enter,
 * Space, Escape); no clicks. The RTL and text-size tests are AUTOMATED SMOKE CHECKS: they force
 * `dir="rtl"` or a 200 % root font size and look for layout breakage and axe violations. They are
 * not a manual RTL review, not real browser zoom and not a screen-reader test.
 */
test.describe.configure({ mode: 'serial' });

let ownerEmail = '';
let workspaceUrl = '';
let orderUrl = '';

// WebKit follows Safari's default keyboard model: Tab reaches form fields only, never links or
// buttons, and Playwright's Windows WebKit has no Option+Tab. These keyboard-only journeys run on
// Chromium and Firefox; on WebKit they are reported as skipped, not passed (HB-3, M7).
test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Safari Tab model: links not in Tab order',
);

const settled = (page: Page) =>
  expect(page.getByRole('status', { name: 'Loading…' })).toHaveCount(0);

const scan = async (page: Page) => {
  await settleAnimations(page);
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} node(s)`);
};

/**
 * Presses Tab (or Shift+Tab) until `target` has focus. Fails if it is not reachable within `max`
 * presses. Firefox does not wrap from the last control back to the top of the page, so a control
 * earlier in the page is reached backwards.
 */
async function tabTo(page: Page, target: Locator, max = 80, key: 'Tab' | 'Shift+Tab' = 'Tab') {
  for (let i = 0; i < max; i += 1) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press(key);
  }
  await expect(target, 'reachable with Tab').toBeFocused();
}

/** Tabs to a field and replaces its value by typing. */
async function typeInto(page: Page, target: Locator, text: string) {
  await tabTo(page, target);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(text);
}

test('keyboard only: create a manual order, with the error summary first', async ({ page }) => {
  const owner = await registerVerified(page, 'kb-owner');
  ownerEmail = owner.email;
  await signIn(page, ownerEmail);
  await createWorkspace(page, 'Keyboard Store (fictional)');
  workspaceUrl = workspaceBase(page);
  await page.goto(`${workspaceUrl}/orders`);
  await expect(page.getByRole('heading', { level: 1, name: 'Orders' })).toBeVisible();
  await settled(page);

  await tabTo(page, page.getByRole('link', { name: 'New order' }));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'New order' })).toBeVisible();
  // Focus starts at the new page's content, not on a control that no longer exists.
  await expect(page.locator('#main')).toBeFocused();

  // Saving an empty form moves focus to the error summary (SCR-07 keyboard rule).
  await tabTo(page, page.getByRole('button', { name: 'Save draft' }));
  await page.keyboard.press('Enter');
  const summary = page.getByRole('alert').filter({ hasText: 'There is a problem' });
  await expect(summary).toBeFocused();

  await typeInto(page, page.getByLabel('Customer name'), 'Keyboard Customer');
  await typeInto(page, page.getByLabel('Phone'), '01001234567');
  await typeInto(page, page.getByLabel('Street address'), '7 Fictional Lane');
  await typeInto(page, page.getByLabel('City'), 'Heliopolis');
  await typeInto(page, page.getByLabel('Governorate'), 'Cairo');
  await typeInto(page, page.getByLabel('Item name'), 'Fictional lamp');
  await typeInto(page, page.getByLabel('Quantity'), '3');
  await typeInto(page, page.getByLabel('Unit price (EGP)'), '120.50');
  await typeInto(page, page.getByLabel('Shipping charged to customer (EGP)'), '40');
  await tabTo(page, page.getByRole('button', { name: 'Set COD due to the order total' }));
  await page.keyboard.press('Enter');
  await expect(page.getByText('COD due plus prepaid equals the order total.')).toBeVisible();

  await tabTo(page, page.getByRole('button', { name: 'Save draft' }));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: /^Order #\d+$/ })).toBeVisible();
  await expect(page.locator('#main')).toBeFocused();
  orderUrl = page.url();
  // 3 × 120.50 + 40.00 = 401.50
  await expect(
    page.getByRole('region', { name: 'Money' }).getByText('EGP 401.50').first(),
  ).toBeVisible();

  // A status change and a note, still by keyboard.
  await tabTo(page, page.getByRole('button', { name: 'Move to Confirmed' }));
  await page.keyboard.press('Enter');
  await expect(page.getByText('Status changed to Confirmed.')).toBeVisible();
  // The pressed button is gone with the new status; focus stays in the actions panel, not on the
  // page body.
  await expect(page.getByRole('heading', { name: 'Status actions' })).toBeFocused();
  // Notes live in the Activity tab, above the actions: one Tab stop for the tab list, End selects
  // the last tab.
  await tabTo(page, page.getByRole('tab', { name: 'Overview' }), 80, 'Shift+Tab');
  await page.keyboard.press('End');
  await expect(page.getByRole('tab', { name: 'Activity' })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Activity' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await typeInto(page, page.getByLabel('Add a note'), 'Called by keyboard (fictional).');
  await tabTo(page, page.getByRole('button', { name: 'Add note' }));
  await page.keyboard.press('Enter');
  await expect(page.getByText('Note added.')).toBeVisible();
});

test('keyboard only: CSV import with a saved mapping, from upload to result', async ({ page }) => {
  await signIn(page, ownerEmail);
  await expect(page).not.toHaveURL(/\/sign-in/);
  await page.goto(`${workspaceUrl}/orders/import`);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Import orders from CSV' }),
  ).toBeVisible();

  // The file input opens the system file dialog from the keyboard (Space); Playwright answers it.
  await tabTo(page, page.getByLabel('CSV file'));
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.keyboard.press('Space'),
  ]);
  await chooser.setFiles({
    name: 'keyboard-orders.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(smallCsv('KB', 4), 'utf8'),
  });
  await tabTo(page, page.getByRole('button', { name: 'Upload file' }));
  await page.keyboard.press('Enter');

  // Each step change moves focus to the step heading.
  await expect(page.getByRole('heading', { level: 2, name: 'Encoding and columns' })).toBeFocused();

  // Save the suggested mapping for next time (DR-034); Enter submits only the save form.
  await typeInto(page, page.getByLabel('Name for this mapping'), 'Keyboard export');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Saved "Keyboard export" as version 1.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Encoding and columns' })).toBeVisible();
  await expect(page.getByLabel('Saved mapping', { exact: true })).toHaveValue(/.+/);
  await expect(page.getByText('Using "Keyboard export", version 1.')).toBeVisible();

  await tabTo(page, page.getByRole('button', { name: 'Check rows' }));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: 'Preview' })).toBeFocused();
  await expect(
    page.getByText('Checked 4 rows: 4 ready to import, 0 with errors, 0 duplicates.'),
  ).toHaveAttribute('role', 'status');

  await tabTo(page, page.getByRole('button', { name: 'Continue' }));
  await page.keyboard.press('Enter');
  const importButton = page.getByRole('button', { name: 'Import 4 orders' });
  await expect(importButton).toBeVisible();
  await tabTo(page, importButton);
  await page.keyboard.press('Enter');
  await expect(page.getByText('4 orders imported.', { exact: false })).toBeVisible();
  await expect(page.getByText('4 orders imported from 4 rows.')).toHaveAttribute('role', 'status');

  // The batch records which saved mapping version it used.
  const batchId = new URL(page.url()).searchParams.get('batch');
  const api = `/api/v1${new URL(workspaceUrl).pathname.replace(/^\/w/, '/workspaces')}`;
  const batch = await (await page.request.get(`${api}/imports/${batchId}`)).json();
  expect(batch.data.mappingProfile).toMatchObject({ name: 'Keyboard export', version: 1 });
});

test('keyboard only: leaving an unfinished import asks first; Escape stays', async ({ page }) => {
  await signIn(page, ownerEmail);
  await expect(page).not.toHaveURL(/\/sign-in/);
  await page.goto(`${workspaceUrl}/orders/import`);
  await page.getByLabel('CSV file').setInputFiles({
    name: 'leave.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(smallCsv('LV', 1), 'utf8'),
  });
  await tabTo(page, page.getByRole('button', { name: 'Upload file' }));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: 'Encoding and columns' })).toBeFocused();

  // Shift+Tab back into the navigation and follow the Orders link.
  const ordersLink = page.getByRole('navigation', { name: 'Main' }).getByRole('link', {
    name: 'Orders',
  });
  for (let i = 0; i < 40; i += 1) {
    if (await ordersLink.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press('Shift+Tab');
  }
  await expect(ordersLink).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Leave this import?' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/orders\/import\?batch=/);
  await expect(ordersLink).toBeFocused();
});

test('timeline pages older events by keyboard (DR-035b)', async ({ page }) => {
  await signIn(page, ownerEmail);
  await expect(page).not.toHaveURL(/\/sign-in/);
  const api = new URL(orderUrl).pathname.replace(/^\/w/, '/api/v1/workspaces');
  // 60 fictional notes through the API (the page shows 50 per page).
  const session = await (await page.request.get('/api/v1/auth/session')).json();
  const csrf = session.data.csrfToken as string;
  for (let i = 0; i < 60; i += 1) {
    const res = await page.request.post(`${api}/notes`, {
      data: { body: `Bulk fictional note ${i + 1}` },
      headers: {
        'Idempotency-Key': crypto.randomUUID(),
        'X-OB-CSRF': csrf,
        Origin: new URL(orderUrl).origin,
      },
    });
    expect(res.status(), await res.text()).toBe(201);
  }
  await page.goto(`${orderUrl}?tab=activity`);
  const timeline = page.getByRole('region', { name: 'Timeline' });
  await expect(timeline.getByRole('listitem')).toHaveCount(50);
  await tabTo(page, page.getByRole('button', { name: 'Show older events' }), 200);
  await page.keyboard.press('Enter');
  // 60 notes + created + confirmed + the earlier note = 63 events.
  await expect(timeline.getByRole('listitem')).toHaveCount(63);
  await expect(page.getByRole('button', { name: 'Show older events' })).toHaveCount(0);
  await expect(page.getByText('63 events shown')).toHaveAttribute('role', 'status');
});

test('RTL smoke (automated, not a manual RTL review, T-058): order screens mirror without overflow', async ({
  page,
}) => {
  await signIn(page, ownerEmail);
  await expect(page).not.toHaveURL(/\/sign-in/);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ['/orders', '/orders/new', '/orders/import', new URL(orderUrl).pathname]) {
      await page.goto(path.startsWith('/w/') ? path : `${workspaceUrl}${path}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await settled(page);
      await page.evaluate(() => {
        document.documentElement.dir = 'rtl';
      });
      expect(await hasHorizontalOverflow(page), `${path} rtl ${width}px`).toBe(false);
      if (width === 1440) {
        // The start-side navigation moves to the right edge.
        const nav = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
        expect(nav && nav.x > width / 2, `${path}: nav on the right in RTL`).toBe(true);
        const heading = await page.getByRole('heading', { level: 1 }).boundingBox();
        const navBox = nav!;
        expect(
          heading && heading.x + heading.width <= navBox.x + 1,
          `${path}: heading starts at the right`,
        ).toBe(true);
      }
      expect(await scan(page), `${path} rtl ${width}px`).toEqual([]);
    }
  }
});

test('text-size smoke (automated): 200 % root font size keeps order screens usable at 1280 px', async ({
  page,
}) => {
  await signIn(page, ownerEmail);
  await expect(page).not.toHaveURL(/\/sign-in/);
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const path of ['/orders', '/orders/new', '/orders/import', new URL(orderUrl).pathname]) {
    await page.goto(path.startsWith('/w/') ? path : `${workspaceUrl}${path}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await settled(page);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    expect(await hasHorizontalOverflow(page), `${path} at 200 % text`).toBe(false);
    await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
  }
});
