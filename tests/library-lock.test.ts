import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { simpleGit } from 'simple-git'
import { serializeLesson, type Lesson } from '../src/lesson.js'
import { pushIfAhead } from '../src/library.js'
import { createSync } from '../src/dashboard/data.js'
import { initStore } from '../src/setup.js'
import { GitStore } from '../src/store/git.js'
import { withLibraryLock } from '../src/store/lock.js'

// Counts how often the lock was refused, so a test can see that something waits for it.
const seen = vi.hoisted(() => ({ refused: 0, keepLock: false }))
vi.mock('../src/file-lock.js', async original => {
  const real = await original<typeof import('../src/file-lock.js')>()
  return { ...real, releaseLock: async (path: string) => {
    if (seen.keepLock) throw new Error('refused')
    return real.releaseLock(path)
  }, acquireLock: async (...args: Parameters<typeof real.acquireLock>) => {
    const got = await real.acquireLock(...args)
    if (!got) seen.refused++
    return got
  } }
})
const { acquireLock, isAlive, releaseLock } = await import('../src/file-lock.js')

const lesson = (id: string): Lesson => ({
  id, scope: 'portable', status: 'observed', tags: ['stack:any', 'skill:gitflow'],
  evidence: [{ project: 'p', ref: 'PR #1', date: '2026-12-24' }], retired_reason: null, body: `Keep the lesson ${id}.`,
})

let root: string, remote: string, work: string, home: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'forge-lock-'))
  remote = join(root, 'remote.git'); work = join(root, 'work'); home = join(root, 'home')
  await mkdir(join(home, '.claude', 'forge'), { recursive: true })
  await writeFile(join(home, '.gitconfig'), '[user]\n\tname = test\n\temail = test@test\n')
  await writeFile(join(home, '.claude', 'forge', 'config.json'), JSON.stringify({ store: { backend: 'git', path: work, remote, subdir: 'lessons' } }))
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  await simpleGit().init(['--bare', '--initial-branch=main', remote])
  await simpleGit().clone(remote, work)
  const g = simpleGit(work)
  await g.commit('init', [], { '--allow-empty': null })
  await g.push('origin', 'HEAD:refs/heads/main')
  await g.raw(['branch', '--set-upstream-to=origin/main'])
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

const onRemote = async () => (await simpleGit(remote).raw(['ls-tree', '-r', '--name-only', 'main'])).trim().split('\n')

const tsx = pathToFileURL(join(process.cwd(), 'node_modules', 'tsx', 'dist', 'esm', 'index.mjs')).href

/** `forge` in a process of its own, as another Claude session runs it. */
function forge(...args: string[]): Promise<{ code: number | null; out: string }> {
  const child = spawn(process.execPath, ['--import', tsx, join(process.cwd(), 'src', 'cli.ts'), ...args], { cwd: root, windowsHide: true, env: { ...process.env, HOME: home, USERPROFILE: home } })
  let out = ''
  child.stdout.on('data', d => { out += d })
  child.stderr.on('data', d => { out += d })
  return new Promise(r => child.on('close', code => r({ code, out })))
}

describe('several sessions on one library clone', () => {
  it('all their writes land, and each command says so', async () => {
    const ids = ['one', 'two', 'three', 'four', 'five']
    for (const id of ids) await writeFile(join(root, `${id}.md`), serializeLesson(lesson(id)))
    const results = await Promise.all(ids.map(id => forge('lessons', 'write', join(root, `${id}.md`))))
    for (const [i, r] of results.entries()) expect(r, r.out).toMatchObject({ code: 0, out: expect.stringContaining(`added ${ids[i]} as observed — committed and pushed`) })
    expect(await onRemote()).toEqual(expect.arrayContaining(ids.map(id => `lessons/${id}.md`)))
    expect((await simpleGit(work).status()).isClean()).toBe(true)
  }, 60_000)
})

