import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { referenceCsv } from '../../apps/api/test/fixtures/orders';
import { hasHorizontalOverflow, settleAnimations } from '../support/helpers';
import { demoEmail, demoPassword, resetDemo, startDemo, stopDemo } from './demo-server';

/**
 * SS-01…SS-12 (docs/04 §9): the twelve screenshot test cases, captured from the running fictional
 * demo with the role, viewport and state each case names. Each capture is also checked for page
 * overflow and axe (WCAG 2.2 AA tags); findings go to metadata.json and fail the test.
 * Opt-in:  DEMO_SCREENSHOTS=1 npx playwright test -c playwright.demo.config.ts ss-cases
 */
test.skip(!process.env.DEMO_SCREENSHOTS, 'set DEMO_SCREENSHOTS=1 to capture evidence screenshots');

const outDir = resolve(import.meta.dirname, '../../docs/milestones/m8-screenshots/ss');
type Role = Parameters<typeof demoEmail>[0];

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

test('SS-01…SS-12 on the fictional demo', async ({ browser }) => {
  test.setTimeout(600_000);
  mkdirSync(outDir, { recursive: true });
  const shots: Record<string, unknown>[] = [];
  const findings: string[] = [];

  async function session(b: Browser, role: Role, width: number, height: number) {
    const context = await b.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    await page.goto('/sign-in');
    await page.getByLabel('Email', { exact: true }).fill(demoEmail(role));
    await page.getByLabel('Password', { exact: true }).fill(demoPassword());
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/w\/[^/]+/);
    const ws = new URL(page.url()).pathname.split('/')[2] ?? '';
    const get = async (path: string) => {
      const res = await page.request.get(`/api/v1${path}`);
      expect(res.status(), path).toBe(200);
      return (await res.json()).data;
    };
    return { page, context, ws, base: `/w/${ws}`, get };
  }

  async function capture(
    page: Page,
    id: string,
    what: string,
    role: Role,
    state: string,
    fullPage = false,
  ) {
    await settled(page);
    await settleAnimations(page);
    await page.waitForTimeout(200);
    const viewport = page.viewportSize();
    const file = `${id}.png`;
    await page.screenshot({ path: resolve(outDir, file), fullPage });
    if (await hasHorizontalOverflow(page)) findings.push(`${id}: page overflow`);
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const violations = axe.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length}`);
    for (const v of violations) findings.push(`${id} axe: ${v}`);
    shots.push({
      id,
      file,
      screen: what,
      state,
      role,
      viewport: `${viewport?.width}x${viewport?.height}`,
      axe: violations.length ? violations : 'no violations',
    });
  }

  // SS-01: Action Center default as the operations manager, mixed severities incl. breached.
  {
    const s = await session(browser, 'ops', 1440, 900);
    await s.page.goto(`${s.base}/action-center`);
    await settled(s.page);
    await expect(s.page.getByText('Customer says one basket arrived crushed')).toBeVisible();
    await expect(s.page.getByText(/breached/i).first()).toBeVisible();
    await capture(
      s.page,
      'SS-01',
      'SCR-05 Action Center',
      'ops',
      'default view, S1–S4, two breached',
    );

    // SS-11: the same view mirrored (dir="rtl" on <html>; English copy, no pseudo-locale exists).
    await s.page.evaluate(() => document.documentElement.setAttribute('dir', 'rtl'));
    await capture(
      s.page,
      'SS-11',
      'SCR-05 Action Center',
      'ops',
      'dir="rtl" with English copy (the app has no pseudo-locale; Arabic copy is V1.1)',
    );
    await s.page.evaluate(() => document.documentElement.setAttribute('dir', 'ltr'));

    // SS-05: order detail of the store order in two parcels, with the storefront conflict banner.
    const orders = (await s.get(`/workspaces/${s.ws}/orders?limit=100&source=WOOCOMMERCE`)) as {
      id: string;
      externalId: string | null;
    }[];
    const split = orders.find((o) => o.externalId === '9102');
    expect(split, 'store order 9102').toBeTruthy();
    await s.page.setViewportSize({ width: 1024, height: 768 });
    await s.page.goto(`${s.base}/orders/${split!.id}?tab=shipments`);
    await settled(s.page);
    await expect(
      s.page.getByText('The store and OrderBridge disagree about this order'),
    ).toBeVisible();
    await expect(s.page.getByText('NCX60117EG').first()).toBeVisible();
    await expect(s.page.getByText('NCX60118EG').first()).toBeVisible();
    await capture(
      s.page,
      'SS-05',
      'SCR-08 Order detail',
      'ops',
      'two parcels and an open storefront conflict (store cancelled after pickup)',
      true,
    );

    // SS-07: import preview with row errors (the M2 reference file: 195 valid, 3 invalid, 2 duplicate).
    await s.page.setViewportSize({ width: 1440, height: 900 });
    await s.page.goto(`${s.base}/orders/import`);
    const { csv } = referenceCsv('SS07');
    await s.page.getByLabel('CSV file').setInputFiles({
      name: 'fictional-reference.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv, 'utf8'),
    });
    await s.page.getByRole('button', { name: 'Upload file' }).click();
    await s.page.getByRole('button', { name: 'Check rows' }).click();
    await expect(s.page.getByRole('heading', { level: 2, name: 'Preview' })).toBeVisible();
    await expect(s.page.getByRole('definition').nth(2)).toHaveText('3');
    await capture(
      s.page,
      'SS-07',
      'SCR-09 Import preview',
      'ops',
      '3 invalid and 2 duplicate rows',
      true,
    );
    await s.context.close();
  }

  // SS-02 and SS-03: the support agent on a phone, then the drawer's resolution form.
  {
    const s = await session(browser, 'support', 360, 780);
    await s.page.goto(`${s.base}/action-center`);
    await settled(s.page);
    await capture(s.page, 'SS-02', 'SCR-05 Action Center', 'support', 'phone cards', true);

    const issues = (await s.get(`/workspaces/${s.ws}/exceptions?limit=100`)) as {
      id: string;
      title: string;
    }[];
    const cup = issues.find((x) => x.title === 'Customer reports a chipped cup in the parcel');
    expect(cup, 'in-progress issue assigned to support').toBeTruthy();
    await s.page.setViewportSize({ width: 1440, height: 900 });
    await s.page.goto(`${s.base}/action-center/${cup!.id}`);
    const drawer = s.page.getByRole('dialog', { name: /^Issue EX-\d+$/ });
    await drawer.getByRole('button', { name: 'Resolve…' }).click();
    const resolveDialog = s.page.getByRole('dialog', { name: 'Resolve the issue' });
    await resolveDialog.getByRole('button', { name: 'Save' }).click();
    await expect(resolveDialog.getByText('Required.').first()).toBeVisible();
    await capture(
      s.page,
      'SS-03',
      'SCR-06 Exception drawer',
      'support',
      'resolution form submitted without a resolution: field error',
    );
    await s.page.keyboard.press('Escape');

    // SS-08: return detail at tablet width: 1 of 2 baskets approved; receiving 2 is refused.
    const returns = (await s.get(`/workspaces/${s.ws}/returns?limit=50`)) as {
      id: string;
      status: string;
      orderId: string;
    }[];
    let partialId = '';
    for (const r of returns.filter((x) => x.status === 'APPROVED')) {
      const detail = await s.get(`/workspaces/${s.ws}/returns/${r.id}`);
      if (detail.items.some((it: { sku: string | null }) => it.sku === 'NC-BASKET'))
        partialId = r.id;
    }
    expect(partialId, 'approved partial basket return').not.toBe('');
    await s.page.setViewportSize({ width: 768, height: 1024 });
    await s.page.goto(`${s.base}/returns/${partialId}`);
    await settled(s.page);
    await s.page.getByRole('button', { name: 'Record what arrived…' }).click();
    const receipt = s.page.getByRole('dialog', { name: 'Record what arrived' });
    await receipt.getByLabel('Units received for Palm-leaf basket').fill('2');
    await receipt.getByRole('button', { name: 'Save' }).click();
    await expect(receipt.getByText('Approved: 1. Enter that number or fewer.')).toBeVisible();
    await capture(
      s.page,
      'SS-08',
      'SCR-12 Return detail',
      'support',
      'partial return (1 of 2 units approved); receiving 2 refused with the cap',
    );
    await s.context.close();
  }

  // SS-04: orders list of the 5,000-order fictional merchant, filters applied (owner, 1920 px).
  {
    const s = await session(browser, 'owner', 1920, 1080);
    const me = await s.get('/auth/session');
    const sahara = (me.memberships as { workspaceId: string; workspaceName: string }[]).find((m) =>
      m.workspaceName.startsWith('Sahara'),
    );
    expect(sahara, 'volume workspace').toBeTruthy();
    const from = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    await s.page.goto(`/w/${sahara!.workspaceId}/orders?source=CSV&status=CONFIRMED&from=${from}`);
    await settled(s.page);
    await expect(s.page.getByText(/orders match/).first()).toBeVisible();
    await capture(
      s.page,
      'SS-04',
      'SCR-07 Orders list',
      'owner',
      `5,000-order workspace; filters: source CSV, status Confirmed, placed from ${from}`,
    );

    // SS-12: Overview at 400 % zoom of a 1280 px window (320 CSS px).
    await s.page.setViewportSize({ width: 320, height: 256 });
    await s.page.goto(`${s.base}/overview`);
    await settled(s.page);
    await capture(s.page, 'SS-12', 'SCR-04 Overview', 'owner', '400 % zoom as 320 CSS px', true);
    await s.context.close();
  }

  // SS-06: order detail as the viewer on a phone: masked contact, no actions.
  {
    const s = await session(browser, 'viewer', 390, 844);
    const orders = (await s.get(`/workspaces/${s.ws}/orders?limit=100&status=PROCESSING`)) as {
      id: string;
    }[];
    expect(orders.length, 'orders with the courier').toBeGreaterThan(0);
    await s.page.goto(`${s.base}/orders/${orders[0]!.id}`);
    await settled(s.page);
    await expect(s.page.getByText(/•/).first()).toBeVisible();
    await capture(
      s.page,
      'SS-06',
      'SCR-08 Order detail',
      'viewer',
      'masked contact, no actions',
      true,
    );
    await s.context.close();
  }

  // SS-09 and SS-10: finance on the reconciliation screens.
  {
    const s = await session(browser, 'finance', 1440, 900);
    const statements = (await s.get(`/workspaces/${s.ws}/cod/statements`)) as {
      id: string;
      reviewStatus: string;
    }[];
    const draft = statements.find((x) => x.reviewStatus === 'DRAFT');
    const waiting = statements.find((x) => x.reviewStatus === 'IN_REVIEW');
    expect(draft && waiting, 'draft and in-review statements').toBeTruthy();
    await s.page.goto(`${s.base}/cod/statements/${draft!.id}`);
    await settled(s.page);
    const short = s.page.getByRole('row', { name: /W2-2/ });
    await short.getByRole('button', { name: 'Decide' }).click();
    const decide = s.page.getByRole('dialog');
    await expect(decide).toBeVisible();
    await capture(
      s.page,
      'SS-09',
      'SCR-15 Reconciliation line',
      'finance',
      'short payment (EGP 50.00): expected vs actual',
    );
    await s.page.keyboard.press('Escape');

    await s.page.goto(`${s.base}/cod/statements/${waiting!.id}`);
    await settled(s.page);
    await expect(s.page.getByRole('button', { name: 'Approve' })).toBeDisabled();
    await capture(
      s.page,
      'SS-10',
      'SCR-15 Review bar',
      'finance',
      'in review; Approve disabled for the member who imported it',
      true,
    );
    await s.context.close();
  }

  const dirty = git('status', '--porcelain', '--', '.', ':!docs/milestones/m8-screenshots') !== '';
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
        data: 'Fictional demo seed (npm run demo:reset): Nile Crafts Demo Store (60 orders, 51 shipments across Egypt, issues in every state incl. two breached, returns, three COD statements, simulated WooCommerce store) and Sahara Home Goods (5,000 CSV orders). No real person, merchant, store or money.',
        method:
          'Built app served by npm run demo:start (DEMO_MODE=true), one browser context per role. Zoom as CSS-pixel width. RTL is dir="rtl" on <html> with English copy.',
        locale: 'en-GB',
        timezone: 'Africa/Cairo',
        findings,
        shots,
      },
      null,
      2,
    ),
  );
  expect(findings, 'findings (see metadata.json)').toEqual([]);
});
