import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createWorkspace, registerVerified, signIn, workspaceBase } from './support/helpers';

/**
 * Captures M1 evidence screenshots from the RUNNING app with fictional data (CLAUDE.md §9: never
 * fabricate screenshots). Writes PNGs plus a metadata.json naming browser, viewport, commit and time.
 * Opt-in: E2E_SCREENSHOTS=1 npm run test:e2e
 */
test.skip(!process.env.E2E_SCREENSHOTS, 'set E2E_SCREENSHOTS=1 to capture evidence screenshots');

const outDir = resolve(import.meta.dirname, '../docs/milestones/m1-screenshots');

const git = (...args: string[]) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
};

test('capture M1 screens at 1440 and 360 px', async ({ page, browser }) => {
  test.setTimeout(120_000);
  mkdirSync(outDir, { recursive: true });
  const shots: { file: string; viewport: string; screen: string }[] = [];
  const shoot = async (screen: string, width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const file = `${screen}-${width}.png`;
    await page.screenshot({ path: resolve(outDir, file), fullPage: false });
    shots.push({ file, viewport: `${width}x${height}`, screen });
  };

  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: 'Sign in to OrderBridge' })).toBeVisible();
  await shoot('sign-in', 1440, 900);
  await shoot('sign-in', 360, 780);

  await page.setViewportSize({ width: 1440, height: 900 });
  const { email } = await registerVerified(page, 'shots');
  await signIn(page, email);
  await createWorkspace(page, 'Nile Crafts Demo Store (fictional)');
  const base = workspaceBase(page);
  // M3 lands on the Action Center; this M1 evidence set starts on Team.
  await page.goto(`${base}/team`);
  await expect(page.getByRole('heading', { level: 1, name: 'Team' })).toBeVisible();
  await shoot('team', 1440, 900);
  await shoot('team', 360, 780);

  await page.goto(`${base}/audit`);
  await expect(page.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();
  await expect(page.getByRole('status', { name: 'Loading…' })).toHaveCount(0);
  await shoot('audit', 1440, 900);

  // Orders shipped in M2 and shipments in M3: their evidence is in the later screenshot sets.

  const dirty = git('status', '--porcelain') !== '';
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
          ? 'Captured from uncommitted M1 working tree on top of the commit above.'
          : 'Captured from a clean checkout of the commit above.',
        data: 'Fictional users and workspace created by the E2E run against orderbridge_test.',
        locale: 'en-GB',
        timezone: 'Africa/Cairo',
        shots,
      },
      null,
      2,
    ),
  );
});
