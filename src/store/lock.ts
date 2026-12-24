import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { simpleGit } from 'simple-git'
import { acquireLock, releaseLock } from '../file-lock.js'

/** Longer than one holder needs when the remote does not answer: a pull and a push of 2 minutes each. */
const WAIT_MS = 300_000
/** Windows refuses to open a lock file that is just being deleted. Past this it is a real refusal. */
const REFUSED_MS = 5_000

const pause = () => new Promise(r => setTimeout(r, 100 + Math.random() * 150))

/**
 * Runs `work` while no other Forge process works in this library clone. Several
 * Claude sessions and the dashboard share one clone, and git is not safe there
 * for two at once: they collide on index.lock, one sees the files of the other
 * half written, and a repair can move the branch under a commit.
 *
 * Take it once around a whole change (pull, write, commit, push), not around
 * each git command. It does not nest: `work` must not call this again. The lock
 * is in the git folder, so it is never committed. Forge 0.26.2 and older, and
 * git run by hand, do not know it.
 */
export async function withLibraryLock<T>(repoDir: string, work: () => Promise<T>, waitMs = WAIT_MS): Promise<T> {
  let path: string
  try {
    path = join(resolve(repoDir, (await simpleGit(repoDir).revparse(['--git-common-dir'])).trim()), 'forge.lock')
  } catch {
    return work() // not a clone: git says so in its own words
  }
  const from = Date.now()
  let refusedAt: number | null = null
  let told = false
  for (;;) {
    try {
      if (await acquireLock(path)) break
      refusedAt = null
    } catch (e) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
      refusedAt ??= Date.now()
      if (Date.now() - refusedAt > REFUSED_MS) throw e
    }
    const waited = Date.now() - from
    if (waited > waitMs) {
      const pid = await readFile(path, 'utf8').then(t => JSON.parse(t).pid as unknown, () => null)
      throw new Error(
        `another Forge command${typeof pid === 'number' ? ` (process ${pid})` : ''} has used the lesson library for ${Math.round(waited / 1000)} s, so this one did nothing. ` +
        `Try again. If no other Forge command runs, delete ${path}.`)
    }
    if (!told && waited > 3000) {
      told = true
      process.stderr.write('waiting for another Forge command that uses the lesson library…\n')
    }
    await pause()
  }
  try {
    return await work()
  } finally {
    await release(path)
  }
}

/** A lock that stays behind blocks everyone while this process lives, so a refused delete is tried again. */
async function release(path: string): Promise<void> {
  for (let left = 20; ; left--) {
    try { return await releaseLock(path) } catch (e) { if (left === 0) throw e }
    await pause()
  }
}
