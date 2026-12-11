import { defineConfig, devices } from '@playwright/test'
import { API_URL, CLIENT_DIR, WEB_PORT, WEB_URL } from './config.ts'

// Run with `npm test` (it resets the e2e database first). See README.md.
export default defineConfig({
  testDir: './tests',
  // One worker everywhere: the specs share one database and change shared state in turn (the Send Money
  // fee, a freeze, a limit; each restored after), so two at once would see each other's changes. It also
  // keeps the laptop (7.1 GB of RAM) to one browser.
  workers: 1,
  forbidOnly: !!process.env.CI,
  // playwright.dev/docs/ci: always a global timeout on CI, so a hung run ends (one run takes about 2 minutes).
  globalTimeout: process.env.CI ? 20 * 60_000 : 0,
  // On CI also the HTML report, uploaded when the job fails (.github/workflows/ci.yml lists exactly what).
  reporter: process.env.CI ? [['dot'], ['html', { open: 'never' }]] : 'list',
  globalTeardown: './global-teardown.ts',
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // Chromium only. The phone is the app's first target (design §11): touch, mobile viewport.
    { name: 'phone', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: [
    {
      name: 'api',
      // Not npm run dev in server/: that would read server/.env. scripts/start-api.ts gives it the e2e env only.
      command: 'node scripts/start-api.ts',
      url: `${API_URL}/api/v1/health`,
      // Never a server that is already up: it could be the dev one, on the dev database.
      reuseExistingServer: false,
      stdout: 'pipe',
    },
    {
      name: 'web',
      command: `npm run dev -- --port ${WEB_PORT} --strictPort`,
      cwd: CLIENT_DIR,
      env: { API_PROXY_TARGET: API_URL },
      url: WEB_URL,
      reuseExistingServer: false,
    },
  ],
})
