/**
 * What `forge dashboard` leaves on disk so a second start, or the desktop
 * launcher, can find the server that is already up: the running file
 * (`~/.claude/forge/dashboard.json`), a start lock, and a health probe.
 * Everything lives under the `home` passed in.
 */
import { createHash } from 'node:crypto'
import { request } from 'node:http'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export interface RunningInfo { url: string; pid: number; startedAt: string }

/** A lock older than this whose pid is gone is stale. */
const STALE_LOCK_MS = 30_000

export const runningPath = (home: string) => join(home, '.claude', 'forge', 'dashboard.json')

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export async function readRunning(home: string): Promise<RunningInfo | null> {
  let value: unknown
  try {
    value = JSON.parse(await readFile(runningPath(home), 'utf8'))
  } catch {
    return null
  }
  if (!value || typeof value !== 'object') return null
  const { url, pid, startedAt } = value as Record<string, unknown>
  if (typeof url !== 'string' || typeof pid !== 'number' || typeof startedAt !== 'string') return null
  return { url, pid, startedAt }
}

export async function writeRunning(home: string, info: RunningInfo): Promise<void> {
  const path = runningPath(home)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(info), { mode: 0o600 })
}

/** Deletes the running file only if it still names `pid`; a newer server's file stays. */
export async function removeRunningIfOwn(home: string, pid: number): Promise<void> {
  const current = await readRunning(home)
  if (current?.pid === pid) await rm(runningPath(home), { force: true })
}

/**
 * What /api/health answers besides `ok`: a hash of the session token. Another
 * program that took over the port may answer `{ ok: true }` too, but it can not
 * give this proof by chance, so its URL is never reused. launcher.mjs keeps a
 * copy of this rule; tests/dashboard-running.test.ts checks the two agree.
 */
export function healthProof(token: string): string {
  return createHash('sha256').update(`forge-dashboard-health:${token}`).digest('hex')
}

/**
 * True when `url` (as printed by the dashboard: `?t=<token>`) answers
 * GET /api/health with 200 and `{ ok: true, proof }`, where proof is
 * healthProof(token). Any other answer is false, including `{ ok: true }` from
 * another program now on the port. A dashboard started by Forge 0.19.0 gives no
 * proof, so after an update it is not reused: a new one starts.
 */
export function isHealthy(url: string, timeoutMs = 1000): Promise<boolean> {
  return new Promise(resolve => {
    let target: URL
    try { target = new URL(url) } catch { return resolve(false) }
    const token = target.searchParams.get('t') ?? ''
    const req = request({
      host: '127.0.0.1',
      port: target.port,
      path: '/api/health',
      method: 'GET',
      headers: { host: `127.0.0.1:${target.port}`, 'x-forge-token': token },
      timeout: timeoutMs,
    }, res => {
      let text = ''
      res.setEncoding('utf8').on('data', d => { text += d }).on('end', () => {
        try {
          const body = JSON.parse(text)
          resolve(res.statusCode === 200 && body?.ok === true && body?.proof === healthProof(token))
        } catch { resolve(false) }
      }).on('error', () => resolve(false))
    })
    req.on('timeout', () => req.destroy())
    req.on('error', () => resolve(false))
    req.end()
  })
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
  if (!(await lockIsStale(path, now))) return false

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
    if (!(await lockIsStale(path, now))) return false
    await rm(path, { force: true })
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
 * Whether the lock at `path` may be replaced: older than 30 s and (when it
 * names a pid) that pid is gone. A lock whose content cannot be read, such as
 * one caught between creation and write, goes by the file's age alone.
 */
async function lockIsStale(path: string, now: () => number): Promise<boolean> {
  let text: string
  try { text = await readFile(path, 'utf8') } catch { return true } // gone: nothing to protect
  let held: { pid?: unknown; at?: unknown } | null = null
  try { held = JSON.parse(text) } catch { /* handled below */ }
  if (typeof held?.pid === 'number' && typeof held?.at === 'number') {
    return now() - held.at > STALE_LOCK_MS && !isAlive(held.pid)
  }
  const age = await stat(path).then(s => now() - s.mtimeMs, () => null)
  return age === null || age > STALE_LOCK_MS
}

export async function releaseLock(path: string): Promise<void> {
  await rm(path, { force: true })
}
