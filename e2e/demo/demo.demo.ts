import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { demoEmail, demoPassword, resetDemo, startDemo, stopDemo } from './demo-server';

/**
 * T-072 (FR-053, SEC-028, US-047; restrictions DR-058): the fictional demo as a visitor meets it.
 * The banner comes from the server, a refused action says so without changing anything, the
 * shared role accounts can do operational work, and a reset puts the seed back.
 */

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  resetDemo();
  await startDemo();
});
test.afterAll(async () => {
  await stopDemo();
});

async function signIn(page: Page, role: Parameters<typeof demoEmail>[0]) {
  await page.goto('/sign-in');
  await page.getByLabel('Email', { exact: true }).fill(demoEmail(role));
  await page.getByLabel('Password', { exact: true }).fill(demoPassword());
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/w\/[^/]+/);
  return new URL(page.url()).pathname.split('/')[2] ?? '';
}

async function issues(page: Page, ws: string) {
  const res = await page.request.get(`/api/v1/workspaces/${ws}/exceptions?limit=100`);
  expect(res.status()).toBe(200);
  return (await res.json()).data as { id: string; status: string; type: string }[];
}

test('the banner is on the sign-in page and in the app, and a refused action changes nothing', async ({
  page,
}) => {
  await page.goto('/sign-in');
  const banner = page.getByRole('region', { name: 'Demo notice' });
  await expect(banner).toContainText('Demo — fictional data.');

  const ws = await signIn(page, 'owner');
  await expect(page.getByRole('region', { name: 'Demo notice' })).toBeVisible();

  await page.goto(`/w/${ws}/team`);
  const invitesBefore = await page.request.get(`/api/v1/workspaces/${ws}/invitations`);
  expect(invitesBefore.status()).toBe(200);
  await page.getByRole('button', { name: 'Invite member' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite a member' });
  await dialog.getByLabel('Email address').fill('visitor@demo.orderbridge.test');
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  await expect(
    dialog.getByText('This action is switched off in the fictional demo.'),
  ).toBeVisible();
  const invitesAfter = await page.request.get(`/api/v1/workspaces/${ws}/invitations`);
  expect(await invitesAfter.json()).toEqual(await invitesBefore.json());
});

test('operational work runs, and a reset restores the seed', async ({ page }) => {
  let ws = await signIn(page, 'ops');
  const seeded = await issues(page, ws);
  const open = seeded.find((item) => item.type === 'DELIVERY_FAILED' && item.status === 'OPEN');
  expect(open, 'the seed has an open delivery issue').toBeTruthy();

  // Claim it through the Action Center drawer, as an operations manager would.
  await page.goto(`/w/${ws}/action-center/${open!.id}`);
  const drawer = page.getByRole('dialog', { name: /^Issue EX-\d+$/ });
  await drawer.getByRole('button', { name: 'Claim' }).click();
  await expect(drawer.getByRole('status').filter({ hasText: 'Saved: Claim.' })).toBeVisible();
  expect((await issues(page, ws)).find((item) => item.id === open!.id)?.status).toBe('ASSIGNED');

  // Reset: stop the demo, recreate and reseed its database, start again.
  await stopDemo();
  resetDemo();
  await startDemo();

  ws = await signIn(page, 'ops');
  const after = await issues(page, ws);
  const count = (list: { status: string }[]) =>
    list.reduce<Record<string, number>>((acc, item) => {
      acc[item.status] = (acc[item.status] ?? 0) + 1;
      return acc;
    }, {});
  expect(count(after)).toEqual(count(seeded));
  const orders = await page.request.get(`/api/v1/workspaces/${ws}/orders?limit=100`);
  expect(((await orders.json()).data as unknown[]).length).toBe(60);
});

test('every seeded record follows its own timeline', () => {
  // Regression: carrier events once predated their shipment and order on the Order Journey.
  // Counts of records that happen before the record they belong to (e2e/demo/chronology.sql).
  const sql = readFileSync(resolve(import.meta.dirname, 'chronology.sql'), 'utf8');
  const out = execFileSync(
    'docker',
    [
      'exec',
      '-i',
      'orderbridge-db-1',
      'psql',
      '-U',
      'postgres',
      '-d',
      'orderbridge_demo',
      '-At',
      '-q',
    ],
    { input: sql, encoding: 'utf8' },
  );
  const result = JSON.parse(out.trim()) as Record<string, number>;
  expect(result.events).toBeGreaterThan(100);
  expect(result).toMatchObject({
    orderPlacedAfterCreated: 0,
    statusChangeBeforeOrder: 0,
    shipmentBeforeOrder: 0,
    eventBeforeShipment: 0,
    eventBeforePlaced: 0,
    returnBeforeOrder: 0,
    issueBeforeOrder: 0,
  });
});
