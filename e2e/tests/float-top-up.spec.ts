import { DEMO_PIN, expect, test } from '../fixtures.ts'
import { balanceOf } from '../helpers.ts'
import type { Page } from '@playwright/test'

// The admin issues ৳2,000 of new e-money to the agent (design §6.3 FLOAT_TOPUP): a wrong PIN is
// refused with the attempts left, the right one pays; the dashboard's e-money issued rises by exactly
// the amount, and the transaction's ledger entries sum to ৳0. Deltas only.
// The wrong PIN needs no restore: the admin's next login (every test logs in afresh) resets the counter (M61).
test.use({ as: 'admin' })

/** The dashboard's "E-money issued" card, in poisha. */
async function eMoneyIssued(page: Page): Promise<bigint> {
  await page.goto('/admin')
  const card = page.getByRole('group', { name: 'E-money issued' })
  await expect(card).toContainText('৳')
  return BigInt((await card.innerText()).replace(/\D/g, ''))
}

test('the admin tops up the agent: wrong PIN, then right; e-money issued up; the entries sum to ৳0', async ({ page }) => {
  const issuedBefore = await eMoneyIssued(page)
  const agentBefore = await balanceOf('agent')

  await page.goto('/admin/float')
  await page.getByRole('combobox', { name: 'Agent' }).fill('Demo Agent')
  await page.getByRole('option', { name: /^Demo Agent/ }).click()
  await page.getByLabel('Amount (৳)').fill('2000')
  await page.getByRole('button', { name: 'Top up', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: 'Top up Demo Agent?' })
  const confirm = dialog.getByRole('button', { name: 'Top up ৳2,000.00' })
  await dialog.getByLabel('Your PIN').fill('11111')
  await confirm.click()
  // 2 of 3: the right PIN below resets the count, so every run of this spec starts from 3.
  await expect(dialog.getByRole('alert')).toHaveText('Wrong PIN. 2 attempts left before your account locks.')
  expect(await balanceOf('agent')).toBe(agentBefore) // refused: nothing issued

  await dialog.getByLabel('Your PIN').fill(DEMO_PIN)
  await confirm.click()
  await expect(page.getByRole('heading', { name: 'Float topped up' })).toBeVisible()
  const trxId = (await page.getByRole('definition').filter({ hasText: /^PP/ }).innerText()).trim()
  expect((await balanceOf('agent')) - agentBefore).toBe(200_000n)

  expect((await eMoneyIssued(page)) - issuedBefore).toBe(200_000n)

  await page.goto(`/admin/transactions/${trxId}`)
  // A table on desktop, a list on the phone: the section either way. The float out, the agent in, sum ৳0.
  const entries = page.getByRole('region', { name: 'Ledger entries' })
  await expect(entries).toContainText('PocketPay float')
  await expect(entries).toContainText('−৳2,000.00')
  await expect(entries).toContainText('+৳2,000.00')
  await expect(entries.getByText('Sum of entries ৳0.00')).toBeVisible()
  await expect(page.getByText("The entries don't sum to zero.")).toHaveCount(0)
})
