import { expect, test } from '@playwright/test'

async function addWord(page: import('@playwright/test').Page, word: string) {
  const input = page.getByPlaceholder('Words I like')
  await input.fill(word)
  await input.press('Enter')
  await expect(page.getByText(word).first()).toBeVisible({ timeout: 10000 })
  await expect(page.getByText('Looking up definition…')).toHaveCount(0)
}

test.beforeEach(async ({ page }) => {
  await page.route('https://api.dictionaryapi.dev/api/v2/entries/en/*', route => route.fulfill({ status: 404 }))
  await page.route('https://freedictionaryapi.com/api/v1/entries/en/*', async (route) => {
    const word = new URL(route.request().url()).pathname.split('/').at(-1)
    const senses = word === 'ephemeral'
      ? Array.from({ length: 12 }, (_, index) => ({ definition: `Test definition ${index + 1} for ${word}: something that only lasts for a short time.` }))
      : [{ definition: `Test definition for ${word}` }]
    await route.fulfill({ json: { word, entries: [{ partOfSpeech: 'adjective', senses }] } })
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
  await ratings.getByRole('button', { name: 'Review again' }).click()
  await expect(page.getByText('2 / 3')).toBeVisible()
  await expect(ratings).toHaveCount(0)

  await expect(front).toHaveCount(1)
  await front.click()
  await ratings.getByRole('button', { name: 'I knew it' }).click()
  await expect(page.getByText('3 / 3')).toBeVisible()
  await page.getByLabel('Next card').click()

  await replay.click()
  await expect(page.getByText('1 / 1')).toBeVisible()
  await expect(front).toHaveAccessibleName(missedCardLabel)
  await front.click()
  await ratings.getByRole('button', { name: 'Review again' }).click()
  await replay.click()

  await expect(front).toHaveAccessibleName(missedCardLabel)
  await front.click()
  await ratings.getByRole('button', { name: 'I knew it' }).click()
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

    const active = page.locator('[data-card-offset="0"]')
    const next = page.locator('[data-card-offset="1"]')
    const originalX = (await active.boundingBox())!.x
    const nextX = (await next.boundingBox())!.x
    expect(nextX).toBeLessThan(390)
    const box = (await page.getByTestId('flashcards-page').boundingBox())!
    const y = box.y + 260
    await page.mouse.move(250, y)
    await page.mouse.down()
    await page.mouse.move(232, y, { steps: 3 })
    await expect.poll(async () => (await next.boundingBox())!.x).toBeCloseTo(nextX - 18)
    expect((await active.boundingBox())!.x).toBeCloseTo(originalX - 18)
    await page.mouse.up()
    await expect.poll(async () => (await active.boundingBox())!.x).toBeCloseTo(originalX)
    await expect(page.getByText('1 / 3')).toBeVisible()

    await page.mouse.move(330, y)
    await page.mouse.down()
    for (const x of [300, 250, 170, 90, 30])
      await page.mouse.move(x, y, { steps: 3 })
    await page.mouse.up()

    await expect(page.getByText('2 / 3')).toBeVisible({ timeout: 3000 })
    for (const name of ['Previous card', 'Next card']) {
      const button = page.getByRole('button', { name })
      const circle = (await button.boundingBox())!
      const arrow = (await button.locator('svg path').boundingBox())!
      expect(arrow.x + arrow.width / 2).toBeCloseTo(circle.x + circle.width / 2)
      expect(arrow.y + arrow.height / 2).toBeCloseTo(circle.y + circle.height / 2)
    }
  })

  test('long definitions keep an inset viewport and scroll vertically without flipping', async ({ page }) => {
    await page.goto('/')
    await addWord(page, 'ephemeral')
    await page.getByLabel('Flashcards').click()
    await page.getByRole('button', { name: /tap to reveal definition/i }).tap()
    const back = page.getByRole('button', { name: 'Definition of ephemeral' })
    const lastDefinition = back.getByText(/Test definition 12/)
    await expect(lastDefinition).not.toBeInViewport()

    const scroller = lastDefinition.locator('xpath=../../..')
    await expect.poll(() => scroller.evaluate((el) => {
      const rotor = el.parentElement!.parentElement!
      const transform = getComputedStyle(rotor).transform
      return transform !== 'none' && new DOMMatrixReadOnly(transform).m11 < -0.99999
    })).toBe(true)
    const bounds = (await scroller.boundingBox())!
    const cardBounds = (await back.boundingBox())!
    expect(bounds.y - cardBounds.y).toBeGreaterThanOrEqual(16)
    expect(cardBounds.y + cardBounds.height - bounds.y - bounds.height).toBeGreaterThanOrEqual(24)

    const cdp = await page.context().newCDPSession(page)
    const x = bounds.x + 70
    const startY = bounds.y + bounds.height - 20
    await expect.poll(() => scroller.evaluate((el, point) =>
      el.contains(document.elementFromPoint(point.x, point.y)),
    { x, y: startY })).toBe(true)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: startY }] })
    for (let offset = 20; offset <= 160; offset += 20)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: startY - offset }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    await expect(back).toHaveAttribute('aria-pressed', 'true')
    await scroller.evaluate(el => el.scrollTo(0, el.scrollHeight))
    await expect(lastDefinition).toBeInViewport()
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + 110, y: startY }] })
    for (let offset = 20; offset <= 160; offset += 20)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 110 - offset, y: startY }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(page.getByText('All done!')).toBeVisible()
  })

  test('reduced motion keeps flip and button navigation without a neighboring card', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await addWord(page, 'ephemeral')
    await addWord(page, 'serendipity')
    await page.getByLabel('Flashcards').click()
    await expect(page.getByText('1 / 2')).toBeVisible()
    await expect(page.locator('[data-card-offset="1"]')).toHaveCount(0)
    await page.getByRole('button', { name: /tap to reveal definition/i }).press('Enter')
    await expect(page.getByRole('group', { name: 'Rate your recall' })).toBeVisible()
    await page.getByRole('button', { name: 'Next card' }).press('Enter')
    await expect(page.getByText('2 / 2')).toBeVisible()
  })
})
