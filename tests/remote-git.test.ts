import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createServer, type Server, type Socket } from 'node:net'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { simpleGit } from 'simple-git'
import { backgroundGit, GitTimeout, remoteGit, type RemoteGit } from '../src/remote-git.js'
import { GitStore } from '../src/store/git.js'
import { createSync } from '../src/dashboard/data.js'
import { pushIfAhead } from '../src/library.js'
import { initStore } from '../src/setup.js'
import { serializeLesson, type Lesson } from '../src/lesson.js'

const lesson: Lesson = {
  id: 'kept', scope: 'portable', status: 'observed', tags: ['stack:any', 'skill:gitflow'],
  evidence: [{ project: 'p', ref: 'PR #1', date: '2026-12-24' }], retired_reason: null, body: 'Keep the lesson.',
}

let root: string, work: string, remote: string, silent: string
let server: Server
const sockets = new Set<Socket>()
let connections = 0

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
  connections = 0
  server = createServer(s => { connections++; sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => {}); s.resume() })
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
async function helpersGone() {
  expect(connections).toBeGreaterThan(0)
  await expect.poll(() => sockets.size, { timeout: 3000 }).toBe(0)
}
/** The real runner, but the first push times out. */
function failFirstPush() {
  let failed = false
  const run: RemoteGit = async (cwd, args, ms) => {
    if (args[0] === 'push' && !failed) { failed = true; throw new GitTimeout('git push did not finish.') }
    return remoteGit(cwd, args, ms)
  }
  return run
}
const onRemote = async () => (await simpleGit(remote).raw(['ls-tree', '-r', '--name-only', 'main'])).trim().split('\n')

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
    const p = remoteGit(work, ['pull'], 3000)
    await expect(p).rejects.toThrow(GitTimeout)
    await expect(p).rejects.toThrow(/git pull did not finish in 3 s and was stopped/)
    await helpersGone()
  }, 20_000)
})

describe('remoteGit, the edges', () => {
  it('names a folder that is missing', async () => {
    await expect(remoteGit(join(root, 'gone'), ['pull'])).rejects.toThrow(/the folder .*gone does not exist/)
  })

  it('does not wait for a helper that keeps the output open after git is done', async () => {
    const from = Date.now()
    expect(await remoteGit(work, ['-c', 'alias.leave=!sleep 15 & echo done', 'leave'], 14_000)).toMatch(/done/)
    expect(Date.now() - from).toBeLessThan(12_000)
  }, 20_000)

  it.runIf(process.platform === 'linux')('ends a helper that ignores the first signal', async () => {
    const pid = join(root, 'pid')
    await writeFile(join(root, 'stay.sh'), `trap '' TERM\necho $$ > '${pid}'\nwhile :; do sleep 1; done\n`)
    // the helper ignores SIGTERM; git itself does not
    await expect(backgroundGit(work, ['-c', `alias.stay=!sh '${join(root, 'stay.sh')}' & wait`, 'stay'], 1000)).rejects.toThrow(GitTimeout)
    const alive = async () => { try { return (await readFile(`/proc/${(await readFile(pid, 'utf8')).trim()}/stat`, 'utf8')).split(' ')[2] !== 'Z' } catch { return false } }
    expect(existsSync(pid)).toBe(true)
    await expect.poll(alive, { timeout: 3000 }).toBe(false)
  }, 20_000)
})

describe.runIf(process.platform === 'linux')('Ctrl+C while a git command hangs', () => {
  it.each([['with no other listener', '', null], ['with a listener of its own, which decides the end', "let n = 0; process.on('SIGINT', () => { n++; setTimeout(() => process.exit(6 + n), 200) });", 7]])('ends git too, %s', async (_n, listener, code) => {
    await goSilent()
    const file = join(root, 'run.mts')
    await writeFile(file, `import { backgroundGit } from '${pathToFileURL(join(process.cwd(), 'src', 'remote-git.ts')).href}'
backgroundGit('${work}', ['pull'], 60000).catch(() => {})
${listener}`)
    const child = spawn(process.execPath, ['--import', pathToFileURL(join(process.cwd(), 'node_modules', 'tsx', 'dist', 'esm', 'index.mjs')).href, file], { stdio: 'inherit' })
    const ended = new Promise(r => child.on('exit', (c, s) => r(c ?? s)))
    await expect.poll(() => connections, { timeout: 10_000 }).toBeGreaterThan(0)
    child.kill('SIGINT')
    expect(await ended).toBe(code ?? 'SIGINT')
    await helpersGone()
  }, 20_000)
})

