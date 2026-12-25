import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { closeSync, existsSync, writeSync } from 'node:fs'
import { chmod, copyFile, mkdtemp, mkdir, rm, stat, symlink, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { findRoot, npmCommand, windowsTool, launch, openLog, LOG_MAX_BYTES, runInstall, type LaunchDeps } from '../src/dashboard/launcher.mjs'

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
const tsxPath = (r = root) => join(r, 'node_modules', 'tsx', 'dist', 'loader.mjs')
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
  it('the installed tsx has the loader the launcher uses, and it runs the CLI', () => {
    const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
    const r = spawnSync(process.execPath, ['--import', pathToFileURL(tsxPath(repo)).href, cliPath(repo), 'adopt', 'check-command', 'go test'],
      { cwd: repo, encoding: 'utf8', windowsHide: true, timeout: 30_000 })
    expect(r.stderr).not.toContain('ERR_MODULE_NOT_FOUND')
    expect(r.status).toBe(0)
  }, 40_000)

  it('spawns tsx on src/cli.ts dashboard and returns running once the server is healthy', async () => {
    await makeRoot()
    const { deps, calls, names } = stubDeps({
      onSleep: async (n: number) => { if (n === 2) await writeRunningFile() },
    })
    expect(await launch(deps)).toBe('running')
    const spawn = calls.find(c => c[0] === 'spawnChild')!
    expect(spawn[1]).toBe('/fake/node')
    // not tsx's cli.mjs: it starts a second node without windowsHide, which opens a terminal window on Windows
    expect(spawn[2]).toEqual(['--import', pathToFileURL(tsxPath()).href, cliPath(), 'dashboard'])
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
    // `at` is on the stub clock (it starts at 1_000_000): 5 s old, held by a live pid, so not stale.
    await touch(lockPath(), JSON.stringify({ pid: process.pid, at: 1_000_000 - 5_000 }))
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

  describe('install.lock left by another click', () => {
    /** The pid of a process that has exited. */
    const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid!
    /** A root without tsx, and an install that puts tsx there. */
    async function installing(onSleep?: (n: number) => unknown) {
      await makeRoot({ tsx: false })
      const lockSeen: boolean[] = []
      const stub = stubDeps({
        runInstall: async (cmd: string) => { lockSeen.push(existsSync(lockPath())); stub.calls.push(['runInstall', cmd]); await touch(tsxPath()); return { ok: true } },
        onSleep: onSleep ?? (async (n: number) => { if (n === 1) await writeRunningFile() }),
      })
      return { ...stub, lockSeen }
    }

    it('a lock older than 30 s whose pid is dead is taken: the install runs under it, then it is released', async () => {
      await touch(lockPath(), JSON.stringify({ pid: deadPid(), at: 1_000_000 - 31_000 }))
      const { deps, names, lockSeen } = await installing()
      expect(await launch(deps)).toBe('running')
      expect(names()).toContain('runInstall')
      expect(lockSeen).toEqual([true])
      expect(existsSync(lockPath())).toBe(false)
      expect(existsSync(`${lockPath()}.steal`)).toBe(false)
    })

    it('a lock younger than 30 s is not taken, even when its pid is dead', async () => {
      await touch(lockPath(), JSON.stringify({ pid: deadPid(), at: 1_000_000 - 25_000 }))
      const { deps, names } = await installing(async (n: number) => {
        if (n === 2) { await touch(tsxPath()); await rm(lockPath()) }
        if (n === 3) await writeRunningFile()
      })
      expect(await launch(deps)).toBe('running')
      expect(names()).not.toContain('runInstall')
    })

    it('a lock older than 30 s whose pid is alive is not taken', async () => {
      await touch(lockPath(), JSON.stringify({ pid: process.pid, at: 1_000_000 - 60_000 }))
      const { deps, names } = await installing(async (n: number) => {
        if (n === 2) { await touch(tsxPath()); await rm(lockPath()) }
        if (n === 3) await writeRunningFile()
      })
      expect(await launch(deps)).toBe('running')
      expect(names()).not.toContain('runInstall')
    })
  })

  it('an unexpected error is logged, the log is opened, and the launch fails', async () => {
    await makeRoot()
    const { deps, calls } = stubDeps({ spawnChild: () => { throw new Error('spawn EACCES') } })
    expect(await launch(deps)).toBe('failed')
    expect(await readLog()).toMatch(/The Forge launcher hit an error: spawn EACCES/)
    expect(calls).toContainEqual(['openFile', logPath()])
    if (process.platform !== 'win32') expect((await stat(logPath())).mode & 0o777).toBe(0o600)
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

  it('a server that was up before the click counts only once the child has reused it', async () => {
    await makeRoot()
    await writeRunningFile()
    let slept = 0
    const { deps } = stubDeps({
      spawnChild: () => ({ exited: new Promise<number>(() => {}) }),
      onSleep: async (n: number) => {
        slept = n
        if (n === 3) await writeFile(join(forgeDir(), 'dashboard.json'), JSON.stringify({ url: URL_, pid: 5, startedAt: 'after the replacement' }))
      },
    })
    expect(await launch(deps)).toBe('running')
    expect(slept).toBe(3)
  })

  it('fails when the child cannot start after it stopped the older server', async () => {
    await makeRoot()
    await writeRunningFile()
    const { deps, calls } = stubDeps({ spawnChild: () => ({ exited: Promise.resolve(1) }) })
    expect(await launch(deps)).toBe('failed')
    expect(calls).toContainEqual(['openFile', logPath()])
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

// The child prints its URL, token included, into dashboard.log: other users must not read it.
describe.runIf(process.platform !== 'win32')('dashboard.log is private (POSIX)', () => {
  const mode = async (p: string) => (await stat(p)).mode & 0o777

  it('openLog creates the log with mode 600', async () => {
    await mkdir(forgeDir(), { recursive: true })
    closeSync(openLog(logPath()))
    expect(await mode(logPath())).toBe(0o600)
  })

  it('openLog makes a pre-existing 644 log 600', async () => {
    await touch(logPath(), 'earlier\n')
    await chmod(logPath(), 0o644)
    closeSync(openLog(logPath()))
    expect(await mode(logPath())).toBe(0o600)
    expect(await readLog()).toBe('earlier\n')
  })

  it('a log launch writes is created 600', async () => {
    const { deps } = stubDeps({ launchJson: { node: '/fake/node' } })
    await launch(deps)
    expect(await mode(logPath())).toBe(0o600)
  })

  it('a pre-existing 644 log is 600 after launch writes to it', async () => {
    await touch(logPath(), 'earlier output\n')
    await chmod(logPath(), 0o644)
    const { deps } = stubDeps({ launchJson: { node: '/fake/node' } })
    await launch(deps)
    expect(await mode(logPath())).toBe(0o600)
  })
})

// dashboard.log gets the child's output on every start: it must not grow without limit.
describe('dashboard.log rotation', () => {
  const old = () => `${logPath()}.1`
  const openAndWrite = (text: string, max?: number) => {
    const fd = max === undefined ? openLog(logPath()) : openLog(logPath(), max)
    writeSync(fd, text)
    closeSync(fd)
  }

  it('keeps appending while the log is under the limit', async () => {
    await touch(logPath(), 'earlier\n')
    openAndWrite('later\n', 100)
    expect(await readLog()).toBe('earlier\nlater\n')
    expect(existsSync(old())).toBe(false)
  })

  it('moves a log at the limit to dashboard.log.1 and starts a new one', async () => {
    await touch(logPath(), 'x'.repeat(100))
    openAndWrite('fresh\n', 100)
    expect(await readLog()).toBe('fresh\n')
    expect(await readFile(old(), 'utf8')).toBe('x'.repeat(100))
  })

  it('replaces an older dashboard.log.1, so at most two files are kept', async () => {
    await touch(old(), 'oldest\n')
    await touch(logPath(), 'y'.repeat(100))
    openAndWrite('fresh\n', 100)
    expect(await readFile(old(), 'utf8')).toBe('y'.repeat(100))
  })

  it('goes on appending when the log cannot be moved', async () => {
    await touch(join(old(), 'blocker'), 'a folder in the way makes the rename fail')
    await touch(logPath(), 'z'.repeat(100))
    openAndWrite('more\n', 100)
    expect(await readLog()).toBe(`${'z'.repeat(100)}more\n`)
  })

  it('uses a 1 MiB limit by default', async () => {
    expect(LOG_MAX_BYTES).toBe(1024 * 1024)
    await touch(logPath(), 'x'.repeat(LOG_MAX_BYTES - 1))
    openAndWrite('fits\n')
    expect(existsSync(old())).toBe(false)
  })

  it.runIf(process.platform !== 'win32')('keeps dashboard.log.1 private (mode 600)', async () => {
    await touch(logPath(), 'x'.repeat(100))
    await chmod(logPath(), 0o644)
    openAndWrite('fresh\n', 100)
    expect((await stat(old())).mode & 0o777).toBe(0o600)
  })
})

describe('runInstall', () => {
  /** A child that never exits and ignores kill. */
  function stuckChild() {
    const child = new EventEmitter() as EventEmitter & { pid: number; kill: (s?: string) => boolean; kills: number }
    child.pid = 424242
    child.kills = 0
    child.kill = () => { child.kills++; return true }
    return child
  }

  it('gives up when npm does not stop after the time limit', async () => {
    await mkdir(forgeDir(), { recursive: true })
    const child = stuckChild()
    const spawnFn = () => child
    const result = await runInstall('npm', ['ci'], root, 20, { logPath: logPath(), platform: 'linux', spawnFn, stopLimitMs: 20 })
    expect(result).toEqual({ ok: false, reason: 'npm did not stop after the time limit' })
    expect(child.kills).toBe(1)
  })

  it('reports the timeout when the killed npm does exit', async () => {
    await mkdir(forgeDir(), { recursive: true })
    const child = stuckChild()
    child.kill = () => { setImmediate(() => child.emit('exit', null)); return true }
    const result = await runInstall('npm', ['ci'], root, 20, { logPath: logPath(), platform: 'linux', spawnFn: () => child, stopLimitMs: 5_000 })
    expect(result.ok).toBe(false)
    expect(result.reason).toMatch(/timed out/)
  })

  it('is ok when npm exits 0', async () => {
    await mkdir(forgeDir(), { recursive: true })
    const child = stuckChild()
    setTimeout(() => child.emit('exit', 0), 5)
    expect(await runInstall('npm', ['ci'], root, 5_000, { logPath: logPath(), platform: 'linux', spawnFn: () => child })).toEqual({ ok: true })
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
