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
// @ts-expect-error — a plain .mjs hook, no type declarations
import { compareInstalled } from '../../hooks/companion-check.mjs'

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
 * One call to the dashboard at `url` (as it prints it: `?t=<token>`): the
 * status and the JSON body, or null when the whole answer is not there in time
 * or is too long to be one. What holds the port may be another program.
 */
function call(url: string, method: 'GET' | 'POST', path: string, headers: Record<string, string>, timeoutMs: number): Promise<{ status: number; body: any } | null> {
  return new Promise(done => {
    let target: URL
    try { target = new URL(url) } catch { return done(null) }
    const resolve = (answer: { status: number; body: any } | null) => { clearTimeout(limit); done(answer); req.destroy() }
    let req: ReturnType<typeof request>
    try {
      req = request({
        host: '127.0.0.1',
        port: target.port,
        path,
        method,
        headers: { host: `127.0.0.1:${target.port}`, 'x-forge-token': tokenOf(target), ...headers },
      })
    } catch { return done(null) } // a damaged token can not be sent as a header
    const limit = setTimeout(() => resolve(null), timeoutMs)
    req.on('response', res => {
      let text = ''
      res.setEncoding('utf8').on('data', d => {
        text += d
        if (text.length > MAX_ANSWER) resolve(null)
      }).on('end', () => {
        try { resolve({ status: res.statusCode ?? 0, body: JSON.parse(text) }) } catch { resolve(null) }
      }).on('error', () => resolve(null))
    })
    req.on('error', () => resolve(null))
    req.end()
  })
}

const MAX_ANSWER = 64 * 1024
const tokenOf = (url: URL) => url.searchParams.get('t') ?? ''

/**
 * The dashboard at `url`, when GET /api/health answers 200 and
 * `{ ok: true, proof }`, where proof is healthProof(token). Any other answer is
 * null, including `{ ok: true }` from another program now on the port. A
 * dashboard started by Forge 0.19.0 gives no proof, so after an update it is
 * not reused: a new one starts. `version` is null for Forge 0.26.0 and older,
 * which do not give one.
 */
export async function probe(url: string, timeoutMs = 1000): Promise<{ version: string | null } | null> {
  const r = await call(url, 'GET', '/api/health', {}, timeoutMs)
  if (r?.status !== 200 || r.body?.ok !== true || r.body?.proof !== healthProof(tokenOf(new URL(url)))) return null
  return { version: typeof r.body.version === 'string' ? r.body.version : null }
}

export const isHealthy = async (url: string, timeoutMs = 1000): Promise<boolean> => (await probe(url, timeoutMs)) !== null

/** Whether a running dashboard's version is older than `ours`. One that gives no version is. */
export const isOlder = (version: string | null, ours: string): boolean => version === null || compareInstalled(version, ours) === -1

/**
 * Asks the dashboard in `info` to stop, unless a run is going there, and waits
 * until it is gone and has let go of the running file, so its own clean-up can
 * not delete the file of the server that follows. Short work, such as the pull
 * at start, gets up to 2 s to finish. Call probe() first, so that this is not
 * sent to a program that took over the port.
 */
export async function stopIfIdle(home: string, info: RunningInfo, timeoutMs = 4000): Promise<'stopped' | 'busy' | 'failed'> {
  const busyUntil = Date.now() + 2000
  while ((await call(info.url, 'POST', '/api/stop', { 'x-forge-if-idle': '1' }, 2000))?.status === 409) {
    if (Date.now() >= busyUntil) return 'busy'
    await new Promise(res => setTimeout(res, 200))
  }
  const end = Date.now() + timeoutMs
  for (;;) {
    const gone = !(await probe(info.url, 500))
    if (gone && ((await readRunning(home))?.url !== info.url || !isAlive(info.pid))) return 'stopped'
    if (Date.now() >= end) return gone ? 'stopped' : 'failed'
    await new Promise(res => setTimeout(res, 100))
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