describe('a push that failed is made good by the retry', () => {
  it('the same lesson write again pushes the commit it left', async () => {
    const run = failFirstPush()
    const store = new GitStore(work, 'lessons', remote, run)
    await expect(store.write(lesson)).rejects.toThrow(/not pushed/)
    await store.write(lesson)
    expect(await onRemote()).toContain('lessons/kept.md')
    expect((await simpleGit(work).status()).ahead).toBe(0)
  }, 20_000)

  it('Sync now pushes when the local branch has another name than the remote\'s', async () => {
    await simpleGit(work).raw(['branch', '-m', 'main', 'master'])
    await simpleGit(work).commit('ahead', [], { '--allow-empty': null })
    expect(await pushIfAhead(work)).toBe(true)
    expect((await simpleGit(work).status()).ahead).toBe(0)
  }, 20_000)

  it.each([['a new, empty remote', true], ['a library with commits', false]])('store init again, on %s, pushes before it writes the config', async (_name, fresh) => {
    if (fresh) {
      await rm(remote, { recursive: true, force: true })
      await simpleGit().init(['--bare', '--initial-branch=main', remote])
    }
    const home = join(root, 'home'), path = join(root, 'clone'), from = join(root, 'old')
    const config = join(home, '.claude', 'forge', 'config.json')
    await mkdir(from)
    await writeFile(join(from, 'kept.md'), serializeLesson(lesson))
    const runGit = failFirstPush()
    const init = () => initStore({ home, repo: remote, path, importFrom: from, log: () => {}, runGit })
    await expect(init()).rejects.toThrow(/committed in .*not pushed.*Run this again/s)
    expect(existsSync(config)).toBe(false)
    await init()
    expect(await onRemote()).toContain('lessons/kept.md')
    expect(existsSync(config)).toBe(true)
  }, 20_000)
})

