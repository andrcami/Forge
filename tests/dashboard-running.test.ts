import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createServer, type Server } from 'node:http'
import { mkdtemp, mkdir, rm, stat, utimes, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { AddressInfo } from 'node:net'
import {
  acquireLock, isHealthy, readRunning, releaseLock, removeRunningIfOwn, runningPath, writeRunning,
} from '../src/dashboard/running.js'
import { healthProof } from '../src/dashboard/running.js'
import { isHealthy as launcherIsHealthy, healthProof as launcherHealthProof } from '../src/dashboard/launcher.mjs'
import { startDashboard } from '../src/dashboard/server.js'

let tmp: string, home: string

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'forge-running-'))
  home = join(tmp, 'home')
})

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

const info = { url: 'http://127.0.0.1:1/?t=x', pid: 4242, startedAt: '2026-12-19T10:00:00.000Z' }

async function writeRaw(text: string) {
  await mkdir(dirname(runningPath(home)), { recursive: true })
  await writeFile(runningPath(home), text)
}

/** A pid that is not alive: spawn nothing, pick one far above any real pid. */
const DEAD_PID = 2 ** 22 + 12345

describe('running file', () => {
  it('lives at <home>/.claude/forge/dashboard.json', () => {
    expect(runningPath(home)).toBe(join(home, '.claude', 'forge', 'dashboard.json'))
  })

  it('readRunning is null for no file, bad JSON and the wrong shape', async () => {
    expect(await readRunning(home)).toBeNull()
    await writeRaw('{not json')
    expect(await readRunning(home)).toBeNull()
    await writeRaw('{"pid":1}')
    expect(await readRunning(home)).toBeNull()
  })

  it('readRunning returns what writeRunning wrote', async () => {
    await writeRunning(home, info)
    expect(await readRunning(home)).toEqual(info)
  })

  it.runIf(process.platform !== 'win32')('writeRunning sets mode 0o600', async () => {
    await writeRunning(home, info)
    expect((await stat(runningPath(home))).mode & 0o777).toBe(0o600)
  })

  it('removeRunningIfOwn keeps another process\'s file and removes its own', async () => {
    await writeRunning(home, info)
    await removeRunningIfOwn(home, info.pid + 1)
    expect(await readRunning(home)).toEqual(info)
    await removeRunningIfOwn(home, info.pid)
    expect(await readRunning(home)).toBeNull()
    await expect(removeRunningIfOwn(home, info.pid)).resolves.toBeUndefined()
  })
})

describe('start lock', () => {
  const lockPath = () => join(home, '.claude', 'forge', 'dashboard.lock')

  it('is held by the first caller until released', async () => {
    expect(await acquireLock(lockPath())).toBe(true)
    expect(await acquireLock(lockPath())).toBe(false)
    await releaseLock(lockPath())
    expect(await acquireLock(lockPath())).toBe(true)
  })

  it('replaces a lock older than 30 s whose pid is dead', async () => {
    await mkdir(dirname(lockPath()), { recursive: true })
    await writeFile(lockPath(), JSON.stringify({ pid: DEAD_PID, at: Date.now() - 31000 }))
    expect(await acquireLock(lockPath())).toBe(true)
    expect(JSON.parse(await readFile(lockPath(), 'utf8')).pid).toBe(process.pid)
  })

  it('keeps a recent lock even when its pid is dead', async () => {
    await mkdir(dirname(lockPath()), { recursive: true })
    await writeFile(lockPath(), JSON.stringify({ pid: DEAD_PID, at: Date.now() - 5000 }))
    expect(await acquireLock(lockPath())).toBe(false)
  })

  it('keeps an old lock whose pid is alive', async () => {
    await mkdir(dirname(lockPath()), { recursive: true })
    await writeFile(lockPath(), JSON.stringify({ pid: process.pid, at: Date.now() - 31000 }))
    expect(await acquireLock(lockPath())).toBe(false)
  })

  it('lets exactly one of several stealers take a stale lock', async () => {
    await mkdir(dirname(lockPath()), { recursive: true })
    await writeFile(lockPath(), JSON.stringify({ pid: DEAD_PID, at: Date.now() - 31000 }))
    const results = await Promise.all(Array.from({ length: 5 }, () => acquireLock(lockPath())))
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(JSON.parse(await readFile(lockPath(), 'utf8')).pid).toBe(process.pid)
  })

  it.each([['empty', ''], ['garbage', '{half a lo']])('keeps a fresh %s lock (it may be mid-write)', async (_n, content) => {
    await mkdir(dirname(lockPath()), { recursive: true })
    await writeFile(lockPath(), content)
    expect(await acquireLock(lockPath())).toBe(false)
  })

  it.each([['empty', ''], ['garbage', '{half a lo']])('replaces an %s lock older than 30 s', async (_n, content) => {
    await mkdir(dirname(lockPath()), { recursive: true })
    await writeFile(lockPath(), content)
    const old = new Date(Date.now() - 31000)
    await utimes(lockPath(), old, old)
    expect(await acquireLock(lockPath())).toBe(true)
  })

  it('releaseLock tolerates a missing file', async () => {
    await expect(releaseLock(lockPath())).resolves.toBeUndefined()
  })
})

