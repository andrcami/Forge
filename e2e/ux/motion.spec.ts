import { expect, test } from '@playwright/test'
import { openDashboard, showTab, TABS } from '../fixtures/dashboard'

// Review gate: reduced motion. DESIGN.md: the fold chevron turns in 160ms, and not at all
// when the user asks for reduced motion.
const chevron = '#explainer-panel details.fold > summary .chev'

test('the fold chevron animates with motion allowed', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await openDashboard(page)
  await showTab(page, TABS.find(t => t.id === 'help')!)
  await expect(page.locator(chevron).first()).toHaveCSS('transition-duration', '0.16s')
})

test('nothing animates under reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openDashboard(page)
  await showTab(page, TABS.find(t => t.id === 'help')!)
  await expect(page.locator(chevron).first()).toHaveCSS('transition-duration', '0s')
  // any element with an animation or a transition longer than 0s, on any property
  const animated = await page.evaluate(() => {
    const moves = (d: string) => d.split(',').some(t => parseFloat(t) > 0)
    return [...document.querySelectorAll('body *')]
      .filter(el => { const cs = getComputedStyle(el); return (cs.animationName !== 'none' && moves(cs.animationDuration)) || moves(cs.transitionDuration) })
      .map(el => el.tagName.toLowerCase() + '.' + [...el.classList].join('.'))
  })
  expect(animated).toEqual([])
})
