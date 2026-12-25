import { expect, test } from '@playwright/test'
import { openDashboard, showTab, sidewaysOverflow, TABS, THEMES, WIDTHS } from '../fixtures/dashboard'

// Review gate: both themes at 1280, 900 and 390px, nothing wider than the screen.
for (const theme of THEMES) {
  for (const width of WIDTHS) {
    test(`no tab scrolls sideways — ${theme}, ${width}px`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme })
      await page.setViewportSize({ width, height: 900 })
      await openDashboard(page)
      for (const tab of TABS) {
        await showTab(page, tab)
        await expect.poll(() => sidewaysOverflow(page), { message: `${tab.name} is wider than ${width}px` }).toBe(0)
      }
    })
  }
}

test('under 700px the tabs wrap and every tab stays on screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openDashboard(page)
  for (const tab of TABS) {
    const box = await page.getByRole('tab', { name: tab.name, exact: true }).boundingBox()
    expect(box, tab.name).not.toBeNull()
    expect(box!.x + box!.width, `${tab.name} is off-screen`).toBeLessThanOrEqual(390)
    expect(box!.height, `${tab.name} is under the 44px target`).toBeGreaterThanOrEqual(44)
  }
})

test('under 700px tables stack, each value beside its column name', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openDashboard(page)
  await showTab(page, TABS.find(t => t.id === 'help')!)
  const cell = page.locator('#tab-help .table-wrap td[data-label="What it does"]').first()
  await expect(cell).toBeVisible()
  await expect(cell).toHaveCSS('display', 'grid')
  expect(await cell.evaluate(td => getComputedStyle(td, '::before').content)).toBe('"What it does"')
})

test('at 1280px tables stay tables and the header stays on screen', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openDashboard(page)
  await showTab(page, TABS.find(t => t.id === 'help')!)
  await expect(page.locator('#tab-help table').first()).toHaveCSS('display', 'table')
  await expect(page.locator('body > header')).toHaveCSS('position', 'sticky')
})
