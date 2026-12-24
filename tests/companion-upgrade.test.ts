import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { spawn } from 'node:child_process'
import { companionRows, type CompanionRow } from '../src/companions.js'
import type { ClaudeBinDeps } from '../src/claude-bin.js'
import { main } from '../src/cli.js'
import { INSTALL_RUNNING, withInstallLock } from '../src/install-lock.js'
import { ProgramTimeout } from '../src/run-program.js'
import { gitRunner, npxRunner, upgradeCompanion, upgradeLabel, upgradeOffered, upgradeResult, type UpgradeRunners } from '../src/companion-upgrade.js'

// the shipped entries, as rows in a given state: no network, no real installs
const ENTRIES: any[] = JSON.parse(readFileSync(join(__dirname, '..', 'references', 'companions.json'), 'utf8')).companions
const rowOf = (name: string, extra: Partial<CompanionRow> = {}): CompanionRow => {
  const e = ENTRIES.find(c => c.name === name)!
  return { ...e, state: 'behind', installed: '0.1.0', ...extra }
}

const TASTE = rowOf('taste-skill', { where: 'taste-skill@taste-skill' })
// what GitHub answers for each entry's tested tag: it names the tested commit
const listingFor = (repo: string) => { const e = ENTRIES.find(c => c.repo === repo)!; return `${e.commit}\trefs/tags/${e.tag}\n` }
const MOVED = (repo: string) => `${'e'.repeat(40)}\trefs/tags/${ENTRIES.find(c => c.repo === repo)!.tag}\n`

// a private npx folder per test, so skill checkouts never touch the real ~/.claude
let npxDir: string
beforeEach(async () => { npxDir = join(await mkdtemp(join(tmpdir(), 'forge-upgrade-')), 'npx') })
afterEach(async () => { await rm(dirname(npxDir), { recursive: true, force: true }) })

function runners(over: Partial<UpgradeRunners> = {}, head?: string) {
  const cli: string[][] = [], npx: string[][] = [], remote: string[] = [], git: string[][] = []
  const r: UpgradeRunners = {
    runCli: async a => { cli.push(a); return 'ok' },
    runNpx: async a => { npx.push(a); return 'added' },
    lsRemote: async repo => { remote.push(repo); return listingFor(repo) },
    checkoutHead: async () => TASTE.commit,
    // a fake git: clone makes the folder, rev-parse answers `head` (default: the tested commit of the cloned repo)
    runGit: async a => {
      git.push(a)
      if (a[0] === 'clone') { const to = a[a.length - 1], url = a[a.length - 2]; mkdirSync(to, { recursive: true }); writeFileSync(join(to, 'SKILL.md'), 'x'); cloned = ENTRIES.find(c => url === `https://github.com/${c.repo}.git`)!.commit }
      if (a[2] === 'rev-parse') return `${head ?? cloned}\n`
      return ''
    },
    npxDir,
    ...over,
  }
  let cloned = ''
  return { r, cli, npx, remote, git }
}

