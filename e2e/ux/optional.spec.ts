import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { openDashboard, showTab, sidewaysOverflow, TABS, THEMES, WIDTHS } from '../fixtures/dashboard'

// Review gate for the Optional plugins card on the Companions tab: the Install
// button, and the result rows it draws after an install, in both themes and at
// every width, by keyboard. The install answer is faked, so no real
// `claude plugin install` runs; the overview is the real one, with the claude
// CLI marked as found and every plugin as not installed, so the button shows
// on any host (CI has no claude CLI).
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
const COMPANIONS = TABS.find(t => t.id === 'companions')!
type Outcome = 'installed' | 'failed' | 'upgraded'

// After a done install the page fetches the overview again, and the real one
// then lists the plugin as installed; the fake does the same, so the spec checks
// the row users see (an "installed" pill, no button), not a state the app never draws.
async function fakeInstall(page: Page, outcome: Outcome) {
  let installed = false
  await page.route(/\/api\/overview$/, async route => {
    const response = await route.fetch()
    const o = await response.json()
    o.installAvailable = true
    for (const r of o.optional ?? []) {
      if (outcome === 'upgraded' && !installed) { r.state = 'behind'; r.installed = '1.0.89' }
      else if (installed) { r.state = 'installed'; r.installed = '2.2.24' } else { r.state = 'not installed'; delete r.installed }
    }
    await route.fulfill({ response, json: o })
  })
  // the server answers 502 when an install step fails (src/dashboard/server.ts)
  await page.route(/\/api\/optional\/install$/, route => {
    if (outcome === 'installed') installed = true
    return outcome === 'installed'
    ? route.fulfill({ json: { output: '$ claude plugin install context-mode@context-mode\nSuccessfully installed plugin: context-mode@context-mode (scope: user)' } })
    : route.fulfill({ status: 502, json: { error: 'the context-mode marketplace checkout is at 3c6aebe41a73ab8ac1ff52a69508e4b8f3b93ccd, not the reviewed commit d1c6a98a988a8601d1140358ad02ae83493b5052 (mksglu/context-mode#v2.2.24); not installing. If it was added before without the pin, run `claude plugin marketplace remove context-mode` and install again.' } })
  })
}

const card = (page: Page) => page.locator('#optional-plugins')

