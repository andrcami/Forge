import { expect, test } from '@playwright/test'
import { openDashboard, showTab, TABS } from '../fixtures/dashboard'

// The Help tab holds the live to-do list, How Forge works, the how-tos and one word list.
const HELP = TABS.find(t => t.id === 'help')!

test('each word is defined once', async ({ page }) => {
  await openDashboard(page)
  await showTab(page, HELP)
  const words = await page.locator('#help-words dt').allTextContents()
  expect(words).toContain('Optimise') // from the page
  expect(words).toContain('Size class') // from explainer.json
  expect(new Set(words.map(w => w.toLowerCase())).size).toBe(words.length)
  await expect(page.locator('#help-words dt#concept-size-class')).toHaveCount(1)
})

test('a concept link in a step opens its word', async ({ page }) => {
  await openDashboard(page)
  await showTab(page, HELP)
  await page.locator('#explainer-panel summary', { hasText: 'Concepts' }).click()
  const link = page.locator('#explainer-panel .concept-links a').first()
  const word = page.locator(`#help-words dt${(await link.getAttribute('href'))!}`)
  await link.click()
  await expect(word).toBeInViewport()
  await expect(word).toHaveText((await link.textContent())!)
})

test('the cards are evenly spaced', async ({ page }) => {
  await openDashboard(page)
  await showTab(page, HELP)
  const gaps = await page.locator('#tab-help > div > .card').evaluateAll(cards => cards.slice(1).map((c, i) => Math.round(c.getBoundingClientRect().top - cards[i].getBoundingClientRect().bottom)))
  expect(gaps).toEqual(gaps.map(() => 14))
  expect(gaps.length).toBe(6)
})

for (const width of [1280, 900, 390]) {
  test(`a jump link puts its section below the header — ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await openDashboard(page)
    await showTab(page, HELP)
    const links = page.locator('#help-jump a')
    await expect(links).toHaveCount(7)
    for (let i = 0; i < await links.count(); i++) {
      const id = (await links.nth(i).getAttribute('href'))!.slice(1)
      await links.nth(i).click()
      const heading = page.locator(`#${id} h2`).first()
      await expect(heading, id).toBeInViewport()
      const covered = await heading.evaluate(el => {
        const header = document.querySelector('body > header')!
        return getComputedStyle(header).position === 'sticky' && el.getBoundingClientRect().top < header.getBoundingClientRect().bottom
      })
      expect(covered, `${id} is under the header`).toBe(false)
      // no big gap above it either, unless the page cannot scroll further
      const top = await heading.evaluate(el => {
        const header = document.querySelector('body > header')!
        const edge = getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().bottom : 0
        const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 2
        return atEnd ? 0 : el.getBoundingClientRect().top - edge
      })
      expect(top, `${id} stops too low`).toBeLessThan(60)
    }
  })
}

test('a data refresh keeps the step, the open fold and the scroll position', async ({ page }) => {
  // state is the page's own: both parts are set just before the last repaint of a load
  const loaded = () => page.waitForFunction('!!(state.projects && state.lessons)')
  await openDashboard(page)
  await loaded()
  await showTab(page, HELP)
  const step = page.locator('nav.rail-col button.rail-step').nth(2)
  await step.click()
  const fold = page.locator('#help-how details.fold').first()
  await fold.locator('summary').click()
  await expect(fold).toHaveAttribute('open', '')
  const y = await page.evaluate(() => scrollY)
  expect(y).toBeGreaterThan(0)
  // the to-do card is drawn again and loses its mark; the step is not, and keeps it
  await page.evaluate(() => { for (const el of [document.querySelector('#help-todo .card')!, document.querySelectorAll('nav.rail-col button.rail-step')[2]]) el.setAttribute('data-mark', '') })
  await page.locator('#refresh').evaluate(b => (b as HTMLElement).click())
  await expect(page.locator('#help-todo .card')).not.toHaveAttribute('data-mark')
  await loaded()
  await expect(page.locator('#refresh')).toBeEnabled()
  await expect(step).toHaveAttribute('data-mark', '')
  await expect(step).toHaveAttribute('aria-current', 'true')
  await expect(fold).toHaveAttribute('open', '')
  expect(await page.evaluate(() => scrollY)).toBe(y)
})

test('the to-do list, the how-tos and the page words show when the explainer fails', async ({ page }) => {
  await page.route(/\/api\/explainer$/, route => route.fulfill({ status: 500, json: { error: 'broken' } }))
  await openDashboard(page)
  await showTab(page, HELP)
  await expect(page.getByText('Could not load the explainer: broken')).toBeVisible()
  await expect(page.locator('#help-todo h2')).toHaveText('Do this next')
  await expect(page.locator('#help-how h2')).toHaveText('How to')
  await expect(page.locator('#help-words dt', { hasText: 'Optimise' })).toBeVisible()
  // only sections that are on the page have a link
  expect(await page.locator('#help-jump a').evaluateAll(as => as.map(a => a.getAttribute('href')))).toEqual(['#help-todo', '#help-steps', '#help-how', '#help-words'])
  for (const href of await page.locator('#help-jump a').evaluateAll(as => as.map(a => a.getAttribute('href')!))) await expect(page.locator(href)).toHaveCount(1)
})

test('the steps still show when only the explainer text fails', async ({ page }) => {
  await page.route(/\/api\/explainer$/, async route => {
    const { stages } = await (await route.fetch()).json()
    await route.fulfill({ status: 500, json: { error: 'broken', stages } })
  })
  await openDashboard(page)
  await showTab(page, HELP)
  await expect(page.getByText('Could not load the explainer: broken')).toBeVisible()
  await expect(page.locator('nav.rail-col .rail-step').first()).toBeVisible()
  await expect(page.locator('#tab-help h2', { hasText: 'How Forge works' })).toHaveCount(1)
})
