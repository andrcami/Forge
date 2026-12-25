import { expect, test } from '@playwright/test'
import { openDashboard, showTab, TABS } from '../fixtures/dashboard'

// Review gate: the keyboard path through the tabs and the Help tab's step rail.
test('arrow keys move between tabs and wrap around', async ({ page }) => {
  await openDashboard(page)
  const floor = page.getByRole('tab', { name: 'Floor' })
  await floor.focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('tab', { name: 'Lessons' })).toBeFocused()
  await expect(page.getByRole('tab', { name: 'Lessons' })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Home')
  await expect(floor).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByRole('tab', { name: 'Help' })).toBeFocused()
  await expect(page.locator('#tab-help')).toBeVisible()
})

test('the explainer rail moves with arrow keys and opens a step with Enter', async ({ page }) => {
  await openDashboard(page)
  await showTab(page, TABS.find(t => t.id === 'help')!)
  const rail = page.locator('nav.rail-col')
  const first = rail.locator('button.rail-step').first()
  await expect(first).toHaveAttribute('aria-current', 'true')
  await first.focus()
  await page.keyboard.press('ArrowDown')
  const second = rail.locator('button.rail-step').nth(1)
  await expect(second).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(second).toHaveAttribute('aria-current', 'true')
  const name = (await second.locator('.lbl b').textContent())!.trim()
  await expect(page.locator('#explainer-panel h2')).toHaveText(name)
  await page.keyboard.press('End')
  await expect(rail.locator('button.rail-step').last()).toBeFocused()
})

test('a fold opens and closes from the keyboard', async ({ page }) => {
  await openDashboard(page)
  await showTab(page, TABS.find(t => t.id === 'help')!)
  const fold = page.locator('#explainer-panel details.fold').first()
  const wasOpen = await fold.evaluate(d => (d as HTMLDetailsElement).open)
  const isOpen = (open: boolean) => open ? expect(fold).toHaveAttribute('open', '') : expect(fold).not.toHaveAttribute('open')
  await fold.locator('summary').focus()
  await page.keyboard.press('Enter')
  await isOpen(!wasOpen)
  await page.keyboard.press('Enter')
  await isOpen(wasOpen)
})
