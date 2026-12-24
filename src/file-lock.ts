/** A lock file that several Forge processes share. launcher.mjs keeps a copy of acquireLock. */
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** A lock older than this whose pid is gone is stale. */
const STALE_LOCK_MS = 30_000

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Creates `path` exclusively. True if this process now holds the lock; a stale lock is replaced. */
export async function acquireLock(path: string, now: () => number = Date.now): Promise<boolean> {
  await mkdir(dirname(path), { recursive: true })
  const mine = () => writeFile(path, JSON.stringify({ pid: process.pid, at: now() }), { flag: 'wx' })
  try {
    await mine()
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  if (await lockState(path, now) === 'held') return false

  // Only one stealer may replace the lock: the claim file is created with `wx`,
  // so the others give up. The winner checks again, since another stealer may
  // have replaced the lock between our first look and our claim.
  const claim = `${path}.steal`
  try {
    await writeFile(claim, String(process.pid), { flag: 'wx' })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    // A claim left by a crashed stealer must not block the lock for ever.
    const age = await stat(claim).then(s => now() - s.mtimeMs, () => 0)
    if (age > STALE_LOCK_MS) await rm(claim, { force: true })
    return false
  }
  try {
    const state = await lockState(path, now)
    if (state === 'held') return false
    // Not when it is gone: another process can take it just now, and this would delete that lock.
    if (state === 'stale') await rm(path, { force: true })
    await mine()
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw e
  } finally {
    await rm(claim, { force: true })
  }
}

/**
 * A lock is stale, and may be replaced, when it is older than 30 s and (when it
 * names a pid) that pid is gone. A lock whose content cannot be read, such as
 * one caught between creation and write, goes by the file's age alone.
 */
async function lockState(path: string, now: () => number): Promise<'held' | 'stale' | 'gone'> {
  let text: string
  try { text = await readFile(path, 'utf8') } catch { return 'gone' }
  let held: { pid?: unknown; at?: unknown } | null = null
  try { held = JSON.parse(text) } catch { /* handled below */ }
  if (typeof held?.pid === 'number' && typeof held?.at === 'number') {
    return now() - held.at > STALE_LOCK_MS && !isAlive(held.pid) ? 'stale' : 'held'
  }
  const age = await stat(path).then(s => now() - s.mtimeMs, () => null)
  return age === null ? 'gone' : age > STALE_LOCK_MS ? 'stale' : 'held'
}

export async function releaseLock(path: string): Promise<void> {
  await rm(path, { force: true })
}
