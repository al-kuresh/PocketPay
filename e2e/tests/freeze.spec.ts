import type { Page } from '@playwright/test'
import { ACCOUNTS, DEMO_PIN, expect, logIn, pageAs, test } from '../fixtures.ts'
import { adminApi, balanceOf, holdToSend, keepUnfrozen, statusOf } from '../helpers.ts'

// The admin freezes Karim while he is about to pay (design §5): his payment is refused and nothing
// moves, and his sessions end; once unfrozen he logs in again and pays. Freezing is shared state: he is unfrozen after the test (keepUnfrozen), pass, fail or timeout.
test.use({ as: 'karim' })
keepUnfrozen('karim')

/** Karim's Send Money to Rahim, up to Confirm with the PIN in. */
async function readyToSend(page: Page) {
  await page.goto('/send-money')
  await page.getByLabel("Receiver's number").fill(ACCOUNTS.rahim)
  await expect(page.getByText('Rahim U***')).toBeVisible()
  const keypad = page.getByRole('group', { name: 'Amount keypad' })
  for (const key of '200') await keypad.getByRole('button', { name: key, exact: true }).click()
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByLabel('Enter your PIN').fill(DEMO_PIN)
}

/** On Karim's page in the admin's users list: Freeze or Unfreeze, with a reason. */
async function setFrozen(admin: Page, action: 'Freeze' | 'Unfreeze') {
  await admin.goto('/admin/users')
  await admin.getByRole('searchbox', { name: 'Search' }).fill('Karim')
  await admin.getByRole('link', { name: 'Open Karim Hasan' }).click()
  await admin.getByRole('button', { name: action, exact: true }).click()
  const dialog = admin.getByRole('dialog', { name: `${action} Karim Hasan?` })
  await dialog.getByLabel('Reason').fill(action === 'Freeze' ? 'e2e: suspicious activity reported' : 'e2e: checked, all fine')
  await dialog.getByRole('button', { name: action, exact: true }).click()
  await expect(admin.getByText(action === 'Freeze' ? 'Karim Hasan is frozen.' : 'Karim Hasan is active again.')).toBeVisible()
}

test('a frozen Karim cannot pay; unfrozen, he can', async ({ page, browser, baseURL }) => {
  const api = await adminApi()
  const admin = await pageAs(browser, baseURL, 'admin')
  try {
    const before = await balanceOf('karim')
    await readyToSend(page)

    await setFrozen(admin, 'Freeze')
    const refused = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/transactions/send-money'))
    await holdToSend(page)
    // docs/api.md: a caller who isn't ACTIVE gets 403 ACCOUNT_NOT_ACTIVE, with the status in details.
    const res = await refused
    expect(res.status()).toBe(403)
    expect(await res.json()).toMatchObject({ error: { code: 'ACCOUNT_NOT_ACTIVE', details: { status: 'FROZEN' } } })
    await expect(page.getByRole('alert')).toHaveText("Your account isn't active yet, so you can't move money.")
    expect(await statusOf(api, 'karim')).toBe('FROZEN')

    await setFrozen(admin, 'Unfreeze')
    expect(await balanceOf('karim')).toBe(before) // the refused payment moved nothing (read once he can log in again)
    // Freezing ended his sessions (design §10): back to the login page, and in again.
    await page.goto('/')
    await expect(page).toHaveURL(/\/login$/)
    await logIn(page, 'karim')
    await readyToSend(page)
    await holdToSend(page)
    await expect(page.getByRole('heading', { name: 'Money sent' })).toBeVisible()
    expect((await balanceOf('karim')) - before).toBe(-20_500n) // ৳200 + the ৳5 fee
  } finally {
    await Promise.all([api.dispose(), admin.context().close()])
  }
})
