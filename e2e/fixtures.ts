import { test as base, expect, type Browser, type Page } from '@playwright/test'

// The seeded demo accounts (server/src/db/seed.ts). The PIN is public on purpose (the live demo).
export const DEMO_PIN = '48213'
export const ACCOUNTS = {
  admin: '01800000001',
  rahim: '01800000002', // CUSTOMER
  karim: '01800000003', // CUSTOMER
  agent: '01800000004',
  store: '01800000005', // MERCHANT
  // The KYC queue's demo cases. A spec that reviews them uses them up for the rest of the run.
  jamal: '01800000006', // AGENT, PENDING_KYC
  nusrat: '01800000007', // CUSTOMER, REJECTED (can resubmit)
} as const
export type Account = keyof typeof ACCOUNTS

/** Log in through the login form, as a user would, and wait until the app has left /login. */
export async function logIn(page: Page, account: Account) {
  await page.goto('/login')
  await page.getByLabel('Phone number').fill(ACCOUNTS[account])
  await page.getByLabel('PIN').fill(DEMO_PIN)
  await page.getByRole('button', { name: 'Log in', exact: true }).click()
  await expect(page).not.toHaveURL(/\/login$/)
}

/**
 * A second person beside the test's own page, e.g. the admin while a customer pays: a browser context of
 * their own (desktop-sized), logged in through the form. The empty storageState matters: a context made
 * inside a test otherwise inherits the test's options, its `as` session included. Close its context when done.
 */
export async function pageAs(browser: Browser, baseURL: string | undefined, account: Account): Promise<Page> {
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 }, storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await logIn(page, account)
  return page
}

/**
 * `test.use({ as: 'rahim' })`: the test starts logged in. Each test logs in through the UI on its
 * own and gets its own storage state: the refresh cookie rotates on every page load, and presenting
 * an already-rotated one later ends the session (docs/design.md §10), so a state file shared by
 * several tests would log all but the first out.
 */
export const test = base.extend<{ as: Account | undefined }>({
  as: [undefined, { option: true }],
  storageState: async ({ as, browser, baseURL, storageState }, use, testInfo) => {
    if (!as) return use(storageState)
    const context = await browser.newContext({ baseURL })
    await logIn(await context.newPage(), as)
    const file = testInfo.outputPath(`${as}.json`)
    await context.storageState({ path: file })
    await context.close()
    await use(file)
  },
})
export { expect }
