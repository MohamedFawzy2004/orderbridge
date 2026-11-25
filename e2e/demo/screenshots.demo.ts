import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { hasHorizontalOverflow, settleAnimations } from '../support/helpers';
import { demoEmail, demoPassword, resetDemo, startDemo, stopDemo } from './demo-server';

/**
 * M8 Phase 4 evidence: the ten signature surfaces of the running fictional demo (CLAUDE.md §9:
 * never fabricate screenshots). The demo is reset first, so every capture shows the same seed.
 * For each screen: PNGs at 360/390/768/1024/1440/1920 px (or 390 and 1440 for secondary screens),
 * page overflow at every width and at 720/320 CSS px (200 %/400 % zoom), axe (WCAG 2.2 AA tags) at
 * 1440 and 390 px; then keyboard (skip link, visible focus on 25 Tab stops), reduced motion and an
 * RTL smoke (dir="rtl", English copy). Findings go to metadata.json; the test fails if any exist.
 * Final closure: clean viewport captures at 1440x900 and 1920x1080 for every main screen, and
 * element captures of the Overview's map modes, a selected governorate and its drill-down, the
 * status flow and the carrier heatmap.
 * Opt-in:  DEMO_SCREENSHOTS=1 [SCREENSHOT_SET=<folder>] npx playwright test -c playwright.demo.config.ts screenshots
 */
test.skip(!process.env.DEMO_SCREENSHOTS, 'set DEMO_SCREENSHOTS=1 to capture evidence screenshots');

// SCREENSHOT_SET picks the folder under docs/milestones, so a new capture never overwrites an
// earlier baseline (the premium redesign writes `redesign-screenshots`).
const outDir = resolve(
  import.meta.dirname,
  '../../docs/milestones',
  process.env.SCREENSHOT_SET ?? 'm8-screenshots',
);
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

const settled = (p: Page) => expect(p.getByRole('status', { name: 'Loading…' })).toHaveCount(0);

test.beforeAll(async () => {
  resetDemo();
  await startDemo();
});
test.afterAll(async () => {
  await stopDemo();
});

