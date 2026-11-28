import { expect, test } from '@playwright/test'

test('app loads and displays word input', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByPlaceholder('Words I like')).toBeVisible()
})

test.describe('mobile word input', () => {
  test.use({ viewport: { width: 390, height: 560 }, isMobile: true, hasTouch: true })

  test('collapses and expands without shifting the feed or losing focus', async ({ page }) => {
    await page.route('https://api.dictionaryapi.dev/api/v2/entries/en/*', route => route.fulfill({ status: 404 }))
    await page.route('https://freedictionaryapi.com/api/v1/entries/en/*', route => route.fulfill({ status: 404 }))
    await page.goto('/')

    const input = page.getByRole('textbox', { name: 'Enter a word' })
    const words = page.locator('[data-word-id]')
    for (const [index, word] of ['ephemeral', 'serendipity', 'mellifluous', 'halcyon', 'petrichor', 'hiraeth'].entries()) {
      await input.fill(word)
      await input.press('Enter')
      await expect(words).toHaveCount(index + 1)
    }
    await expect(page.getByText('Looking up definition…')).toHaveCount(0)
    await input.fill('unfinished')

    const result = await input.evaluate(async (element: HTMLInputElement) => {
      const main = element.closest('main')!
      const feed = main.querySelector('[data-word-id]')!.parentElement!
      const frame = () => new Promise(requestAnimationFrame)
      const sample = () => ({
        scrollTop: main.scrollTop,
        feedOffset: feed.getBoundingClientRect().top + main.scrollTop,
        scrollHeight: main.scrollHeight,
        fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
        inputTop: element.getBoundingClientRect().top,
        focused: document.activeElement === element,
      })
      const expanded = sample()
      const sweep = async (from: number, to: number, step: number) => {
        const samples = []
        for (let top = from; step > 0 ? top <= to : top >= to; top += step) {
          main.scrollTop = top
          await frame()
          await frame()
          samples.push({ requested: top, ...sample() })
        }
        await Promise.all(element.getAnimations().map(animation => animation.finished))
        samples.push({ requested: to, ...sample() })
        return samples
      }
      return { expanded, down: await sweep(0, 100, 2), up: await sweep(100, 0, -2) }
    })

    const { expanded, down, up } = result
    const steps = [...down, ...up]
    expect(Math.max(...steps.map(step => Math.abs(step.feedOffset - expanded.feedOffset)))).toBeLessThan(1)
    expect(steps.every(step => step.scrollHeight === expanded.scrollHeight)).toBe(true)
    expect(steps.every(step => step.scrollTop === step.requested && step.focused)).toBe(true)
    expect(down.every((step, i) => i === 0 || step.fontSize <= down[i - 1].fontSize)).toBe(true)
    expect(up.every((step, i) => i === 0 || step.fontSize >= up[i - 1].fontSize)).toBe(true)
    expect(Math.max(...steps.slice(1).map((step, i) => Math.abs(step.inputTop - steps[i].inputTop)))).toBeLessThan(12)
    const compactSize = down[down.length - 1].fontSize
    expect(compactSize).toBeLessThan(expanded.fontSize)
    expect(up.at(-1)?.fontSize).toBe(expanded.fontSize)
    for (const direction of [down, up]) {
      expect(direction.some(step => step.fontSize > compactSize && step.fontSize < expanded.fontSize)).toBe(true)
    }
    await expect(input).toHaveValue('unfinished')

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.locator('main').evaluate(main => { main.scrollTop = 100 })
    await expect(input).toHaveCSS('font-size', `${compactSize}px`)
    expect(await input.evaluate(element =>
      getComputedStyle(element).transitionDuration.split(',').every(duration => Number.parseFloat(duration) < 0.001),
    )).toBe(true)
    await expect(input).toBeFocused()
  })
})

test('entering a word shows a card with definition', async ({ page }) => {
  await page.goto('/')
  const input = page.getByPlaceholder('Words I like')
  await input.fill('ephemeral')
  await input.press('Enter')
  await expect(page.getByText('ephemeral')).toBeVisible({ timeout: 10000 })
})

test('words persist across page reloads', async ({ page }) => {
  await page.goto('/')
  const input = page.getByPlaceholder('Words I like')
  await input.fill('serendipity')
  await input.press('Enter')
  await expect(page.getByText('serendipity')).toBeVisible({ timeout: 10000 })

  // Reload the page
  await page.reload()
  await expect(page.getByPlaceholder('Words I like')).toBeVisible()

  // Word should still be visible
  await expect(page.getByText('serendipity')).toBeVisible({ timeout: 5000 })
})