describe('isHealthy', () => {
  let dash: Awaited<ReturnType<typeof startDashboard>> | null = null
  let plain: Server | null = null

  afterEach(async () => {
    await dash?.close()
    dash = null
    await new Promise<void>(r => (plain ? plain.close(() => r()) : r()))
    plain = null
  })

  async function startReal() {
    await mkdir(join(home, '.claude', 'forge'), { recursive: true })
    await writeFile(join(home, '.claude', 'forge', 'config.json'), JSON.stringify({ store: { backend: 'local', path: join(tmp, 'lib') } }))
    await mkdir(join(tmp, 'lib'), { recursive: true })
    dash = await startDashboard({
      home, staticDir: join(tmp, 'static'), runClaude: null, lsRemote: async () => '',
      sync: { status: () => ({ state: 'idle', at: null, error: null }), start: () => Promise.resolve() },
    })
    return dash
  }

  it('is true for a real dashboard URL', async () => {
    const d = await startReal()
    expect(await isHealthy(d.url)).toBe(true)
  })

  it('is false for a wrong token', async () => {
    const d = await startReal()
    expect(await isHealthy(`http://127.0.0.1:${d.port}/?t=wrong`)).toBe(false)
  })

  it('is false for a server that answers 200 hello to everything (stale port)', async () => {
    plain = createServer((_req, res) => { res.writeHead(200); res.end('hello') })
    await new Promise<void>(r => plain!.listen(0, '127.0.0.1', r))
    const port = (plain.address() as AddressInfo).port
    expect(await isHealthy(`http://127.0.0.1:${port}/?t=abc`)).toBe(false)
  })

  it('is false, within its timeout, for a server that accepts the connection but never answers', async () => {
    plain = createServer(() => { /* never answers */ })
    await new Promise<void>(r => plain!.listen(0, '127.0.0.1', r))
    const port = (plain.address() as AddressInfo).port
    const started = Date.now()
    expect(await isHealthy(`http://127.0.0.1:${port}/?t=abc`)).toBe(false)
    const took = Date.now() - started
    expect(took).toBeGreaterThanOrEqual(900) // the default 1 s timeout, not an early give-up
    expect(took).toBeLessThan(3000)
    plain.closeAllConnections()
  })

  // Another local app on the old port may well answer {"ok":true} on /api/health.
  // Only the dashboard that made the token can answer with its proof.
  it.each([
    ['running.ts', isHealthy],
    ['launcher.mjs', launcherIsHealthy],
  ] as const)('%s: is false for a server that answers {"ok":true} without the token\'s proof', async (_name, check) => {
    plain = createServer((_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}') })
    await new Promise<void>(r => plain!.listen(0, '127.0.0.1', r))
    const port = (plain.address() as AddressInfo).port
    expect(await check(`http://127.0.0.1:${port}/?t=abc`)).toBe(false)
  })

  it.each([
    ['running.ts', isHealthy],
    ['launcher.mjs', launcherIsHealthy],
  ] as const)('%s: is true for a real dashboard', async (_name, check) => {
    const d = await startReal()
    expect(await check(d.url)).toBe(true)
  })

  it('the proof is the same in running.ts and launcher.mjs, and differs per token', () => {
    expect(launcherHealthProof('abc')).toBe(healthProof('abc'))
    expect(healthProof('abc')).toMatch(/^[0-9a-f]{64}$/)
    expect(healthProof('abd')).not.toBe(healthProof('abc'))
    expect(healthProof('abc')).not.toContain('abc')
  })

  it('is false in time for a server that keeps sending bytes', async () => {
    plain = createServer((_req, res) => {
      const drip = setInterval(() => res.write(' '), 20)
      res.on('close', () => clearInterval(drip))
    })
    await new Promise<void>(r => plain!.listen(0, '127.0.0.1', r))
    const from = Date.now()
    expect(await isHealthy(`http://127.0.0.1:${(plain.address() as AddressInfo).port}/?t=x`, 300)).toBe(false)
    expect(Date.now() - from).toBeLessThan(3000)
  })

  it('is false for a token that can not be sent as a header', async () => {
    expect(await isHealthy('http://127.0.0.1:1/?t=a%0Ab')).toBe(false)
  })

  it('is false for a closed port', async () => {
    const probe = createServer()
    await new Promise<void>(r => probe.listen(0, '127.0.0.1', r))
    const port = (probe.address() as AddressInfo).port
    await new Promise<void>(r => probe.close(() => r()))
    expect(await isHealthy(`http://127.0.0.1:${port}/?t=abc`)).toBe(false)
  })
})
