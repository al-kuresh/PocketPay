import { readFileSync } from 'node:fs'
import path from 'node:path'
import { request, type APIRequestContext, type Page } from '@playwright/test'
import { API_URL, CLIENT_DIR } from './config.ts'
import { ACCOUNTS, DEMO_PIN } from './fixtures.ts'

// The app's own hold time, read from its source rather than copied, so a change there reaches the
// suite. Not imported: the file is a React component. Throws if the line ever changes shape.
const holdSource = readFileSync(path.join(CLIENT_DIR, 'src/components/ui/HoldToSendButton.tsx'), 'utf8')
const holdMatch = /^export const HOLD_MS = (\d+)$/m.exec(holdSource)
if (!holdMatch?.[1]) throw new Error('HOLD_MS not found in HoldToSendButton.tsx')
export const HOLD_MS = Number(holdMatch[1])

/** Press and hold the page's hold-to-send button past HOLD_MS, then let go. */
export async function holdToSend(page: Page) {
  await page.getByRole('button', { name: /^Hold to send/ }).hover()
  await page.mouse.down()
  await page.waitForTimeout(HOLD_MS + 300) // a real hold: the app times it with a real timer
  await page.mouse.up()
}

/**
 * The API as the demo admin (straight to the e2e API, not through Vite), for setting up and checking
 * state. Paths are relative to /api/v1/, e.g. `api.post('admin/reconcile')`. Dispose it when done.
 */
export async function adminApi(): Promise<APIRequestContext> {
  const baseURL = `${API_URL}/api/v1/`
  const anonymous = await request.newContext({ baseURL })
  try {
    const res = await anonymous.post('auth/login', { data: { phone: ACCOUNTS.admin, pin: DEMO_PIN } })
    if (!res.ok()) throw new Error(`Admin login failed: HTTP ${res.status()}`)
    const { data } = (await res.json()) as { data: { accessToken: string } }
    return await request.newContext({ baseURL, extraHTTPHeaders: { Authorization: `Bearer ${data.accessToken}` } })
  } finally {
    await anonymous.dispose()
  }
}
