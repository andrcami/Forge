import { describe, it, expect } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { spawn } from 'node:child_process'
import type { CompanionRow } from '../src/companions.js'
import type { ClaudeBinDeps } from '../src/claude-bin.js'
import { npxRunner, upgradeCompanion, upgradeLabel, upgradeOffered, upgradeResult, type UpgradeRunners } from '../src/companion-upgrade.js'

// the shipped entries, as rows in a given state: no network, no real installs
const ENTRIES: any[] = JSON.parse(readFileSync(join(__dirname, '..', 'references', 'companions.json'), 'utf8')).companions
const rowOf = (name: string, extra: Partial<CompanionRow> = {}): CompanionRow => {
  const e = ENTRIES.find(c => c.name === name)!
  return { ...e, state: 'behind', installed: '0.1.0', ...extra }
}

const TASTE = rowOf('taste-skill', { where: 'taste-skill@taste-skill' })
const TASTE_LISTING = `${TASTE.commit}\trefs/tags/${TASTE.tag}\n`

function runners(over: Partial<UpgradeRunners> = {}) {
  const cli: string[][] = [], npx: string[][] = [], remote: string[] = []
  const r: UpgradeRunners = {
    runCli: async a => { cli.push(a); return 'ok' },
    runNpx: async a => { npx.push(a); return 'added' },
    lsRemote: async repo => { remote.push(repo); return TASTE_LISTING },
    checkoutHead: async () => TASTE.commit,
    ...over,
  }
  return { r, cli, npx, remote }
}

describe('companion upgrade: steps', () => {
  it('re-pins a plugin: remove, add at the tested tag, check the checkout, install', async () => {
    const { r, cli, remote } = runners()
    const res = await upgradeCompanion(TASTE, r, () => ({ ...TASTE, state: 'current', installed: '2.6.0' }))
    expect(cli).toEqual([['plugin', 'marketplace', 'remove', 'taste-skill'], ['plugin', 'marketplace', 'add', 'leonxlnx/taste-skill#v2.6.0'], ['plugin', 'install', 'taste-skill@taste-skill']])
    expect(remote).toEqual(['leonxlnx/taste-skill'])
    expect(res).toMatchObject({ level: 'done', message: 'Now at v2.6.0. Start a new Claude Code session to load it.', row: { state: 'current' } })
    expect(res.output).toContain('$ claude plugin marketplace remove taste-skill')
    expect(res.output).toContain('$ claude plugin install taste-skill@taste-skill')
  })

  it('skips a failed marketplace remove', async () => {
    const { r, cli } = runners()
    r.runCli = async a => { cli.push(a); if (a[2] === 'remove') throw new Error('not found'); return 'ok' }
    const res = await upgradeCompanion(TASTE, r, () => undefined)
    expect(cli.map(c => c.slice(0, 3).join(' '))).toEqual(['plugin marketplace remove', 'plugin marketplace add', 'plugin install taste-skill@taste-skill'])
    expect(res.output).toContain('(skipped: not found)')
    expect(res.row).toBeNull()
  })

  it('refuses when the checkout is not at the tested commit', async () => {
    const { r, cli } = runners({ checkoutHead: async () => 'f'.repeat(40) })
    await expect(upgradeCompanion(TASTE, r, () => undefined)).rejects.toThrow(/not the reviewed commit/)
    expect(cli.some(c => c[1] === 'install')).toBe(false)
  })

  it('keeps the remove step in the output when a later step fails', async () => {
    const { r } = runners({ checkoutHead: async () => null })
    await expect(upgradeCompanion(TASTE, r, () => undefined)).rejects.toThrow(/\$ claude plugin marketplace remove taste-skill[\s\S]*not the reviewed commit/)
  })

  it('updates superpowers through its marketplace without re-pinning', async () => {
    const { r, cli, remote } = runners()
    const sp = rowOf('superpowers', { where: 'superpowers@claude-plugins-official' })
    await upgradeCompanion(sp, r, () => undefined)
    expect(cli).toEqual([['plugin', 'marketplace', 'update', 'claude-plugins-official'], ['plugin', 'update', 'superpowers@claude-plugins-official']])
    expect(remote).toEqual([])
  })

  it('stops an update at the failing step, with the output so far', async () => {
    const { r, cli } = runners()
    r.runCli = async a => { cli.push(a); if (a[1] === 'marketplace') throw new Error('exited with code 1: offline'); return 'ok' }
    await expect(upgradeCompanion(rowOf('superpowers'), r, () => undefined)).rejects.toThrow('$ claude plugin marketplace update claude-plugins-official\nexited with code 1: offline')
    expect(cli).toHaveLength(1)
  })

  it('runs the skill args unchanged', async () => {
    const { r, npx, cli } = runners()
    const archify = rowOf('archify')
    const res = await upgradeCompanion(archify, r, () => ({ ...archify, state: 'newer', installed: '3.5.0' }))
    expect(npx).toEqual([(archify.upgrade as { npx: string[] }).npx])
    expect(cli).toEqual([])
    expect(res.output).toContain('added')
    expect(res.level).toBe('warn')
  })

  it('says which runner is missing', async () => {
    await expect(upgradeCompanion(rowOf('archify'), runners({ runNpx: null }).r, () => undefined)).rejects.toThrow(/npx not found/)
    await expect(upgradeCompanion(TASTE, runners({ runCli: null }).r, () => undefined)).rejects.toThrow(/claude CLI not found/)
  })
})

