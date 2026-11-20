import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  PASSWORD,
  createWorkspace,
  registerVerified,
  signIn,
  workspaceBase,
} from './support/helpers';

/**
 * M7 slice 4 (FR-010, SEC-032, T-044; M7 D-2): two-step verification in a real browser against the
 * real API and database, fictional data only. TOTP codes are computed here from the key the screen
 * shows, as an authenticator app would (RFC 6238, SHA-1, 6 digits, 30 s).
 *
 * Not covered here: the "enter a code" step-up prompt. Enrolment and sign-in both verify the session
 * for 15 minutes, so reaching the prompt in a browser needs a 15-minute wait; it is covered by the
 * web unit tests (mfa.test.tsx) and the API matrix (m7-mfa.int.test.ts).
 */

function base32Decode(text: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of text.replace(/[\s=]/g, '').toUpperCase()) {
    value = ((value << 5) | alphabet.indexOf(char)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** The code for the current 30-second step plus `ahead` steps (the API accepts ±1 step). */
function totp(secret: string, ahead = 0): string {
  const step = Math.floor(Date.now() / 1000 / 30) + ahead;
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', base32Decode(secret)).update(message).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

test('owner sets up two-step verification, requires it, signs in with a recovery code and turns it off', async ({
  page,
}) => {
  const { email, name } = await registerVerified(page, 'mfa-owner');
  await signIn(page, email);
  await createWorkspace(page, 'Saffron Quay Crafts (fictional)');
  const base = workspaceBase(page);

  // 1. Set up: password, then the key, then a code from the "app".
  await page.goto(`${base}/settings?tab=account`);
  await page.getByRole('button', { name: 'Set up two-step verification' }).click();
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
  const secret = (await page.getByTestId('mfa-secret').innerText()).replace(/\s/g, '');
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  await expect(page.getByRole('link', { name: 'Open in authenticator app' })).toHaveAttribute(
    'href',
    /^otpauth:\/\/totp\/OrderBridge:/,
  );
  await page.getByLabel('6-digit code').fill(totp(secret));
  await page.getByRole('button', { name: 'Turn on' }).click();

  // 2. Recovery codes, shown once.
  await expect(page.getByText('Two-step verification is on.')).toBeVisible();
  const codes = page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem');
  await expect(codes).toHaveCount(10);
  const recoveryCode = await codes.first().innerText();
  expect(recoveryCode).toMatch(/^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
  await page.getByRole('button', { name: 'I have saved these codes' }).click();
  await expect(page.getByText('Recovery codes left: 10 of 10.')).toBeVisible();

  // 3. Require it for owners and finance. The session was verified at enrolment (15-minute
  // window), so no prompt appears.
  await page.goto(`${base}/settings`);
  await page.getByLabel('Require two-step verification for owners and finance').check();
  await page.getByRole('button', { name: 'Save security setting' }).click();
  await expect(page.getByText('Security setting saved.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // 4. Sign out and back in: the password alone is not enough; a recovery code completes it.
  await page.getByRole('button', { name: `Account menu for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await signIn(page, email);
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
  expect((await page.request.get('/api/v1/auth/session')).status()).toBe(401);
  await page.getByRole('button', { name: 'Use a recovery code instead' }).click();
  await page.getByLabel('Recovery code').fill(recoveryCode.toLowerCase());
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page).toHaveURL(/\/w\/[^/]+/);

  // The used recovery code is counted as spent (single use is tested in m7-mfa.int.test.ts).
  await page.goto(`${base}/settings?tab=account`);
  await expect(page.getByText('Recovery codes left: 9 of 10.')).toBeVisible();

  // 5. Turn it off: password and a fresh code (one step ahead: the enrolment code's step is used).
  await page.getByRole('button', { name: 'Turn off' }).click();
  const dialog = page.getByRole('dialog', { name: 'Turn off two-step verification' });
  await dialog.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await dialog.getByLabel('6-digit code').fill(totp(secret, 1));
  await dialog.getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByText('Two-step verification is off.')).toBeVisible();

  // 6. The workspace still requires it: inviting a member now asks the owner to set it up first.
  await page.goto(`${base}/team`);
  await page.getByRole('button', { name: 'Invite member' }).click();
  await page.getByLabel('Email address').fill('mfa-invitee@example.test');
  await page.getByRole('button', { name: 'Send invitation' }).click();
  const stepUp = page.getByRole('dialog', { name: 'Two-step verification needed' });
  await expect(stepUp).toBeVisible();
  await expect(stepUp.getByRole('link', { name: 'Set it up' })).toHaveAttribute(
    'href',
    /\/w\/[^/]+\/settings\?tab=account$/,
  );
  await stepUp.getByRole('button', { name: 'Cancel' }).click();
  await expect(stepUp).toHaveCount(0);
  // Still signed in: MFA_REQUIRED never ends the session.
  expect((await page.request.get('/api/v1/auth/session')).status()).toBe(200);
});
