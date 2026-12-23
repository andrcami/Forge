import { defineConfig, devices } from '@playwright/test'

// Browser checks for the dashboard: the design-system review gate (DESIGN.md) as specs.
// Locally they use the installed Chrome, so no browser download is needed; CI installs
// Playwright's Chromium. e2e/global-setup.ts starts the dashboard against a temporary HOME.
const local = !process.env.CI

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false, // one dashboard server, and each spec switches tabs on it
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0, // one retry, to capture a trace — not to pass
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], ...(local ? { channel: 'chrome' } : {}) } },
  ],
})
