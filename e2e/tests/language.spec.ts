import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { CLIENT_DIR } from '../config.ts'
import { ACCOUNTS, DEMO_PIN, expect, test } from '../fixtures.ts'

// বাংলা (design §11): switched on Home, it carries to Confirm; amounts are in Bangla digits; at 360 px,
// the narrowest phone the app supports, nothing scrolls sideways. The phone project only, at 360×800.
// The strings come from the app's own bn.json, so a copy edit there doesn't break the spec. The
// language lives in this test's localStorage only: no other spec sees it. Nothing is sent.
test.skip(({ isMobile }) => !isMobile, 'a phone-width check: phone project only')
test.use({ as: 'rahim', viewport: { width: 360, height: 800 } })

const bn = JSON.parse(readFileSync(path.join(CLIENT_DIR, 'src/i18n/bn.json'), 'utf8')) as {
  home: { showBalance: string }
  flows: { SEND_MONEY: { title: string; receiver: string } }
  transfer: { amount: string; next: string; checkTitle: string; pin: string }
  amount: { keypad: string }
  language: { en: string; bn: string }
}
const BANGLA_DIGITS = /^[^0-9]*[০-৯][^0-9]*$/ // at least one Bangla digit, and no ASCII digit at all

/** The page is no wider than the screen: nothing scrolls sideways. */
async function expectNoSidewaysScroll(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }))
  expect(scroll).toBeLessThanOrEqual(client)
}

test('বাংলা on Home and Confirm: Bangla digits, nothing wider than 360 px', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: bn.language.bn }).click()
  await expect(page.getByRole('button', { name: bn.language.en })).toBeVisible() // the toggle now offers English
  await expect(page.locator('html')).toHaveAttribute('lang', 'bn')

  // Home: the balance, once shown, is in Bangla digits.
  await page.getByRole('button', { name: bn.home.showBalance }).click()
  const balance = page.getByRole('button', { name: /৳/ })
  await expect(balance).toHaveText(BANGLA_DIGITS)
  await expectNoSidewaysScroll(page)

  // Confirm: Send Money ৳৫০০ to Karim, in Bangla (not sent).
  await page.getByRole('button', { name: bn.flows.SEND_MONEY.title }).click()
  await page.getByLabel(bn.flows.SEND_MONEY.receiver).fill(ACCOUNTS.karim)
  const keypad = page.getByRole('group', { name: bn.amount.keypad })
  for (const key of '৫০০') await keypad.getByRole('button', { name: key, exact: true }).click()
  await expect(page.getByRole('textbox', { name: bn.transfer.amount, exact: true })).toHaveValue('৫০০')
  await page.getByRole('button', { name: bn.transfer.next }).click()

  await expect(page.getByRole('heading', { name: bn.transfer.checkTitle })).toBeVisible()
  await expect(page.getByRole('definition')).toHaveText(['৳৫০০.০০', '৳৫.০০'])
  await page.getByLabel(bn.transfer.pin).fill(DEMO_PIN)
  await expect(page.getByRole('button', { name: /৳৫০৫\.০০/ })).toBeEnabled() // the hold button, total in Bangla
  await expectNoSidewaysScroll(page)
})