describe('companion upgrade: steps', () => {
  it('re-pins a plugin: uninstall with its data kept, remove, add at the tested tag, check the checkout, install', async () => {
    const { r, cli, remote } = runners()
    const res = await upgradeCompanion(TASTE, r, () => ({ ...TASTE, state: 'current', installed: '2.6.0' }))
    expect(cli).toEqual([['plugin', 'uninstall', 'taste-skill@taste-skill', '--keep-data'], ['plugin', 'marketplace', 'remove', 'taste-skill'], ['plugin', 'marketplace', 'add', 'leonxlnx/taste-skill#v2.6.0'], ['plugin', 'install', 'taste-skill@taste-skill']])
    // once before the remove, once more inside installOptional
    expect(remote).toEqual(['leonxlnx/taste-skill', 'leonxlnx/taste-skill'])
    expect(res).toMatchObject({ level: 'done', message: 'Now at v2.6.0. Start a new Claude Code session to load it.', row: { state: 'current' } })
    expect(res.output).toContain('$ claude plugin marketplace remove taste-skill')
    expect(res.output).toContain('$ claude plugin install taste-skill@taste-skill')
  })

  it('skips a failed marketplace remove', async () => {
    const { r, cli } = runners()
    r.runCli = async a => { cli.push(a); if (a[2] === 'remove') throw new Error('not found'); return 'ok' }
    const res = await upgradeCompanion(TASTE, r, () => undefined)
    expect(cli.map(c => c.slice(0, 3).join(' '))).toEqual(['plugin uninstall taste-skill@taste-skill', 'plugin marketplace remove', 'plugin marketplace add', 'plugin install taste-skill@taste-skill'])
    expect(res.output).toContain('(skipped: not found)')
    expect(res.row).toBeNull()
  })

  it('stops when the uninstall fails: the remove would delete the data', async () => {
    const { r, cli } = runners()
    r.runCli = async a => { cli.push(a); throw new Error('is installed in project scope, not user') }
    await expect(upgradeCompanion(TASTE, r, () => TASTE)).rejects.toThrow(/^\$ claude plugin uninstall taste-skill@taste-skill --keep-data\nis installed in project scope/)
    expect(cli.length).toBe(1)
  })

  it('stops after a time limit on the marketplace remove, and says that the plugin is gone', async () => {
    const { r, cli } = runners()
    r.runCli = async a => { cli.push(a); if (a[2] === 'remove') throw new ProgramTimeout('claude timed out after 120s'); return 'ok' }
    await expect(upgradeCompanion(TASTE, r, () => ({ ...TASTE, state: 'missing' }))).rejects.toThrow(/^taste-skill is not installed any more[\s\S]*timed out/)
    expect(cli.map(c => c[1])).toEqual(['uninstall', 'marketplace'])
  })

  it('does not uninstall a plugin that is missing', async () => {
    const { r, cli } = runners()
    await upgradeCompanion(rowOf('taste-skill', { state: 'missing', installed: null }), r, () => undefined)
    expect(cli.map(c => c[1])).toEqual(['marketplace', 'marketplace', 'install'])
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

  it('checks the pin before removing anything: offline leaves the marketplace in place', async () => {
    const { r, cli } = runners({ lsRemote: async () => { throw new Error('could not resolve host') } })
    await expect(upgradeCompanion(TASTE, r, () => undefined)).rejects.toThrow(/could not check leonxlnx\/taste-skill/)
    expect(cli).toEqual([])
  })

  it('refuses a moved plugin tag before removing anything', async () => {
    const { r, cli } = runners({ lsRemote: async repo => MOVED(repo) })
    await expect(upgradeCompanion(TASTE, r, () => undefined)).rejects.toThrow(/not the reviewed commit/)
    expect(cli.some(c => c[2] === 'remove')).toBe(false)
  })

  it('updates superpowers through its marketplace without re-pinning', async () => {
    const { r, cli, remote } = runners()
    const sp = rowOf('superpowers', { where: 'superpowers@claude-plugins-official' })
    await upgradeCompanion(sp, r, () => undefined)
    expect(cli).toEqual([['plugin', 'marketplace', 'update', 'claude-plugins-official'], ['plugin', 'update', 'superpowers@claude-plugins-official']])
    expect(remote).toEqual([])
  })

  it('installs (not updates) a missing update-style plugin, after the marketplace update', async () => {
    const { r, cli } = runners()
    await upgradeCompanion(rowOf('superpowers', { state: 'missing', installed: null as any }), r, () => undefined)
    expect(cli).toEqual([['plugin', 'marketplace', 'update', 'claude-plugins-official'], ['plugin', 'install', 'superpowers@claude-plugins-official']])
  })

  it('adds the official marketplace on a machine that does not have it, then installs', async () => {
    const { r, cli } = runners()
    r.runCli = async a => { cli.push(a); if (a[2] === 'update') throw new Error('not found'); return 'ok' }
    const res = await upgradeCompanion(rowOf('superpowers', { state: 'missing', installed: null }), r, () => undefined)
    expect(cli.slice(1)).toEqual([['plugin', 'marketplace', 'add', 'anthropics/claude-plugins-official'], ['plugin', 'install', 'superpowers@claude-plugins-official']])
    expect(res.output).toContain('(failed: not found)')
  })

  it('stops after a time limit: the step may still run, so no fallback and no next step', async () => {
    for (const [row, kind] of [[rowOf('superpowers', { state: 'missing', installed: null }), 'update'], [TASTE, 'taste-skill@taste-skill']] as const) {
      const { r, cli } = runners()
      r.runCli = async a => { cli.push(a); throw new ProgramTimeout('claude timed out after 120s') }
      await expect(upgradeCompanion(row, r, () => row)).rejects.toThrow(/timed out/)
      expect(cli.map(c => c[2])).toEqual([kind])
    }
  })

  it('does not add a marketplace for a plugin that is installed: the failed update is the error', async () => {
    const { r, cli } = runners()
    r.runCli = async a => { cli.push(a); throw new Error('offline') }
    await expect(upgradeCompanion(rowOf('superpowers'), r, () => undefined)).rejects.toThrow(/offline/)
    expect(cli).toHaveLength(1)
  })

  it('says that the plugin is gone when a step after the remove fails', async () => {
    const { r } = runners({ checkoutHead: async () => null })
    await expect(upgradeCompanion(TASTE, r, () => ({ ...TASTE, state: 'missing', installed: null }))).rejects.toThrow(/^taste-skill is not installed any more/)
    await expect(upgradeCompanion(TASTE, r, () => TASTE)).rejects.toThrow(/^\$ claude/)
  })

  it('names companions.json when the tag moves between the two pin checks', async () => {
    let asked = 0
    const { r } = runners({ lsRemote: async repo => ++asked === 1 ? listingFor(repo) : MOVED(repo) })
    await expect(upgradeCompanion(TASTE, r, () => TASTE)).rejects.toThrow(/move the pin in references\/companions\.json/)
  })

  it('stops an update at the failing step, with the output so far', async () => {
    const { r, cli } = runners()
    r.runCli = async a => { cli.push(a); if (a[1] === 'marketplace') throw new Error('exited with code 1: offline'); return 'ok' }
    await expect(upgradeCompanion(rowOf('superpowers'), r, () => undefined)).rejects.toThrow('$ claude plugin marketplace update claude-plugins-official\nexited with code 1: offline')
    expect(cli).toHaveLength(1)
  })

  it('installs a skill from a checkout of its tested commit, then removes the checkout', async () => {
    const { r, npx, cli, remote, git } = runners()
    const archify = rowOf('archify')
    const checkout = join(npxDir, 'checkout', 'archify')
    const res = await upgradeCompanion(archify, r, () => ({ ...archify, state: 'newer', installed: '3.5.0' }))
    expect(remote).toEqual(['tt-a1i/archify'])
    expect(git).toEqual([
      ['clone', '--no-checkout', '--filter=blob:none', 'https://github.com/tt-a1i/archify.git', checkout],
      ['-C', checkout, 'checkout', '--detach', archify.commit],
      ['-C', checkout, 'rev-parse', 'HEAD'],
    ])
    expect(npx).toEqual([['skills@1.9.0', 'add', './checkout/archify', '--skill', 'archify', '-g', '-a', 'claude-code', '-y']])
    expect(cli).toEqual([])
    expect(existsSync(checkout)).toBe(false)
    expect(existsSync(join(npxDir, 'package.json'))).toBe(true)
    expect(res.output).toContain('added')
    expect(res.level).toBe('warn')
  })

  it('clears a checkout left from an earlier run before cloning', async () => {
    const { r, git } = runners()
    const checkout = join(npxDir, 'checkout', 'archify')
    mkdirSync(checkout, { recursive: true }); writeFileSync(join(checkout, 'stale'), 'x')
    r.runGit = async a => { git.push(a); if (a[0] === 'clone') expect(existsSync(checkout)).toBe(false); return a[2] === 'rev-parse' ? rowOf('archify').commit : '' }
    await upgradeCompanion(rowOf('archify'), r, () => undefined)
    expect(git[0][0]).toBe('clone')
  })

  it('refuses a checkout at another commit, without running npx, and removes it', async () => {
    const { r, npx } = runners({}, 'd'.repeat(40))
    await expect(upgradeCompanion(rowOf('archify'), r, () => undefined)).rejects.toThrow(`the archify checkout is at ${'d'.repeat(40)}, not the tested commit ${rowOf('archify').commit}; not installing.`)
    expect(npx).toEqual([])
    expect(existsSync(join(npxDir, 'checkout', 'archify'))).toBe(false)
  })

  it('removes the checkout when npx fails', async () => {
    const { r } = runners({ runNpx: async () => { throw new Error('exited with code 1: no skill') } })
    await expect(upgradeCompanion(rowOf('archify'), r, () => undefined)).rejects.toThrow(/\$ npx skills@1\.9\.0 add \.\/checkout\/archify[\s\S]*no skill/)
    expect(existsSync(join(npxDir, 'checkout', 'archify'))).toBe(false)
  })

  it('refuses a moved skill tag without git or npx', async () => {
    const { r, npx, git } = runners({ lsRemote: async repo => MOVED(repo) })
    await expect(upgradeCompanion(rowOf('archify'), r, () => undefined)).rejects.toThrow(/tt-a1i\/archify tag v3.4.0 now names e{40}, not the reviewed commit/)
    expect(git).toEqual([])
    expect(npx).toEqual([])
  })

  it('says which runner is missing', async () => {
    await expect(upgradeCompanion(rowOf('archify'), runners({ runNpx: null }).r, () => undefined)).rejects.toThrow(/npx not found/)
    await expect(upgradeCompanion(TASTE, runners({ runCli: null }).r, () => undefined)).rejects.toThrow(/claude CLI not found/)
  })
})

describe('companion upgrade: git', () => {
  it('runs git in the given folder, without an inherited GIT_DIR, and names its error', async () => {
    const dir = dirname(npxDir)
    const git = gitRunner(dir)
    await git(['init', '-q', 'a'])
    process.env.GIT_DIR = join(dir, 'elsewhere')
    try { expect((await git(['-C', 'a', 'rev-parse', '--git-dir'])).trim()).toBe('.git') } finally { delete process.env.GIT_DIR }
    await expect(git(['-C', 'a', 'checkout', 'nope'])).rejects.toThrow(/^git exited with code 1: .*nope/)
  })
})

describe('forge companions upgrade', () => {
  it('upgrades a skill through git and npx, and refuses while another install runs', async () => {
    const home = dirname(npxDir), out: string[] = [], err: string[] = []
    const { r, npx } = runners()
    const io = { home, cwd: home, out: (s: string) => out.push(s), err: (s: string) => err.push(s), lsRemote: listingFor, runCli: null, runNpx: r.runNpx, runGit: r.runGit, npxDir }
    expect(await main(['companions', 'upgrade', 'archify'], io), err.join()).toBe(0)
    expect(npx[0].slice(1, 3)).toEqual(['add', './checkout/archify'])
    await withInstallLock(home, async () => {
      expect(await main(['companions', 'upgrade', 'archify'], io)).toBe(1)
      expect(await main(['optional', 'install', 'context-mode'], { ...io, runCli: async () => '' })).toBe(1)
    })
    expect(err).toEqual([INSTALL_RUNNING, INSTALL_RUNNING])
    expect(npx).toHaveLength(1)
  })
})

describe('the install lock', () => {
  it('waits for the lock of a run that was stopped, and does not refuse', async () => {
    const home = dirname(npxDir), lock = join(home, '.claude', 'forge', 'plugin-install.lock')
    mkdirSync(dirname(lock), { recursive: true })
    // counts for 2 more seconds; no process has this pid
    writeFileSync(lock, JSON.stringify({ pid: 2 ** 22 + 12345, at: Date.now() - 28_000 }))
    expect(await withInstallLock(home, async () => 'ran')).toBe('ran')
    expect(existsSync(lock)).toBe(false)
  }, 20_000)
})

describe('companion rows', () => {
  it('shows the tested tag beside another number in the manifest of the tested commit', () => {
    const home = dirname(npxDir), file = join(home, '.claude', 'plugins', 'installed_plugins.json')
    mkdirSync(dirname(file), { recursive: true })
    const row = (e: object) => { writeFileSync(file, JSON.stringify({ plugins: { 'taste-skill@taste-skill': [e] } })); return companionRows(home, home).find(r => r.name === 'taste-skill')! }
    expect(row({ version: '2.1.0', gitCommitSha: TASTE.commit })).toMatchObject({ state: 'current', shown: `${TASTE.tag} (reports 2.1.0)` })
    expect(row({ version: TASTE.tag.slice(1), gitCommitSha: TASTE.commit }).shown).toBeUndefined()
    expect(row({ version: '2.1.0', gitCommitSha: 'a'.repeat(40) })).toMatchObject({ state: 'behind', installed: '2.1.0' })
    expect(row({ version: '2.1.0', gitCommitSha: 'a'.repeat(40) }).shown).toBeUndefined()
    expect(row({ version: '2.1.0', scope: 'user' }).otherScope).toBeUndefined()
    expect(row({ version: '2.1.0', scope: 'local', projectPath: '/p' }).otherScope).toEqual({ scope: 'local', project: '/p' })
  })
})

describe('companion upgrade: the result', () => {
  const row = rowOf('taste-skill')
  it('current is done', () => {
    expect(upgradeResult(row, { ...row, state: 'current', installed: '2.6.0' })).toEqual({ level: 'done', message: 'Now at v2.6.0. Start a new Claude Code session to load it.' })
  })
  it('newer warns', () => {
    expect(upgradeResult(row, { ...row, state: 'newer', installed: '2.7.0' })).toEqual({ level: 'warn', message: 'Now at 2.7.0, newer than the tested v2.6.0.' })
    expect(upgradeResult(row, { ...row, state: 'newer', installed: null })).toEqual({ level: 'warn', message: 'Now at an unknown version, newer than the tested v2.6.0.' })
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
  const NODE = join(tmpdir(), 'nodejs', 'node.exe')
  const CLI = join(tmpdir(), 'nodejs', 'node_modules', 'npm', 'bin', 'npx-cli.js')
  let dir: string
  beforeEach(async () => { dir = join(await mkdtemp(join(tmpdir(), 'forge-npx-')), 'npx') })
  afterEach(async () => { await rm(dirname(dir), { recursive: true, force: true }) })

  it('runs npx with the args unchanged and no shell on POSIX, from its own folder with a package.json', async () => {
    const { fn, calls } = fakeSpawn(0, 'done')
    expect(await npxRunner(depsFor('linux'), fn, 1000, dir, NODE)!(ARGS)).toBe('done')
    expect(calls).toHaveLength(1)
    expect(calls[0].cmd).toBe('npx')
    expect(calls[0].args).toEqual(ARGS)
    expect(calls[0].opts.shell).toBe(false)
    expect(calls[0].opts.cwd).toBe(dir)
    expect(calls[0].opts.env.NoDefaultCurrentDirectoryInExePath).toBe('1')
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))).toEqual({ name: 'forge-npx', private: true })
  })

  it('on Windows runs npx-cli.js through node, with no shell, when npm ships it beside node', async () => {
    const { fn, calls } = fakeSpawn(0, 'done')
    const deps = { ...depsFor('win32'), exists: (p: string) => p === CLI }
    expect(await npxRunner(deps, fn, 1000, dir, NODE)!(ARGS)).toBe('done')
    expect(calls[0].cmd).toBe(NODE)
    expect(calls[0].args).toEqual([CLI, ...ARGS])
    expect(calls[0].opts.shell).toBe(false)
    expect(calls[0].opts.cwd).toBe(dir)
  })

  it('on Windows falls back to npx through a shell when npx-cli.js is not there', async () => {
    const { fn, calls } = fakeSpawn(0, 'done')
    expect(await npxRunner(depsFor('win32'), fn, 1000, dir, NODE)!(ARGS)).toBe('done')
    expect(calls[0].cmd).toBe('npx')
    expect(calls[0].args).toEqual(ARGS)
    expect(calls[0].opts.shell).toBe(true)
  })

  it('rejects on a non-zero exit with the stderr tail', async () => {
    const { fn } = fakeSpawn(1, '', 'npm error 404 not found')
    await expect(npxRunner(depsFor('linux'), fn, 1000, dir)!(ARGS)).rejects.toThrow(/exited with code 1: npm error 404 not found/)
  })

  it('has no runner when npx is not on PATH', () => {
    expect(npxRunner({ ...depsFor('linux'), exists: () => false })).toBeNull()
    expect(npxRunner({ ...depsFor('win32'), exists: p => p.endsWith('npx') })).toBeNull()
  })
})