test('M8 premium UI capture on the fictional demo', async ({ page, browser }) => {
  test.setTimeout(900_000);
  page.setDefaultTimeout(30_000);
  mkdirSync(outDir, { recursive: true });
  const shots: { file: string; viewport: string; screen: string }[] = [];
  const findings: string[] = [];
  const checks: Record<string, string> = {};

  const shoot = async (
    screen: string,
    width: number,
    height: number,
    fullPage = true,
    file = `${screen}-${width}.png`,
  ) => {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
    await settled(page);
    await settleAnimations(page);
    if (await hasHorizontalOverflow(page)) findings.push(`overflow: ${screen} at ${width} px`);
    await page.screenshot({ path: resolve(outDir, file), fullPage });
    shots.push({ file, viewport: `${width}x${height}${fullPage ? ' (full page)' : ''}`, screen });
  };
  const scanAt = async (label: string, width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    await settled(page);
    await settleAnimations(page);
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const v = result.violations.map((x) => `${x.id} (${x.impact}): ${x.nodes.length} node(s)`);
    checks[`axe ${label} @${width}`] = v.length ? v.join('; ') : 'no violations';
    for (const x of v) findings.push(`axe ${label} @${width}: ${x}`);
  };

  // Sign-in page with the server-driven demo banner.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/sign-in');
  await expect(page.getByRole('region', { name: 'Demo notice' })).toBeVisible();
  await shoot('sign-in', 1440, 900, false);
  await shoot('sign-in', 390, 844, false);
  await scanAt('sign-in', 1440, 900);

  await page.getByLabel('Email', { exact: true }).fill(demoEmail('owner'));
  await page.getByLabel('Password', { exact: true }).fill(demoPassword());
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/w\/[^/]+/);
  const ws = new URL(page.url()).pathname.split('/')[2] ?? '';
  const base = `/w/${ws}`;
  const api = `/api/v1/workspaces/${ws}`;
  const get = async (path: string) => {
    const res = await page.request.get(`${api}${path}`);
    expect(res.status(), path).toBe(200);
    return (await res.json()).data;
  };

  // Records from the seed: the exchange return's order (delivered, a return, an issue nearby), the
  // refund-decision return, the draft COD statement and the store connection.
  const returns = (await get('/returns')) as { id: string; status: string; orderId: string }[];
  const refund = returns.find((r) => r.status === 'RESOLUTION_RECORDED');
  const orderId = refund?.orderId;
  const statements = (await get('/cod/statements')) as { id: string; reviewStatus: string }[];
  const draft = statements.find((s) => s.reviewStatus === 'DRAFT');
  const integrations = (await get('/integrations')) as { id: string }[];
  expect(orderId && refund && draft && integrations[0], 'seed records found').toBeTruthy();

  const screens: [string, string, boolean][] = [
    // Control Tower, Operations Map, Operations Intelligence and the charts share the Overview.
    ['overview', `${base}/overview`, true],
    ['action-center', `${base}/action-center`, true],
    ['orders', `${base}/orders`, true],
    ['order-journey', `${base}/orders/${orderId}`, true],
    ['shipments', `${base}/shipments`, true],
    ['returns', `${base}/returns`, true],
    ['return-detail', `${base}/returns/${refund!.id}`, false],
    ['cod-statements', `${base}/cod`, true],
    ['cod-statement', `${base}/cod/statements/${draft!.id}`, true],
    ['integrations', `${base}/integrations`, true],
    ['integration-detail', `${base}/integrations/${integrations[0]!.id}`, false],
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
    // Clean first-screen captures for the portfolio (no scrolling, the size a reviewer sees).
    for (const [w, h] of [
      [1440, 900],
      [1920, 1080],
    ] as const) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await shoot(name, w, h, false, `${name}-viewport-${w}.png`);
    }
    await scanAt(name, 1440, 900);
    await scanAt(name, 390, 844);
  }

  // The Overview's map and charts, one element at a time, at both portfolio sizes.
  const element = async (screen: string, region: string, width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
    await settled(page);
    await settleAnimations(page);
    const target = page.getByRole('region', { name: region, exact: true }).first();
    await target.scrollIntoViewIfNeeded();
    const file = `${screen}-${width}.png`;
    await target.screenshot({ path: resolve(outDir, file) });
    shots.push({ file, viewport: `${width}x${height} (element: ${region})`, screen });
  };
  const deck = 'Shipments across Egypt';
  const inDeck = page.getByRole('region', { name: deck, exact: true }).first();
  for (const [w, h] of [
    [1440, 900],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`${base}/overview`);
    await settled(page);
    await element('map-shipments', deck, w, h);
    await inDeck.getByRole('button', { name: 'Delivery performance', exact: true }).click();
    await element('map-performance', deck, w, h);
    if (w === 1440) await scanAt('map delivery performance', w, h);
    await inDeck.getByRole('button', { name: 'Open issues', exact: true }).click();
    await element('map-issues', deck, w, h);
    if (w === 1440) await scanAt('map open issues', w, h);
    await inDeck.getByRole('button', { name: 'Shipments', exact: true }).click();
    const cairo = inDeck.getByRole('button', { name: /^Cairo/ }).first();
    await cairo.click();
    await expect(page.getByRole('link', { name: /Open these shipments/ })).toBeVisible();
    await element('map-cairo-selected', deck, w, h);
    if (w === 1440) await scanAt('map Cairo selected', w, h);
    await inDeck.getByRole('button', { name: 'Delivery stages', exact: true }).click();
    await element('map-stages', deck, w, h);
    await inDeck.getByRole('button', { name: 'Table', exact: true }).click();
    await element('map-table', deck, w, h);
    await element('status-flow', 'Status flow', w, h);
    await element('carrier-heatmap', 'Carriers by stage', w, h);
    // Drill-down: the selected governorate's shipments, as the Shipments list opens them.
    await inDeck.getByRole('button', { name: 'Governorates', exact: true }).click();
    if ((await page.getByRole('link', { name: /Open these shipments/ }).count()) === 0)
      await cairo.click();
    await page.getByRole('link', { name: /Open these shipments/ }).click();
    await expect(page).toHaveURL(/\/shipments\?governorate=EG-C/);
    await settled(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shoot('shipments-cairo-drilldown', w, h, false);
    if (w === 1440) await scanAt('shipments Cairo drill-down', w, h);
  }

  // Action Center drawer on a seeded issue.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/action-center`);
  await settled(page);
  await page.keyboard.press('j');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: /^Issue EX-\d+$/ })).toBeVisible();
  await settled(page);
  await shoot('action-center-detail', 1440, 900, false);
  await shoot('action-center-detail', 390, 844, false);
  await scanAt('action-center-detail', 1440, 900);

  // A refused demo action, as a visitor sees it.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/team`);
  await settled(page);
  await page.getByRole('button', { name: 'Invite member' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite a member' });
  await dialog.getByLabel('Email address').fill('visitor@demo.orderbridge.test');
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  await expect(
    dialog.getByText('This action is switched off in the fictional demo.'),
  ).toBeVisible();
  await shoot('demo-refused-invite', 1440, 900, false);
  await scanAt('demo refused invite', 1440, 900);
  await page.keyboard.press('Escape');

  // Zoom reflow (CSS-pixel equivalents).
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

  // Shell: collapsed sidebar and the phone "More" sheet.
  await page.setViewportSize({ width: 1440, height: 900 });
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

  // Keyboard.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/overview`);
  await settled(page);
  await page.keyboard.press('Tab');
  const firstStop = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
  checks['keyboard first Tab stop'] = firstStop;
  if (firstStop !== 'Skip to main content') findings.push(`keyboard: first stop is "${firstStop}"`);
  let invisible = 0;
  for (let i = 0; i < 25; i += 1) {
    await page.keyboard.press('Tab');
    const visible = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return true;
      const s = getComputedStyle(el);
      return (
        (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'
      );
    });
    if (!visible) invisible += 1;
  }
  checks['keyboard 25 Tab stops without a visible indicator'] = String(invisible);
  if (invisible) findings.push(`keyboard: ${invisible} of 25 Tab stops had no visible focus`);

  // Reduced motion (T-059).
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
  await page.emulateMedia({ reducedMotion: null });

  // RTL smoke.
  for (const [name, url] of [
    ['overview', `${base}/overview`],
    ['orders', `${base}/orders`],
    ['order-journey', `${base}/orders/${orderId}`],
    ['action-center', `${base}/action-center`],
    ['cod-statement', `${base}/cod/statements/${draft!.id}`],
  ] as const) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(url);
    await settled(page);
    await page.evaluate(() => document.documentElement.setAttribute('dir', 'rtl'));
    await shoot(`rtl-${name}`, 1440, 900, false);
    await shoot(`rtl-${name}`, 390, 844, false);
  }

  const dirty =
    git(
      'status',
      '--porcelain',
      '--',
      '.',
      `:!docs/milestones/${process.env.SCREENSHOT_SET ?? 'm8-screenshots'}`,
    ) !== '';
  writeFileSync(
    resolve(outDir, 'metadata.json'),
    JSON.stringify(
      {
        capturedAt: new Date().toISOString(),
        browser: `${browser.browserType().name()} ${browser.version()}`,
        commit: git('rev-parse', '--short', 'HEAD'),
        workingTreeDirty: dirty,
        note: dirty
          ? 'Captured from an uncommitted working tree on top of the commit above.'
          : 'Captured from a clean checkout of the commit above.',
        data: 'The fictional demo seed (npm run demo:reset): Nile Crafts Demo Store (five role accounts, 60 orders, 51 shipments from two fictional carriers across Egypt, 16 issues in every state including two past their SLA, six returns, three COD statements, a simulated WooCommerce store) and Sahara Home Goods (5,000 CSV orders, owner only). Signed in as the fictional owner. No real person, merchant, store or money.',
        method:
          'Built app served by npm run demo:start (DEMO_MODE=true). Zoom is checked as CSS-pixel width (200 % of 1440 = 720 px; 400 % of 1280 = 320 px). RTL is dir="rtl" on <html> with English copy.',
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
