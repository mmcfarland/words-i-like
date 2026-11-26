import { expect, test } from '@playwright/test'

async function addWord(page: import('@playwright/test').Page, word: string) {
  const input = page.getByPlaceholder('Words I like')
  await input.fill(word)
  await input.press('Enter')
  await expect(page.getByText(word).first()).toBeVisible({ timeout: 10000 })
}

test.beforeEach(async ({ page }) => {
  await page.route('https://freedictionaryapi.com/api/v1/entries/en/*', async (route) => {
    const word = new URL(route.request().url()).pathname.split('/').at(-1)
    await route.fulfill({
      json: { word, entries: [{ partOfSpeech: 'adjective', senses: [{ definition: `Test definition for ${word}` }] }] },
    })
  })
})

test('flashcards: open, flip, advance, and complete', async ({ page }) => {
  await page.goto('/')
  await addWord(page, 'ephemeral')
  await addWord(page, 'serendipity')

  await page.getByLabel('Flashcards').click()
  await expect(page.getByTestId('flashcards-page')).toBeVisible()

  // Front shows count; flipping reveals the definition
  await expect(page.getByText('1 / 2')).toBeVisible()
  const card = page.getByRole('button', { name: /reveal definition/i })
  await card.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: /Definition of/i })).toHaveAttribute('aria-pressed', 'true')

  // Advance to the last card, then finish to the summary
  await page.getByLabel('Next card').click()
  await expect(page.getByText('2 / 2')).toBeVisible()
  await page.getByLabel('Next card').click()
  await expect(page.getByText('All done!')).toBeVisible()
  await expect(page.getByRole('button', { name: /review missed cards/i })).toHaveCount(0)

  // Reshuffle restarts the deck
  await page.getByRole('button', { name: /Reshuffle/i }).click()
  await expect(page.getByText('1 / 2')).toBeVisible({ timeout: 10000 })
})

test('flashcards: rate revealed cards and replay only misses', async ({ page }) => {
  await page.goto('/')
  await addWord(page, 'ephemeral')
  await addWord(page, 'serendipity')
  await addWord(page, 'mellifluous')
  await page.getByLabel('Flashcards').click()

  const front = page.getByRole('button', { name: /tap to reveal definition/i })
  const ratings = page.getByRole('group', { name: 'Rate your recall' })
  const replay = page.getByRole('button', { name: 'Review missed cards (1)' })
  const missedCardLabel = (await front.getAttribute('aria-label'))!

  await expect(ratings).toHaveCount(0)
  await front.click()
  await ratings.getByRole('button', { name: 'Again' }).click()
  await expect(page.getByText('2 / 3')).toBeVisible()
  await expect(ratings).toHaveCount(0)

  await expect(front).toHaveCount(1)
  await front.click()
  await ratings.getByRole('button', { name: 'Got it' }).click()
  await expect(page.getByText('3 / 3')).toBeVisible()
  await page.getByLabel('Next card').click()

  await replay.click()
  await expect(page.getByText('1 / 1')).toBeVisible()
  await expect(front).toHaveAccessibleName(missedCardLabel)
  await front.click()
  await ratings.getByRole('button', { name: 'Again' }).click()
  await replay.click()

  await expect(front).toHaveAccessibleName(missedCardLabel)
  await front.click()
  await ratings.getByRole('button', { name: 'Got it' }).click()
  await expect(page.getByText('All done!')).toBeVisible()
  await expect(replay).toHaveCount(0)
  await page.getByRole('button', { name: /reshuffle/i }).click()
  await expect(page.getByText('1 / 3')).toBeVisible()
})

test('flashcards: list switcher defaults to All Words', async ({ page }) => {
  await page.goto('/')
  await addWord(page, 'mellifluous')
  await page.getByLabel('Flashcards').click()
  await expect(page.getByRole('button', { name: 'All Words' })).toBeVisible()
})

test.describe('flashcards touch gestures', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('swipes forward from the flipped definition side', async ({ page }) => {
    await page.goto('/')
    await addWord(page, 'ephemeral')
    await addWord(page, 'serendipity')
    await addWord(page, 'mellifluous')

    await page.getByLabel('Flashcards').click()
    await expect(page.getByText('1 / 3')).toBeVisible()
    const card = page.getByRole('button', { name: /reveal definition/i }).first()
    await card.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: /Definition of/i }).first()).toHaveAttribute('aria-pressed', 'true')

    const box = (await page.getByTestId('flashcards-page').boundingBox())!
    const y = box.y + 260
    await page.mouse.move(330, y)
    await page.mouse.down()
    for (const x of [300, 250, 170, 90, 30])
      await page.mouse.move(x, y, { steps: 3 })
    await page.mouse.up()

    await expect(page.getByText('2 / 3')).toBeVisible({ timeout: 3000 })
  })
})