describe('withLibraryLock', () => {
  const lock = () => join(work, '.git', 'forge.lock')

  it('runs one at a time, and never two', async () => {
    let inside = 0, most = 0, runs = 0
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let i = 0; i < 3; i++) {
        await withLibraryLock(work, async () => {
          most = Math.max(most, ++inside)
          await new Promise(r => setTimeout(r, 5))
          inside--; runs++
        })
      }
    }))
    expect({ most, runs }).toEqual({ most: 1, runs: 18 })
    expect(existsSync(lock())).toBe(false)
  }, 30_000)

  it('lets go when the work fails, and passes the error on', async () => {
    await expect(withLibraryLock(work, async () => { throw new Error('no luck') })).rejects.toThrow('no luck')
    expect(existsSync(lock())).toBe(false)
  })

  it('gives up after the limit, names the holder and the file, and does nothing', async () => {
    await writeFile(lock(), JSON.stringify({ pid: process.pid, at: Date.now() }))
    let ran = false
    await expect(withLibraryLock(work, async () => { ran = true }, 300)).rejects.toThrow(new RegExp(`process ${process.pid}.*did nothing.*forge\\.lock`, 's'))
    expect(ran).toBe(false)
    expect(existsSync(lock())).toBe(true) // not ours to delete
  })

  it('takes over the lock of a process that is gone', async () => {
    await writeFile(lock(), JSON.stringify({ pid: 2 ** 22 + 12345, at: Date.now() - 60_000 }))
    expect(await withLibraryLock(work, async () => 'done', 3000)).toBe('done')
  })

  it.each<[string, () => Promise<unknown>]>([
    ['a read', () => new GitStore(work, 'lessons', remote).list()],
    ['a write', () => new GitStore(work, 'lessons', remote).write(lesson('one'))],
    ['a write in a clone with no remote', () => new GitStore(work, 'lessons').write(lesson('one'))],
    ['the dashboard sync', () => createSync({ backend: 'git', path: work, remote }).start()],
    ['the push of Sync now', () => pushIfAhead(work)],
    ['store init on a clone', () => initStore({ home, repo: remote, path: work, log: () => {}, force: true })],
  ])('%s waits for the lock', async (_name, act) => {
    await writeFile(lock(), JSON.stringify({ pid: process.pid, at: Date.now() }))
    seen.refused = 0
    let done = false
    const p = act().then(() => { done = true })
    await expect.poll(() => seen.refused, { timeout: 15_000 }).toBeGreaterThan(1)
    expect(done).toBe(false)
    await rm(lock())
    await p
    expect(existsSync(lock())).toBe(false)
  }, 30_000)

  it('a lock that cannot be deleted does not hide the result', async () => {
    const said = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    seen.keepLock = true
    try {
      expect(await withLibraryLock(work, async () => 'made')).toBe('made')
      expect(said.mock.calls.join('')).toContain('could not delete')
    } finally {
      seen.keepLock = false
      said.mockRestore()
      await releaseLock(lock())
    }
  }, 30_000)

  it('a second store init waits while the first one clones', async () => {
    const path = join(root, 'new')
    await writeFile(`${path}.forge-lock`, JSON.stringify({ pid: process.pid, at: Date.now() }))
    seen.refused = 0
    const p = initStore({ home, repo: remote, path: path + '/', log: () => {}, force: true })
    await expect.poll(() => seen.refused, { timeout: 15_000 }).toBeGreaterThan(1)
    expect(existsSync(path)).toBe(false)
    await rm(`${path}.forge-lock`)
    await p
    expect(existsSync(join(path, '.git'))).toBe(true)
    expect(existsSync(`${path}.forge-lock`)).toBe(false)
  }, 30_000)

  it('still counts when Forge is killed and its git lives on', async () => {
    const sockets = new Set<Socket>()
    const server = createServer(c => { sockets.add(c); c.on('error', () => {}); c.resume() })
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    try {
      await simpleGit(work).raw(['remote', 'set-url', 'origin', `http://127.0.0.1:${(server.address() as { port: number }).port}/x.git`])
      const child = spawn(process.execPath, ['--import', tsx, join(process.cwd(), 'src', 'cli.ts'), 'lessons', 'list'], { cwd: root, windowsHide: true, stdio: 'ignore', env: { ...process.env, HOME: home, USERPROFILE: home } })
      const ended = new Promise(r => child.on('exit', r))
      await expect.poll(() => sockets.size, { timeout: 20_000 }).toBeGreaterThan(0)
      const left = await readFile(lock(), 'utf8')
      child.kill('SIGKILL')
      await ended
      expect(isAlive(JSON.parse(left).pid)).toBe(false)
      const later = (ms: number) => () => Date.now() + ms
      expect(await acquireLock(lock(), later(60_000))).toBe(false)
      expect(await acquireLock(lock(), later(16 * 60_000))).toBe(true) // but not for ever
      await releaseLock(lock())
      // git ends when its connection does, and then the same lock is free at once
      await writeFile(lock(), left)
      for (const c of sockets) c.destroy()
      await expect.poll(() => acquireLock(lock(), later(60_000)), { timeout: 40_000 }).toBe(true)
      await releaseLock(lock())
    } finally {
      for (const c of sockets) c.destroy()
      await new Promise(r => server.close(r))
    }
  }, 90_000)

  it('names the git that still runs, and does not say to delete its lock', async () => {
    await writeFile(lock(), JSON.stringify({ pid: process.pid, child: process.pid, at: Date.now() }))
    const err: Error = await withLibraryLock(work, async () => 'made', 300).then(() => { throw new Error('got the lock') }, e => e)
    expect(err.message).toContain(`process ${process.pid}`)
    expect(err.message).not.toContain('delete')
    await rm(lock())
  })

  it('a merge that its check refuses changes nothing in the clone', async () => {
    const store = new GitStore(work, 'lessons', remote)
    await store.write(lesson('one'))
    const head = await simpleGit(work).revparse(['HEAD'])
    await expect(store.merge(lesson('two'), ['one'], async () => { throw new Error('stale') })).rejects.toThrow('stale')
    expect(await simpleGit(work).revparse(['HEAD'])).toBe(head)
    expect((await store.read('one'))?.id).toBe('one')
  }, 30_000)
})
