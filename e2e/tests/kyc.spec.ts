import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { ACCOUNTS, DEMO_PIN, expect, pageAs, test } from '../fixtures.ts'
import { adminApi, apiAs, balanceOf, dataOf, holdToSend, statusOf, testPng } from '../helpers.ts'

// KYC review (design §5): the admin approves and rejects through the review page, the user sees the
// reason and resubmits. USES UP SEED STATE: Jamal (PENDING_KYC) and Nusrat (REJECTED) are the seed's
// only open cases, and a decision can't be undone, so this file runs once per run, in the phone
// project only. A fresh run (npm test) re-seeds them.
test.skip(({ isMobile }) => !isMobile, 'uses up the seeded KYC cases: phone project only')

/** From the KYC queue, open the named user's pending submission and decide it. */
async function review(admin: Page, name: string, decision: 'Approve' | 'Reject', reason?: string) {
  await admin.goto('/admin/kyc')
  await admin.getByRole('link', { name: `Review ${name}` }).click()
  await admin.getByRole('button', { name: decision, exact: true }).click()
  const dialog = admin.getByRole('dialog', { name: `${decision} ${name}?` })
  if (reason) await dialog.getByLabel('Reason').fill(reason)
  await dialog.getByRole('button', { name: decision, exact: true }).click()
  await expect(admin.getByText(decision === 'Approve' ? `${name} is approved.` : `${name} is not approved.`)).toBeVisible()
}

/** Nusrat's resubmit form: three generated images (never a real photo), then Send for review. */
async function resubmit(page: Page) {
  await page.getByRole('link', { name: 'Resubmit documents' }).click()
  const photos = [
    ['NID front', [200, 60, 20]],
    ['NID back', [20, 120, 200]],
    ['Selfie', [40, 160, 80]],
  ] as const
  for (const [label, rgb] of photos) {
    await page.getByLabel(label).setInputFiles({ name: `${label}.png`, mimeType: 'image/png', buffer: testPng([...rgb]) })
    await expect(page.getByRole('img', { name: label })).toBeVisible() // the preview: the picker took it
  }
  await page.getByRole('button', { name: 'Send for review' }).click()
  await expect(page.getByText('Your account is under review')).toBeVisible()
}

test('the admin approves Jamal, a pending agent', async ({ browser, baseURL }) => {
  const api = await adminApi()
  try {
    expect(await statusOf(api, 'jamal')).toBe('PENDING_KYC') // the seed's case, unused so far this run
    const admin = await pageAs(browser, baseURL, 'admin')
    await review(admin, 'Jamal Uddin', 'Approve')
    await admin.context().close()
    expect(await statusOf(api, 'jamal')).toBe('ACTIVE')
  } finally {
    await api.dispose()
  }
})

test.describe('Nusrat', () => {
  test.use({ as: 'nusrat' })

  test('resubmits, is rejected with a reason she sees, resubmits, is approved, then sends money', async ({ page, browser, baseURL }) => {
    const api = await adminApi()
    const agent = await apiAs('agent')
    try {
      expect(await statusOf(api, 'nusrat')).toBe('REJECTED') // the seed's case, unused so far this run
      const admin = await pageAs(browser, baseURL, 'admin')

      await page.goto('/')
      await expect(page.getByText('The NID photo is blurry. Please retake it in good light.')).toBeVisible() // the seed's reason
      await expect(page.getByRole('button', { name: 'Send Money' })).toBeDisabled()
      await resubmit(page)

      const reason = 'The selfie is too dark. Please take it again in daylight.'
      await review(admin, 'Nusrat Jahan', 'Reject', reason)
      await page.reload()
      await expect(page.getByText('Your documents were not approved')).toBeVisible()
      await expect(page.getByText(reason)).toBeVisible()
      await resubmit(page)

      await review(admin, 'Nusrat Jahan', 'Approve')
      await admin.context().close()
      await page.reload()
      await expect(page.getByRole('button', { name: 'Send Money' })).toBeEnabled()

      // She starts with ৳0: an agent cashes in ৳300 first (setup, through the API).
      await dataOf(
        await agent.post('transactions/cash-in', {
          headers: { 'Idempotency-Key': randomUUID() },
          data: { receiverPhone: ACCOUNTS.nusrat, amount: '30000', pin: DEMO_PIN, expectedFee: '0' },
        }),
      )
      const before = { nusrat: await balanceOf('nusrat'), rahim: await balanceOf('rahim') }
      await page.getByRole('button', { name: 'Send Money' }).click()
      await page.getByLabel("Receiver's number").fill(ACCOUNTS.rahim)
      await expect(page.getByText('Rahim U***')).toBeVisible()
      const keypad = page.getByRole('group', { name: 'Amount keypad' })
      for (const key of '200') await keypad.getByRole('button', { name: key, exact: true }).click()
      await page.getByRole('button', { name: 'Next' }).click()
      await page.getByLabel('Enter your PIN').fill(DEMO_PIN)
      await holdToSend(page)
      await expect(page.getByRole('heading', { name: 'Money sent' })).toBeVisible()
      expect((await balanceOf('nusrat')) - before.nusrat).toBe(-20_500n) // ৳200 + the ৳5 fee
      expect((await balanceOf('rahim')) - before.rahim).toBe(20_000n)
    } finally {
      await Promise.all([api.dispose(), agent.dispose()])
    }
  })
})