for (const theme of THEMES) {
  for (const width of WIDTHS) {
    test(`a plugin behind its pin has an Upgrade button that works — ${theme}, ${width}px`, async ({ page }) => {
      await fakeInstall(page, 'upgraded')
      await page.route(/\/api\/optional\/upgrade$/, async route => {
        return route.fulfill({ json: { ok: true, level: 'done', message: 'Now at v2.2.24. Start a new Claude Code session to load it.', output: '$ claude plugin marketplace remove context-mode' } })
      })
      await page.emulateMedia({ colorScheme: theme })
      await page.setViewportSize({ width, height: 900 })
      await openDashboard(page)
      await showTab(page, COMPANIONS)
      await expect(card(page).locator('.pill', { hasText: 'behind 1.0.89' }).first()).toBeVisible()
      await expect(card(page).getByText(/^pinned v/).first()).toBeVisible()
      await card(page).getByRole('button', { name: 'Upgrade' }).first().click()
      await expect(card(page).getByText(/^Now at v2\.2\.24\./)).toBeVisible()
      await expect(page.locator('#companion-status')).toHaveText(/: Now at v2\.2\.24\./)
      await expect.poll(() => sidewaysOverflow(page), { message: `the page is wider than ${width}px` }).toBe(0)
      const results = await new AxeBuilder({ page }).include('#optional-plugins').withTags(TAGS).analyze()
      expect(results.violations.map(v => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([])
    })
  }
}

test('a plugin behind its pin shows on the Floor and in Help, and a companion shows both its numbers', async ({ page }) => {
  await fakeInstall(page, 'upgraded')
  await page.route(/\/api\/overview$/, async route => {
    const response = await route.fetch()
    const o = await response.json()
    o.installAvailable = false
    for (const r of o.optional) { r.state = 'behind'; r.installed = '1.0.89' }
    o.companions[0].shown = 'v9.9.9 (reports 9.0.0)'
    await route.fulfill({ response, json: o })
  })
  await openDashboard(page)
  await expect(page.locator('.comp[data-optional="context-mode"] .pill')).toHaveText('behind')
  await showTab(page, COMPANIONS)
  await expect(page.locator('#companions-card').getByText('v9.9.9 (reports 9.0.0)')).toBeVisible()
  await showTab(page, TABS.find(t => t.id === 'help')!)
  await expect(page.locator('li', { hasText: 'Upgrade context-mode.' })).toContainText('claude plugin install context-mode@context-mode')
  await expect(page.locator('li', { hasText: 'Upgrade context-mode.' })).toContainText('deletes the options set for it')
})

test('the Install button is reached and pressed from the keyboard', async ({ page }) => {
  await fakeInstall(page, 'failed')
  await openDashboard(page)
  await showTab(page, COMPANIONS)
  const install = card(page).getByRole('button', { name: 'Install' }).first()
  await expect(install).toBeVisible()
  await page.getByRole('tab', { name: COMPANIONS.name, exact: true }).focus()
  for (let i = 0; i < 100 && !(await install.evaluate(b => b === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(install).toBeFocused()
  expect(await install.evaluate(b => getComputedStyle(b).outlineStyle), 'focus ring').not.toBe('none')
  await page.keyboard.press('Enter')
  await expect(card(page).getByText(/^Install failed\. Run the command yourself:/)).toBeVisible()
  const output = card(page).locator('pre')
  await expect(output).toContainText('not the reviewed commit')
  await expect(page.locator('#companion-status')).toHaveText(/: Install failed\.$/)
  await expect(install).toBeFocused() // kept across the re-render
  await output.focus()
  await expect(output).toBeFocused()
})

test('a refused install (409) says another run is going, on the card and to a screen reader', async ({ page }) => {
  await fakeInstall(page, 'failed')
  await page.route(/\/api\/optional\/install$/, route => route.fulfill({ status: 409, json: { error: 'the install is already running' } }))
  await openDashboard(page)
  await showTab(page, COMPANIONS)
  const name = await card(page).locator('[data-optional]').first().getAttribute('data-optional')
  const install = card(page).getByRole('button', { name: 'Install' }).first()
  await install.click()
  const message = 'Another install or upgrade is running. Try again when it ends.'
  await expect(card(page).getByText(message)).toBeVisible()
  await expect(page.locator('#companion-status')).toHaveText(`${name}: ${message}`)
  await expect(card(page).getByText(/Install failed/)).toHaveCount(0)
  await expect(install).toBeEnabled()
})

for (const outcome of ['installed', 'failed'] as const) {
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      test(`the card after an install (${outcome}) fits and passes axe — ${theme}, ${width}px`, async ({ page }) => {
        await fakeInstall(page, outcome)
        await page.emulateMedia({ colorScheme: theme })
        await page.setViewportSize({ width, height: 900 })
        await openDashboard(page)
        await showTab(page, COMPANIONS)
        const results0 = await new AxeBuilder({ page }).include('#optional-plugins').withTags(TAGS).analyze()
        expect(results0.violations.map(v => `${v.id}: ${v.nodes[0]?.target.join(' ')}`), 'before install').toEqual([])
        await card(page).getByRole('button', { name: 'Install' }).first().click()
        await expect(card(page).getByText(outcome === 'installed' ? 'Installed. Start a new Claude Code session to load it.' : /^Install failed\./)).toBeVisible()
        const result = card(page).locator('tr[data-result] td')
        expect(await result.evaluate(td => getComputedStyle(td).fontWeight), 'the result is not bold').toBe('400')
        if (outcome === 'installed') {
          await expect(page.locator('#companion-status')).toHaveText(/: Installed\. Start a new Claude Code session/)
          await expect(result.locator('p'), 'the button is gone, so the result has the focus').toBeFocused()
          await expect(card(page).locator('.pill', { hasText: 'installed 2.2.24' }).first()).toBeVisible()
          await expect(card(page).getByRole('button', { name: 'Install' })).toHaveCount(0)
        } else {
          await expect(card(page).getByRole('button', { name: 'Install' }).first()).toBeEnabled()
        }
        await expect.poll(() => sidewaysOverflow(page), { message: `the page is wider than ${width}px` }).toBe(0)
        const results = await new AxeBuilder({ page }).include('#optional-plugins').withTags(TAGS).analyze()
        expect(results.violations.map(v => `${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(' ')}`), 'after install').toEqual([])
      })
    }
  }
}
