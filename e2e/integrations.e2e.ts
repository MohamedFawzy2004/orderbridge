import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  createWorkspace,
  hasHorizontalOverflow,
  registerVerified,
  signIn,
  workspaceBase,
  settleAnimations,
} from './support/helpers';

/**
 * M6 screens (SCR-17 store connections, SCR-18 failed jobs). No real store is reachable from the
 * E2E server, so this proves the screens, not WooCommerce: the empty states, client-side checks,
 * and that the server's address check (SSRF guard, T-031) reaches the right field. The full
 * webhook → order path is covered by the API integration suite and INT-WOO-V01.
 */
test.describe.configure({ mode: 'serial' });

let base = '';
let ownerEmail = '';

const settled = (page: Page) =>
  expect(page.getByRole('status', { name: 'Loading…' })).toHaveCount(0);

const scan = async (page: Page) => {
  await settleAnimations(page);
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} node(s)`);
};

test('owner sees empty store connections and failed jobs, at desktop and phone width', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const owner = await registerVerified(page, 'm6-owner');
  ownerEmail = owner.email;
  await signIn(page, ownerEmail);
  await createWorkspace(page, 'Integrations E2E Store (fictional)');
  base = workspaceBase(page);

  await page.getByRole('navigation').getByRole('link', { name: 'Integrations' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Store connections' })).toBeVisible();
  await settled(page);
  await expect(page.getByText('No store is connected yet.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Connect a store' }).first()).toBeVisible();
  expect(await scan(page)).toEqual([]);

  await page.getByRole('link', { name: 'Failed jobs' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Failed jobs' })).toBeVisible();
  await settled(page);
  await expect(page.getByText('No job needs attention.')).toBeVisible();
  expect(await scan(page)).toEqual([]);

  for (const path of ['integrations', 'integrations/jobs', 'integrations/connect']) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/${path}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await settled(page);
    expect(await hasHorizontalOverflow(page), `${path} at 390px`).toBe(false);
    expect(await scan(page), `${path} at 390px`).toEqual([]);
  }
});

test('connect form: required fields, then the server refuses a loopback address on its field', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, ownerEmail);
  await expect(page).toHaveURL(/\/w\//);
  await page.goto(`${base}/integrations/connect`);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Connect a WooCommerce store' }),
  ).toBeVisible();

  // Client checks: nothing is sent while a field is empty.
  await page.getByRole('button', { name: 'Check and connect' }).click();
  for (const label of [
    'Name',
    'Store address',
    'Consumer key',
    'Consumer secret',
    'Webhook secret',
  ]) {
    await expect(page.getByLabel(label, { exact: true })).toHaveAttribute('aria-invalid', 'true');
  }

  await page.getByLabel('Name', { exact: true }).fill('Fictional Loopback Shop');
  await page.getByLabel('Store address', { exact: true }).fill('https://127.0.0.1');
  await page
    .getByLabel('Consumer key', { exact: true })
    .fill('ck_0000fictionale2ekey00000000000000');
  await page
    .getByLabel('Consumer secret', { exact: true })
    .fill('cs_0000fictionale2esecret000000000000');
  await page.getByRole('button', { name: 'Generate a secret' }).click();
  // A generated secret is shown once, read-only, for copying into WooCommerce (32 base64url chars).
  await expect(page.getByText('A new secret was generated.', { exact: false })).toBeVisible();
  await expect(page.locator('code').filter({ hasText: /^[A-Za-z0-9_-]{32}$/ })).toHaveCount(1);

  const request = page.waitForResponse(
    (r) => r.url().endsWith('/integrations/woocommerce') && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Check and connect' }).click();
  const response = await request;
  expect(response.status()).toBe(422);

  // The refusal is on the address field; the other fields are clean and nothing was saved.
  const storeUrl = page.getByLabel('Store address', { exact: true });
  await expect(storeUrl).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Consumer key', { exact: true })).not.toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(await scan(page)).toEqual([]);

  await page.getByRole('link', { name: 'Back to stores' }).click();
  await settled(page);
  await expect(page.getByText('No store is connected yet.')).toBeVisible();
});
