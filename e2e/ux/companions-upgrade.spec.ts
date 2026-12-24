import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { openDashboard, showTab, sidewaysOverflow, TABS, THEMES, WIDTHS } from '../fixtures/dashboard'

// Review gate for the Upgrade button on the Companions card: the button, and the
// result row it draws, in both themes and at every width, by keyboard. The
// upgrade answer is faked, so no real `claude plugin` or `npx` command runs. The
// overview is the real one with the first companion marked as behind and
// offered; after the POST the fake overview answers the way the real one would
// (current and no button after a done run, still behind after a warn run).
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
const COMPANIONS = TABS.find(t => t.id === 'companions')!
type Outcome = 'done' | 'still behind' | 'failed'

async function fakeUpgrade(page: Page, outcome: Outcome) {
  let answered = false
  let name = ''
  await page.route(/\/api\/overview$/, async route => {
    const response = await route.fetch()
    const o = await response.json()
    o.upgradeAvailable = { claude: true, npx: true }
    const r = (o.companions ?? [])[0]
    if (r) {
      name = r.name
      if (answered && outcome === 'done') { r.state = 'current'; r.installed = r.tag; r.offered = false }
      else { r.state = 'behind'; r.installed = '0.0.1'; r.offered = true; r.action = 'Upgrade' }
    }
    await route.fulfill({ response, json: o })
  })
  await page.route(/\/api\/companions\/upgrade$/, route => {
    answered = true
    if (outcome === 'failed') return route.fulfill({ status: 502, json: { error: `$ claude plugin update ${name}\nclaude exited with code 1: boom` } })
    return route.fulfill({
      json: outcome === 'done'
        ? { ok: true, level: 'done', message: 'Now at v1.0.0. Start a new Claude Code session to load it.', output: `$ claude plugin update ${name}\nUpdated.`, row: null }
        : { ok: true, level: 'warn', message: `The upgrade ran, but ${name} is at 0.0.1, not the tested v1.0.0.`, output: `$ claude plugin update ${name}\nNothing to update.`, row: null },
    })
  })
}

const card = (page: Page) => page.locator('[data-companion]').first().locator('xpath=ancestor::div[contains(@class,"card")]')

