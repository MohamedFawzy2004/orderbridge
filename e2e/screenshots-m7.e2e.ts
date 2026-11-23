import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { manualOrderBody } from '../apps/api/test/fixtures/orders';
import {
  createWorkspace,
  hasHorizontalOverflow,
  registerVerified,
  settleAnimations,
  signIn,
  workspaceBase,
} from './support/helpers';

/**
 * M7 slice 12 — premium UI acceptance evidence from the RUNNING app with fictional data
 * (CLAUDE.md §9: never fabricate screenshots). For each main screen it captures PNGs at 360, 390,
 * 768, 1024, 1440 and 1920 px and records, without stopping at the first problem:
 *  - horizontal page overflow at every width, and at 720 and 320 CSS px (the CSS-pixel widths of
 *    a 1440 px window at 200 % zoom and of a 1280 px window at 400 % zoom, WCAG 1.4.10);
 *  - axe (WCAG 2.2 AA tags) at 1440 and 390 px, with the account menu, the workspace menu, the
 *    phone "More" sheet and the collapsed sidebar open;
 *  - keyboard: skip link first, then a visible focus indicator on the next 25 Tab stops;
 *  - reduced motion: finite animations still running after load with prefers-reduced-motion;
 *  - an RTL smoke on four screens (dir="rtl" on <html>; the copy stays English, no Arabic
 *    translation exists yet).
 * The findings go to metadata.json and the test fails at the end if any were recorded.
 * Opt-in, and only this file:
 *   E2E_SCREENSHOTS=1 npx playwright test e2e/screenshots-m7.e2e.ts
 */
test.skip(!process.env.E2E_SCREENSHOTS, 'set E2E_SCREENSHOTS=1 to capture evidence screenshots');

const outDir = resolve(import.meta.dirname, '../docs/milestones/m7-screenshots');
const WIDTHS: [number, number][] = [
  [360, 780],
  [390, 844],
  [768, 1024],
  [1024, 768],
  [1440, 900],
  [1920, 1080],
];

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

const settled = (p: Page) => expect(p.getByRole('status', { name: 'Loading…' })).toHaveCount(0);

