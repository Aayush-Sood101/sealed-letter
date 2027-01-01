import { expect, test } from '@playwright/test'

test('the page fits the screen without sideways scrolling', async ({ page }, info) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'A stranger left a letter for you.' })).toBeVisible()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(0)
  await page.screenshot({ path: `test-results/page-${info.project.name}.png`, fullPage: true })
})

test('the owner desk asks for a sign-in and says what it can do', async ({ page }) => {
  await page.goto('/desk')
  await expect(page.getByRole('heading', { name: "The owner's desk" })).toBeVisible()
  await expect(page.getByText('only if its reader reported it')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send me a sign-in link' })).toBeVisible()
})
