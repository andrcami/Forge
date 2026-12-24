import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createServer, type Server, type Socket } from 'node:net'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { simpleGit } from 'simple-git'
import { GitTimeout, remoteGit, type RemoteGit } from '../src/remote-git.js'
import { GitStore } from '../src/store/git.js'
import { createSync } from '../src/dashboard/data.js'
import { pushIfAhead } from '../src/library.js'
import { initStore } from '../src/setup.js'
import type { Lesson } from '../src/lesson.js'

const lesson: Lesson = {
  id: 'kept', scope: 'portable', status: 'observed', tags: ['stack:any', 'skill:gitflow'],
  evidence: [{ project: 'p', ref: 'PR #1', date: '2026-12-24' }], retired_reason: null, body: 'Keep the lesson.',
}

let root: string, work: string, remote: string, silent: string
let server: Server
const sockets = new Set<Socket>()

/** The real runner with a short limit, and a record of the commands. */
function quick(limits: Partial<Record<string, number>> = {}) {
  const calls: string[] = []
  const run: RemoteGit = (cwd, args) => { calls.push(args[0]!); return remoteGit(cwd, args, limits[args[0]!] ?? 700) }
  return { calls, run }
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'forge-remote-git-'))
  // an identity for the clones that Forge makes itself; CI has none
  // (under HOME: git does not get the GIT_* variables)
  await writeFile(join(root, '.gitconfig'), '[user]\n\tname = test\n\temail = test@test\n')
  vi.stubEnv('HOME', root)
  remote = join(root, 'remote.git')
  work = join(root, 'work')
  // accepts, then never answers: what a dead proxy looks like to git
  server = createServer(s => { sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => {}); s.resume() })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  silent = `http://127.0.0.1:${(server.address() as { port: number }).port}/x.git`
  await simpleGit().init(['--bare', '--initial-branch=main', remote])
  await simpleGit().clone(remote, work)
  const g = simpleGit(work)
  await g.commit('init', [], { '--allow-empty': null })
  await g.push('origin', 'HEAD:refs/heads/main')
  await g.raw(['branch', '--set-upstream-to=origin/main'])
})
afterEach(async () => {
  vi.unstubAllEnvs()
  for (const s of sockets) s.destroy()
  await new Promise(r => server.close(r))
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

const goSilent = () => simpleGit(work).raw(['remote', 'set-url', 'origin', silent])
/** git's network helper holds the connection, so no connection means the whole tree is gone. */
const helpersGone = () => expect.poll(() => sockets.size, { timeout: 3000 }).toBe(0)

describe('remoteGit', () => {
  it('gives stdout, and git\'s own message on a failure', async () => {
    expect(await remoteGit(work, ['ls-remote', 'origin'])).toMatch(/refs\/heads\/main/)
    await expect(remoteGit(work, ['pull', join(root, 'missing')])).rejects.toThrow(/does not appear to be a git repository/)
  })

  it('works in its folder when GIT_DIR names another repo, as in a git hook', async () => {
    vi.stubEnv('GIT_DIR', join(root, 'elsewhere'))
    expect((await remoteGit(work, ['rev-parse', '--show-toplevel'])).trim()).toMatch(/work$/)
  })

  it('stops a pull that never ends, with the helpers it started', async () => {
    await goSilent()
    const p = remoteGit(work, ['pull'], 1500)
    await expect(p).rejects.toThrow(GitTimeout)
    await expect(p).rejects.toThrow(/git pull did not finish in 2 s/)
    await helpersGone()
  }, 20_000)
})

describe('the library, when the remote never answers', () => {
  it('a background sync ends as failed', async () => {
    await goSilent()
    const { run } = quick()
    const sync = createSync({ backend: 'git', path: work, remote: silent }, undefined, run)
    await sync.start()
    expect(sync.status()).toMatchObject({ state: 'failed', error: expect.stringMatching(/did not finish/) })
  }, 20_000)

  it('Sync now\'s push ends', async () => {
    await simpleGit(work).commit('ahead', [], { '--allow-empty': null })
    await goSilent()
    await expect(pushIfAhead(work, quick().run)).rejects.toThrow(GitTimeout)
  }, 20_000)

  it('a read fails after one limit: no fetch to repair the clone', async () => {
    await goSilent()
    const { calls, run } = quick()
    await expect(new GitStore(work, 'lessons', silent, run).list()).rejects.toThrow(/could not pull the lesson library.*did not finish/)
    expect(calls).toEqual(['pull'])
  }, 20_000)

  it('a write keeps its commit when the push does not end, and says where it is', async () => {
    const calls: string[] = []
    const run: RemoteGit = async (cwd, args) => {
      calls.push(args[0]!)
      if (args[0] === 'push') throw new GitTimeout('git push did not finish')
      return remoteGit(cwd, args)
    }
    await expect(new GitStore(work, 'lessons', remote, run).write(lesson)).rejects.toThrow(/committed in .*not pushed.*did not finish/s)
    expect(calls).toEqual(['pull', 'push'])
    expect((await simpleGit(work).status()).ahead).toBe(1)
    expect(existsSync(join(work, 'lessons', 'kept.md'))).toBe(true)
    expect(await pushIfAhead(work)).toBe(true) // what Sync now does later
  }, 20_000)

  it('a clone that does not end leaves no half clone, so a retry works', async () => {
    const path = join(root, 'clone')
    const home = join(root, 'home')
    let stop = true
    const run: RemoteGit = async (cwd, args) => {
      if (args[0] !== 'clone' || !stop) return remoteGit(cwd, args)
      await mkdir(join(path, '.git'), { recursive: true })
      throw new GitTimeout('git clone did not finish')
    }
    const init = () => initStore({ home, repo: remote, path, log: () => {}, runGit: run })
    await expect(init()).rejects.toThrow(GitTimeout)
    expect(existsSync(path)).toBe(false)
    expect(existsSync(join(home, '.claude', 'forge', 'config.json'))).toBe(false)
    stop = false
    expect(await init()).toMatchObject({ backend: 'git', path })
  }, 20_000)
})
