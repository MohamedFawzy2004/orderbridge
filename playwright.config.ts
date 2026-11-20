import { defineConfig, devices } from '@playwright/test';

/**
 * E2E smoke (docs/10 §3). The API serves the BUILT web app on one origin (port 3100 by default) against
 * the `_test` database, with the dev-file mailer writing into `.e2e-mail/`. Run `npm run build` first;
 * `npm run test:e2e` does both. Fictional data only.
 */
const port = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'en-GB',
    timezoneId: 'Africa/Cairo',
  },
  // E2E_CHANNEL=msedge|chrome runs an installed browser instead of Playwright's bundled Chromium.
  // E2E_ENGINES=chromium,firefox,webkit (HB-3, DR-056) adds the other engines; CI runs Chromium.
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], channel: process.env.E2E_CHANNEL || undefined },
    },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ].filter((project) => (process.env.E2E_ENGINES ?? 'chromium').split(',').includes(project.name)),
  webServer: {
    command: 'node e2e/support/server.mjs',
    url: `${baseURL}/health/live`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: { E2E_PORT: String(port) },
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