async function axe(page: Page): Promise<string[]> {
  await settleAnimations(page);
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return result.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} node(s)`);
}

test('M7 premium UI acceptance capture', async ({ page, browser }) => {
  test.setTimeout(900_000);
  // A stuck step fails in 30 s instead of using up the whole budget.
  page.setDefaultTimeout(30_000);
  mkdirSync(outDir, { recursive: true });
  const shots: { file: string; viewport: string; screen: string }[] = [];
  const findings: string[] = [];
  const checks: Record<string, string> = {};

  const shoot = async (screen: string, width: number, height: number, fullPage = true) => {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
    await settled(page);
    await settleAnimations(page);
    if (await hasHorizontalOverflow(page)) findings.push(`overflow: ${screen} at ${width} px`);
    const file = `${screen}-${width}.png`;
    await page.screenshot({ path: resolve(outDir, file), fullPage });
    shots.push({ file, viewport: `${width}x${height}${fullPage ? ' (full page)' : ''}`, screen });
  };
  const scanAt = async (label: string, width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    await settled(page);
    const v = await axe(page);
    checks[`axe ${label} @${width}`] = v.length ? v.join('; ') : 'no violations';
    for (const x of v) findings.push(`axe ${label} @${width}: ${x}`);
  };

  // ---------- Fictional data ----------
  await page.setViewportSize({ width: 1440, height: 900 });
  const { email } = await registerVerified(page, 'shots-m7');
  await signIn(page, email);
  await createWorkspace(page, 'Nile Crafts Demo Store (fictional)');
  const base = workspaceBase(page);
  const api = new URL(base).pathname.replace(/^\/w/, '/api/v1/workspaces');

  const customers = [
    'Salma Fictional',
    'Karim Example',
    'Mona Sample',
    'Omar Placeholder',
    'Hana Invented',
    'Youssef Demo',
  ];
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
    // The last order stays new, so the intake chart has more than one state.
    if (index < 5) {
      for (const to of ['CONFIRMED', 'PROCESSING']) {
        order = await call(page, 'POST', `${api}/orders/${order.id}/transitions`, {
          to,
          expectedVersion: order.version,
        });
      }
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
    ['FAILED', 'Delivery failed'],
    ['DLV', 'Delivered'],
  ] as const) {
    await page.getByRole('button', { name: 'Add a code' }).click();
    await page.getByLabel('Carrier code').last().fill(code);
    await page.getByLabel('OrderBridge status').last().selectOption({ label: status });
  }
  await page.getByRole('button', { name: 'Save as version 1' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Version 1 saved.' })).toBeVisible();
  const carrierAccountId = (await call(page, 'GET', `${api}/carrier-accounts`))[0].id as string;

  // Shipments: two delivered, one failed delivery (raises an issue), one out for delivery, one
  // picked up. Invented tracking numbers.
  const now = Date.now();
  const at = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString();
  const plan: [string, number][][] = [
    [
      ['PICKED', 96],
      ['OFD', 80],
      ['DLV', 72],
    ],
    [
      ['PICKED', 90],
      ['OFD', 70],
      ['DLV', 60],
    ],
    [
      ['PICKED', 60],
      ['OFD', 40],
      ['FAILED', 30],
    ],
    [
      ['PICKED', 30],
      ['OFD', 6],
    ],
    [['PICKED', 4]],
  ];
  const rows = ['tracking_number,status,occurred_at'];
  for (const [index, events] of plan.entries()) {
    const tracking = `FXM7S${index + 1}`;
    await call(page, 'POST', `${api}/orders/${orders[index]!.id}/shipments`, {
      carrierAccountId,
      trackingNumber: tracking,
    });
    for (const [code, hoursAgo] of events) rows.push(`${tracking},${code},${at(hoursAgo)}`);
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
  await expect(
    page.getByRole('status').filter({ hasText: `Imported ${rows.length - 1} events` }),
  ).toBeVisible();

  // The worker raises the failed-delivery issue.
  await page.goto(`${base}/action-center`);
  await expect(async () => {
    await page.reload();
    await settled(page);
    await expect(page.getByRole('row', { name: /Delivery failed/ })).toHaveCount(1, {
      timeout: 3_000,
    });
  }).toPass({ timeout: 30_000 });

  // COD statement: one exact line and one short line, left as a draft that needs review.
  await page.goto(`${base}/cod/import`);
  await page.getByLabel('Carrier account').selectOption({ label: 'Fictional Courier' });
  await page.getByLabel('Statement file (CSV)').setInputFiles({
    name: 'fictional-remittance.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'statement_line_id,tracking_number,collected_amount,fee,net_remitted,currency',
        'M7-1,FXM7S1,1000.00,50.00,950.00,EGP',
        'M7-2,FXM7S2,1000.00,50.00,600.00,EGP',
      ].join('\n'),
      'utf8',
    ),
  });
  await page.getByRole('button', { name: 'Upload' }).click();
  await page.getByRole('button', { name: 'Check rows' }).click();
  await page.getByRole('button', { name: 'Import 2 lines' }).click();
  await expect(page).toHaveURL(/\/cod\/statements\/[^/]+$/);
  const statementPath = new URL(page.url()).pathname;

  // A return on the first delivered order, approved and on its way back.
  await page.goto(`${base}/orders/${orders[0]!.id}?tab=returns`);
  await settled(page);
  await page.getByRole('link', { name: 'Start a return' }).click();
  await page.getByLabel('Units to return for Fictional mug').fill('1');
  await page.getByLabel('Reason for Fictional mug').selectOption({ label: 'Defective' });
  await page.getByRole('button', { name: 'Send for review' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'RT-1001' })).toBeFocused();
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Approve: saved.')).toBeVisible();
  const returnPath = new URL(page.url()).pathname;

  // ---------- Screens at every width ----------
  const screens: [string, string, boolean][] = [
    ['overview', `${base}/overview`, true],
    ['action-center', `${base}/action-center`, true],
    ['orders', `${base}/orders`, true],
    ['order-detail', `${base}/orders/${orders[0]!.id}`, true],
    ['shipments', `${base}/shipments`, false],
    ['returns', `${base}/returns`, true],
    ['return-detail', new URL(returnPath, base).href, false],
    ['cod-statements', `${base}/cod`, false],
    ['cod-statement', new URL(statementPath, base).href, true],
    ['integrations', `${base}/integrations`, false],
    ['team', `${base}/team`, false],
    ['settings', `${base}/settings`, false],
    ['audit', `${base}/audit`, false],
  ];
  for (const [name, url, everyWidth] of screens) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(url);
    await settled(page);
    const widths = everyWidth ? WIDTHS : WIDTHS.filter(([w]) => w === 390 || w === 1440);
    for (const [w, h] of widths) await shoot(name, w, h);
    await scanAt(name, 1440, 900);
    await scanAt(name, 390, 844);
  }

  // Action Center detail (M3 F-20 readable evidence).
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/action-center`);
  await settled(page);
  // j focuses the first issue, Enter opens it in the drawer (as in action-center.e2e).
  await expect(page.getByRole('row', { name: /Delivery failed/ })).toBeVisible();
  await page.keyboard.press('j');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: /^Issue EX-\d+$/ })).toBeVisible();
  await settled(page);
  await shoot('action-center-detail', 1440, 900);
  await shoot('action-center-detail', 390, 844);
  await scanAt('action-center-detail', 1440, 900);

  // ---------- Zoom reflow (CSS-pixel equivalents) ----------
  for (const [name, url] of screens.filter(([, , every]) => every)) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(url);
    await settled(page);
    for (const [w, h, label] of [
      [720, 450, '200pct'],
      [320, 256, '400pct'],
    ] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(200);
      await settled(page);
      const over = await hasHorizontalOverflow(page);
      checks[`reflow ${name} ${label}`] = over ? 'HORIZONTAL OVERFLOW' : 'no page overflow';
      if (over) findings.push(`reflow: ${name} at ${label} (${w} CSS px)`);
    }
  }
  await page.goto(`${base}/overview`);
  await settled(page);
  await shoot('zoom400-overview', 320, 256);
  await page.goto(`${base}/orders/${orders[0]!.id}`);
  await settled(page);
  await shoot('zoom400-order-detail', 320, 256);

  // ---------- Shell: menus, phone sheet, collapsed sidebar ----------
  // A second membership, so the workspace switcher renders as a menu.
  await call(page, 'POST', '/api/v1/workspaces', { name: 'Second Demo Store (fictional)' });
  await page.goto(`${base}/overview`);
  await settled(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: /^Account menu for/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible();
  await shoot('menu-account', 1440, 900, false);
  await scanAt('account menu open', 1440, 900);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Switch workspace:/ }).click();
  await expect(page.getByRole('menuitem', { name: /Second Demo Store/ })).toBeVisible();
  await shoot('menu-workspace', 1440, 900, false);
  await scanAt('workspace menu open', 1440, 900);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Collapse navigation' }).click();
  await shoot('sidebar-collapsed', 1440, 900, false);
  await scanAt('sidebar collapsed', 1440, 900);
  await page.getByRole('button', { name: 'Expand navigation' }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'More' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await shoot('phone-more-sheet', 390, 844, false);
  await scanAt('phone more sheet', 390, 844);
  await page.keyboard.press('Escape');

  // ---------- Keyboard ----------
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/overview`);
  await settled(page);
  await page.keyboard.press('Tab');
  const firstStop = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
  checks['keyboard first Tab stop'] = firstStop;
  if (firstStop !== 'Skip to main content') findings.push(`keyboard: first stop is "${firstStop}"`);
  await shoot('keyboard-skip-link', 1440, 900, false);
  let invisible = 0;
  for (let i = 0; i < 25; i += 1) {
    await page.keyboard.press('Tab');
    const visible = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return true;
      const s = getComputedStyle(el);
      const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0;
      const ring = s.boxShadow !== 'none';
      return outline || ring;
    });
    if (!visible) invisible += 1;
  }
  checks['keyboard 25 Tab stops without a visible indicator'] = String(invisible);
  if (invisible) findings.push(`keyboard: ${invisible} of 25 Tab stops had no visible focus`);

  // ---------- Reduced motion (T-059) ----------
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${base}/overview`);
  await settled(page);
  await page.waitForTimeout(100);
  const moving = await page.evaluate(
    () =>
      document
        .getAnimations()
        .filter(
          (a) =>
            a.playState === 'running' &&
            a.effect?.getComputedTiming().iterations !== Infinity &&
            Number(a.effect?.getComputedTiming().duration ?? 0) > 20,
        ).length,
  );
  checks['reduced motion: finite animations running after load'] = String(moving);
  if (moving) findings.push(`reduced motion: ${moving} animation(s) still running`);
  await shoot('reduced-motion-overview', 1440, 900, false);
  await page.emulateMedia({ reducedMotion: null });

  // ---------- RTL smoke ----------
  for (const [name, url] of [
    ['overview', `${base}/overview`],
    ['orders', `${base}/orders`],
    ['order-detail', `${base}/orders/${orders[0]!.id}`],
    ['action-center', `${base}/action-center`],
  ] as const) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(url);
    await settled(page);
    await page.evaluate(() => document.documentElement.setAttribute('dir', 'rtl'));
    await shoot(`rtl-${name}`, 1440, 900, false);
    await shoot(`rtl-${name}`, 390, 844, false);
  }

  // The capture's own output folder does not count as a code change.
  const dirty = git('status', '--porcelain', '--', '.', ':!docs/milestones/m7-screenshots') !== '';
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
        data: 'Fictional owner, two workspaces, six orders with invented customers, one fictional carrier, an invented 13-row status file (one failed delivery raising an issue), an invented 2-line remittance statement left in draft and one approved return, created by this run against orderbridge_test. No money moved.',
        method:
          'Zoom is checked as CSS-pixel width (200 % of 1440 = 720 px; 400 % of 1280 = 320 px), not by browser zoom. RTL is dir="rtl" on <html> with English copy.',
        locale: 'en-GB',
        timezone: 'Africa/Cairo',
        checks,
        findings,
        shots,
      },
      null,
      2,
    ),
  );
  expect(findings, 'acceptance findings (see metadata.json)').toEqual([]);
});
