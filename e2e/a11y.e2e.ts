import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  createWorkspace,
  registerVerified,
  signIn,
  workspaceBase,
  settleAnimations,
} from './support/helpers';

/**
 * T-053: automated axe scan (WCAG 2.0/2.1/2.2 A and AA rules) of the M1 screens. Automated checks find
 * only part of the issues; the manual keyboard and screen-reader review is reported separately.
 */
const scan = async (page: Page) => {
  await settleAnimations(page);
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} node(s)`);
};

for (const path of ['/sign-in', '/register', '/forgot-password']) {
  test(`no axe violations on ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await scan(page)).toEqual([]);
  });
}

test('no axe violations on onboarding, team, settings and audit', async ({ page }) => {
  const { email } = await registerVerified(page, 'axe');
  await signIn(page, email);
  await expect(page.getByRole('heading', { name: 'Create your workspace' })).toBeVisible();
  expect(await scan(page)).toEqual([]);

  await createWorkspace(page, 'Axe Check Store (fictional)');
  const base = workspaceBase(page);
  for (const [section, heading] of [
    ['team', 'Team'],
    ['settings', 'Settings'],
    ['audit', 'Audit log'],
  ] as const) {
    await page.goto(`${base}/${section}`);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(page.getByRole('status', { name: 'Loading…' })).toHaveCount(0);
    expect(await scan(page), section).toEqual([]);
  }
});
