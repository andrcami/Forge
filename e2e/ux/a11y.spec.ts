import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { openDashboard, showTab, TABS, THEMES } from '../fixtures/dashboard'

// Review gate: the accessibility floor (WCAG 2.1 AA), contrast included, in both themes.
// Each tab is scanned once loaded, then each explainer step with every fold open.
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
for (const theme of THEMES) {
  for (const width of [1280, 390]) {
    test(`axe finds no WCAG 2.1 AA violation — ${theme}, ${width}px`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme })
      await page.setViewportSize({ width, height: 900 })
      await openDashboard(page)
      const scan = async (selector: string, label: string) => {
        const results = await new AxeBuilder({ page }).include(selector).withTags(TAGS).analyze()
        const found = results.violations.map(v => `${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(' ')}`)
        expect(found, label).toEqual([])
      }
      for (const tab of TABS) {
        await showTab(page, tab)
        await scan(`#tab-${tab.id}`, tab.name)
      }
      // the how-to folds start closed, and a word opened from a link has its own colours
      await page.locator('#help-how details.fold:not([open]) > summary').evaluateAll(s => s.forEach(el => (el as HTMLElement).click()))
      await expect(page.getByRole('button', { name: 'Change library' })).toBeVisible()
      await scan('#help-how', 'how-to folds')
      await page.evaluate(() => { location.hash = 'concept-size-class' })
      await expect(page.locator('#help-words dt:target')).toHaveCount(1)
      await scan('#help-words', 'words, one selected')
      // each explainer step draws its own sheet: scan every one, folds open
      const steps = page.locator('nav.rail-col button.rail-step')
      for (let i = 0; i < await steps.count(); i++) {
        await page.getByRole('tab', { name: 'Help', exact: true }).click()
        await steps.nth(i).click()
        await expect(steps.nth(i)).toHaveAttribute('aria-current', 'true')
        await page.locator('#explainer-panel details.fold:not([open]) > summary').evaluateAll(s => s.forEach(el => (el as HTMLElement).click()))
        await scan('#explainer-panel', `explainer step ${i + 1}`)
      }
      await scan('body > header', 'header')
      await scan('#store', 'footer')
    })
  }
}