for (const outcome of ['done', 'still behind'] as const) {
test(`the Upgrade button is pressed from the keyboard and focus is kept (${outcome})`, async ({ page }) => {
  await fakeUpgrade(page, outcome)
  await openDashboard(page)
  await showTab(page, COMPANIONS)
  const upgrade = card(page).getByRole('button', { name: 'Upgrade' }).first()
  await expect(upgrade).toBeVisible()
  await page.getByRole('tab', { name: COMPANIONS.name, exact: true }).focus()
  for (let i = 0; i < 100 && !(await upgrade.evaluate(b => b === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(upgrade).toBeFocused()
  expect(await upgrade.evaluate(b => getComputedStyle(b).outlineStyle), 'focus ring').not.toBe('none')
  await page.keyboard.press('Enter')
  const result = card(page).getByText(outcome === 'done' ? /^Now at / : /^The upgrade ran, but /)
  await expect(result).toBeVisible()
  await expect(card(page).locator('pre').first()).toContainText(outcome === 'done' ? 'Updated.' : 'Nothing to update.')
  // the button if the row still has one, otherwise the result message
  await expect(outcome === 'done' ? result : upgrade).toBeFocused()
  expect(await page.evaluate(() => document.activeElement === document.body), 'focus on body').toBe(false)
  await expect(page.getByRole('status').filter({ hasText: outcome === 'done' ? 'Now at ' : 'The upgrade ran, but ' })).toHaveCount(1)
})
}

test('while one upgrade runs, every Upgrade and Install button in the tab is disabled', async ({ page }) => {
  await fakeUpgrade(page, 'still behind')
  await page.route(/\/api\/overview$/, async route => {
    const response = await route.fetch()
    const o = await response.json()
    o.installAvailable = true
    for (const r of o.companions.slice(0, 2)) Object.assign(r, { state: 'behind', installed: '0.0.1', offered: true, action: 'Upgrade' })
    for (const r of o.optional) Object.assign(r, { state: 'missing' })
    await route.fulfill({ response, json: o })
  })
  let release: () => void = () => {}
  const gate = new Promise<void>(r => { release = r })
  await page.route(/\/api\/companions\/upgrade$/, async route => {
    await gate
    await route.fulfill({ json: { ok: true, level: 'done', message: 'Now at v1.0.0.', output: '', row: null } })
  })
  await openDashboard(page)
  await showTab(page, COMPANIONS)
  const buttons = page.locator('#tab-companions').getByRole('button', { name: /^(Upgrade|Upgrading\.\.\.|Install)$/ })
  await card(page).getByRole('button', { name: 'Upgrade' }).first().click()
  await expect(card(page).getByRole('button', { name: 'Upgrading...' })).toBeDisabled()
  expect(await buttons.count()).toBeGreaterThan(2)
  for (const b of await buttons.all()) await expect(b).toBeDisabled()
  release()
  await expect(card(page).getByRole('button', { name: 'Upgrade' }).first()).toBeEnabled()
})

test('a refused upgrade (409) says another run is going, never "undefined"', async ({ page }) => {
  await fakeUpgrade(page, 'still behind')
  await page.route(/\/api\/companions\/upgrade$/, route => route.fulfill({ status: 409, json: { error: 'the upgrade is already running' } }))
  await openDashboard(page)
  await showTab(page, COMPANIONS)
  await card(page).getByRole('button', { name: 'Upgrade' }).first().click()
  await expect(card(page).getByText('Another install or upgrade is running. Try again when it ends.')).toBeVisible()
  await expect(card(page).getByText(/Upgrade failed/)).toHaveCount(0)
  expect(await card(page).innerText()).not.toContain('undefined')
})

test('while an optional Install runs, every Upgrade button is disabled', async ({ page }) => {
  await fakeUpgrade(page, 'still behind')
  await page.route(/\/api\/overview$/, async route => {
    const response = await route.fetch()
    const o = await response.json()
    o.installAvailable = true
    for (const r of o.companions.slice(0, 2)) Object.assign(r, { state: 'behind', installed: '0.0.1', offered: true, action: 'Upgrade' })
    for (const r of o.optional) Object.assign(r, { state: 'missing' })
    await route.fulfill({ response, json: o })
  })
  let release: () => void = () => {}
  const gate = new Promise<void>(r => { release = r })
  await page.route(/\/api\/optional\/install$/, async route => {
    await gate
    await route.fulfill({ json: { output: '' } })
  })
  await openDashboard(page)
  await showTab(page, COMPANIONS)
  const upgrades = card(page).getByRole('button', { name: 'Upgrade' })
  await expect(upgrades.first()).toBeEnabled()
  expect(await upgrades.count()).toBeGreaterThan(1)
  const optional = page.locator('#optional-plugins')
  await optional.getByRole('button', { name: 'Install' }).first().click()
  await expect(optional.getByRole('button', { name: 'Installing...' })).toBeDisabled()
  for (const b of await upgrades.all()) await expect(b).toBeDisabled()
  release()
  await expect(optional.getByRole('button', { name: 'Installing...' })).toHaveCount(0)
  for (const b of await upgrades.all()) await expect(b).toBeEnabled()
})

test('an upgrade the server no longer offers (409 not-offered) shows its words', async ({ page }) => {
  await fakeUpgrade(page, 'still behind')
  const error = 'that companion has no upgrade to offer right now; reload the page'
  await page.route(/\/api\/companions\/upgrade$/, route => route.fulfill({ status: 409, json: { error, code: 'not-offered' } }))
  await openDashboard(page)
  await showTab(page, COMPANIONS)
  await card(page).getByRole('button', { name: 'Upgrade' }).first().click()
  await expect(card(page).getByText(error)).toBeVisible()
  await expect(card(page).getByText(/Another install or upgrade is running/)).toHaveCount(0)
})

test('the Help list sends you to the button when there is one', async ({ page }) => {
  await fakeUpgrade(page, 'done')
  await openDashboard(page)
  await showTab(page, TABS.find(t => t.id === 'help')!)
  await expect(page.locator('#tab-help .card', { hasText: 'Do this next' }).locator('.todo').first()).toContainText('Press Upgrade on the Companions tab.')
})

test('a failed Install says Install, not Upgrade', async ({ page }) => {
  await fakeUpgrade(page, 'failed')
  await page.route(/\/api\/overview$/, async route => {
    const o = await (await route.fetch()).json()
    Object.assign(o.companions[0], { state: 'missing', installed: null, offered: true, action: 'Install' })
    await route.fulfill({ json: o })
  })
  await openDashboard(page)
  await showTab(page, COMPANIONS)
  await page.locator('[data-companion]').first().getByRole('button', { name: 'Install' }).click()
  await expect(card(page).getByText(/^Install failed\./)).toBeVisible()
  await expect(page.locator('#companion-status')).toHaveText(/: Install failed\.$/)
})

for (const outcome of ['done', 'still behind', 'failed'] as const) {
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      test(`the companions card after an upgrade (${outcome}) fits and passes axe — ${theme}, ${width}px`, async ({ page }) => {
        await fakeUpgrade(page, outcome)
        await page.emulateMedia({ colorScheme: theme })
        await page.setViewportSize({ width, height: 900 })
        await openDashboard(page)
        await showTab(page, COMPANIONS)
        const first = page.locator('[data-companion]').first()
        const results0 = await new AxeBuilder({ page }).include('#companions-card').withTags(TAGS).analyze()
        expect(results0.violations.map(v => `${v.id}: ${v.nodes[0]?.target.join(' ')}`), 'before upgrade').toEqual([])
        await first.getByRole('button', { name: 'Upgrade' }).click()
        await expect(card(page).getByText(outcome === 'done' ? /^Now at / : outcome === 'failed' ? /^Upgrade failed\./ : /^The upgrade ran, but /)).toBeVisible()
        if (outcome === 'done') {
          await expect(first.getByRole('button', { name: 'Upgrade' })).toHaveCount(0)
          await expect(first.locator('.pill', { hasText: 'current' })).toBeVisible()
        } else {
          await expect(first.getByRole('button', { name: 'Upgrade' })).toBeEnabled()
        }
        await expect.poll(() => sidewaysOverflow(page), { message: `the page is wider than ${width}px` }).toBe(0)
        const results = await new AxeBuilder({ page }).include('#companions-card').withTags(TAGS).analyze()
        expect(results.violations.map(v => `${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(' ')}`), 'after upgrade').toEqual([])
      })
    }
  }
}
