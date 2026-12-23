import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { openDashboard, showTab, TABS, THEMES } from '../fixtures/dashboard'

// Review gate: the accessibility floor (WCAG 2.1 AA), contrast included, in both themes.
// Each tab is scanned in the state it opens in, and the explainer also with every fold open.
for (const theme of THEMES) {
  for (const width of [1280, 390]) {
    test(`axe finds no WCAG 2.1 AA violation — ${theme}, ${width}px`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme })
      await page.setViewportSize({ width, height: 900 })
      await openDashboard(page)
      for (const tab of TABS) {
        await showTab(page, tab)
        if (tab.id === 'explainer') await page.locator('#explainer-panel details.fold:not([open]) > summary').evaluateAll(s => s.forEach(el => (el as HTMLElement).click()))
        const results = await new AxeBuilder({ page })
          .include(`#tab-${tab.id}`)
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze()
        const found = results.violations.map(v => `${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(' ')}`)
        expect(found, `${tab.name}`).toEqual([])
      }
      const header = await new AxeBuilder({ page }).include('body > header').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      expect(header.violations.map(v => v.id), 'header').toEqual([])
    })
  }
}
