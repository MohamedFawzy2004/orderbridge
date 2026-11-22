import { expect, test } from '@playwright/test';
import {
  PASSWORD,
  createWorkspace,
  hasHorizontalOverflow,
  registerVerified,
  signIn,
} from './support/helpers';

/**
 * M1 smoke (US-001…US-004; T-035, T-036): register → verify through the mailbox → sign in → create a
 * workspace → sign out → a protected route refuses the old session after reload.
 */
test('owner registers, verifies, signs in, creates a workspace and signs out', async ({ page }) => {
  const { email, name } = await registerVerified(page, 'owner');

  await signIn(page, email);
  await createWorkspace(page, 'Lotus Lane Gifts (fictional)');
  // A new owner is sent to Team to invite people (M1 onboarding).
  await expect(page).toHaveURL(/\/w\/[^/]+\/team$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Team' })).toBeVisible();
  // M3: the workspace index opens the Action Center for every role.
  await page.goto(page.url().replace(/\/team$/, ''));
  await expect(page).toHaveURL(/\/w\/[^/]+\/action-center$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Action Center' })).toBeVisible();
  // Let the first load finish, so only requests made after sign-out are counted below.
  await expect(page.getByRole('status', { name: 'Loading…' })).toHaveCount(0);
  const workspaceUrl = page.url();

  // Regression guard: signing out must not refetch workspace data as a signed-out user.
  const afterLogout: string[] = [];
  page.on('response', (res) => {
    if (res.url().includes('/api/v1/workspaces')) afterLogout.push(`${res.status()} ${res.url()}`);
  });
  await page.getByRole('button', { name: `Account menu for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByText('You signed out.')).toBeVisible();
  expect(afterLogout).toEqual([]);

  // The old session cookie no longer opens the workspace, even on a direct reload.
  await page.goto(workspaceUrl);
  await expect(page).toHaveURL(/\/sign-in$/);
  const me = await page.request.get('/api/v1/auth/session');
  expect(me.status()).toBe(401);
});

test('wrong password shows one neutral message and moves focus to it', async ({ page }) => {
  const { email } = await registerVerified(page, 'wrongpw');
  await signIn(page, email, `${PASSWORD}-wrong`);
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Email or password is incorrect.');
  await expect(alert).toBeFocused();
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue(email);
});

test('keyboard only: sign in without a pointer', async ({ page }) => {
  const { email } = await registerVerified(page, 'keyboard');
  await page.goto('/sign-in');

  const emailField = page.getByLabel('Email', { exact: true });
  for (
    let i = 0;
    i < 6 && !(await emailField.evaluate((el) => el === document.activeElement));
    i++
  ) {
    await page.keyboard.press('Tab');
  }
  await expect(emailField).toBeFocused();
  await page.keyboard.type(email);
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Password', { exact: true })).toBeFocused();
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press('Enter');

  await expect(page.getByRole('heading', { name: 'Create your workspace' })).toBeVisible();
  // Every focused control shows a visible focus indicator (focus-visible ring).
  await page.keyboard.press('Tab');
  const outline = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return 'none';
    const style = getComputedStyle(el);
    return `${style.outlineStyle} ${style.outlineWidth} ${style.boxShadow}`;
  });
  expect(outline).not.toBe('none');
  expect(outline).not.toMatch(/^none 0px none$/);
});

test.describe('360 px layout', () => {
  test.use({ viewport: { width: 360, height: 780 } });

  test('sign-in and the signed-in shell fit without horizontal scrolling', async ({ page }) => {
    await page.goto('/sign-in');
    await expect(page.getByRole('heading', { name: 'Sign in to OrderBridge' })).toBeVisible();
    expect(await hasHorizontalOverflow(page)).toBe(false);

    const { email } = await registerVerified(page, 'mobile');
    await signIn(page, email);
    await createWorkspace(page, 'Delta Weave Co (fictional)');
    await expect(page.getByRole('navigation', { name: 'Main (mobile)' })).toBeVisible();
    expect(await hasHorizontalOverflow(page)).toBe(false);

    // Every member's actions are reachable without sideways scrolling (row-detail list on phones).
    const actions = page.getByRole('button', { name: /^Actions for / });
    await expect(actions).toBeInViewport({ ratio: 1 });
    expect((await actions.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    // A long workspace name truncates instead of running under the account menu.
    const workspaceName = page.getByRole('banner').getByText('Delta Weave Co (fictional)');
    const nameBox = (await workspaceName.boundingBox())!;
    const menuBox = (await page.getByRole('button', { name: /^Account menu for / }).boundingBox())!;
    expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(menuBox.x);

    // Primary touch targets meet the 44 px minimum (docs/04 §8).
    const sizes = await page
      .getByRole('navigation', { name: 'Main (mobile)' })
      .locator('a, button')
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    expect(sizes.length).toBeGreaterThan(0);
    for (const height of sizes) expect(height).toBeGreaterThanOrEqual(44);
  });
});

// M1 UI audit P2-3 / DESIGN_SYSTEM §7: on a touch screen (coarse pointer) every control in the
// shell and on Team is at least 44 px tall; a mouse keeps the compact 36 px density.
test.describe('touch targets on a coarse pointer', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('shell and Team controls are at least 44 px tall', async ({ page }) => {
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    const { email } = await registerVerified(page, 'touch');
    await signIn(page, email);
    await createWorkspace(page, 'Touch Target Traders (fictional)');
    // Measure the shell, not the onboarding form it replaces (WebKit renders it a beat later).
    await expect(page.getByRole('heading', { level: 1, name: 'Team' })).toBeVisible();
    const controls = page.locator('header button, header a, main button, nav a, nav button');
    const heights = await controls.evaluateAll((els) =>
      els
        .filter((el) => (el as HTMLElement).offsetParent !== null)
        .map((el) => ({
          name: el.getAttribute('aria-label') ?? el.textContent?.trim() ?? el.tagName,
          height: el.getBoundingClientRect().height,
        })),
    );
    expect(heights.length).toBeGreaterThan(3);
    for (const { name, height } of heights) expect(height, name).toBeGreaterThanOrEqual(44);
  });
});

test('a fine pointer keeps compact 36 px controls', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/sign-in');
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(false);
  const { email } = await registerVerified(page, 'fine');
  await signIn(page, email);
  await createWorkspace(page, 'Fine Pointer Goods (fictional)');
  const menu = page.getByRole('button', { name: /^Account menu for / });
  expect(Math.round((await menu.boundingBox())!.height)).toBe(36);
});

// CLAUDE.md §9 / NFR-006: the shell at the other required widths (360 px is covered above), plus
// 320 px and 640 px, the CSS widths of a 1280 px screen at 400 % and 200 % zoom (WCAG 1.4.10 reflow).
// Checks page-level horizontal overflow and which navigation pattern is shown. Audit-log column
// visibility on phones is a known open item (M1_UI_AUDIT P2-2) and is not asserted here.
test('responsive shell at 320–1920 px, including 200 % and 400 % zoom widths (T-057)', async ({
  page,
}) => {
  const { email } = await registerVerified(page, 'widths');
  await signIn(page, email);
  await createWorkspace(page, 'Saffron Quay Supplies (fictional)');
  const base = new URL(page.url()).pathname.match(/^\/w\/[^/]+/)![0];

  for (const width of [320, 390, 640, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    for (const screen of ['team', 'settings', 'audit']) {
      await page.goto(`${base}/${screen}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await hasHorizontalOverflow(page), `${screen} at ${width}px`).toBe(false);
      const mobileNav = page.getByRole('navigation', { name: 'Main (mobile)' });
      const sideNav = page.getByRole('navigation', { name: 'Main', exact: true });
      if (width < 768) {
        await expect(mobileNav).toBeVisible();
        await expect(sideNav).toBeHidden();
      } else {
        await expect(sideNav).toBeVisible();
        await expect(mobileNav).toBeHidden();
      }
    }
  }
});
