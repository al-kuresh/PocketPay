import { ACCOUNTS, DEMO_PIN, expect, test } from '../fixtures.ts'
import { balanceOf, holdToSend } from '../helpers.ts'

// An agent cashes in ৳1,000 to a customer (design §6.3): free, from the agent's e-money to the
// customer's wallet. Balances are checked as deltas, through the API.
test.use({ as: 'agent' })

test('the agent cashes in ৳1,000 to Rahim', async ({ page }) => {
  const before = { agent: await balanceOf('agent'), rahim: await balanceOf('rahim') }

  await page.goto('/')
  await page.getByRole('button', { name: 'Cash In' }).click()
  await page.getByLabel("Customer's number").fill(ACCOUNTS.rahim)
  await expect(page.getByText('Rahim U***')).toBeVisible()
  await page.getByRole('button', { name: '৳1,000' }).click() // a quick-amount chip
  await expect(page.getByRole('textbox', { name: 'Amount', exact: true })).toHaveValue('1000')
  await expect(page.getByText('No fee')).toBeVisible()
  await page.getByRole('button', { name: 'Next' }).click()

  await expect(page.getByRole('definition')).toHaveText(['৳1,000.00', '৳0.00'])
  await page.getByLabel('Enter your PIN').fill(DEMO_PIN)
  const response = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/transactions/cash-in'))
  await holdToSend(page) // "Hold to cash in ৳1,000.00"
  expect((await response).ok()).toBe(true)
  await expect(page.getByRole('heading', { name: 'Money sent' })).toBeVisible()

  const after = { agent: await balanceOf('agent'), rahim: await balanceOf('rahim') }
  expect(after.agent - before.agent).toBe(-100_000n)
  expect(after.rahim - before.rahim).toBe(100_000n)
})
