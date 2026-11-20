import { expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Fictional E2E credential, used only against the local `_test` database.
export const PASSWORD = 'e2e-Nile-Lantern-Harbour-7'; // secret-scan: allow (fictional test password)

const mailDir = resolve(import.meta.dirname, '../../.e2e-mail');

export const uniqueEmail = (label: string) =>
  `${label}-${randomUUID().slice(0, 8)}@e2e.orderbridge.test`;

interface MailFile {
  kind: string;
  to: string;
  link?: string;
}

/** Reads the newest dev-file message of `kind` sent to `to` (polls: the API writes it asynchronously). */
export async function mailLink(to: string, kind: string): Promise<string> {
  let found: string | undefined;
  await expect
    .poll(
      () => {
        if (!existsSync(mailDir)) return undefined;
        const match = readdirSync(mailDir)
          .filter((name) => name.endsWith('.json'))
          .sort()
          .reverse()
          .map((name) => JSON.parse(readFileSync(join(mailDir, name), 'utf8')) as MailFile)
          .find((mail) => mail.to === to && mail.kind === kind);
        found = match?.link;
        return found;
      },
      { timeout: 10_000 },
    )
    .toBeTruthy();
  return found!;
}

/** Registers and verifies a fictional user through the real UI and mailbox; ends signed out. */
export async function registerVerified(page: Page, label: string) {
  const email = uniqueEmail(label);
  const name = `E2E ${label}`;
  await page.goto('/register');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();

  const link = await mailLink(email, 'email_verification');
  await page.goto(new URL(link).pathname + new URL(link).hash);
  await expect(page.getByText('Your email is verified.')).toBeVisible();
  return { email, name };
}

export async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto('/sign-in');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function createWorkspace(page: Page, name: string) {
  await expect(page.getByRole('heading', { name: 'Create your workspace' })).toBeVisible();
  await page.getByLabel('Workspace name').fill(name);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/w\/[^/]+/);
}

/** Absolute URL of the current workspace (`…/w/{id}`), whatever screen it landed on. */
export function workspaceBase(page: Page): string {
  const url = new URL(page.url());
  const match = url.pathname.match(/^\/w\/[^/]+/);
  if (!match) throw new Error(`not inside a workspace: ${url.pathname}`);
  return `${url.origin}${match[0]}`;
}

/** True when the page body is wider than the viewport (horizontal scrolling). */
export const hasHorizontalOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

/**
 * Waits until no CSS transition or animation is running, so an axe scan sees the settled screen.
 * A button changing variant (for example primary "Check rows" → secondary "Check again") passes
 * through intermediate colours for 150 ms; scanning then reported a contrast that never rests on
 * screen (flaky cod.e2e failure, M7 slice 4). Finite animations only: an infinite one (a spinner)
 * is ignored rather than waited for.
 */
export async function settleAnimations(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity,
      ),
  );
}
