import { ACCOUNTS, DEMO_PIN, expect, test } from '../fixtures.ts'
import { adminApi, balanceOf, holdToSend, keepRule, putRule, ruleAt } from '../helpers.ts'

// The fee changes while the customer is on Confirm (design §6.3 FEE_CHANGED): the first hold is refused
// with the new fee and total, the second pays at the new fee. Changes the shared Send Money fee and
// puts it back after the test (keepRule), pass, fail or timeout, so no other spec sees ৳7.
test.use({ as: 'rahim' })
keepRule('fees/SEND_MONEY')

test('Rahim is told the new fee, then pays it on the second hold', async ({ page }) => {
  const api = await adminApi()
  const original = await ruleAt(api, 'fees/SEND_MONEY')
  try {
    expect(original).toMatchObject({ flatFee: '500' }) // the seed's ৳5: what Confirm shows below
    const before = await balanceOf('rahim')

    await page.goto('/send-money')
    await page.getByLabel("Receiver's number").fill(ACCOUNTS.karim)
    await expect(page.getByText('Karim H***')).toBeVisible()
    const keypad = page.getByRole('group', { name: 'Amount keypad' })
    for (const key of '500') await keypad.getByRole('button', { name: key, exact: true }).click()
    await page.getByRole('button', { name: 'Next' }).click()
    await expect(page.getByRole('definition')).toHaveText(['৳500.00', '৳5.00'])
    await page.getByLabel('Enter your PIN').fill(DEMO_PIN)

    // Meanwhile, an admin raises the fee to ৳7.
    await putRule(api, 'fees/SEND_MONEY', original, { ...original, flatFee: '700' }, 'e2e: FEE_CHANGED spec')

    await holdToSend(page)
    await expect(page.getByRole('alert')).toHaveText('The fee has changed to ৳7.00. The new total is ৳507.00. Check it, then enter your PIN again.')
    await expect(page.getByRole('definition')).toHaveText(['৳500.00', '৳7.00'])
    await expect(page.getByLabel('Enter your PIN')).toHaveValue('') // cleared: the PIN is asked for again
    expect(await balanceOf('rahim')).toBe(before) // refused: nothing moved

    await page.getByLabel('Enter your PIN').fill(DEMO_PIN)
    const response = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/transactions/send-money'))
    await expect(page.getByRole('button', { name: 'Hold to send ৳507.00' })).toBeEnabled()
    await holdToSend(page)
    expect((await response).ok()).toBe(true)
    await expect(page.getByRole('heading', { name: 'Money sent' })).toBeVisible()
    expect((await balanceOf('rahim')) - before).toBe(-50_700n)
  } finally {
    await api.dispose()
  }
})
