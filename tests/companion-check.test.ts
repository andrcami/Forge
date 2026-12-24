import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, readFile, readdir } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
// @ts-expect-error — a plain .mjs hook, no type declarations
import { check, companionStatus, compareInstalled, loadCompanions } from '../hooks/companion-check.mjs'

const FORGE = resolve(__dirname, '..')
const hook = join(FORGE, 'hooks', 'companion-check.mjs')
let root: string, home: string, cwd: string

async function put(file: string, body: string) {
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, body)
}
const plugins = (rec: object) => put(join(home, '.claude/plugins/installed_plugins.json'), JSON.stringify(rec))
const skill = (dir: string, name: string, fm = '') => put(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: x\n${fm}---\n\nbody\n`)
const state = (name: string) => companionStatus({ home, cwd }).find((c: { name: string }) => c.name === name)
// the tested tag comes from companions.json, so moving a pin does not break these tests
const tested = (name: string): string => loadCompanions().find((c: { name: string }) => c.name === name).tag
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'forge-companions-'))
  home = join(root, 'home'); cwd = join(root, 'project')
  await mkdir(home, { recursive: true }); await mkdir(cwd, { recursive: true })
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('companion check', () => {
  it('compares to the precision the installed copy gives', () => {
    expect(compareInstalled('6.2.0', 'v7.0.2')).toBe(-1)
    expect(compareInstalled('7.0.2', 'v7.0.2')).toBe(0)
    expect(compareInstalled('3.3', 'v3.3.5')).toBe(0)
    expect(compareInstalled('3.2', 'v3.3.5')).toBe(-1)
    expect(compareInstalled('8.0.0', 'v7.0.2')).toBe(1)
    expect(compareInstalled('main', 'v7.0.2')).toBe(null)
    expect(compareInstalled(null, 'v7.0.2')).toBe(null)
  })

  it('reads plugin versions from either record layout, and the plugin manifest as a fallback', async () => {
    await plugins({ version: 2, plugins: { 'superpowers@superpowers-marketplace': [{ scope: 'user', version: '6.1.0', installPath: '/x' }] } })
    expect(state('superpowers')).toMatchObject({ state: 'behind', installed: '6.1.0', where: 'superpowers@superpowers-marketplace' })
    const path = join(root, 'pp')
    const version = tested('superpowers').replace(/^v/, '')
    await put(join(path, '.claude-plugin/plugin.json'), JSON.stringify({ name: 'superpowers', version }))
    await plugins({ version: 1, plugins: { 'superpowers@official': { version: 'unknown', installPath: path } } })
    expect(state('superpowers')).toMatchObject({ state: 'current', installed: version })
  })

  it('counts a plugin at the pinned commit as current whatever its version says', async () => {
    const commit = loadCompanions().find((c: { name: string }) => c.name === 'superpowers').commit
    await plugins({ plugins: { 'superpowers@m': [{ version: '0.0.0', gitCommitSha: commit }] } })
    expect(state('superpowers').state).toBe('current')
  })

  it('finds skills in the project and user skill folders, and reads their frontmatter version', async () => {
    // major.minor of the tested tag: a skill's frontmatter often gives no patch
    const minor = tested('archify').replace(/^v/, '').split('.').slice(0, 2).join('.')
    expect(state('archify').state).toBe('missing')
    await skill(join(home, '.claude/skills'), 'archify', 'version: "0.1"\n')
    expect(state('archify')).toMatchObject({ state: 'behind', installed: '0.1' })
    await skill(join(cwd, '.claude/skills'), 'archify', `metadata:\n  version: "${minor}"\n`)
    expect(state('archify')).toMatchObject({ state: 'current', installed: minor })
    await skill(join(home, '.agents/skills'), 'design-motion-principles')
    expect(state('design-motion-principles').state).toBe('unknown')
  })

  it('mentions what is behind once, and stays silent for missing, unknown, and newer', async () => {
    await plugins({ plugins: { 'superpowers@m': [{ version: '6.0.0' }], 'ui-ux-pro-max@ui-ux-pro-max-skill': [{ version: '9.0.0' }] } })
    await skill(join(home, '.claude/skills'), 'design-motion-principles')
    const first = check({ home, cwd, env: {} })
    expect(first.out).toMatch(new RegExp(`superpowers 6\\.0\\.0 \\(tested: ${esc(tested('superpowers'))}; update: `))
    expect(first.out).not.toMatch(/ui-ux-pro-max|design-motion|archify/)
    expect(first.out).toMatch(/Do not run the updates yourself/)
    await put(join(home, '.claude/forge/companions-notified.json'), JSON.stringify(first.notified))
    expect(check({ home, cwd, env: {} }).out).toBe('')
    // a newer tested version, or a different installed one, is a new notice
    await plugins({ plugins: { 'superpowers@m': [{ version: '6.5.0' }] } })
    expect(check({ home, cwd, env: {} }).out).toMatch(/superpowers 6\.5\.0/)
  })

  it('is silent when update checks are turned off', async () => {
    await plugins({ plugins: { 'superpowers@m': [{ version: '1.0.0' }] } })
    expect(check({ home, cwd, env: { FORGE_NO_UPDATE_CHECK: '1' } }).out).toBe('')
    await put(join(home, '.claude/forge/config.json'), JSON.stringify({ updateCheck: false }))
    expect(check({ home, cwd, env: {} }).out).toBe('')
  })

  it('runs as a hook: prints the notice once and exits 0, even with a broken record', async () => {
    await plugins({ plugins: { 'superpowers@m': [{ version: '1.0.0' }] } })
    const run = () => new Promise<{ code: number | null; out: string }>(res => {
      const child = execFile(process.execPath, [hook], { cwd, env: { ...process.env, HOME: home, FORGE_NO_UPDATE_CHECK: '' } }, (_e, out) => res({ code: child.exitCode, out }))
    })
    const a = await run()
    expect(a.code).toBe(0)
    expect(a.out).toMatch(/superpowers 1\.0\.0/)
    expect((await run()).out).toBe('')
    await writeFile(join(home, '.claude/plugins/installed_plugins.json'), '{not json')
    expect((await run()).code).toBe(0)
  })
})

describe('references/companions.json', () => {
  it('lists every eval pin at the same commit, and each entry is complete', async () => {
    const companions: Array<Record<string, string>> = loadCompanions()
    for (const c of companions) {
      expect(c.name && c.repo && c.tag && c.update, JSON.stringify(c)).toBeTruthy()
      expect(['plugin', 'skill']).toContain(c.kind)
      expect(c.commit).toMatch(/^[0-9a-f]{40}$/)
      expect(c.tag).toMatch(/^v?\d+(\.\d+)*$/)
    }
    const projects = join(FORGE, 'evals/projects')
    for (const d of await readdir(projects)) {
      let exp: { harness?: { plugins?: Array<{ name: string; repo: string; ref: string }> } }
      try { exp = JSON.parse(await readFile(join(projects, d, 'expect.json'), 'utf8')) } catch { continue }
      for (const pin of exp.harness?.plugins ?? []) {
        const c = companions.find(x => x.name === pin.name)
        expect(c, `${d} pins ${pin.name}, which references/companions.json does not list`).toBeTruthy()
        expect(c!.repo.toLowerCase()).toBe(pin.repo.toLowerCase())
        expect(c!.commit, `${pin.name}: companions.json and ${d} disagree on the commit`).toBe(pin.ref)
      }
    }
  })

  it('gives every companion upgrade steps that match its own repo, tag and kind', () => {
    type Up = { marketplace?: string; plugin?: string; npx?: string[] }
    const companions = loadCompanions() as unknown as Array<{ name: string; repo: string; kind: string; skill?: string; tag: string; upgrade?: Up }>
    for (const c of companions) {
      expect(c.upgrade, c.name).toBeTruthy()
      const up = c.upgrade!
      if (c.kind === 'plugin') {
        expect(up.plugin!.endsWith('@' + up.marketplace), c.name).toBe(true)
        expect(up.npx, c.name).toBeUndefined()
      } else {
        const npx = up.npx!
        expect(npx, c.name).toContain(`${c.repo}@${c.tag}`)
        const i = npx.indexOf('--skill')
        expect(npx.slice(i, i + 2), c.name).toEqual(['--skill', c.skill ?? c.name])
        expect(npx[0], c.name).toMatch(/^skills@\d+\.\d+\.\d+$/)
        expect(npx).toContain('-g')
        expect(npx).toContain('-y')
      }
      for (const s of [up.marketplace, up.plugin, ...(up.npx ?? [])].filter((v): v is string => v !== undefined)) expect(s).toMatch(/^[\w@./:#-]+$/)
    }
  })
})
