import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { openDashboard, showTab, sidewaysOverflow, TABS, THEMES, WIDTHS } from '../fixtures/dashboard'

// The live output of an install or upgrade, the same after a reload, and the
// row of a skill whose version cannot be read. The server's answers are faked,
// so no real `claude plugin` or `npx` command runs.
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
const COMPANIONS = TABS.find(t => t.id === 'companions')!
const LONG = '$ git clone --no-checkout --filter=blob:none https://github.com/example/a-skill-with-a-long-name.git C:\\Users\\someone\\.claude\\forge\\npx\\checkout\\a-skill-with-a-long-name'

/** Fakes one run. `run` is what /api/install-progress answers; `release` lets the POST answer. */
async function fakeRun(page: Page, { started = false } = {}) {
  const fake = { name: '', run: null as any, release: () => {} }
  const view = (o: object) => ({ id: 'r1', kind: 'companion', name: fake.name, action: 'Upgrade', elapsedMs: 74_000, output: LONG, finished: false, ...o })
  await page.route(/\/api\/overview$/, async route => {
    const o = await (await route.fetch()).json()
    const [first, second] = o.companions
    fake.name = first.name
    Object.assign(first, { state: 'behind', installed: '0.0.1', offered: true, action: 'Upgrade' })
    Object.assign(second, { state: 'unknown', installed: null, shown: undefined, offered: true, action: 'Upgrade', updatedAt: new Date(Date.now() - 3 * 864e5).toISOString() })
    if (started && !fake.run) fake.run = view({})
    await route.fulfill({ json: o })
  })
  await page.route(/\/api\/install-progress$/, async route => {
    if (started && !fake.run) fake.run = view({ name: 'superpowers' })
    await route.fulfill({ json: { run: fake.run } })
  })
  const gate = new Promise<void>(r => { fake.release = r })
  await page.route(/\/api\/companions\/upgrade$/, async route => {
    fake.run = view({})
    await gate
    await route.fulfill({ json: { ok: true, level: 'warn', message: 'The upgrade ran, but it is at 0.0.1.', output: 'all done', row: null } })
  })
  return { fake, view }
}

test('the output and the time show while an upgrade runs, and make place for the result', async ({ page }) => {
  const { fake, view } = await fakeRun(page)
  await openDashboard(page)
  await showTab(page, COMPANIONS)
  await page.locator('[data-companion]').first().getByRole('button', { name: 'Upgrade' }).click()
  const live = page.locator('tr[data-progress]')
  await expect(live.locator('p')).toHaveText(/^Upgrading .+\.\.\. 1:\d\d$/)
  await expect(live.locator('pre')).toHaveText(LONG)
  fake.run = view({ output: `${LONG}\n${Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n')}` })
  await expect(live.locator('pre')).toContainText('line 59')
  // it follows the output to the end
  expect(await live.locator('pre').evaluate(b => b.scrollHeight - b.scrollTop - b.clientHeight)).toBeLessThan(2)
  fake.release()
  await expect(live).toHaveCount(0)
  const result = page.locator('tr[data-result] p')
  await expect(result).toHaveText('The upgrade ran, but it is at 0.0.1.')
  // a warning is not drawn as an error
  expect(await result.evaluate(p => getComputedStyle(p).color === getComputedStyle(document.body).color)).toBe(true)
})

test('a reloaded page picks the run up again, and shows its result', async ({ page }) => {
  const { fake, view } = await fakeRun(page, { started: true })
  await openDashboard(page)
  await showTab(page, COMPANIONS)
  await expect(page.locator('tr[data-progress] pre')).toHaveText(LONG)
  for (const b of await page.locator('#companions-card').getByRole('button', { name: /^Upgrad/ }).all()) await expect(b).toBeDisabled()
  fake.run = view({ name: fake.run.name, finished: true, error: 'claude exited with code 1: boom' })
  await expect(page.locator('tr[data-result] p')).toContainText('Upgrade failed.')
  await expect(page.locator('tr[data-result] pre')).toContainText('boom')
  await expect(page.locator('#companion-status')).toHaveText(/: Upgrade failed\.$/)
})

test('a run that the server no longer knows ends with a message, and the buttons work again', async ({ page }) => {
  const { fake } = await fakeRun(page, { started: true })
  await openDashboard(page)
  await showTab(page, COMPANIONS)
  await expect(page.locator('tr[data-progress]')).toBeVisible()
  fake.run = { ...fake.run, id: 'another run' }
  await expect(page.locator('tr[data-result] p')).toContainText('The page lost sight of this run.')
  await expect(page.locator('#companions-card').getByRole('button', { name: 'Upgrade' }).first()).toBeEnabled()
})

