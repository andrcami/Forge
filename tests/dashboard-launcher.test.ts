import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdtemp, mkdir, rm, symlink, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findRoot, npmCommand, windowsTool, launch, type LaunchDeps } from '../src/dashboard/launcher.mjs'

let tmp: string, home: string, root: string

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'forge-launcher-'))
  home = join(tmp, 'home')
  root = join(tmp, 'forge root')
  await mkdir(home, { recursive: true })
})

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

const forgeDir = () => join(home, '.claude', 'forge')
const logPath = () => join(forgeDir(), 'dashboard.log')
const lockPath = () => join(forgeDir(), 'install.lock')
const tsxPath = (r = root) => join(r, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const cliPath = (r = root) => join(r, 'src', 'cli.ts')
const pluginsFile = () => join(home, '.claude', 'plugins', 'installed_plugins.json')

async function touch(path: string, text = '') {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}

async function makeRoot({ tsx = true, cli = true } = {}) {
  await mkdir(root, { recursive: true })
  if (tsx) await touch(tsxPath())
  if (cli) await touch(cliPath())
}

const URL_ = 'http://127.0.0.1:4321/?t=tok'
const writeRunningFile = () => touch(join(forgeDir(), 'dashboard.json'),
  JSON.stringify({ url: URL_, pid: 1, startedAt: '2026-12-19T10:00:00.000Z' }))
const readLog = () => readFile(logPath(), 'utf8')

type Call = [string, ...unknown[]]

/** Stub deps that record every call. `sleep` advances the fake clock and runs `onSleep`. */
function stubDeps(over: Record<string, unknown> = {}) {
  const calls: Call[] = []
  let clock = 1_000_000
  let sleeps = 0
  const deps = {
    home,
    launchJson: { node: '/fake/node', fallbackRoot: root },
    platform: 'linux',
    spawnChild: (cmd: string, args: string[], opts: unknown) => {
      calls.push(['spawnChild', cmd, args, opts])
      return { exited: new Promise<number>(() => {}) }
    },
    runInstall: async (cmd: string, args: string[], cwd: string, timeoutMs: number) => {
      calls.push(['runInstall', cmd, args, cwd, timeoutMs])
      return { ok: true }
    },
    openFile: (path: string) => { calls.push(['openFile', path]) },
    isHealthy: async (url: string) => { calls.push(['isHealthy', url]); return true },
    sleep: async (ms: number) => { clock += ms; sleeps++; await deps.onSleep?.(sleeps) },
    now: () => clock,
    ...over,
  } as unknown as LaunchDeps & { onSleep?: (n: number) => unknown }
  return { deps, calls, names: () => calls.map(c => c[0]) }
}

describe('findRoot', () => {
  it('returns the installPath of a forge@forge entry whose folder exists', async () => {
    const installed = join(tmp, 'cache', 'forge', '0.18.0')
    await mkdir(installed, { recursive: true })
    await touch(pluginsFile(), JSON.stringify({
      version: 2,
      plugins: { 'forge@forge': [{ scope: 'user', installPath: join(tmp, 'gone'), version: '0.17.0' }, { scope: 'user', installPath: installed, version: '0.18.0' }] },
    }))
    expect(await findRoot(home, root)).toBe(installed)
  })

  it('falls back when the file is missing, is not JSON, or names a deleted folder', async () => {
    await mkdir(root, { recursive: true })
    expect(await findRoot(home, root)).toBe(root)
    await touch(pluginsFile(), '{not json')
    expect(await findRoot(home, root)).toBe(root)
    await touch(pluginsFile(), JSON.stringify({ plugins: { 'forge@forge': [{ installPath: join(tmp, 'deleted') }] } }))
    expect(await findRoot(home, root)).toBe(root)
    await touch(pluginsFile(), JSON.stringify({ plugins: { 'forge@forge': { installPath: 7 } } }))
    expect(await findRoot(home, root)).toBe(root)
  })

  it('is null when there is no install and no fallback', async () => {
    expect(await findRoot(home, undefined)).toBeNull()
    expect(await findRoot(home, join(tmp, 'no such folder'))).toBeNull()
  })
})

describe('npmCommand', () => {
  it('runs npm-cli.js next to node with the same node when it exists', () => {
    const node = join(tmp, 'nodejs', 'node.exe')
    const cli = join(tmp, 'nodejs', 'node_modules', 'npm', 'bin', 'npm-cli.js')
    expect(npmCommand(node, p => p === cli)).toEqual({ cmd: node, args: [cli, 'ci'] })
  })

  it('else uses npm on PATH (through cmd on Windows, since npm.cmd needs a shell)', () => {
    expect(npmCommand('/usr/bin/node', () => false, 'linux')).toEqual({ cmd: 'npm', args: ['ci'] })
    expect(npmCommand('C:\\node\\node.exe', () => false, 'win32', { SystemRoot: 'C:\\Windows' })).toEqual({ cmd: 'C:\\Windows\\System32\\cmd.exe', args: ['/d', '/c', 'npm', 'ci'] })
    expect(windowsTool('explorer.exe', { SystemRoot: 'D:\\Win' })).toBe('D:\\Win\\explorer.exe')
    expect(windowsTool('System32\\taskkill.exe', {})).toBe('C:\\Windows\\System32\\taskkill.exe')
  })
})

describe('launch', () => {
  it('spawns tsx on src/cli.ts dashboard and returns running once the server is healthy', async () => {
    await makeRoot()
    const { deps, calls, names } = stubDeps({
      onSleep: async (n: number) => { if (n === 2) await writeRunningFile() },
    })
    expect(await launch(deps)).toBe('running')
    const spawn = calls.find(c => c[0] === 'spawnChild')!
    expect(spawn[1]).toBe('/fake/node')
    expect(spawn[2]).toEqual([tsxPath(), cliPath(), 'dashboard'])
    expect(spawn[3]).toMatchObject({ detached: true, windowsHide: true, logPath: logPath(), cwd: root })
    expect(calls).toContainEqual(['isHealthy', URL_])
    expect(names()).not.toContain('openFile')
    expect(names()).not.toContain('runInstall')
  })

  it('creates the log folder before spawning, so a fresh home can open the log for the child', async () => {
    await makeRoot()
    let folderThere = false
    const { deps } = stubDeps({
      spawnChild: (_c: string, _a: string[], opts: { logPath: string }) => {
        folderThere = existsSync(dirname(opts.logPath))
        return { exited: new Promise<number>(() => {}) }
      },
      onSleep: async () => { await writeRunningFile() },
    })
    expect(await launch(deps)).toBe('running')
    expect(folderThere).toBe(true)
  })

  it('fails with the log opened when no Forge install is found', async () => {
    const { deps, calls, names } = stubDeps({ launchJson: { node: '/fake/node' } })
    expect(await launch(deps)).toBe('failed')
    expect(await readLog()).toMatch(/could not find its install/)
    expect(calls).toContainEqual(['openFile', logPath()])
    expect(names()).not.toContain('spawnChild')
  })

  it('fails when the root has no src/cli.ts', async () => {
    await makeRoot({ cli: false })
    const { deps, calls, names } = stubDeps()
    expect(await launch(deps)).toBe('failed')
    expect(await readLog()).toContain(cliPath())
    expect(calls).toContainEqual(['openFile', logPath()])
    expect(names()).not.toContain('spawnChild')
  })

  it('appends to the log with a timestamp per entry', async () => {
    await touch(logPath(), 'earlier output\n')
    const { deps } = stubDeps({ launchJson: { node: '/fake/node' } })
    await launch(deps)
    const log = await readLog()
    expect(log.startsWith('earlier output\n')).toBe(true)
    expect(log).toMatch(/\n\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z /)
  })

  it('without tsx: warns, opens the log, runs npm ci in the root, then spawns', async () => {
    await makeRoot({ tsx: false })
    const { deps, calls, names } = stubDeps({
      runInstall: async (cmd: string, args: string[], cwd: string, timeoutMs: number) => {
        calls.push(['runInstall', cmd, args, cwd, timeoutMs])
        await touch(tsxPath())
        return { ok: true }
      },
      onSleep: async () => { await writeRunningFile() },
    })
    expect(await launch(deps)).toBe('running')
    const log = await readLog()
    expect(log.split('\n')[0]).toContain(`Forge is installing its dependencies in ${root}. The dashboard opens when this is done; this can take a minute.`)
    const order = names()
    expect(order.indexOf('openFile')).toBeGreaterThanOrEqual(0)
    expect(order.indexOf('openFile')).toBeLessThan(order.indexOf('runInstall'))
    expect(order.indexOf('runInstall')).toBeLessThan(order.indexOf('spawnChild'))
    const install = calls.find(c => c[0] === 'runInstall')!
    expect(install[2]).toContain('ci')
    expect(install[3]).toBe(root)
    expect(install[4]).toBe(300_000)
    expect(existsSync(lockPath())).toBe(false)
  })

  it('a failed install names the manual fix, opens the log again and does not start', async () => {
    await makeRoot({ tsx: false })
    const { deps, calls, names } = stubDeps({
      runInstall: async (...a: unknown[]) => { calls.push(['runInstall', ...a]); return { ok: false, reason: 'timed out' } },
    })
    expect(await launch(deps)).toBe('failed')
    const log = await readLog()
    expect(log).toContain('npm install')
    expect(log).toContain(root)
    expect(log).toContain('timed out')
    expect(calls.filter(c => c[0] === 'openFile')).toHaveLength(2)
    expect(names()).not.toContain('spawnChild')
    expect(existsSync(lockPath())).toBe(false)
  })

  it('waits for an install another click holds the lock for, then spawns', async () => {
    await makeRoot({ tsx: false })
    await touch(lockPath(), JSON.stringify({ pid: process.pid, at: Date.now() }))
    const { deps, names } = stubDeps({
      onSleep: async (n: number) => {
        if (n === 3) { await touch(tsxPath()); await rm(lockPath()) }
        if (n === 4) await writeRunningFile()
      },
    })
    expect(await launch(deps)).toBe('running')
    expect(names()).not.toContain('runInstall')
    expect(names()).toContain('spawnChild')
  })

  it('fails when the child exits non-zero before the server is healthy', async () => {
    await makeRoot()
    const { deps, calls } = stubDeps({
      spawnChild: (...a: unknown[]) => { calls.push(['spawnChild', ...a]); return { exited: Promise.resolve(1) } },
      isHealthy: async () => false,
    })
    await writeRunningFile()
    expect(await launch(deps)).toBe('failed')
    expect(await readLog()).toMatch(/exited with code 1/)
    expect(calls).toContainEqual(['openFile', logPath()])
  })

  it('a child that exits 0 because a server is already running is fine', async () => {
    await makeRoot()
    await writeRunningFile()
    const { deps, names } = stubDeps({
      spawnChild: () => ({ exited: Promise.resolve(0) }),
    })
    expect(await launch(deps)).toBe('running')
    expect(names()).not.toContain('openFile')
  })

  it('fails with a timeout when no healthy server appears within 15 s', async () => {
    await makeRoot()
    const { deps, calls } = stubDeps({ isHealthy: async () => false })
    await writeRunningFile()
    const start = deps.now()
    expect(await launch(deps)).toBe('failed')
    expect(deps.now() - start).toBeGreaterThanOrEqual(15_000)
    expect(deps.now() - start).toBeLessThan(16_000)
    expect(await readLog()).toMatch(/15 seconds/)
    expect(calls).toContainEqual(['openFile', logPath()])
  })
})

describe('run directly', () => {
  // The shortcut wrappers run `launch.mjs --launch`. Reached through a junction
  // or symlink, import.meta.url (the real path) differs from argv[1], so the flag
  // is what makes main run there: a click must never do silently nothing.
  it('with --launch through a linked folder, runs main: exits 1 and logs the missing install', async () => {
    const real = join(tmp, 'launcher real')
    const linked = join(tmp, 'launcher linked')
    await mkdir(real, { recursive: true })
    await copyFile(fileURLToPath(new URL('../src/dashboard/launcher.mjs', import.meta.url)), join(real, 'launch.mjs'))
    await writeFile(join(real, 'launch.json'), JSON.stringify({ node: process.execPath, fallbackRoot: join(tmp, 'no such root') }))
    await symlink(real, linked, process.platform === 'win32' ? 'junction' : 'dir')

    const result = spawnSync(process.execPath, [join(linked, 'launch.mjs'), '--launch'], {
      env: { ...process.env, HOME: home, USERPROFILE: home, FORGE_LAUNCHER_NO_OPEN: '1' },
      encoding: 'utf8',
      timeout: 30_000,
    })
    expect(result.status, result.stderr).toBe(1)
    expect(await readLog()).toMatch(/could not find its install/)
    expect(await readLog()).toContain('no such root')
  })
})
