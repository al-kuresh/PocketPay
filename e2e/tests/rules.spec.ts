import type { Page } from '@playwright/test'
import { expect, pageAs, test } from '../fixtures.ts'
import { adminApi, keepRule, ruleAt, type RuleRow } from '../helpers.ts'

// Fees & limits (design §6.4, the admin's Rules page), on the Cash Out limits, which no other spec
// pays through. Each test changes that shared row; keepRule puts it back after each test, pass, fail or timeout.
test.use({ as: 'admin' })

const PATH = 'limits/CASH_OUT'
keepRule(PATH)
const DAY = 'Transactions a day'

/** The Cash Out limits form on a freshly loaded Rules page. */
async function cashOutLimits(page: Page) {
  await page.goto('/admin/rules')
  return page.getByRole('form', { name: 'Cash Out limits' })
}

/** Save → the dialog (showing `change`, if given) → a reason → Save changes. */
async function saveWithReason(page: Page, reason: string, change?: string) {
  await page.getByRole('form', { name: 'Cash Out limits' }).getByRole('button', { name: 'Save' }).click()
  const dialog = page.getByRole('dialog', { name: 'Change Cash Out limits?' })
  if (change) await expect(dialog).toContainText(change)
  await dialog.getByLabel('Reason').fill(reason)
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  return dialog
}

/** Runs `body` with the row as it was (the seed's: the tests below assume it). keepRule restores it afterwards. */
async function withCashOutLimits(body: (original: RuleRow) => Promise<void>) {
  const api = await adminApi()
  const original = await ruleAt(api, PATH)
  await api.dispose()
  expect(original).toMatchObject({ maxCountDay: 100, maxCountMonth: 250 })
  await body(original)
}

test('the admin edits a limit: the dialog shows before → after, and it is saved', async ({ page }) => {
  await withCashOutLimits(async () => {
    const form = await cashOutLimits(page)
    await form.getByLabel(DAY).fill('90')
    const dialog = await saveWithReason(page, 'e2e: a lower daily count', `${DAY}100 → 90`)
    await expect(page.getByText('Saved.')).toBeVisible()
    await expect(dialog).toBeHidden()
    await expect(form.getByLabel(DAY)).toHaveValue('90')
    const api = await adminApi()
    expect(await ruleAt(api, PATH)).toMatchObject({ maxCountDay: 90 })
    await api.dispose()
  })
})

test('an invalid edit shows the field error, and nothing is saved', async ({ page }) => {
  await withCashOutLimits(async (original) => {
    const form = await cashOutLimits(page)
    await form.getByLabel(DAY).fill('300') // more than the 250 a month: only the server knows the pair
    await saveWithReason(page, 'e2e: an impossible daily count')
    await expect(form.getByLabel(DAY)).toHaveAccessibleDescription("Can't be more than “Transactions a month”.")
    const api = await adminApi()
    expect(await ruleAt(api, PATH)).toEqual(original)
    await api.dispose()
  })
})

test('a save from a page loaded before another change is refused with the conflict', async ({ page, browser, baseURL }) => {
  await withCashOutLimits(async () => {
    // The second page loads the rules first: its `before` goes stale when the first page saves.
    const stale = await pageAs(browser, baseURL, 'admin')
    try {
      const staleForm = await cashOutLimits(stale)
      await expect(staleForm.getByLabel(DAY)).toHaveValue('100')

      const form = await cashOutLimits(page)
      await form.getByLabel(DAY).fill('90')
      await saveWithReason(page, 'e2e: the first change')
      await expect(page.getByText('Saved.')).toBeVisible()

      await staleForm.getByLabel('Transactions a month').fill('240')
      await saveWithReason(stale, 'e2e: the second, stale change')
      await expect(stale.getByText('Someone else changed this meanwhile. Reload to see the current values.')).toBeVisible()
      // Reloaded with the current values, and what was typed shown beside them.
      await expect(staleForm.getByLabel(DAY)).toHaveValue('90')
      await expect(staleForm.getByText('You typed: 100')).toBeVisible()
      await expect(staleForm.getByText('You typed: 240')).toBeVisible()
      const api = await adminApi()
      expect(await ruleAt(api, PATH)).toMatchObject({ maxCountDay: 90, maxCountMonth: 250 })
      await api.dispose()
    } finally {
      await stale.context().close()
    }
  })
})