test('an optional plugin shows its output on its own card, also after a reload', async ({ page }) => {
  const { fake, view } = await fakeRun(page)
  let answer: () => void = () => {}
  const answered = new Promise<void>(r => { answer = r })
  await page.route(/\/api\/overview$/, async route => {
    const o = await (await route.fetch()).json()
    o.installAvailable = true
    for (const r of o.optional) Object.assign(r, { state: 'not installed' })
    fake.name = o.optional[0].name
    await route.fulfill({ json: o })
  })
  await page.route(/\/api\/optional\/install$/, async route => {
    fake.run = view({ kind: 'optional', action: 'Install' })
    await answered
    await route.fulfill({ json: { ok: true, output: '' } }).catch(() => {}) // the page was reloaded meanwhile
  })
  await openDashboard(page)
  await showTab(page, COMPANIONS)
  const card = page.locator('#optional-plugins')
  await card.getByRole('button', { name: 'Install' }).first().click()
  await expect(card.locator('tr[data-progress] p')).toHaveText(/^Installing .+\.\.\. 1:\d\d$/)
  await expect(card.locator('tr[data-progress] pre')).toHaveText(LONG)
  await page.reload()
  await showTab(page, COMPANIONS)
  await expect(card.locator('tr[data-progress] pre')).toHaveText(LONG)
  fake.run = view({ kind: 'optional', action: 'Install', finished: true, level: 'done', message: 'Installed. Start a new Claude Code session to load it.' })
  await expect(card.locator('tr[data-result] p')).toHaveText(/^Installed\./)
  answer()
})

test('a re-render keeps following the output, or the place the reader scrolled up to', async ({ page }) => {
  const { fake, view } = await fakeRun(page)
  await openDashboard(page)
  await showTab(page, COMPANIONS)
  await page.locator('[data-companion]').first().getByRole('button', { name: 'Upgrade' }).click()
  const box = page.locator('tr[data-progress] pre')
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`).join('\n')
  fake.run = view({ output: lines(60) })
  await expect(box).toContainText('line 59')
  const rerender = async () => { await showTab(page, TABS.find(t => t.id === 'help')!); await showTab(page, COMPANIONS) }
  await rerender()
  fake.run = view({ output: lines(90) })
  await expect(box).toContainText('line 89')
  expect(await box.evaluate(b => b.scrollHeight - b.scrollTop - b.clientHeight)).toBeLessThan(2)
  // resolves after the page's own scroll listener has run
  await box.evaluate(b => new Promise(r => { b.addEventListener('scroll', r, { once: true }); b.scrollTop = 40 }))
  await rerender()
  fake.run = view({ output: lines(120) })
  await expect(box).toContainText('line 119')
  expect(await box.evaluate(b => b.scrollTop)).toBe(40)
})

test('a skill without a readable version says so, and is not listed as work to do', async ({ page }) => {
  await fakeRun(page)
  await openDashboard(page)
  await showTab(page, COMPANIONS)
  const row = page.locator('[data-companion]').nth(1)
  await expect(row).toContainText("version can't be confirmed")
  await expect(row).toContainText('updated 3 days ago')
  await expect(row.locator('.pill')).toHaveText('installed')
  const name = await row.getAttribute('data-companion')
  await showTab(page, TABS.find(t => t.id === 'help')!)
  await expect(page.locator('#tab-help .card', { hasText: 'Do this next' })).not.toContainText(name!)
  await page.route(/\/api\/overview$/, async route => {
    const o = await (await route.fetch()).json()
    o.companions.forEach((r: any, i: number) => Object.assign(r, { state: i ? 'current' : 'unknown' }))
    await route.fulfill({ json: o })
  })
  await page.reload()
  await expect(page.locator('#tab-floor')).toContainText("1 version can't be confirmed.")
  await expect(page.locator('#tab-floor')).not.toContainText('All up to date')
})

for (const theme of THEMES) {
  for (const width of WIDTHS) {
    test(`the live output fits and passes axe — ${theme}, ${width}px`, async ({ page }, info) => {
      await fakeRun(page)
      await page.emulateMedia({ colorScheme: theme })
      await page.setViewportSize({ width, height: 900 })
      await openDashboard(page)
      await showTab(page, COMPANIONS)
      await page.locator('[data-companion]').first().getByRole('button', { name: 'Upgrade' }).click()
      await expect(page.locator('tr[data-progress] pre')).toHaveText(LONG)
      await expect.poll(() => sidewaysOverflow(page), { message: `the page is wider than ${width}px` }).toBe(0)
      const results = await new AxeBuilder({ page }).include('#companions-card').withTags(TAGS).analyze()
      expect(results.violations.map(v => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([])
      await page.screenshot({ path: info.outputPath(`live-${theme}-${width}.png`) })
    })
  }
}
