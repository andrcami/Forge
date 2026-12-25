/**
 * The Forge Dashboard desktop launcher. `forge dashboard shortcut` copies this
 * file to `~/.claude/forge/launcher/launch.mjs` with a `launch.json` next to
 * it (`{ node, fallbackRoot }`); the shortcut runs it with plain node.
 *
 * It finds the Forge root, installs its dependencies when `tsx` is missing,
 * starts `forge dashboard` as a detached child and waits for the running file
 * to answer the health check. Any failure is written to
 * `~/.claude/forge/dashboard.log` and that log is opened, so a click never
 * does silently nothing.
 *
 * Node built-ins only, and no import from the rest of Forge: this file must
 * run when the Forge it starts has no `node_modules` yet. The running-file,
 * health and lock rules mirror `src/dashboard/running.ts`.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, closeSync, existsSync, fchmodSync, openSync, renameSync, statSync, writeSync } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join, win32 } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const STALE_LOCK_MS = 30_000
const INSTALL_LIMIT_MS = 5 * 60_000
const START_LIMIT_MS = 15_000
const POLL_MS = 250
const STOP_LIMIT_MS = 10_000
/** dashboard.log is moved to dashboard.log.1 when it reaches this size. */
export const LOG_MAX_BYTES = 1024 * 1024

const isDir = p => { try { return statSync(p).isDirectory() } catch { return false } }

/**
 * The Forge root: `installPath` of a `forge@forge` entry in
 * `~/.claude/plugins/installed_plugins.json` whose folder exists, else
 * `fallbackRoot` when that folder exists, else null.
 * @param {string} home
 * @param {string | undefined} fallbackRoot
 * @returns {Promise<string | null>}
 */
export async function findRoot(home, fallbackRoot) {
  try {
    const file = JSON.parse(await readFile(join(home, '.claude', 'plugins', 'installed_plugins.json'), 'utf8'))
    const entries = file?.plugins?.['forge@forge']
    if (Array.isArray(entries)) {
      for (const entry of entries) {
        if (typeof entry?.installPath === 'string' && isDir(entry.installPath)) return entry.installPath
      }
    }
  } catch { /* missing or malformed: use the fallback */ }
  return typeof fallbackRoot === 'string' && isDir(fallbackRoot) ? fallbackRoot : null
}

/**
 * The Windows folder to take system tools from: %SystemRoot% when it is an
 * absolute drive path, else `C:\\Windows`. An empty or relative value would
 * give a path searched from the current folder, and a UNC value would run a
 * tool from another machine. Same rule as src/dashboard/system-root.ts, copied
 * because this file may import nothing from Forge; a test checks they agree.
 * @param {Record<string, string | undefined>} [env]
 */
export function systemRoot(env = process.env) {
  const r = env.SystemRoot
  return typeof r === 'string' && /^[A-Za-z]:[\\/]/.test(r) ? r : 'C:\\Windows'
}

/**
 * Absolute path of a Windows system tool under `systemRoot()`. A bare name
 * would be looked up in the current folder first, where a planted file could win.
 * @param {string} rel  e.g. 'System32\\cmd.exe'
 * @param {Record<string, string | undefined>} [env]
 */
export function windowsTool(rel, env = process.env) {
  return win32.join(systemRoot(env), rel)
}

/**
 * How to run `npm ci`: npm's own `npm-cli.js` next to `nodePath`, run with that
 * node, else `npm` on PATH. On Windows PATH npm is `npm.cmd`, which cannot run
 * without a shell, so it goes through `cmd /d /c`.
 * @param {string} nodePath
 * @param {(p: string) => boolean} exists
 * @param {string} [platform]
 * @returns {{ cmd: string, args: string[] }}
 */
