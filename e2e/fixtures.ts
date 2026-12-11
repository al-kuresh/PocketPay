import { test as base, expect, type Page } from '@playwright/test'

// The seeded demo accounts (server/src/db/seed.ts). The PIN is public on purpose (the live demo).
export const DEMO_PIN = '48213'
export const ACCOUNTS = {
  admin: '01800000001',
  rahim: '01800000002', // CUSTOMER
  karim: '01800000003', // CUSTOMER
  agent: '01800000004',
  store: '01800000005', // MERCHANT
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
