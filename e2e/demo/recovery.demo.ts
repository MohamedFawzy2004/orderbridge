import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { demoEmail, demoPassword, resetDemo, startDemo, stopDemo } from './demo-server';

/**
 * Journey E (M8; NFR-009, T-074, SEC-031): backup → isolated restore → data verification →
 * recovered application. A change is made in the running demo, the demo database is backed up
 * (AES-256-GCM, throw-away key), restored by the drill into a NEW *_restore_drill database and
 * compared table by table, then the built app is started on that copy and the change is visible
 * to a signed-in member. The drill copy is dropped at the end. Fictional data only.
 * Opt-in:  DEMO_RECOVERY=1 npx playwright test -c playwright.demo.config.ts recovery
 */
test.skip(!process.env.DEMO_RECOVERY, 'set DEMO_RECOVERY=1 to run the recovery journey');

const root = resolve(import.meta.dirname, '../..');
const DRILL = 'orderbridge_demo_restore_drill';
const run = (script: string, args: string[], env: Record<string, string> = {}) =>
  execFileSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const dropDrill = () =>
  execFileSync('docker', [
    'exec',
    'orderbridge-db-1',
    'psql',
    '-U',
    'postgres',
    '-d',
    'postgres',
    '-c',
    `DROP DATABASE IF EXISTS ${DRILL} WITH (FORCE);`,
  ]);

async function signIn(page: Page) {
  await page.goto('/sign-in');
  await page.getByLabel('Email', { exact: true }).fill(demoEmail('ops'));
  await page.getByLabel('Password', { exact: true }).fill(demoPassword());
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/w\/[^/]+/);
  return new URL(page.url()).pathname.split('/')[2] ?? '';
}

test.afterAll(async () => {
  await stopDemo();
  dropDrill();
});

test('Journey E: backup, isolated restore, verification and the recovered app', async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  const dir = mkdtempSync(join(tmpdir(), 'ob-recovery-'));
  const key = randomBytes(32).toString('base64url'); // throw-away key for fictional data
  try {
    resetDemo();
    await startDemo();
    const ws = await signIn(page);
    const session = await (await page.request.get('/api/v1/auth/session')).json();
    const csrf = session.data.csrfToken as string;
    const marker = `Recovery check ${randomUUID().slice(0, 8)} (fictional)`;
    const issues = (
      await (await page.request.get(`/api/v1/workspaces/${ws}/exceptions?limit=1`)).json()
    ).data as { id: string }[];
    const issueId = issues[0]?.id ?? '';
    const note = await page.request.post(`/api/v1/workspaces/${ws}/exceptions/${issueId}/notes`, {
      data: { body: marker },
      headers: {
        'Idempotency-Key': randomUUID(),
        Origin: new URL(page.url()).origin,
        'X-OB-CSRF': csrf,
      },
    });
    expect(note.status(), await note.text()).toBe(201);
    const before = (
      await (
        await page.request.get(`/api/v1/workspaces/${ws}/orders?limit=1&includeCount=true`)
      ).json()
    ).page.totalCount as number;
    await stopDemo();

    // Backup, then restore into a new database and compare it with the source.
    const backup = JSON.parse(
      run('scripts/backup.mjs', ['--db', 'orderbridge_demo', '--out', dir], {
        BACKUP_ENCRYPTION_KEY: key,
      }),
    ) as { file: string };
    dropDrill(); // a copy left by an interrupted earlier run
    const report = JSON.parse(
      run(
        'scripts/restore-drill.mjs',
        ['--file', backup.file, '--source', 'orderbridge_demo', '--target', DRILL, '--keep'],
        { BACKUP_ENCRYPTION_KEY: key },
      ),
    ) as { result: string; differences: unknown[]; covered: Record<string, unknown> };
    expect(report.differences).toEqual([]);
    expect(report.result).toBe('PASS');
    test.info().annotations.push({ type: 'restore', description: JSON.stringify(report.covered) });
    console.log(`restore drill ${report.result}: ${JSON.stringify(report.covered)}`);

    // The recovered application: the built app on the restored copy. A fresh browser signs in
    // (sessions are restored with the data, so the old cookie would still be accepted).
    await startDemo(DRILL);
    const fresh = await (await browser.newContext()).newPage();
    const restoredWs = await signIn(fresh);
    expect(restoredWs).toBe(ws);
    await fresh.goto(`/w/${ws}/action-center/${issueId}`);
    await expect(fresh.getByText(marker)).toBeVisible();
    const after = (
      await (
        await fresh.request.get(`/api/v1/workspaces/${ws}/orders?limit=1&includeCount=true`)
      ).json()
    ).page.totalCount as number;
    expect(before).toBe(60);
    expect(after).toBe(before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