export function npmCommand(nodePath, exists, platform = process.platform, env = process.env) {
  const cli = join(dirname(nodePath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
  if (exists(cli)) return { cmd: nodePath, args: [cli, 'ci'] }
  return platform === 'win32' ? { cmd: windowsTool('System32\\cmd.exe', env), args: ['/d', '/c', 'npm', 'ci'] } : { cmd: 'npm', args: ['ci'] }
}

/**
 * Opens `dashboard.log` for appending, mode 600. The dashboard prints its URL,
 * session token included, into this log, so other users must not read it: a
 * log made earlier with a wider mode is set to 600 on every open. (On Windows
 * the mode only sets the read-only flag, which 600 leaves off.)
 *
 * A log at `maxBytes` or more is moved to `dashboard.log.1`, which replaces
 * any older one, and a new log is started: at most two files are kept. A
 * process that still has the old log open goes on writing to dashboard.log.1.
 * When the move fails (say, something sits at dashboard.log.1), the old
 * log gets the output, so opening the log never fails because of rotation.
 * @param {string} logPath
 * @param {number} [maxBytes]
 * @returns {number} the file descriptor
 */
export function openLog(logPath, maxBytes = LOG_MAX_BYTES) {
  rotateLog(logPath, maxBytes)
  const fd = openSync(logPath, 'a', 0o600)
  try { fchmodSync(fd, 0o600) } catch (e) { closeSync(fd); throw e }
  return fd
}

/** @param {string} logPath @param {number} maxBytes */
function rotateLog(logPath, maxBytes) {
  let size
  try { size = statSync(logPath).size } catch { return }
  if (size < maxBytes) return
  const old = `${logPath}.1`
  try { renameSync(logPath, old) } catch { return }
  // The moved log holds the same session tokens, so it stays private too.
  try { chmodSync(old, 0o600) } catch {}
}

/** @param {number} pid */
function isAlive(pid) {
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}

/** @param {string} home @returns {Promise<{ url: string, pid: number, startedAt: string } | null>} */
async function readRunning(home) {
  try {
    const v = JSON.parse(await readFile(join(home, '.claude', 'forge', 'dashboard.json'), 'utf8'))
    if (v && typeof v.url === 'string' && typeof v.pid === 'number' && typeof v.startedAt === 'string') return v
  } catch { /* missing or corrupt: not running */ }
  return null
}

/**
 * The proof /api/health gives: a hash of the session token. Same rule as
 * healthProof in running.ts (this file may import nothing from Forge); a test
 * checks the two agree.
 * @param {string} token
 */
export function healthProof(token) {
  return createHash('sha256').update(`forge-dashboard-health:${token}`).digest('hex')
}

/**
 * Same rule as running.ts: GET /api/health with the token from `?t=` answers
 * 200 and `{ ok: true, proof }` within the timeout, where proof is
 * healthProof(token). Another program on the port can answer `{ ok: true }`;
 * it can not give the proof.
 * @param {string} url
 * @returns {Promise<boolean>}
 */
export function isHealthy(url, timeoutMs = 1000) {
  return new Promise(resolve => {
    let target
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

/**
 * Creates the lock with `wx`; a lock older than 30 s whose pid is gone is
 * stale and replaced, one stealer at a time through a `.steal` claim file.
 * A copy of acquireLock in file-lock.ts, which this file cannot import.
 * @param {string} path
 * @param {() => number} now
 * @returns {Promise<boolean>}
 */
async function acquireLock(path, now) {
  await mkdir(dirname(path), { recursive: true })
  const mine = () => writeFile(path, JSON.stringify({ pid: process.pid, at: now() }), { flag: 'wx' })
  try { await mine(); return true } catch (e) { if (e.code !== 'EEXIST') throw e }
  if (await lockState(path, now) === 'held') return false
  const claim = `${path}.steal`
  try {
    await writeFile(claim, String(process.pid), { flag: 'wx' })
  } catch (e) {
    if (e.code !== 'EEXIST') throw e
    const age = await stat(claim).then(s => now() - s.mtimeMs, () => 0)
    if (age > STALE_LOCK_MS) await rm(claim, { force: true })
    return false
  }
  try {
    const state = await lockState(path, now)
    if (state === 'held') return false
    if (state === 'stale') await rm(path, { force: true }) // not when gone: another process can take it just now
    await mine()
    return true
  } catch (e) {
    if (e.code === 'EEXIST') return false
    throw e
  } finally {
    await rm(claim, { force: true })
  }
}

async function lockState(path, now) {
  let text
  try { text = await readFile(path, 'utf8') } catch { return 'gone' }
  let held = null
  try { held = JSON.parse(text) } catch { /* judged by age below */ }
  if (typeof held?.pid === 'number' && typeof held?.at === 'number') {
    return now() - held.at > STALE_LOCK_MS && !isAlive(held.pid) ? 'stale' : 'held'
  }
  const age = await stat(path).then(s => now() - s.mtimeMs, () => null)
  return age === null ? 'gone' : age > STALE_LOCK_MS ? 'stale' : 'held'
}

/**
 * @typedef {object} LaunchDeps
 * @property {string} home
 * @property {{ node?: string, fallbackRoot?: string }} launchJson
 * @property {string} platform
 * @property {(cmd: string, args: string[], opts: { cwd: string, detached: boolean, windowsHide: boolean, logPath: string }) => { exited: Promise<number> }} spawnChild
 * @property {(cmd: string, args: string[], cwd: string, timeoutMs: number) => Promise<{ ok: boolean, reason?: string }>} runInstall
 * @property {(path: string) => void} openFile
 * @property {(url: string) => Promise<boolean>} isHealthy
 * @property {(ms: number) => Promise<void>} sleep
 * @property {() => number} now
 */

/**
 * Finds, installs if needed, and starts the Forge dashboard.
 * @param {LaunchDeps} deps
 * @returns {Promise<'running' | 'failed'>}
 */
export async function launch(deps) {
  const { home, now, sleep } = deps
  const forgeDir = join(home, '.claude', 'forge')
  const logPath = join(forgeDir, 'dashboard.log')
  const node = deps.launchJson?.node || process.execPath

  const log = async message => {
    await mkdir(forgeDir, { recursive: true })
    const fd = openLog(logPath)
    try { writeSync(fd, `${new Date().toISOString()} ${message}\n`) } finally { closeSync(fd) }
  }
  const fail = async reason => {
    try { await log(reason) } catch { /* still open whatever log there is */ }
    deps.openFile(logPath)
    return 'failed'
  }

  try {
    const root = await findRoot(home, deps.launchJson?.fallbackRoot)
    if (!root) {
      return await fail('Forge could not find its install: no forge@forge entry in '
        + `${join(home, '.claude', 'plugins', 'installed_plugins.json')} names an existing folder, and the launcher's fallback folder `
        + `(${deps.launchJson?.fallbackRoot ?? 'none recorded'}) is missing. Install Forge again, or run Forge setup.`)
    }
    const cli = join(root, 'src', 'cli.ts')
    if (!existsSync(cli)) {
      return await fail(`Forge's ${cli} is missing, so the dashboard cannot start from ${root}. Install Forge again, or run Forge setup.`)
    }
    const tsx = join(root, 'node_modules', 'tsx', 'dist', 'loader.mjs')
    if (!existsSync(tsx)) {
      const failure = await install(root, tsx)
      if (failure) return await fail(failure)
    }

    await mkdir(forgeDir, { recursive: true }) // the child's output goes to the log in here
    const before = await readRunning(home)
    // Load tsx into this one node. Its cli.mjs would start a second node without windowsHide,
    // and with no console to share (detached), Windows opens a terminal window for that one.
    const child = deps.spawnChild(node, ['--import', pathToFileURL(tsx).href, cli, 'dashboard'], { cwd: root, detached: true, windowsHide: true, logPath })
    /** @type {number | undefined} */
    let exitCode
    child.exited.then(code => { exitCode = code }, () => { exitCode = 1 })

    const deadline = now() + START_LIMIT_MS
    for (;;) {
      const running = await readRunning(home)
      // The child may replace a server that was already up with a newer one: that
      // server counts only once the child has exited 0, which means it reused it.
      const settled = running?.startedAt !== before?.startedAt || exitCode === 0
      if (running && settled && await deps.isHealthy(running.url)) return 'running'
      if (exitCode !== undefined && exitCode !== 0) {
        return await fail(`The Forge dashboard process exited with code ${exitCode} before it answered. Its output is above.`)
      }
      if (now() >= deadline) {
        return await fail(`The Forge dashboard did not answer within ${START_LIMIT_MS / 1000} seconds. Its output is above.`)
      }
      await sleep(POLL_MS)
    }
  } catch (e) {
    return await fail(`The Forge launcher hit an error: ${e?.message ?? e}`)
  }

  /**
   * Runs `npm ci` in `root` under the install lock, or waits for the click
   * that holds it. Returns a failure reason, or null once tsx is there.
   */
  async function install(root, tsx) {
    await log(`Forge is installing its dependencies in ${root}. The dashboard opens when this is done; this can take a minute.`)
    deps.openFile(logPath)
    const manual = `To fix it by hand, run "npm install" in ${root}, or run Forge setup.`
    const lockPath = join(forgeDir, 'install.lock')
    const deadline = now() + INSTALL_LIMIT_MS
    let waiting = false
    for (;;) {
      if (await acquireLock(lockPath, now)) {
        try {
          if (existsSync(tsx)) return null // another click finished the install
          const { cmd, args } = npmCommand(node, existsSync, deps.platform)
          const result = await deps.runInstall(cmd, args, root, INSTALL_LIMIT_MS)
          if (!result.ok) return `npm ci in ${root} failed: ${result.reason ?? 'unknown error'}. ${manual}`
          if (!existsSync(tsx)) return `npm ci in ${root} finished but ${tsx} is still missing. ${manual}`
          await log('Forge finished installing its dependencies.')
          return null
        } finally {
          await rm(lockPath, { force: true })
        }
      }
      if (!waiting) { waiting = true; await log('Another Forge install is running; waiting for it.') }
      if (existsSync(tsx) && !existsSync(lockPath)) return null
      if (now() >= deadline) return `Waited ${INSTALL_LIMIT_MS / 60_000} minutes for another Forge install to finish. ${manual}`
      await sleep(POLL_MS)
    }
  }
}

// ---- run directly: real deps ----

/**
 * Runs npm with its output appended to the log. Past `timeoutMs` npm is
 * killed; if it still has not exited `stopLimitMs` later, this gives up so a
 * click never hangs.
 * @param {string} cmd
 * @param {string[]} args
 * @param {string} cwd
 * @param {number} timeoutMs
 * @param {{ logPath: string, platform?: string, spawnFn?: typeof spawn, stopLimitMs?: number }} opts
 * @returns {Promise<{ ok: boolean, reason?: string }>}
 */
export function runInstall(cmd, args, cwd, timeoutMs, { logPath, platform = process.platform, spawnFn = spawn, stopLimitMs = STOP_LIMIT_MS }) {
  return new Promise(resolve => {
    let settled = false
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let stopTimer
    const done = result => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      clearTimeout(stopTimer)
      resolve(result)
    }
    let child
    const fd = openLog(logPath)
    try {
      child = spawnFn(cmd, args, { cwd, windowsHide: true, stdio: ['ignore', fd, fd] })
    } catch (e) {
      return resolve({ ok: false, reason: `could not run npm (${e.message})` })
    } finally {
      closeSync(fd)
    }
    let timedOut = false
    timer = setTimeout(() => {
      timedOut = true
      try {
        // cmd /c npm leaves npm's own node running when only cmd is killed.
        if (platform === 'win32') {
          spawnFn(windowsTool('System32\\taskkill.exe'), ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' })
            .on('error', () => {})
        } else child.kill('SIGTERM')
      } catch { /* the stop limit below still ends the wait */ }
      stopTimer = setTimeout(() => done({ ok: false, reason: 'npm did not stop after the time limit' }), stopLimitMs)
    }, timeoutMs)
    child.on('error', e => done({ ok: false, reason: `could not run npm (${e.message})` }))
    child.on('exit', code => {
      if (timedOut) done({ ok: false, reason: `timed out after ${timeoutMs / 60_000} minutes` })
      else if (code === 0) done({ ok: true })
      else done({ ok: false, reason: `npm exited with code ${code}` })
    })
  })
}

function realDeps(home, launchJson) {
  const platform = process.platform
  return {
    home,
    launchJson,
    platform,
    spawnChild(cmd, args, { cwd, detached, windowsHide, logPath }) {
      const fd = openLog(logPath)
      try {
        const child = spawn(cmd, args, { cwd, detached, windowsHide, stdio: ['ignore', fd, fd] })
        const exited = new Promise(resolve => {
          child.on('exit', code => resolve(code ?? 1))
          child.on('error', () => resolve(1))
        })
        child.unref()
        return { exited }
      } finally {
        closeSync(fd)
      }
    },
    runInstall: (cmd, args, cwd, timeoutMs) =>
      runInstall(cmd, args, cwd, timeoutMs, { logPath: join(home, '.claude', 'forge', 'dashboard.log'), platform }),
    openFile(path) {
      if (process.env.FORGE_LAUNCHER_NO_OPEN === '1') return // tests: log only, open nothing
      const opener = platform === 'win32' ? windowsTool('explorer.exe') : platform === 'darwin' ? 'open' : 'xdg-open'
      try {
        const child = spawn(opener, [path], { detached: true, stdio: 'ignore' })
        child.on('error', () => {})
        child.unref()
      } catch { /* nothing more we can do */ }
    },
    isHealthy: url => isHealthy(url),
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    now: () => Date.now(),
  }
}

async function main() {
  // Windows: no bare-name program (explorer.exe, node) from the current folder; children inherit this (src/child-env.ts)
  process.env.NoDefaultCurrentDirectoryInExePath = '1'
  let launchJson = {}
  try {
    launchJson = JSON.parse(await readFile(join(dirname(fileURLToPath(import.meta.url)), 'launch.json'), 'utf8')) ?? {}
  } catch { /* no launch.json: this node, no fallback */ }
  const result = await launch(realDeps(homedir(), launchJson))
  process.exit(result === 'running' ? 0 : 1)
}

// The shortcut wrappers pass --launch: run through a junction or symlink,
// import.meta.url is the real path and differs from argv[1].
if (process.argv.includes('--launch')
  || (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) await main()
