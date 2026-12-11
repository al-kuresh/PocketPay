import { expect, logIn, test } from '../fixtures.ts'

// The suite's floor: the app loads, and a demo customer gets in. Runs on phone and desktop.
test('the login page loads', async ({ page }) => {
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible()
  await expect(page.getByLabel('Phone number')).toBeVisible()
})

test('a demo customer logs in and reaches Home', async ({ page }) => {
  await logIn(page, 'rahim')
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('heading', { name: 'Home' })).toBeAttached() // sr-only on Home
  await expect(page.getByRole('button', { name: 'Tap to see balance' })).toBeVisible()
})

test.describe('with a saved session', () => {
  test.use({ as: 'rahim' })

  test('a logged-in customer opens straight onto Home', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('button', { name: 'Tap to see balance' })).toBeVisible()
  })
})
