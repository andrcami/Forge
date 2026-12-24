import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { simpleGit } from 'simple-git'
import { releaseLock } from '../src/file-lock.js'
import { serializeLesson, type Lesson } from '../src/lesson.js'
import { pushIfAhead } from '../src/library.js'
import { createSync } from '../src/dashboard/data.js'
import { initStore } from '../src/setup.js'
import { GitStore } from '../src/store/git.js'
import { withLibraryLock } from '../src/store/lock.js'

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

/** `forge` in a process of its own, as another Claude session runs it. */
function forge(...args: string[]): Promise<{ code: number | null; out: string }> {
  const tsx = pathToFileURL(join(process.cwd(), 'node_modules', 'tsx', 'dist', 'esm', 'index.mjs')).href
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
    let done = false
    const p = act().then(() => { done = true })
    await new Promise(r => setTimeout(r, 1500))
    expect(done).toBe(false)
    await releaseLock(lock())
    await p
    expect(existsSync(lock())).toBe(false)
  }, 30_000)
})