describe('companion upgrade: the result', () => {
  const row = rowOf('taste-skill')
  it('current is done', () => {
    expect(upgradeResult(row, { ...row, state: 'current', installed: '2.6.0' })).toEqual({ level: 'done', message: 'Now at v2.6.0. Start a new Claude Code session to load it.' })
  })
  it('newer warns', () => {
    expect(upgradeResult(row, { ...row, state: 'newer', installed: '2.7.0' })).toEqual({ level: 'warn', message: 'Now at 2.7.0, newer than the tested v2.6.0.' })
  })
  it('unknown warns', () => {
    expect(upgradeResult(row, { ...row, state: 'unknown', installed: null })).toEqual({ level: 'warn', message: 'Installed leonxlnx/taste-skill@v2.6.0. The installed version cannot be read, so the dashboard cannot confirm it.' })
  })
  it('behind warns', () => {
    expect(upgradeResult(row, { ...row, state: 'behind', installed: '2.5.0' })).toEqual({ level: 'warn', message: 'The upgrade ran, but taste-skill is at 2.5.0, not the tested v2.6.0.' })
  })
  it('missing (or no row) warns', () => {
    expect(upgradeResult(row, { ...row, state: 'missing', installed: null })).toEqual({ level: 'warn', message: 'The upgrade ran, but taste-skill is at no version, not the tested v2.6.0.' })
    expect(upgradeResult(row, undefined)).toEqual({ level: 'warn', message: 'The upgrade ran, but taste-skill is at no version, not the tested v2.6.0.' })
  })
})

describe('companion upgrade: whether a button is offered', () => {
  const home = join(tmpdir(), 'forge-home')
  const cwd = join(tmpdir(), 'forge-project')
  const both = { claude: true, npx: true }
  const skillAt = (dir: string, extra: Partial<CompanionRow> = {}) => rowOf('archify', { where: join(dir, '.claude', 'skills', 'archify', 'SKILL.md'), ...extra })

  it('offers a behind plugin installed from its own marketplace', () => {
    expect(upgradeOffered(TASTE, home, both)).toBe(true)
  })
  it('not a plugin installed from another marketplace', () => {
    expect(upgradeOffered({ ...TASTE, where: 'taste-skill@other' }, home, both)).toBe(false)
  })
  it('offers a behind skill under the home skills folder, not one in the project', () => {
    expect(upgradeOffered(skillAt(home), home, both)).toBe(true)
    expect(upgradeOffered(skillAt(cwd), home, both)).toBe(false)
  })
  it('offers a missing companion', () => {
    expect(upgradeOffered({ ...TASTE, state: 'missing', where: undefined }, home, both)).toBe(true)
    expect(upgradeOffered(rowOf('archify', { state: 'missing' }), home, both)).toBe(true)
  })
  it('not a current or newer one', () => {
    expect(upgradeOffered({ ...TASTE, state: 'current' }, home, both)).toBe(false)
    expect(upgradeOffered({ ...TASTE, state: 'newer' }, home, both)).toBe(false)
  })
  it('not one without fixed steps', () => {
    expect(upgradeOffered({ ...TASTE, upgrade: undefined }, home, both)).toBe(false)
  })
  it('not when the runner is unavailable', () => {
    expect(upgradeOffered(TASTE, home, { claude: false, npx: true })).toBe(false)
    expect(upgradeOffered(skillAt(home), home, { claude: true, npx: false })).toBe(false)
  })
  it('labels a missing one Install, the rest Upgrade', () => {
    expect(upgradeLabel({ ...TASTE, state: 'missing' })).toBe('Install')
    expect(upgradeLabel(TASTE)).toBe('Upgrade')
  })
})

describe('companion upgrade: the npx runner', () => {
  const depsFor = (platform: NodeJS.Platform): ClaudeBinDeps => ({
    platform, env: { PATH: platform === 'win32' ? 'C:\\node' : '/usr/bin' },
    exists: p => /npx(\.cmd)?$/.test(p), npmRoot: () => null, where: () => [],
  })
  function fakeSpawn(code: number, stdout: string, stderr = '') {
    const calls: { cmd: string; args: string[]; opts: any }[] = []
    const fn = ((cmd: string, args: string[], opts: any) => {
      calls.push({ cmd, args, opts })
      const child: any = new EventEmitter()
      child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.kill = () => {}
      setImmediate(() => { child.stdout.end(stdout); child.stderr.end(stderr); setImmediate(() => child.emit('close', code)) })
      return child
    }) as unknown as typeof spawn
    return { fn, calls }
  }
  const ARGS = ['skills@1.9.0', 'add', 'tt-a1i/archify@v3.4.0', '--skill', 'archify', '-g', '-a', 'claude-code', '-y']

  it('runs npx with the args unchanged, a shell only on Windows, from the temp folder', async () => {
    for (const platform of ['win32', 'linux'] as const) {
      const { fn, calls } = fakeSpawn(0, 'done')
      expect(await npxRunner(depsFor(platform), fn)!(ARGS)).toBe('done')
      expect(calls).toHaveLength(1)
      expect(calls[0].cmd).toBe('npx')
      expect(calls[0].args).toEqual(ARGS)
      expect(calls[0].opts.shell).toBe(platform === 'win32')
      expect(calls[0].opts.cwd).toBe(tmpdir())
      expect(calls[0].opts.env.NoDefaultCurrentDirectoryInExePath).toBe('1')
    }
  })

  it('rejects on a non-zero exit with the stderr tail', async () => {
    const { fn } = fakeSpawn(1, '', 'npm error 404 not found')
    await expect(npxRunner(depsFor('linux'), fn)!(ARGS)).rejects.toThrow(/exited with code 1: npm error 404 not found/)
  })

  it('has no runner when npx is not on PATH', () => {
    expect(npxRunner({ ...depsFor('linux'), exists: () => false })).toBeNull()
    expect(npxRunner({ ...depsFor('win32'), exists: p => p.endsWith('npx') })).toBeNull()
  })
})
