/** A lock file that several Forge processes share. launcher.mjs keeps a copy of acquireLock. */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { systemRoot } from './dashboard/system-root.js'

/** A lock older than this whose pid is gone is stale. */
const STALE_LOCK_MS = 30_000
/**
 * How long a lock counts whose holder cannot be judged by its pid (another
 * machine, a container, WSL), or whose holder died and left a program running.
 * Longer than any one change takes.
 */
const UNSURE_LOCK_MS = 15 * 60_000

/**
 * Where a pid means something. WSL has the name of its Windows host, so the
 * platform is in it too; two containers or WSL systems can share both, so on
 * Linux the pid namespace is as well.
 */
const HERE = `${hostname()}/${process.platform}${pidNamespace()}`

function pidNamespace(): string {
  if (process.platform !== 'linux') return ''
  try { return `/${readlinkSync('/proc/self/ns/pid')}` } catch { return '' }
}

interface Held { pid: number; at: number; id?: string; host?: string; child?: number }

/** The id of each lock that this process holds, by path. */
const mineByPath = new Map<string, string>()

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Whether a program lives on after the Forge that started it. When Forge is
 * killed, Windows ends that program too, but not the ones it started itself:
 * `git` can be a wrapper, and the real `git pull` is then its child. Such a
 * child still names the dead one as its parent. When Windows does not answer: yes.
 */
async function livesOn(pid: number): Promise<boolean> {
  if (isAlive(pid)) return true
  if (process.platform !== 'win32' || !Number.isSafeInteger(pid)) return false
  // A waiter asks several times a second, and each answer starts a PowerShell.
  if (asked?.pid !== pid || Date.now() - asked.at > 3000) asked = { pid, at: Date.now(), answer: hasChildren(pid) }
  return asked.answer
}
let asked: { pid: number; at: number; answer: Promise<boolean> } | null = null

function hasChildren(pid: number): Promise<boolean> {
  const ps = join(systemRoot(), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const query = `@(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}' -ErrorAction Stop).Count`
  return new Promise(resolve => {
    execFile(ps, ['-NoProfile', '-NonInteractive', '-Command', query], { windowsHide: true, timeout: 15_000 },
      (e, out) => resolve(!!e || out.trim() !== '0'))
  })
}

/**
 * Whether nobody works under this lock any more: it is gone, or the process
 * that took it on this machine has ended. acquireLock can still refuse such a
 * lock for a while (STALE_LOCK_MS), or while a program that process started runs.
 */
export async function holderGone(path: string): Promise<boolean> {
  let text: string
  try { text = await readFile(path, 'utf8') } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' }
  try {
    const held = JSON.parse(text) as Partial<Held>
    return typeof held.pid === 'number' && (held.host === undefined || held.host === HERE) && !isAlive(held.pid)
  } catch { return false }
}

/** Creates `path` exclusively. True if this process now holds the lock; a stale lock is replaced. */
export async function acquireLock(path: string, now: () => number = Date.now): Promise<boolean> {
  await mkdir(dirname(path), { recursive: true })
  const mine = async () => {
    const id = randomUUID()
    await writeFile(path, JSON.stringify({ pid: process.pid, at: now(), id, host: HERE } satisfies Held), { flag: 'wx' })
    mineByPath.set(path, id)
  }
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
  const claimId = randomUUID()
  const claimed = () => readFile(claim, 'utf8').then(t => t === claimId, () => false)
  try {
    await writeFile(claim, claimId, { flag: 'wx' })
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
    // Nor when this process slept so long that another one took the claim over.
    if (!(await claimed())) return false
    if (state === 'stale') await rm(path, { force: true })
    await mine()
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw e
  } finally {
    // A claim that stays expires; an error here would hide that this process now holds the lock.
    if (await claimed()) await rm(claim, { force: true }).catch(() => {})
  }
}

/**
 * A lock is stale, and may be replaced, when it is older than 30 s and (when it
 * names a pid) that pid is gone, and so is the program it had started. A lock whose content cannot be read, such as
 * one caught between creation and write, goes by the file's age alone.
 */
async function lockState(path: string, now: () => number): Promise<'held' | 'stale' | 'gone'> {
  let text: string
  try { text = await readFile(path, 'utf8') } catch { return 'gone' }
  let held: Partial<Held> | null = null
  try { held = JSON.parse(text) } catch { /* handled below */ }
  if (typeof held?.pid === 'number' && typeof held?.at === 'number') {
    const age = now() - held.at
    if (held.host !== undefined && held.host !== HERE) return age > UNSURE_LOCK_MS ? 'stale' : 'held'
    // A lock handed to a git that could not be stopped names it twice, and counts only while it runs.
    if (held.pid !== held.child && (age <= STALE_LOCK_MS || isAlive(held.pid))) return 'held'
    return typeof held.child === 'number' && age <= UNSURE_LOCK_MS && await livesOn(held.child) ? 'held' : 'stale'
  }
  const age = await stat(path).then(s => now() - s.mtimeMs, () => null)
  return age === null ? 'gone' : age > STALE_LOCK_MS ? 'stale' : 'held'
}

/**
 * Notes in a lock of this process which program works under it (null: none any
 * more). If this process dies alone, that program can live on, and the lock
 * then still counts. Sync, so the note is there before the program does much.
 */
export function noteChild(path: string, child: number | null): void {
  try {
    const held = JSON.parse(readFileSync(path, 'utf8')) as Held
    if (held.id === undefined || held.id !== mineByPath.get(path)) return
    if (child === null) delete held.child
    else held.child = child
    writeFileSync(path, JSON.stringify(held))
  } catch { /* the note is an extra; the lock holds without it */ }
}

/**
 * Gives up a lock of this process. One that another process has taken over since
 * is left alone. When a program noted in it could not be stopped and still
 * runs, the lock is handed to that program instead.
 */
export async function releaseLock(path: string): Promise<void> {
  const id = mineByPath.get(path)
  if (id === undefined) return
  const text = await readFile(path, 'utf8').catch(e => { if (e.code === 'ENOENT') return null; throw e })
  let held: Partial<Held> | null = null
  try { held = JSON.parse(text ?? 'null') } catch { /* not what we wrote */ }
  if (held?.id === id) {
    if (typeof held.child === 'number' && await livesOn(held.child)) await writeFile(path, JSON.stringify({ ...held, pid: held.child }))
    else await rm(path, { force: true })
  }
  mineByPath.delete(path)
}
