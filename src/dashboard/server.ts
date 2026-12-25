/**
 * The `forge dashboard` server: a static page and a small JSON API on
 * 127.0.0.1. Every /api request carries the session token in `x-forge-token`;
 * /files carries it in the path, so files an embedded page loads by relative
 * path carry it too. The Host header must name this server (DNS-rebinding
 * guard). /files serves only files that resolve inside a project's docs/forge/
 * or one of the graphify-out/ folders listed for it, with an allowed extension.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { access, readFile, realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, join, resolve, sep } from 'node:path'
import type { AddressInfo } from 'node:net'
import { addProjectRoot, loadConfig, removeProjectRoot } from '../config.js'
import { listProjects, type ProjectInfo } from '../projects.js'
import { readProjectLessons } from '../project-lessons.js'
import { companionRows, withLatestAsync, type CompanionRow } from '../companions.js'
import { gitCheckoutHead, installOptional, loadOptional, optionalRows, upgradeOptional, NotBehind, OtherScope, type CheckoutHead, type OptionalRow, type RunCli } from '../optional.js'
import { gitLsRemoteAsync, type LsRemoteAsync } from '../pin-check.js'
import { gitRunner, NotOffered, NPX_DIR, upgradeIfOffered, upgradeLabel, upgradeOffered, type RunGit, type RunNpx } from '../companion-upgrade.js'
import { INSTALL_RUNNING, InstallRunning, withInstallLock } from '../install-lock.js'
import { createStore } from '../store/index.js'
import { buildExplainer, explainerStages } from '../explainer.js'
import { libraryUrl, parseSwitch, pushIfAhead } from '../library.js'
import { initStore } from '../setup.js'
import { backgroundGit } from '../remote-git.js'
import type { LessonStore, MergeResult, StoreConfig } from '../store/types.js'
import { createSync, lessonStats, readLibrary } from './data.js'
import { healthProof } from './running.js'
import { cleanOutput, LiveRun } from './progress.js'
import { FORGE_VERSION } from '../version.js'
import { apply, StaleProposalError, suggest, type Proposal, type RunClaude } from './optimise.js'
import { loadKeptApart, recordKeptApart } from './kept-apart.js'

export interface DashboardDeps {
  home: string
  /** <forge root>/dashboard */
  staticDir: string
  /** null → Optimise disabled */
  runClaude: RunClaude | null
  /** reads upstream tags without blocking the event loop; defaults to async `git ls-remote` */
  lsRemote?: LsRemoteAsync
  /** where a marketplace checkout is; tests replace it */
  checkoutHead?: CheckoutHead
  /** injected in tests */
  sync?: ReturnType<typeof createSync>
  /** injected in tests; defaults to the configured store */
  createStore?: (config: StoreConfig) => LessonStore
  /** injected in tests; defaults to pushing the library clone when it is ahead */
  pushIfAhead?: (path: string) => Promise<boolean>
  /** injected in tests; defaults to `forge store init` */
  initStore?: typeof initStore
  /** injected in tests; the Forge repo folder the explainer reads, defaulting to this install */
  explainerRoot?: string
  /** runs `claude` for an optional plugin's install steps; null or absent → Install disabled */
  runCli?: RunCli | null
  /** runs `npx` for a companion skill's upgrade steps; null or absent → Upgrade disabled for skills */
  runNpx?: RunNpx | null
  /** injected in tests; git for a skill's checkout, and the folder it is made in */
  runGit?: RunGit
  npxDir?: string
  /** injected in tests; the Forge root that holds references/optional-plugins.json */
  optionalRoot?: string
  /** injected in tests; what /api/health gives as this Forge's version. null leaves it out, as 0.26.0 and older did */
  version?: string | null
}

/** POST /api/apply's answer. `pushed` is null for a store that does not push. */
export interface ApplyResponse extends MergeResult { pushed: boolean | null; pushError?: string }

export interface Dashboard {
  url: string
  token: string
  port: number
  close(): Promise<void>
  /** Resolves once the server has closed: after POST /api/stop has answered, or after close(). */
  stopped: Promise<void>
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
}

const MAX_BODY = 64 * 1024

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

interface OptimiseRun { done: number; total: number; finished: boolean; error: string | null; proposals: Proposal[] }

