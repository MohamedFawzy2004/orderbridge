import { defineConfig, devices } from '@playwright/test';

/**
 * T-072 (FR-053, SEC-028, US-047): the fictional demo, end to end. The spec resets the `_demo`
 * database and starts the built app in demo mode itself (`npm run demo:reset`, `demo:start`), so it
 * can stop the server, reset and start again. Run `npm run build` first. Never runs with the
 * integration suite (both use the local database server).
 */
const port = Number(process.env.DEMO_E2E_PORT ?? 3200);

export default defineConfig({
  testDir: 'e2e/demo',
  testMatch: '**/*.demo.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 180_000,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'en-GB',
    timezoneId: 'Africa/Cairo',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
