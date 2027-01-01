import { expect, test } from '@playwright/test'

// The chain is reset and letter #1 sealed by tests/e2e/seed.ts before this runs.
const FIRST = process.env.E2E_FIRST_LETTER ?? ''
const letter = (who: string) =>
  `Dear stranger, this is ${who} writing from a test browser. I hope the week is kind to you, and that something small makes you laugh today.`

test('two strangers pass letters along, and the chain grows live', async ({ browser }) => {
  expect(FIRST.length).toBeGreaterThan(80)

  const alice = await (await browser.newContext()).newPage()
  const bob = await (await browser.newContext()).newPage()
  await alice.goto('/')
  await bob.goto('/')

  await expect(alice.getByRole('heading', { name: 'A stranger left a letter for you.' })).toBeVisible()
  await expect(alice.locator('#count')).toContainText('1 letter has passed from hand to hand')
  await expect(alice.locator('#notice')).toContainText('30 days')
  await expect(alice.locator('#seals li')).toHaveCount(1)
  await expect(alice.locator('#stat-letters')).toHaveText('1')
  await expect(alice.locator('#stat-reads')).toHaveText('0')

  // Too short: sent back by the page itself.
  await alice.locator('#letter').fill('Hello')
  await alice.getByRole('button', { name: 'Seal mine and open theirs' }).click()
  await expect(alice.locator('#form-error')).toContainText('at least 80 characters')

  // Alice writes and receives letter #1.
  await alice.locator('#letter').fill(letter('Alice'))
  await alice.getByRole('button', { name: 'Seal mine and open theirs' }).click()
  // The letter opens in a dialog first; keeping it files it under "Letters left for you".
  const reveal = alice.getByRole('dialog', { name: 'A letter for you' })
  await expect(reveal).toBeVisible()
  await expect(alice.locator('#reveal-note')).toContainText('sealed as #2')
  await expect(reveal.getByRole('link', { name: 'Find it on his profile' })).toHaveAttribute(
    'href',
    'https://github.com/Aayush-Sood101#a-letter-is-waiting-for-you',
  )
  await reveal.getByRole('button', { name: 'Keep it' }).click()
  await expect(reveal).toBeHidden()
  await expect(alice.locator('#received')).toBeVisible()
  await expect(alice.locator('#letters .letter-text').first()).toHaveText(FIRST)
  await expect(alice.locator('#status')).toContainText('Your letter #2 is sealed')
  await expect(alice.getByRole('button', { name: 'Seal mine and open theirs' })).toBeDisabled()

  // Bob's page hears about the new seal without reloading, in the chain and in the register.
  await expect(bob.locator('#seals li')).toHaveCount(2)
  await expect(bob.locator('#register tr').first()).toContainText('#2')
  await expect(bob.locator('#register tr').first()).toContainText('waiting')

  // Bob writes and receives Alice's letter; Alice sees hers was opened.
  await bob.locator('#letter').fill(letter('Bob'))
  await bob.getByRole('button', { name: 'Seal mine and open theirs' }).click()
  await bob.getByRole('dialog', { name: 'A letter for you' }).getByRole('button', { name: 'Keep it' }).click()
  await expect(bob.locator('#letters .letter-text').first()).toHaveText(letter('Alice'))
  await expect(alice.locator('#status')).toContainText('Your letter #2 was opened')

  // The received letter survives a reload on that device.
  await bob.reload()
  await expect(bob.locator('#letters .letter-text').first()).toHaveText(letter('Alice'))

  // Bob reports it.
  await bob.getByRole('button', { name: 'Report this letter' }).click()
  await bob.locator('.report-form textarea').fill('Testing the report button.')
  await bob.getByRole('button', { name: 'Send report' }).click()
  await expect(bob.locator('.report-status')).toContainText('Reported.')

  // Anyone can check the whole chain in the browser.
  await bob.getByRole('button', { name: 'Check the whole chain' }).click()
  await expect(bob.locator('#verify-result')).toContainText('All 3 seals check out')
})

test('letter text is shown as text, never as HTML', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => {
    localStorage.setItem(
      'sealed-letter:received',
      JSON.stringify([{ seq: 99, sealedAt: new Date().toISOString(), receivedAt: new Date().toISOString(), text: '<img src=x onerror="window.__pwned=1"><b>bold</b>' }]),
    )
  })
  await page.reload()
  await expect(page.locator('#letters .letter-text')).toHaveText('<img src=x onerror="window.__pwned=1"><b>bold</b>')
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined()
  await expect(page.locator('#letters img')).toHaveCount(0)
})
