import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { companionRows, type CompanionRow } from '../src/companions.js'
import { upgradeIfOffered } from '../src/companion-upgrade.js'
import { cleanOutput, LiveRun, MAX_OUTPUT } from '../src/dashboard/progress.js'

// design-motion-principles is the shipped companion whose files carry no version
const NAME = 'design-motion-principles'
const ENTRY = JSON.parse(readFileSync(join(__dirname, '..', 'references', 'companions.json'), 'utf8')).companions.find((c: any) => c.name === NAME)

let home: string, installed: string
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'forge-skillinst-')); installed = join(home, '.claude', 'skills', NAME) })
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

const put = (dir: string, files: Record<string, string>) => {
  for (const [rel, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text) }
}
const FILES = { 'SKILL.md': '---\nname: x\n---\nbody', 'workflows/audit.md': 'audit' }
const row = (): CompanionRow => companionRows(home, home).find(r => r.name === NAME)!

/** An upgrade whose checkout holds `FILES` in a subfolder and whose npx step puts `copied` in place. */
const upgrade = (copied: Record<string, string>) => upgradeIfOffered(home, {
  runCli: null, checkoutHead: async () => null, npxDir: join(home, 'npx'),
  lsRemote: async () => `${ENTRY.commit}\trefs/tags/${ENTRY.tag}\n`,
  runGit: async a => {
    if (a[0] === 'clone') put(join(a.at(-1)!, 'skills', NAME), { ...FILES, 'README.md': 'left out by the installer' })
    return a[2] === 'rev-parse' ? ENTRY.commit : ''
  },
  runNpx: async () => { put(installed, copied); return 'done' },
}, row)

describe('a skill without a version in its files', () => {
  it('is unknown with the date of its files when Forge did not install it', () => {
    put(installed, FILES)
    utimesSync(join(installed, 'SKILL.md'), new Date('2026-12-01T10:00:00Z'), new Date('2026-12-01T10:00:00Z'))
    expect(row()).toMatchObject({ state: 'unknown', installed: null, updatedAt: '2026-12-01T10:00:00.000Z' })
  })

  it('is current after an upgrade, and unknown again when a file changes, comes or goes', async () => {
    const res = await upgrade(FILES)
    expect(res).toMatchObject({ level: 'done', message: `Now at ${ENTRY.tag}. Start a new Claude Code session to load it.` })
    expect(row()).toMatchObject({ state: 'current', installed: ENTRY.tag })
    expect(row().updatedAt).toBeTruthy()

    put(installed, { 'workflows/audit.md': 'edited' })
    expect(row()).toMatchObject({ state: 'unknown', installed: null })
    put(installed, FILES)
    expect(row().state).toBe('current')
    put(installed, { 'extra.md': 'x' })
    expect(row().state).toBe('unknown')
    rmSync(join(installed, 'extra.md')); rmSync(join(installed, 'workflows'), { recursive: true })
    expect(row().state).toBe('unknown')
  })

  it('stays unknown when the installer left other files than the tested commit has', async () => {
    const res = await upgrade({ ...FILES, 'SKILL.md': 'an old copy' })
    expect(res.level).toBe('warn')
    expect(row().state).toBe('unknown')
  })

  it('is behind when Forge has moved on to a newer release, and unknown when the same tag names another commit', async () => {
    await upgrade(FILES)
    const file = join(home, '.claude', 'forge', 'skill-installs.json')
    const rec = JSON.parse(readFileSync(file, 'utf8'))
    const change = (o: object) => writeFileSync(file, JSON.stringify({ [NAME]: { ...rec[NAME], ...o } }))
    change({ tag: 'v0.0.1', commit: 'a'.repeat(40) })
    expect(row()).toMatchObject({ state: 'behind', installed: 'v0.0.1' })
    change({ commit: 'a'.repeat(40) })
    expect(row().state).toBe('unknown')
    writeFileSync(file, 'not json')
    expect(row().state).toBe('unknown')
  })
})

describe('live output', () => {
  it('drops control codes and keeps the last state of a redrawn line', () => {
    expect(cleanOutput('\x1b[?25l│\r\n\x1b[32mok\x1b[0m\r\n1%\r50%\r100%\nend\r')).toBe('│\nok\n100%\nend')
  })

  it('cleans one very long line without holding up the server', () => {
    const line = 'x'.repeat(MAX_OUTPUT)
    const from = performance.now()
    expect(cleanOutput(line)).toBe(line)
    expect(performance.now() - from).toBeLessThan(500) // a backtracking regex took 3 s
  })

  it('starts each command on its own line and keeps only the newest output', () => {
    const run = new LiveRun('companion', 'x', 'Upgrade')
    run.write('no newline')
    run.line('$ next')
    expect(run.view().output).toBe('no newline\n$ next')
    run.write('a'.repeat(MAX_OUTPUT) + 'END')
    expect(run.view().output).toHaveLength(MAX_OUTPUT)
    expect(run.view().output).toMatch(/END$/)
  })

  it('starts at a whole line after a cut, not inside a control code', () => {
    const line = '\x1b[38;5;196mhello\x1b[0m\n'
    for (let extra = 0; extra < line.length; extra++) {
      const run = new LiveRun('companion', 'x', 'Upgrade')
      run.write(line.repeat(Math.ceil(MAX_OUTPUT / line.length)) + ' '.repeat(extra) + '\nend')
      expect(run.view().output).toMatch(/^(hello\n)+ *\nend$/)
    }
  })
})
