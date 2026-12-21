import { defineConfig, devices } from '@playwright/test';

/* The shop and the office run together on a throwaway database that is gone when the run ends. */
const url = process.env.OFFICE_URL || 'http://127.0.0.1:3190';
export default defineConfig({
  testDir: './tests/office',
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 8000 },
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: url,
    trace: 'retain-on-failure',
    actionTimeout: 10_000,
  },
  webServer: process.env.OFFICE_URL
    ? undefined
    : {
        command: 'node office/server.mjs --temporary',
        url: url + '/admin/',
        timeout: 120_000,
        env: { OFFICE_PORT: '3190', OFFICE_TEST: 'Ornek-Panel-2026!' },
      },
});
