import { ACCOUNTS, DEMO_PIN, expect, test } from '../fixtures.ts'
import { balanceOf, holdToSend } from '../helpers.ts'

// Karim → Rahim ৳500 (design §6.3): keypad, Confirm with the ৳5 fee, PIN, hold to send. Balances are
// checked as deltas through the API (each account's own GET /me), so the spec doesn't depend on what other specs moved.
test.use({ as: 'karim' })

test('Karim sends Rahim ৳500: a tap sends nothing, a hold pays the fee once', async ({ page, isMobile }) => {
  const before = { karim: await balanceOf('karim'), rahim: await balanceOf('rahim') }
  // Every send-money POST the page makes (not the fee previews): a tap must make none, the hold exactly one.
  const posts: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/v1/transactions/send-money')) posts.push(r.url())
  })

  await page.goto('/')
  await page.getByRole('button', { name: 'Send Money' }).click()
  await page.getByLabel("Receiver's number").fill(ACCOUNTS.rahim)
  await expect(page.getByText('Rahim U***')).toBeVisible() // the lookup masks the name (§9)
  const keypad = page.getByRole('group', { name: 'Amount keypad' })
  for (const key of '500') await keypad.getByRole('button', { name: key, exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Amount', exact: true })).toHaveValue('500')
  await expect(page.getByText('Fee ৳5.00')).toBeVisible()
  await page.getByRole('button', { name: 'Next' }).click()

  await expect(page.getByRole('heading', { name: 'Check and send' })).toBeVisible()
  await expect(page.getByRole('definition')).toHaveText(['৳500.00', '৳5.00'])
  const hold = page.getByRole('button', { name: 'Hold to send ৳505.00' })
  await expect(hold).toBeDisabled() // no PIN yet
  await page.getByLabel('Enter your PIN').fill(DEMO_PIN)
  await expect(hold).toBeEnabled()

  // A short tap: no request, still on Confirm.
  if (isMobile) await hold.tap()
  else await hold.click()
  await expect(page.getByRole('heading', { name: 'Check and send' })).toBeVisible()
  expect(posts).toEqual([])

  const response = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/transactions/send-money'))
  await holdToSend(page)
  const { receipt } = ((await (await response).json()) as { data: { receipt: { trxId: string; amount: string; fee: string; mine: { balanceAfter: string } } } }).data

  await expect(page.getByRole('heading', { name: 'Money sent' })).toBeVisible()
  await expect(page.getByText(receipt.trxId)).toBeVisible()
  expect(posts).toHaveLength(1)
  expect(receipt).toMatchObject({ amount: '50000', fee: '500' })

  const after = { karim: await balanceOf('karim'), rahim: await balanceOf('rahim') }
  expect(after.karim - before.karim).toBe(-(BigInt(receipt.amount) + BigInt(receipt.fee)))
  expect(after.rahim - before.rahim).toBe(BigInt(receipt.amount))
  expect(after.karim).toBe(BigInt(receipt.mine.balanceAfter))
})
