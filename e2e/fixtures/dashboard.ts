import { expect, type Page } from '@playwright/test'

export const TABS = [
  { id: 'floor', name: 'Floor' },
  { id: 'lessons', name: 'Lessons' },
  { id: 'companions', name: 'Companions' },
  { id: 'explainer', name: 'How Forge works' },
  { id: 'settings', name: 'Settings' },
  { id: 'help', name: 'Help' },
] as const

/** The widths and themes of the design-system review gate (DESIGN.md). */
export const WIDTHS = [1280, 900, 390] as const
export const THEMES = ['light', 'dark'] as const

export function dashboardUrl(): string {
  const url = process.env.FORGE_DASHBOARD_URL
  if (!url) throw new Error('FORGE_DASHBOARD_URL is not set: e2e/global-setup.ts did not run')
  return url
}

export async function openDashboard(page: Page) {
  await page.goto(dashboardUrl())
  await expect(page.getByRole('tab', { name: 'Floor' })).toBeVisible()
  // the footer path comes from /api; until it arrives, a long path cannot overflow
  await expect(page.locator('#store')).not.toBeEmpty()
}

/** Selects a tab by its name and waits until its panel has rendered content. */
export async function showTab(page: Page, tab: (typeof TABS)[number]) {
  await page.getByRole('tab', { name: tab.name, exact: true }).click()
  const panel = page.locator(`#tab-${tab.id}`)
  await expect(panel).toBeVisible()
  await expect(panel.locator('h2').first()).toBeVisible()
  // headings are static or drawn first; the data replaces "Loading…" later
  await expect(panel.getByText(/^Loading/)).toHaveCount(0)
}

/** Page width beyond the viewport, in CSS pixels; 0 when nothing scrolls sideways. */
export async function sidewaysOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
}
