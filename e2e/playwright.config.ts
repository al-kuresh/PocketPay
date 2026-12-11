import { defineConfig, devices } from '@playwright/test'
import { API_URL, CLIENT_DIR, WEB_PORT, WEB_URL } from './config.ts'

// Run with `npm test` (it resets the e2e database first). See README.md.
export default defineConfig({
  testDir: './tests',
  // The laptop has 7.1 GB of RAM: one browser at a time locally. CI runners (16 GB) use the default.
  workers: process.env.CI ? undefined : 1,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? 'dot' : 'list',
  globalTeardown: './global-teardown.ts',
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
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
