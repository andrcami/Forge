import { expect, test } from '@playwright/test'
import { openDashboard, showTab, TABS } from '../fixtures/dashboard'

// Review gate: reduced motion. DESIGN.md: the fold chevron turns in 160ms, and not at all
// when the user asks for reduced motion.
const chevron = '#explainer-panel details.fold > summary .chev'

test('the fold chevron animates with motion allowed', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await openDashboard(page)
  await showTab(page, TABS[3])
  expect(await page.locator(chevron).first().evaluate(el => getComputedStyle(el).transitionDuration)).toBe('0.16s')
})

test('nothing animates under reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openDashboard(page)
  await showTab(page, TABS[3])
  expect(await page.locator(chevron).first().evaluate(el => getComputedStyle(el).transitionDuration)).toBe('0s')
  const animated = await page.evaluate(() => [...document.querySelectorAll('body *')]
    .filter(el => { const cs = getComputedStyle(el); return cs.animationName !== 'none' && cs.animationDuration !== '0s' })
    .map(el => el.tagName.toLowerCase() + '.' + [...el.classList].join('.')))
  expect(animated).toEqual([])
})
