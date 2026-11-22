import { expect, test, type Page } from '@playwright/test';
import { manualOrderBody } from '../apps/api/test/fixtures/orders';
import {
  createWorkspace,
  mailLink,
  registerVerified,
  signIn,
  workspaceBase,
} from './support/helpers';

/**
 * Journey D (M8; FR-003…FR-006, US-003…US-006, SEC-001, SEC-011): invitation → role assignment →
 * authorized operation → audit history, through the real UI and mailbox. The invited colleague
 * starts as VIEWER and is refused a change (no control, and a 403 from the server); the owner
 * then makes them OPERATIONS_MANAGER and they raise an issue; they are still refused an owner-only
 * action (inviting); the owner's audit log shows every step with its actor. All people fictional.
 */

async function post(page: Page, path: string, data: unknown) {
  const session = await (await page.request.get('/api/v1/auth/session')).json();
  return page.request.post(path, {
    data,
    headers: {
      'Idempotency-Key': crypto.randomUUID(),
      'X-OB-CSRF': session.data.csrfToken as string,
      Origin: new URL(page.url()).origin,
    },
  });
}

test('Journey D: invitation, role assignment, authorized operation and audit history', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const owner = await registerVerified(page, 'jd-owner');
  await signIn(page, owner.email);
  await createWorkspace(page, 'Journey D Crafts (fictional)');
  const base = workspaceBase(page);
  const api = `/api/v1/workspaces/${new URL(base).pathname.split('/')[2]}`;

  const placed = await post(page, `${api}/orders`, manualOrderBody());
  expect(placed.status()).toBe(201);
  const orderNumber = String((await placed.json()).data.orderNumber);

  const colleagueContext = await browser.newContext({ baseURL: new URL(base).origin });
  const mate = await colleagueContext.newPage();
  const member = await registerVerified(mate, 'jd-member');

  // 1. Invitation, from the Team screen, as VIEWER.
  await page.goto(`${base}/team`);
  await page.getByRole('button', { name: 'Invite member' }).click();
  const invite = page.getByRole('dialog', { name: 'Invite a member' });
  await invite.getByLabel('Email address').fill(member.email);
  await invite.getByLabel('Role').selectOption('VIEWER');
  await invite.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByText(`Invitation sent to ${member.email}.`)).toBeVisible();

  const link = await mailLink(member.email, 'invitation');
  await signIn(mate, member.email);
  await expect(mate).not.toHaveURL(/\/sign-in/);
  await mate.goto(new URL(link).pathname + new URL(link).hash);
  await mate.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(mate).toHaveURL(/\/w\/[^/]+/);

  // 2. As VIEWER: no control to raise an issue, and the server refuses it anyway.
  await mate.goto(`${base}/action-center`);
  await expect(mate.getByRole('heading', { level: 1, name: 'Action Center' })).toBeVisible();
  await expect(mate.getByRole('button', { name: 'Report a problem' })).toHaveCount(0);
  const refused = await post(mate, `${api}/exceptions`, {
    title: 'Viewer tries to raise an issue',
    category: 'DATA',
    severity: 'S4',
  });
  expect(refused.status()).toBe(403);

  // 3. Role assignment: the owner makes them operations manager.
  await page.goto(`${base}/team`);
  await page.getByRole('button', { name: `Actions for ${member.name}` }).click();
  await page.getByRole('menuitem', { name: 'Change role' }).click();
  const roleDialog = page.getByRole('dialog', { name: `Change role for ${member.name}` });
  await roleDialog.getByLabel('Role').selectOption('OPERATIONS_MANAGER');
  await roleDialog.getByRole('button', { name: 'Change role' }).click();
  await expect(page.getByText(`${member.name} is now Operations manager.`)).toBeVisible();

  // 4. Authorized operation: the new role raises an issue through the UI.
  await mate.goto(`${base}/action-center`);
  if (new URL(mate.url()).pathname.startsWith('/sign-in')) {
    await signIn(mate, member.email); // a role change may end the member's sessions
    await mate.goto(`${base}/action-center`);
  }
  await mate.getByRole('button', { name: 'Report a problem' }).click();
  const form = mate.getByRole('dialog', { name: 'Report a problem' });
  await form.getByLabel('What is wrong?').fill('Customer asks for a gift receipt (fictional)');
  await form.getByLabel('Order number').fill(orderNumber);
  await form.getByLabel('Category').selectOption('COMMERCIAL');
  await form.getByLabel('Severity').selectOption('S4');
  await form.getByRole('button', { name: 'Create issue' }).click();
  await expect(mate.getByText(/Issue EX-\d+ created\./)).toBeVisible();
  // Still refused what only an owner may do.
  const notOwner = await post(mate, `${api}/invitations`, {
    email: `jd-extra-${crypto.randomUUID().slice(0, 8)}@example.test`,
    role: 'VIEWER',
  });
  expect(notOwner.status()).toBe(403);

  // 5. Audit history: the owner sees every step with who did it.
  await page.goto(`${base}/audit`);
  for (const [action, actor] of [
    ['Invitation sent', owner.name],
    ['Invitation accepted', member.name],
    ['Member role changed', owner.name],
    ['Issue opened', member.name],
  ] as const) {
    const row = page.getByRole('row').filter({ hasText: action });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(actor);
  }
  await colleagueContext.close();
});
