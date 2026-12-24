import { AsyncLocalStorage } from 'node:async_hooks'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { simpleGit } from 'simple-git'
import { acquireLock, holderGone, isAlive, noteChild, releaseLock } from '../file-lock.js'

/**
 * A change takes a few seconds. One that waits for a remote that does not answer
 * takes minutes, and then this one would fail too. So stop before the 2 minutes
 * that an agent's shell gives a command, and the reason is still printed.
 */
const WAIT_MS = 100_000
/** Windows refuses to open a lock file that is just being deleted. Past this it is a real refusal. */
const REFUSED_MS = 5_000

/** With `refuse`: longer than a lock counts whose holder was killed. */
const GONE_MS = 35_000

const current = new AsyncLocalStorage<string>()

/** For remoteGit: notes the git that runs now in the lock its caller holds, if any. */
export function noteGit(pid: number | null): void {
  const path = current.getStore()
  if (path) noteChild(path, pid)
}

const pause = () => new Promise(r => setTimeout(r, 100 + Math.random() * 150))

/**
 * Runs `work` while no other Forge process works in this library clone. Several
 * Claude sessions and the dashboard share one clone, and git is not safe there
 * for two at once: they collide on index.lock, one sees the files of the other
 * half written, and a repair can move the branch under a commit.
 *
 * Take it once around a whole change (pull, write, commit, push), not around
 * each git command. It does not nest: `work` must not call this again. The lock
 * is in the git folder, so it is never committed. It names the git that runs, so
 * it still counts when Forge is killed and its git lives on. Forge 0.26.2 and older, and
 * git run by hand, do not know it.
 */
export async function withLibraryLock<T>(repoDir: string, work: () => Promise<T>, waitMs = WAIT_MS): Promise<T> {
  let path: string
  try {
    path = join(resolve(repoDir, (await simpleGit(repoDir).revparse(['--git-common-dir'])).trim()), 'forge.lock')
  } catch {
    return work() // not a clone: git says so in its own words
  }
  return withLock(path, work, waitMs)
}

/**
 * The same for a lock file at `path`: setup takes one beside the folder while
 * there is no clone in it yet. With `refuse`, a lock that is held ends the call
 * at once with that error. A lock left by a process that was stopped is waited
 * for, since it expires in half a minute; `waiting` is the message meanwhile.
 */
export async function withLock<T>(path: string, work: () => Promise<T>, wait: number | { refuse: () => Error; waiting: string } = WAIT_MS): Promise<T> {
  const waitMs = typeof wait === 'number' ? wait : WAIT_MS
  const from = Date.now()
  let refusedAt: number | null = null
  let told = false
  for (;;) {
    try {
      if (await acquireLock(path)) break
      if (typeof wait !== 'number' && (Date.now() - from > GONE_MS || !(await holderGone(path)))) throw wait.refuse()
      refusedAt = null
    } catch (e) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
      refusedAt ??= Date.now()
      if (Date.now() - refusedAt > REFUSED_MS) throw e
    }
    const waited = Date.now() - from
    if (waited > waitMs) {
      const { pid, child } = await readFile(path, 'utf8').then(t => JSON.parse(t) as { pid?: unknown; child?: unknown }).catch(() => ({ pid: null, child: null }))
      if (typeof child === 'number' && typeof pid === 'number' && (pid === child || !isAlive(pid))) {
        throw new Error(
          `a git command of a Forge that has ended still works in the lesson library (process ${child}, or one that it started). This one waited ${Math.round(waited / 1000)} s and did nothing. ` +
          'End that git command, or try again later: Forge stops waiting for it after 15 minutes.')
      }
      throw new Error(
        `the lesson library is in use by another Forge command${typeof pid === 'number' ? ` (now process ${pid})` : ''}. This one waited ${Math.round(waited / 1000)} s and did nothing. ` +
        `Try again. If no other Forge command runs, delete ${path}.`)
    }
    if (!told && waited > 3000) {
      told = true
      process.stderr.write(typeof wait === 'number' ? 'waiting for another Forge command that uses the lesson library…\n' : `${wait.waiting}\n`)
    }
    await pause()
  }
  try {
    return await current.run(path, work)
  } finally {
    // The change is made or refused by now: a lock that stays must not hide which.
    await release(path).catch(e => { process.stderr.write(`could not delete ${path}: ${(e as Error).message}\n`) })
  }
}

/** A lock that stays behind blocks everyone while this process lives, so a refused delete is tried again. */
async function release(path: string): Promise<void> {
  for (let left = 20; ; left--) {
    try { return await releaseLock(path) } catch (e) { if (left === 0) throw e }
    await pause()
  }
}