const APPLY_RUNNING = 'an Apply is still running — try again when it is done'
const SWITCH_RUNNING = 'the library is being switched — try again when it is done'
const BUSY = 'work is still running here (an install, an upgrade, Optimise, Apply, or a library sync or switch)'
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * Splits a raw URL path (after a prefix) into decoded segments, or null if any
 * segment is empty, cannot be decoded, or could step out of its folder once
 * decoded: `/`, `\`, `..`, `:` (drive letters, Windows streams) or NUL.
 */
export function safeSegments(rawPath: string): string[] | null {
  const parts = rawPath.split('/')
  const out: string[] = []
  for (const part of parts) {
    let s: string
    try { s = decodeURIComponent(part) } catch { return null }
    if (s === '' || s === '.' || s.includes('..') || /[/\\:\0]/.test(s)) return null
    out.push(s)
  }
  return out
}

const fold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p)

/**
 * The real path of `segments` under `base`, if it is a file inside one of
 * `allowed` (folders under base) with an allowed extension; else null.
 * Resolving links first means a link cannot lead out of an allowed folder.
 */
/** How long one project scan is reused. */
const PROJECT_SCAN_TTL_MS = 3000

async function guardedFile(base: string, segments: string[], allowed: string[]): Promise<string | null> {
  if (!segments.length || !TYPES[extname(segments.at(-1)!).toLowerCase()]) return null
  let real: string, realBase: string
  try {
    realBase = await realpath(base)
    real = await realpath(join(base, ...segments))
  } catch {
    return null
  }
  if (!TYPES[extname(real).toLowerCase()]) return null
  const inside = allowed.some(dir => fold(real).startsWith(fold(join(realBase, dir) + sep)))
  if (!inside) return null
  const st = await stat(real).catch(() => null)
  return st?.isFile() ? real : null
}

function sameToken(given: string | undefined, token: string): boolean {
  if (typeof given !== 'string') return false
  const a = Buffer.from(given), b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function startDashboard(deps: DashboardDeps, port = 0): Promise<Dashboard> {
  let config = await loadConfig(deps.home)
  // The store holder: every read of the store, its sync and whether it pushes goes
  // through these, so a library switch takes effect everywhere at once.
  let sync!: ReturnType<typeof createSync>
  let pushes = false
  let firstStore = true
  const useStore = (store: StoreConfig) => {
    config.store = store
    sync = firstStore && deps.sync ? deps.sync : createSync(store)
    firstStore = false
    pushes = store.backend === 'git' && !!store.remote
  }
  useStore(config.store)
  const token = randomBytes(24).toString('hex')
  const runs = new Map<string, OptimiseRun>()
  const proposals = new Map<string, Proposal>()
  let running: string | null = null
  let applying = false
  let switching = false
  let installing = false
  let liveRun: LiveRun | null = null // the install or upgrade that runs, or the last one
  let boundPort = 0
  // The latest pull, so Apply can wait for it: two git commands on one clone collide on index.lock.
  let syncing: Promise<void> = Promise.resolve()
  // Everything that runs git on the clone (pulls and the push after Sync now) queues on `syncing`.
  let pulling: Promise<void> | null = null // the pull that is running or queued, so Sync now can reuse it
  // The last git work queued on `syncing`, or null when none is left: a server with some is not idle.
  let gitWork: Promise<void> | null = null
  const queueGit = (work: Promise<void>) => {
    syncing = work
    gitWork = work
    void work.then(() => { if (gitWork === work) gitWork = null })
  }
  const startSync = () => {
    const pull: Promise<void> = syncing
      .then(() => sync.start())
      .catch(() => { /* a failed pull is kept in sync.status() */ })
    queueGit(pull)
    pulling = pull
    void pull.then(() => { if (pulling === pull) pulling = null })
  }
  const makeStore = deps.createStore ?? ((store: StoreConfig) => createStore(store, backgroundGit))

  /**
   * After a failed merge: did it land in the local clone anyway (GitStore
   * commits, then pushes)? Read from disk, with no pull, since the remote may
   * be what failed. Landed means the kept lesson has the merged body and no
   * other source answers under its own id.
   */
  async function landedLocally(p: Proposal): Promise<MergeResult | null> {
    const merged = p.merged!
    const { lessons } = await library().catch(() => ({ lessons: [] as Proposal['sources'] }))
    const kept = lessons.find(l => l.id === merged.id)
    if (!kept || kept.body !== merged.body) return null
    const removed = p.sources.map(s => s.id).filter(id => id !== merged.id)
    if (removed.some(id => lessons.some(l => l.id === id))) return null
    return { lesson: kept, removed, droppedTags: p.droppedTags }
  }

  const roots = () => config.dashboard?.projectRoots ?? []
  // The scan walks every repo under the roots; one result serves the burst of
  // requests a page makes (list, then its files) instead of a walk per request.
  // `at` is when the scan finished: an unfinished scan is always reused, so a
  // slow walk never starts a second one beside it.
  let scanned: { at: number | null; list: Promise<ProjectInfo[]> } | null = null
  const projects = () => {
    if (!scanned || (scanned.at !== null && Date.now() - scanned.at > PROJECT_SCAN_TTL_MS)) {
      const entry: { at: number | null; list: Promise<ProjectInfo[]> } = { at: null, list: listProjects(deps.home, roots()) }
      scanned = entry
      entry.list.then(
        () => { entry.at = Date.now() },
        () => { if (scanned === entry) scanned = null },
      )
    }
    return scanned.list
  }
  const library = () => readLibrary(config.store)
  /** The upstream tag check, named in the run's output: it can take a while and runs no visible command. */
  const watchedLsRemote = (live: LiveRun): LsRemoteAsync => {
    const lsRemote = deps.lsRemote ?? gitLsRemoteAsync
    return (repo, flags, patterns) => {
      live.line(`Checking the release tag of ${repo}...`)
      return lsRemote(repo, flags, patterns)
    }
  }
  const companions = (): CompanionRow[] => {
    try { return companionRows(deps.home, process.cwd()) } catch { return [] }
  }
  const optional = (): OptionalRow[] => {
    try { return optionalRows(deps.home, deps.optionalRoot) } catch { return [] }
  }

  async function findProject(id: string): Promise<ProjectInfo | null> {
    if (!/^[0-9a-f]{12}$/.test(id)) return null
    return (await projects()).find(p => p.id === id) ?? null
  }

  async function readBody(req: IncomingMessage): Promise<unknown> {
    let size = 0
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      size += (chunk as Buffer).length
      if (size > MAX_BODY) throw new HttpError(413, 'request body too large')
      chunks.push(chunk as Buffer)
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      throw new HttpError(400, 'request body must be JSON')
    }
  }

  function send(res: ServerResponse, status: number, body: Buffer | string, type: string, extra: Record<string, string> = {}) {
    res.writeHead(status, {
      'content-type': type,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
      ...extra,
    })
    res.end(body)
  }
  const json = (res: ServerResponse, status: number, value: unknown) =>
    send(res, status, JSON.stringify(value), 'application/json; charset=utf-8')
  const notFound = (res: ServerResponse) => json(res, 404, { error: 'not found' })

  /** Whether the library comes from this machine's config or is the default. */
  const librarySource = () =>
    access(join(deps.home, '.claude', 'forge', 'config.json')).then(() => 'machine' as const, () => 'default' as const)

  async function api(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const method = req.method ?? 'GET'
    const route = (m: string) => {
      if (method !== m) throw new HttpError(405, `use ${m}`)
    }

    if (path === '/api/health') {
      route('GET')
      const version = deps.version === undefined ? FORGE_VERSION : deps.version
      return json(res, 200, { ok: true, proof: healthProof(token), ...(version === null ? {} : { version }) })
    }

    if (path === '/api/stop') {
      route('POST')
      // A newer Forge that replaces this server must not cut off a run; the page's Stop button may.
      if (req.headers['x-forge-if-idle'] && (running || applying || switching || installing || gitWork)) throw new HttpError(409, BUSY)
      res.once('finish', () => { void close() })
      return json(res, 200, { ok: true })
    }

    if (path === '/api/overview') {
      route('GET')
      const upgradeAvailable = { claude: !!deps.runCli, npx: !!deps.runNpx }
      const { lessons, skipped } = await library()
      let projectLessonTotal = 0
      let projectsError: string | undefined
      try {
        for (const p of await projects()) {
          if (p.status !== 'missing') projectLessonTotal += (await readProjectLessons(p.path)).length
        }
      } catch (e) {
        projectsError = message(e)
      }
      const s = config.store
      return json(res, 200, {
        store: { backend: s.backend, remote: s.remote ?? null, path: s.path, url: libraryUrl(s) },
        stats: lessonStats(lessons, undefined, await loadKeptApart(deps.home)),
        skipped,
        projectLessonTotal,
        ...(projectsError ? { projectsError } : {}),
        companions: companions().map(r => ({ ...r, offered: upgradeOffered(r, deps.home, upgradeAvailable), action: upgradeLabel(r) })),
        upgradeAvailable,
        optional: optional(),
        installAvailable: !!deps.runCli,
        sync: sync.status(),
        optimiseAvailable: deps.runClaude !== null,
      })
    }

    if (path === '/api/explainer') {
      route('GET')
      let explainer
      try { explainer = await buildExplainer(deps.explainerRoot) } catch (e) {
        // the steps come from the blueprint, so the tab can still draw them beside the error
        return json(res, 500, { error: message(e), stages: explainerStages() })
      }
      const s = config.store
      return json(res, 200, {
        ...explainer,
        library: { backend: s.backend, path: s.path, remote: s.remote ?? null, url: libraryUrl(s), source: await librarySource(), sync: sync.status() },
      })
    }

    if (path === '/api/companions/latest') {
      route('GET')
      return json(res, 200, await withLatestAsync(companions(), deps.lsRemote ?? gitLsRemoteAsync))
    }

    if (path === '/api/install-progress') {
      route('GET')
      return json(res, 200, { run: liveRun?.view() ?? null })
    }

    if (path === '/api/optional/install' || path === '/api/optional/upgrade') {
      route('POST')
      const body = await readBody(req) as { name?: unknown } | null
      const name = typeof body?.name === 'string' ? body.name : ''
      // The steps come from the reference file, looked up by name; nothing from the request reaches a command line.
      const plugin = loadOptional(deps.optionalRoot).find(p => p.name === name)
      if (!plugin) throw new HttpError(404, 'unknown optional plugin')
      if (!deps.runCli) throw new HttpError(503, 'claude CLI not found; run the command yourself')
      if (installing) throw new HttpError(409, INSTALL_RUNNING)
      const row = () => optional().find(r => r.name === name)
      const upgrade = path === '/api/optional/upgrade'
      const notOffered = () => json(res, 409, { error: `${name} has no upgrade to offer right now; reload the page`, code: 'not-offered' })
      if (upgrade && row()?.state !== 'behind') return notOffered()
      installing = true
      const live = liveRun = new LiveRun('optional', name, upgrade ? 'Upgrade' : 'Install')
      try {
        const runCli = live.watch('claude', deps.runCli)
        const lsRemote = watchedLsRemote(live), checkoutHead = deps.checkoutHead ?? gitCheckoutHead(deps.home)
        if (upgrade) {
          const outcome = await withInstallLock(deps.home, () => upgradeOptional(plugin, runCli, lsRemote, checkoutHead, row))
          live.end({ level: outcome.level, message: outcome.message })
          return json(res, 200, { ok: true, ...outcome, output: cleanOutput(outcome.output) })
        }
        const output = await withInstallLock(deps.home, () => installOptional(plugin, runCli, lsRemote, checkoutHead))
        live.end({ level: 'done', message: 'Installed. Start a new Claude Code session to load it.' })
        return json(res, 200, { ok: true, output: cleanOutput(output), row: row() ?? null })
      } catch (e) {
        live.end({ error: cleanOutput(message(e)) })
        if (e instanceof OtherScope) return json(res, 409, { error: e.message, code: 'not-offered' })
        if (e instanceof NotBehind) return notOffered() // upgraded by the run that held the lock
        if (e instanceof InstallRunning) throw new HttpError(409, INSTALL_RUNNING) // the CLI runs one
        return json(res, 502, { error: cleanOutput(message(e)) })
      } finally {
        installing = false
      }
    }

    if (path === '/api/companions/upgrade') {
      route('POST')
      const body = await readBody(req) as { name?: unknown } | null
      const name = typeof body?.name === 'string' ? body.name : ''
      // The steps come from references/companions.json, looked up by name; nothing from the request reaches a command line.
      const entry = companions().find(r => r.name === name)
      if (!entry || !entry.upgrade) throw new HttpError(404, 'unknown companion')
      const viaNpx = 'skills' in entry.upgrade
      if (viaNpx ? !deps.runNpx : !deps.runCli) throw new HttpError(503, `${viaNpx ? 'npx' : 'claude CLI'} not found; run the command yourself`)
      if (installing) throw new HttpError(409, INSTALL_RUNNING)
      // the same predicate as the overview's `offered`, so a stale page cannot run the steps on a row that no longer offers them
      const notOffered = () => json(res, 409, { error: `${name} has no upgrade to offer right now; reload the page`, code: 'not-offered' })
      if (!upgradeOffered(entry, deps.home, { claude: !!deps.runCli, npx: !!deps.runNpx })) return notOffered()
      installing = true
      const live = liveRun = new LiveRun('companion', name, upgradeLabel(entry))
      try {
        const outcome = await withInstallLock(deps.home, () => upgradeIfOffered(deps.home, {
          runCli: deps.runCli ? live.watch('claude', deps.runCli) : null,
          runNpx: deps.runNpx ? live.watch('npx', deps.runNpx) : null,
          runGit: live.watch('git', deps.runGit ?? gitRunner(deps.npxDir ?? NPX_DIR)), npxDir: deps.npxDir,
          lsRemote: watchedLsRemote(live), checkoutHead: deps.checkoutHead ?? gitCheckoutHead(deps.home),
        }, () => companions().find(r => r.name === name)))
        live.end({ level: outcome.level, message: outcome.message })
        return json(res, 200, { ok: true, ...outcome, output: cleanOutput(outcome.output) })
      } catch (e) {
        live.end({ error: cleanOutput(message(e)) })
        if (e instanceof OtherScope) return json(res, 409, { error: e.message, code: 'not-offered' })
        if (e instanceof NotOffered) return notOffered() // upgraded by the run that held the lock
        if (e instanceof InstallRunning) throw new HttpError(409, INSTALL_RUNNING)
        return json(res, 502, { error: cleanOutput(message(e)) })
      } finally {
        installing = false
      }
    }

    if (path === '/api/lessons') {
      route('GET')
      return json(res, 200, (await library()).lessons)
    }

    if (path === '/api/projects') {
      route('GET')
      const list = await projects()
      return json(res, 200, await Promise.all(list.map(async p => ({
        ...p,
        lessonCount: p.status === 'missing' ? 0 : (await readProjectLessons(p.path)).length,
      }))))
    }

    const projectLessons = /^\/api\/projects\/([^/]+)\/lessons$/.exec(path)
    if (projectLessons) {
      route('GET')
      const p = await findProject(projectLessons[1])
      if (!p) throw new HttpError(404, 'unknown project')
      const known = new Set<string>()
      for (const l of (await library()).lessons) for (const id of [l.id, ...(l.aliases ?? [])]) known.add(id)
      const rows = await readProjectLessons(p.path)
      return json(res, 200, rows.map(l => (l.portable ? { ...l, inLibrary: l.slug !== null && known.has(l.slug) } : l)))
    }

    if (path === '/api/refresh') {
      route('POST')
      // a pull during Apply would race the merge's commit on the same clone
      if (applying) throw new HttpError(409, APPLY_RUNNING)
      startSync()
      return json(res, 200, sync.status())
    }

    if (path === '/api/library/sync') {
      route('POST')
      if (applying) throw new HttpError(409, APPLY_RUNNING)
      if (switching) throw new HttpError(409, SWITCH_RUNNING)
      // A pull already in flight is reused, not repeated; the push then queues behind it.
      if (!pulling) startSync()
      const pull = pulling!
      const prior = syncing
      const job = (async () => {
        await pull
        await prior
        let status = sync.status()
        let pushed = false
        if (pushes && status.state !== 'failed') {
          try {
            pushed = await (deps.pushIfAhead ?? pushIfAhead)(config.store.path)
          } catch (e) {
            status = { state: 'failed', at: status.at, error: message(e) }
          }
        }
        return { ...status, pushed }
      })()
      queueGit(job.then(() => undefined, () => undefined))
      return json(res, 200, await job)
    }

    if (path === '/api/library/switch') {
      route('POST')
      const body = await readBody(req)
      let wanted: ReturnType<typeof parseSwitch>
      try { wanted = parseSwitch(body, deps.home) } catch (e) { throw new HttpError(400, message(e)) }
      if (running) throw new HttpError(409, 'an Optimise run is still going — try again when it is done')
      if (applying) throw new HttpError(409, APPLY_RUNNING)
      if (switching) throw new HttpError(409, SWITCH_RUNNING)
      switching = true
      try {
        // queued on `syncing`, so no pull or push runs on a clone while the library changes under it
        const prior = syncing
        const job = (async () => {
          await prior
          let store: StoreConfig
          try {
            store = await (deps.initStore ?? initStore)({
              home: deps.home,
              ...(wanted.backend === 'git' ? { repo: wanted.repo } : {}),
              path: wanted.path,
              local: wanted.backend === 'local',
              force: true,
              runGit: backgroundGit,
              log: () => {},
            })
          } catch (e) {
            // initStore writes the config last, so the old one is still in place
            throw new HttpError(400, message(e))
          }
          // the saved file is the truth: it keeps the dashboard's project roots.
          // If it cannot be read back, the new store is still written there: use it
          // and keep the project roots from memory.
          try {
            config = await loadConfig(deps.home)
          } catch {
            config = { ...config, store }
          }
          useStore(config.store)
          // proposals name lessons of the old library
          proposals.clear()
        })()
        queueGit(job.then(() => undefined, () => undefined))
        await job
      } finally {
        switching = false
      }
      startSync()
      const s = config.store
      return json(res, 200, {
        library: { backend: s.backend, path: s.path, remote: s.remote ?? null, url: libraryUrl(s), source: await librarySource() },
      })
    }

    if (path === '/api/optimise') {
      route('POST')
      const run = deps.runClaude
      if (!run) throw new HttpError(409, 'claude is not on PATH, so Optimise is off')
      if (running) throw new HttpError(409, 'an Optimise run is already going')
      if (switching) throw new HttpError(409, SWITCH_RUNNING)
      const runId = randomUUID()
      const state: OptimiseRun = { done: 0, total: 0, finished: false, error: null, proposals: [] }
      runs.set(runId, state)
      running = runId
      void (async () => {
        try {
          const { lessons } = await library()
          const kept = await loadKeptApart(deps.home)
          const result = await suggest(lessons, run, { kept, onProgress: (done, total) => { state.done = done; state.total = total } })
          // a pair Claude kept apart stops counting, so the badge can clear
          await recordKeptApart(deps.home, result)
          state.total = result.length
          state.done = result.length
          state.proposals = result
          for (const p of result) proposals.set(p.id, p)
        } catch (e) {
          state.error = message(e)
        } finally {
          state.finished = true
          running = null
        }
      })()
      return json(res, 200, { runId })
    }

    const optimiseRun = /^\/api\/optimise\/([^/]+)$/.exec(path)
    if (optimiseRun) {
      route('GET')
      const state = runs.get(optimiseRun[1])
      if (!state) throw new HttpError(404, 'unknown run')
      return json(res, 200, state)
    }

    if (path === '/api/settings') {
      route('GET')
      return json(res, 200, { projectRoots: roots() })
    }

    if (path === '/api/settings/roots') {
      route('POST')
      const body = await readBody(req)
      const { action, dir } = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as { action?: unknown; dir?: unknown }
      if ((action !== 'add' && action !== 'remove') || typeof dir !== 'string' || !dir.trim()) {
        throw new HttpError(400, 'body must be { "action": "add" | "remove", "dir": "<folder>" }')
      }
      // `~` is the home folder, as in `forge projects roots add`
      const given = dir.trim().replace(/^~(?=$|[\\/])/, deps.home)
      if (!isAbsolute(given)) throw new HttpError(400, `give a full path, such as C:/dev-Projects or ~/code: ${given}`)
      const folder = resolve(given)
      if (action === 'add') {
        const st = await stat(folder).catch(() => null)
        if (!st?.isDirectory()) throw new HttpError(400, `not a folder on this machine: ${folder}`)
      }
      // a switch rewrites config.json too; interleaved, one write would undo the other
      if (switching) throw new HttpError(409, SWITCH_RUNNING)
      if (action === 'add') await addProjectRoot(deps.home, folder)
      else await removeProjectRoot(deps.home, folder)
      // the saved file is the truth; the next project list rescans with it
      config.dashboard = (await loadConfig(deps.home)).dashboard
      scanned = null
      return json(res, 200, { projectRoots: roots() })
    }

    if (path === '/api/apply') {
      route('POST')
      const body = await readBody(req)
      const proposalId = body && typeof body === 'object' && !Array.isArray(body) ? (body as { proposalId?: unknown }).proposalId : undefined
      if (typeof proposalId !== 'string') throw new HttpError(400, 'body must be { "proposalId": "…" }')
      const proposal = proposals.get(proposalId)
      if (!proposal) throw new HttpError(404, 'unknown proposal — run Optimise again')
      if (proposal.verdict !== 'merge' || !proposal.merged) {
        throw new HttpError(422, `only a merge proposal can be applied (this one is ${proposal.verdict})`)
      }
      if (applying) throw new HttpError(409, 'another Apply is still running')
      if (switching) throw new HttpError(409, SWITCH_RUNNING)
      applying = true
      try {
        await syncing
        try {
          const result = await apply(proposal, makeStore(config.store))
          proposals.delete(proposalId)
          const body: ApplyResponse = { ...result, pushed: pushes ? true : null }
          return json(res, 200, body)
        } catch (e) {
          if (e instanceof StaleProposalError) throw new HttpError(409, e.message)
          const landed = await landedLocally(proposal)
          if (!landed) throw new HttpError(500, message(e))
          // Committed in the clone, not pushed: report it as done locally so a retry is not called stale.
          proposals.delete(proposalId)
          const body: ApplyResponse = { ...landed, pushed: false, pushError: message(e) }
          return json(res, 200, body)
        }
      } finally {
        applying = false
      }
    }

    throw new HttpError(404, 'not found')
  }

  async function files(res: ServerResponse, rest: string): Promise<void> {
    // rest: <token>/<project-id>/<path…>
    const [given, id, ...parts] = rest.split('/')
    if (!sameToken(given, token) || !id || !parts.length) return notFound(res)
    const segments = safeSegments(parts.join('/'))
    if (!segments) return notFound(res)
    const p = await findProject(id).catch(() => null)
    if (!p) return notFound(res)
    const file = await guardedFile(p.path, segments, [join('docs', 'forge'), ...p.graphs.map(g => join(...g.dir.split('/')))])
    if (!file) return notFound(res)
    // Sandboxed even when opened in its own tab: an opaque origin cannot call the API.
    send(res, 200, await readFile(file), TYPES[extname(file).toLowerCase()], { 'content-security-policy': 'sandbox allow-scripts' })
  }

  async function staticFile(res: ServerResponse, path: string): Promise<void> {
    const rel = path === '/' ? 'index.html' : path.slice(1)
    const segments = safeSegments(rel)
    const file = segments && await guardedFile(deps.staticDir, segments, [''])
    if (!file) return notFound(res)
    send(res, 200, await readFile(file), TYPES[extname(file).toLowerCase()], { 'x-frame-options': 'DENY' })
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const host = (req.headers.host ?? '').toLowerCase()
    if (host !== `127.0.0.1:${boundPort}` && host !== `localhost:${boundPort}`) return json(res, 403, { error: 'wrong Host' })
    // The raw path, not a parsed URL: URL parsing would fold `..` and `%2e%2e` before the guard sees them.
    const path = (req.url ?? '/').split(/[?#]/)[0]

    if (path === '/api' || path.startsWith('/api/')) {
      if (!sameToken(req.headers['x-forge-token'] as string | undefined, token)) return json(res, 401, { error: 'missing or wrong token' })
      return api(req, res, path)
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'use GET' })
    if (path.startsWith('/files/')) return files(res, path.slice('/files/'.length))
    return staticFile(res, path)
  }

  // One close for everyone (POST /api/stop, the caller): a second call returns the first.
  let closing: Promise<void> | null = null
  let markStopped!: () => void
  const stopped = new Promise<void>(resolve => { markStopped = resolve })
  const close = (): Promise<void> => {
    closing ??= new Promise<void>(resolve => {
      server.close(() => { markStopped(); resolve() })
      server.closeAllConnections()
    })
    return closing
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(e => {
      if (res.headersSent) { res.destroy(); return }
      if (e instanceof HttpError) json(res, e.status, { error: e.message })
      else json(res, 500, { error: message(e) })
    })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve() })
  })
  boundPort = (server.address() as AddressInfo).port
  // Pull in the background; the page reads the local clone meanwhile. A failed pull is kept in sync.status().
  startSync()

  return {
    url: `http://127.0.0.1:${boundPort}/?t=${token}`,
    token,
    port: boundPort,
    close,
    stopped,
  }
}