test.describe('mobile word card', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })

  test.beforeEach(async ({ page }) => {
    await page.route('https://freedictionaryapi.com/api/v1/entries/en/ephemeral', route => route.fulfill({
      json: { word: 'ephemeral', entries: [{ partOfSpeech: 'adjective', senses: [{ definition: 'Short-lived.' }] }] },
    }))
    await page.goto('/')
    await page.getByPlaceholder('Words I like').fill('ephemeral')
    await page.getByPlaceholder('Words I like').press('Enter')
    await expect(page.getByText('Short-lived.', { exact: true })).toBeVisible()
  })

  test('resists tiny or vertical movements but still deletes on a deliberate swipe', async ({ page, context }) => {
    await page.reload()
    const word = page.getByRole('heading', { name: 'ephemeral' })
    await word.tap({ trial: true })
    const initial = (await word.boundingBox())!
    const start = { x: Math.round(initial.x + initial.width / 2), y: Math.round(initial.y + initial.height / 2) }
    const session = await context.newCDPSession(page)
    const startTouch = () => session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] })
    const stopTouch = () => session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    async function move(dx: number, dy = 0) {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: start.x + dx, y: start.y + dy }],
      })
      await page.evaluate(() => new Promise(requestAnimationFrame))
    }

    await startTouch()
    await move(-10)
    expect((await word.boundingBox())!.x).toBeCloseTo(initial.x, 0)
    await stopTouch()

    await startTouch()
    await move(-7, 28)
    expect((await word.boundingBox())!.x).toBeCloseTo(initial.x, 0)
    await stopTouch()
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0)

    await startTouch()
    await move(-25)
    await move(-45)
    expect((await word.boundingBox())!.x).toBeLessThan(initial.x - 20)
    await stopTouch()
    await expect.poll(async () => (await word.boundingBox())!.x).toBeCloseTo(initial.x, 0)

    await startTouch()
    for (const dx of [-20, -45, -90, -140, -185])
      await move(dx)
    expect((await word.boundingBox())!.x).toBeLessThan(initial.x - 150)
    await stopTouch()
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible()
    await expect(word).toHaveCount(0)
  })

  test('a tap on Share uses the server word ID and offers a link if copying fails', async ({ page }) => {
    const heading = page.getByRole('heading', { name: 'ephemeral' })
    const share = page.getByRole('button', { name: 'Share word', exact: true })
    await heading.tap()
    await expect(share).toHaveCount(0)

    const user = { id: 'test-user', googleId: 'test-google', displayName: 'Test User', avatarUrl: null }
    await page.route('**/auth/me', route => route.fulfill({ json: user }))
    await page.route('**/api/sync', route => route.fulfill({
      json: {
        words: [{ ...route.request().postDataJSON().words[0], id: 'server-word-id' }],
        deleted: [],
        syncedAt: Date.now(),
      },
    }))
    await page.route('**/api/words/*/share', route => route.fulfill({
      status: route.request().url().endsWith('/server-word-id/share') ? 200 : 404,
      json: { url: '/shared/word/test-token' },
    }))
    await page.route('**/shared/word/test-token', (route) => {
      if (route.request().isNavigationRequest())
        return route.continue()
      return route.fulfill({
        json: { text: 'ephemeral', definitions: [], pronunciation: null, definitionStatus: 'found' },
      })
    })
    await page.addInitScript((profile) => {
      localStorage.setItem('words-auth-token', 'test-token')
      localStorage.setItem('words-auth-user', JSON.stringify(profile))
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async () => { throw new Error('Clipboard permission denied') } },
      })
    }, user)
    await page.reload()
    await heading.tap()
    await expect(share).toBeVisible()
    expect((await share.boundingBox())!.width).toBeGreaterThanOrEqual(44)
    const [request] = await Promise.all([
      page.waitForRequest('**/api/words/server-word-id/share'),
      share.tap(),
    ])
    expect(request.method()).toBe('POST')
    const link = page.getByRole('textbox', { name: 'Word share link' })
    await expect(link).toHaveValue(new URL('/shared/word/test-token', page.url()).href)
    await expect(link).not.toBeEditable()
    await page.goto(await link.inputValue())
    await expect(heading).toBeVisible()
  })
})
