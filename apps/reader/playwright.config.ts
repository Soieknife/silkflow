import { defineConfig, devices } from '@playwright/test'

/**
 * End-to-end tests run against a real Worker (workerd) with D1 + R2.
 *
 *   pnpm db:migrate && pnpm db:seed && pnpm build
 *   pnpm test:e2e
 *
 * When `wrangler dev` is already running, Playwright reuses it.
 */
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 12_000 },
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never' }]]
    : [['list']],
  use: {
    baseURL: process.env.BASE_URL ?? 'http://127.0.0.1:8787',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1280, height: 900 },
    locale: 'zh-CN',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command: 'pnpm exec wrangler dev --port 8787',
        url: 'http://127.0.0.1:8787/api/health',
        reuseExistingServer: true,
        timeout: 180_000,
      },
})