describe('two machines, and a push that failed', () => {
  const other = { ...lesson, id: 'other' }, third = { ...lesson, id: 'third' }
  /** What another machine does: its own clone, one lesson pushed. */
  async function otherMachine(l: Lesson) {
    const dir = join(root, 'machine2')
    await simpleGit().clone(remote, dir)
    await new GitStore(dir, 'lessons', remote).write(l)
  }
  // git's own default is unset; Git for Windows sets pull.rebase to false in its system config
  const gitconfig = (extra: string) => writeFile(join(root, '.gitconfig'), `[user]\n\tname = test\n\temail = test@test\n${extra}`)

  it.each([['unset', ''], ['pull.rebase true', '[pull]\n\trebase = true\n'], ['pull.ff only', '[pull]\n\tff = only\n']])('no lesson is lost when the next write has to join both sides (%s)', async (_n, extra) => {
    await gitconfig(extra)
    const store = new GitStore(work, 'lessons', remote, failFirstPush())
    await expect(store.write(lesson)).rejects.toThrow(/not pushed/)
    await otherMachine(other)
    await store.write(third)
    expect(await onRemote()).toEqual(expect.arrayContaining(['lessons/kept.md', 'lessons/other.md', 'lessons/third.md']))
  }, 20_000)

  it('a pull that conflicts fails, keeps the unpushed lesson, and leaves no half merge', async () => {
    const store = new GitStore(work, 'lessons', remote, failFirstPush())
    await expect(store.write(lesson)).rejects.toThrow(/not pushed/)
    await otherMachine({ ...lesson, body: 'Another text for the same id.' })
    await expect(store.list()).rejects.toThrow(/could not pull.*CONFLICT.*kept\.md/s)
    expect(existsSync(join(work, '.git', 'MERGE_HEAD'))).toBe(false)
    expect(await readFile(join(work, 'lessons', 'kept.md'), 'utf8')).toContain('Keep the lesson.')
    expect((await simpleGit(work).status()).ahead).toBe(1)
  }, 20_000)

  it('the repair does not reset a branch with a commit that only this clone has', async () => {
    const store = new GitStore(work, 'lessons', remote, failFirstPush())
    await expect(store.write(lesson)).rejects.toThrow(/not pushed/)
    await simpleGit(work).raw(['branch', '--unset-upstream']) // the pull now fails for want of an upstream
    await expect(store.list()).rejects.toThrow(/could not pull/)
    expect(existsSync(join(work, 'lessons', 'kept.md'))).toBe(true)
  }, 20_000)

  it.each([['a detached HEAD', ['checkout', '-q', '--detach', 'origin/main']], ['another branch', ['checkout', '-q', '-b', 'side', '--no-track', 'origin/main']]])('the repair keeps an unpushed lesson that is on a branch not checked out: %s', async (_n, args) => {
    const store = new GitStore(work, 'lessons', remote, failFirstPush())
    await expect(store.write(lesson)).rejects.toThrow(/not pushed/)
    const kept = (await simpleGit(work).raw(['rev-parse', 'main'])).trim()
    await simpleGit(work).raw(args)
    await expect(store.write(third)).rejects.toThrow(/could not pull/)
    expect((await simpleGit(work).raw(['rev-parse', 'main'])).trim()).toBe(kept)
  }, 20_000)

  it('a write fails when the branch tracks a local branch, not the remote', async () => {
    await gitconfig('[push]\n\tdefault = current\n')
    await simpleGit(work).raw(['checkout', '-q', '-b', 'look', '--track', 'main'])
    await expect(new GitStore(work, 'lessons', remote).write(third)).rejects.toThrow(/not pushed.*tracks main/s)
  }, 20_000)

  it('store init does not say to delete a clone that holds an unpushed lesson', async () => {
    await expect(new GitStore(work, 'lessons', remote, failFirstPush()).write(lesson)).rejects.toThrow(/not pushed/)
    await simpleGit(work).raw(['checkout', '-q', '--orphan', 'blank'])
    await expect(initStore({ home: join(root, 'home'), repo: remote, path: work, log: () => {} })).rejects.toThrow(/do not delete it/)
  }, 20_000)

  it('Sync now fails when the remote refuses the push, and makes no new branch there', async () => {
    await gitconfig('[push]\n\tdefault = current\n')
    await simpleGit(work).raw(['branch', '-m', 'main', 'master'])
    await simpleGit(work).commit('ahead', [], { '--allow-empty': null })
    await otherMachine(other)
    await expect(pushIfAhead(work)).rejects.toThrow(/rejected|fetch first/)
    expect((await simpleGit(remote).branchLocal()).all).toEqual(['main'])
  }, 20_000)

  it('store init refuses a clone that was stopped before it wrote its files', async () => {
    await otherMachine(other)
    const path = join(root, 'half')
    await simpleGit().clone(remote, path, ['--no-checkout'])
    const init = () => initStore({ home: join(root, 'home'), repo: remote, path, log: () => {} })
    await expect(init()).rejects.toThrow(/lacks 1 file.*other\.md.*git restore/s)
    expect(await onRemote()).toContain('lessons/other.md')
    // the advice works, and leaves an edit alone
    await writeFile(join(path, 'note.md'), 'mine')
    await writeFile(join(root, 'missing'), await simpleGit(path).raw(['diff', '--name-only', '--diff-filter=D', 'HEAD']))
    await simpleGit(path).raw(['restore', '--staged', '--worktree', `--pathspec-from-file=${join(root, 'missing')}`])
    expect(await readFile(join(path, 'note.md'), 'utf8')).toBe('mine')
    await init()
    expect(await onRemote()).toContain('lessons/other.md')
  }, 20_000)

  it('store init takes in a library that came after an empty clone was made', async () => {
    const path = join(root, 'early'), bare = join(root, 'late.git')
    await simpleGit().init(['--bare', '--initial-branch=main', bare])
    await simpleGit().clone(bare, path)
    await simpleGit(work).push(bare, 'main')
    await initStore({ home: join(root, 'home'), repo: bare, path, log: () => {} })
    const log = await simpleGit(bare).raw(['log', '--format=%s', 'main'])
    expect(log.trim().split('\n')).toEqual(['lessons: initialise the library', 'init'])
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

  it('a clone that does not end leaves files alone that are not git\'s', async () => {
    const path = join(root, 'clone')
    const run: RemoteGit = async (cwd, args) => {
      if (args[0] !== 'clone') return remoteGit(cwd, args)
      await mkdir(join(path, '.git'), { recursive: true })
      await writeFile(join(path, 'mine.txt'), 'put here during the clone')
      throw new GitTimeout('git clone did not finish')
    }
    const init = () => initStore({ home: join(root, 'home'), repo: remote, path, log: () => {}, runGit: run })
    await expect(init()).rejects.toThrow(GitTimeout)
    expect(existsSync(join(path, 'mine.txt'))).toBe(true)
    await expect(init()).rejects.toThrow(/not empty/) // not taken for a clone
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
    expect(existsSync(join(path, '.git'))).toBe(false)
    expect(existsSync(join(home, '.claude', 'forge', 'config.json'))).toBe(false)
    stop = false
    expect(await init()).toMatchObject({ backend: 'git', path })
  }, 20_000)
})
