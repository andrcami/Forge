import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { request, createServer } from 'node:http'
import { copyFile, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { healthProof, isHealthy, readRunning, stopIfIdle, writeRunning } from '../src/dashboard/running.js'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { safeSegments, startDashboard, type DashboardDeps } from '../src/dashboard/server.js'
import { registerProject } from '../src/projects.js'
import { serializeLesson, type Lesson } from '../src/lesson.js'
import type { RunClaude } from '../src/dashboard/optimise.js'
import type { Sync } from '../src/dashboard/data.js'
import { main } from '../src/cli.js'
import { FORGE_VERSION } from '../src/version.js'
import { loadOptional } from '../src/optional.js'
import { LocalStore } from '../src/store/local.js'
import type { MergeResult } from '../src/store/types.js'
import { withInstallLock } from '../src/install-lock.js'
import type { initStore, InitOptions } from '../src/setup.js'

function lesson(id: string, body: string, tags: string[], project: string, status: Lesson['status'] = 'observed'): Lesson {
  return {
    id, scope: 'portable', status, tags, body, retired_reason: null,
    evidence: [{ project, ref: `PR #${id.length}`, date: '2026-10-03' }],
  }
}

const A = lesson('http-client-timeout',
  'Set a timeout on every outbound HTTP client. A client with no timeout blocks a worker for hours when the peer hangs.',
  ['stack:next', 'domain:auth'], 'alpha')
const B = lesson('outbound-request-timeouts',
  'Set a timeout on each outbound HTTP request. Without a timeout, a hung upstream blocks the worker forever.',
  ['stack:next', 'domain:network'], 'beta', 'confirmed')
const C = lesson('verify-webhook-raw-body',
  'Verify webhook signatures over the raw request body. A re-serialized JSON body changes the bytes, so every signature fails.',
  ['stack:go', 'skill:backend'], 'gamma')

const MERGE_REPLY = JSON.stringify({
  verdict: 'merge',
  reason: 'Both say: set a timeout on outbound HTTP calls.',
  keep: 'http-client-timeout',
  tags: ['stack:next', 'domain:network'],
  body: 'Set a timeout on every outbound HTTP call. A call with no timeout blocks a worker when the peer hangs.',
})

/** A pid that is not alive: far above any real pid. */
const DEAD_PID = 2 ** 22 + 12345

/** An install step that starts, then waits for finish(): it keeps a dashboard busy. */
function heldInstall() {
  let finish!: () => void, begin!: () => void
  const held = new Promise<void>(r => { finish = r })
  const started = new Promise<void>(r => { begin = r })
  return { finish, started, deps: { runCli: async () => '', lsRemote: async () => { begin(); await held; return '' } } }
}

let tmp: string, home: string, lib: string, project: string, staticDir: string
let dash: Awaited<ReturnType<typeof startDashboard>> | null

interface Res { status: number; headers: Record<string, string | string[] | undefined>; text: string; json: () => any }

/** A raw request: the path goes on the wire as written (fetch would normalise `..` and `%2e%2e`). */
function send(path: string, opts: { method?: string; headers?: Record<string, string>; body?: unknown; token?: string | null } = {}): Promise<Res> {
  const port = dash!.port
  const headers: Record<string, string> = { host: `127.0.0.1:${port}`, ...opts.headers }
  const token = opts.token === undefined ? dash!.token : opts.token
  if (token !== null) headers['x-forge-token'] = token
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body)
  if (payload) headers['content-type'] = 'application/json'
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: opts.method ?? 'GET', headers }, res => {
      let text = ''
      res.setEncoding('utf8').on('data', d => { text += d }).on('end', () =>
        resolve({ status: res.statusCode!, headers: res.headers, text, json: () => JSON.parse(text) }))
    })
    req.on('error', reject)
    req.end(payload)
  })
}

const fakeSync = (start: () => Promise<void> = () => Promise.resolve()) => {
  let state: Sync = { state: 'idle', at: null, error: null }
  return {
    status: () => state,
    start: () => { state = { state: 'pulling', at: null, error: null }; return start() },
  }
}

async function start(over: Partial<DashboardDeps> = {}) {
  dash = await startDashboard({ home, staticDir, runClaude: null, sync: fakeSync(), lsRemote: async () => '', ...over })
  return dash
}

const filesPath = (rel: string, id: string, token = dash!.token) => `/files/${token}/${id}/${rel}`

async function projectId(): Promise<string> {
  const list = (await send('/api/projects')).json() as { id: string; name: string }[]
  return list.find(p => p.name === 'Paths EMR')!.id
}

async function untilFinished(runId: string) {
  for (let i = 0; i < 200; i++) {
    const run = (await send(`/api/optimise/${runId}`)).json()
    if (run.finished) return run
    await new Promise(r => setTimeout(r, 10))
  }
  throw new Error('optimise run did not finish')
}

beforeEach(async () => {
  dash = null
  tmp = await mkdtemp(join(tmpdir(), 'forge-dash-'))
  home = join(tmp, 'home')
  lib = join(tmp, 'lib')
  staticDir = join(tmp, 'static')
  await mkdir(join(home, '.claude', 'forge'), { recursive: true })
  await mkdir(lib, { recursive: true })
  for (const l of [A, B, C]) await writeFile(join(lib, `${l.id}.md`), serializeLesson(l))
  await writeFile(join(home, '.claude', 'forge', 'config.json'), JSON.stringify({ store: { backend: 'local', path: lib } }))

  project = join(tmp, 'roots', 'Paths EMR')
  await mkdir(join(project, 'docs', 'forge'), { recursive: true })
  await mkdir(join(project, 'src'), { recursive: true })
  await mkdir(join(project, 'graphify-out'), { recursive: true })
  await mkdir(join(project, '.claude', 'skills', 'backend'), { recursive: true })
  await writeFile(join(project, 'docs', 'forge', 'state.json'), JSON.stringify({ phase: 'scope', sizeClass: 'tool', approvals: {}, escalation: null }))
  await writeFile(join(project, 'docs', 'forge', 'architecture.html'), '<html>architecture</html>')
  await writeFile(join(project, 'docs', 'forge', 'architecture.archify.json'), '{}')
  await writeFile(join(project, 'docs', 'forge', 'notes.txt'), 'notes')
  await writeFile(join(project, 'graphify-out', 'graph.html'), '<html>graph</html>')
  await mkdir(join(project, 'lib', 'graphify-out'), { recursive: true })
  await writeFile(join(project, 'lib', 'graphify-out', 'graph.html'), '<html>lib graph</html>')
  await writeFile(join(project, 'lib', 'graphify-out', 'notes.txt'), 'lib notes')
  await writeFile(join(project, 'lib', 'other.html'), '<html>other</html>')
  await writeFile(join(project, 'src', 'index.html'), '<html>source</html>')
  await writeFile(join(project, 'secret.txt'), 'project secret')
  await writeFile(join(tmp, 'roots', 'secret.txt'), 'outside secret')
  await writeFile(join(project, '.claude', 'skills', 'backend', 'SKILL.md'), [
    '# Backend', '', '## Lessons', '',
    '- Set client timeouts. (observed — portable: http-client-timeout)',
    '- Retry idempotent calls only. (observed — portable: retry-idempotent-only)',
    '- Use the shared logger. (observed — local-logger)', '',
  ].join('\n'))
  await registerProject(home, project)

  await mkdir(staticDir, { recursive: true })
  await writeFile(join(staticDir, 'index.html'), '<html>dashboard</html>')
  await writeFile(join(staticDir, 'app.js'), 'console.log(1)')
})

afterEach(async () => {
  await dash?.close()
  await rm(tmp, { recursive: true, force: true })
})

describe('dashboard server: access', () => {
  it('listens on 127.0.0.1 and prints a URL carrying the token', async () => {
    await start()
    expect(dash!.url).toBe(`http://127.0.0.1:${dash!.port}/?t=${dash!.token}`)
    expect(dash!.token).toMatch(/^[0-9a-f]{32,}$/)
  })

  it('refuses /api without the token, or with a wrong one', async () => {
    await start()
    expect((await send('/api/overview', { token: null })).status).toBe(401)
    expect((await send('/api/overview', { token: 'nope' })).status).toBe(401)
  })

  it('refuses a foreign Host header (DNS rebinding)', async () => {
    await start()
    expect((await send('/api/overview', { headers: { host: 'evil.com' } })).status).toBe(403)
    expect((await send('/', { headers: { host: `evil.com:${dash!.port}` } })).status).toBe(403)
    expect((await send('/api/overview', { headers: { host: `localhost:${dash!.port}` } })).status).toBe(200)
  })

  it('serves the page and its assets without the token, and nothing outside staticDir', async () => {
    await start()
    const page = await send('/?t=abc', { token: null })
    expect(page.status).toBe(200)
    expect(page.headers['content-type']).toMatch(/text\/html/)
    expect(page.text).toContain('dashboard')
    expect((await send('/app.js', { token: null })).headers['content-type']).toMatch(/javascript/)
    for (const bad of ['/../lib/http-client-timeout.md', '/%2e%2e/home/.claude/forge/config.json', '/..%5chome%5c.claude%5cforge%5cconfig.json', '/nothing.html']) {
      expect((await send(bad, { token: null })).status, bad).toBe(404)
    }
  })
})

describe('health and stop', () => {
  it('answers GET /api/health with { ok: true, proof } for the token, 401 without, 403 for a foreign Host', async () => {
    const d = await start()
    const ok = await send('/api/health')
    expect(ok.status).toBe(200)
    expect(ok.json()).toEqual({ ok: true, proof: healthProof(d.token), version: FORGE_VERSION })
    expect((await send('/api/health', { token: null })).status).toBe(401)
    expect((await send('/api/health', { headers: { host: 'evil.test' } })).status).toBe(403)
  })

  it('POST /api/stop answers, then stops the server; GET is 405', async () => {
    await start()
    expect((await send('/api/stop')).status).toBe(405)
    const res = await send('/api/stop', { method: 'POST' })
    expect(res.status).toBe(200)
    expect(res.json()).toEqual({ ok: true })
    await dash!.stopped
    await expect(send('/api/health')).rejects.toThrow()
    await expect(dash!.close()).resolves.toBeUndefined()
  })

  it('POST /api/stop with x-forge-if-idle is 409 while a library sync runs', async () => {
    let finish!: () => void
    const held = new Promise<void>(r => { finish = r })
    await start({ sync: fakeSync(() => held) })
    const ifIdle = { method: 'POST', headers: { 'x-forge-if-idle': '1' } }
    expect((await send('/api/stop', ifIdle)).status).toBe(409)
    finish()
    await held
    await expect.poll(async () => (await send('/api/stop', ifIdle)).status).toBe(200)
    await dash!.stopped
  })

  it('POST /api/stop with x-forge-if-idle is 409 while a run is going, and stops the server when idle', async () => {
    const hold = heldInstall()
    await start(hold.deps)
    const install = send('/api/optional/install', { method: 'POST', body: { name: 'context-mode' } })
    const ifIdle = { method: 'POST', headers: { 'x-forge-if-idle': '1' } }
    await hold.started
    const busy = await send('/api/stop', ifIdle)
    expect(busy.status).toBe(409)
    expect(busy.json().error).toMatch(/still running/)
    expect((await send('/api/health')).status).toBe(200)
    hold.finish()
    await install
    expect((await send('/api/stop', ifIdle)).status).toBe(200)
    await dash!.stopped
  })

  it('stopped resolves when close() is called without a stop request', async () => {
    await start()
    await dash!.close()
    await expect(dash!.stopped).resolves.toBeUndefined()
  })
})

describe('dashboard server: data', () => {
  it('overview has the store, stats, companions, sync, and optimise flag', async () => {
    await start()
    const res = await send('/api/overview')
    expect(res.status).toBe(200)
    const o = res.json()
    expect(o.store).toEqual({ backend: 'local', remote: null, path: lib, url: null })
    expect(o.stats.total).toBe(3)
    expect(o.skipped).toEqual([])
    expect(o.projectLessonTotal).toBe(3)
    expect(Array.isArray(o.companions)).toBe(true)
    expect(o.sync.state).toBeDefined()
    expect(o.optimiseAvailable).toBe(false)
  })

  it('overview answers while the background pull never ends', async () => {
    await start({ sync: fakeSync(() => new Promise(() => {})) })
    const res = await send('/api/overview')
    expect(res.status).toBe(200)
    expect(res.json().sync.state).toBe('pulling')
  })

  it('answers the overview while an upstream companion lookup is still pending', async () => {
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    const asked: string[] = []
    await start({
      lsRemote: async repo => {
        asked.push(repo)
        await gate
        return `${'b'.repeat(40)}\trefs/tags/v99.0.0\n`
      },
    })
    const latest = send('/api/companions/latest')
    for (let i = 0; i < 100 && asked.length === 0; i++) await new Promise(r => setTimeout(r, 10))
    expect(asked.length).toBeGreaterThan(0)
    const overview = await send('/api/overview')
    expect(overview.status).toBe(200)
    let settled = false
    void latest.then(() => { settled = true })
    await new Promise(r => setTimeout(r, 20))
    expect(settled).toBe(false)
    release()
    const rows = (await latest).json()
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r: { latest: string }) => r.latest === 'v99.0.0')).toBe(true)
  })

  it('refresh starts a pull and returns the sync state', async () => {
    let pulls = 0
    await start({ sync: fakeSync(() => { pulls++; return Promise.resolve() }) })
    const res = await send('/api/refresh', { method: 'POST' })
    expect(res.status).toBe(200)
    expect(res.json().state).toBe('pulling')
    expect(pulls).toBe(2) // one at start, one for refresh
  })

  it('lists lessons, and projects with their lesson counts', async () => {
    await start()
    expect((await send('/api/lessons')).json().map((l: Lesson) => l.id).sort()).toEqual([A.id, B.id, C.id].sort())
    const projects = (await send('/api/projects')).json()
    const p = projects.find((x: { name: string }) => x.name === 'Paths EMR')
    expect(p).toMatchObject({ status: 'ok', lessonCount: 3 })
    expect(p.diagrams).toEqual([{ name: 'architecture', file: 'docs/forge/architecture.html' }])
  })

  it('marks portable project lessons that are in the library', async () => {
    await start()
    const id = await projectId()
    const res = await send(`/api/projects/${id}/lessons`)
    expect(res.status).toBe(200)
    const rows = res.json()
    expect(rows.map((r: { slug: string; inLibrary?: boolean }) => [r.slug, r.inLibrary])).toEqual([
      ['http-client-timeout', true], ['retry-idempotent-only', false], ['local-logger', undefined],
    ])
    expect((await send('/api/projects/000000000000/lessons')).status).toBe(404)
  })

  it('a malformed project registry fails /api/projects with a clear error, and the overview still works', async () => {
    await writeFile(join(home, '.claude', 'forge', 'projects.json'), '{not json')
    await start()
    const res = await send('/api/projects')
    expect(res.status).toBe(500)
    expect(res.json().error).toMatch(/projects\.json/)
    const o = await send('/api/overview')
    expect(o.status).toBe(200)
    expect(o.json().projectsError).toMatch(/projects\.json/)
  })

  it('unknown /api routes are 404, wrong methods 405', async () => {
    await start()
    expect((await send('/api/nothing')).status).toBe(404)
    expect((await send('/api/lessons', { method: 'POST' })).status).toBe(405)
    expect((await send('/api/optimise')).status).toBe(405)
  })
})

describe('dashboard server: settings', () => {
  const configFile = () => join(home, '.claude', 'forge', 'config.json')
  const sources = async () => (await send('/api/projects')).json().map((p: { source: string[] }) => p.source).flat()

  it('adds and removes a project root, saves it, and rescans projects', async () => {
    await start()
    expect((await send('/api/settings')).json()).toEqual({ projectRoots: [] })
    expect(await sources()).not.toContain('scan')

    const roots = join(tmp, 'roots')
    const added = await send('/api/settings/roots', { method: 'POST', body: { action: 'add', dir: roots } })
    expect(added.status).toBe(200)
    expect(added.json()).toEqual({ projectRoots: [roots] })
    expect(JSON.parse(await readFile(configFile(), 'utf8')).dashboard.projectRoots).toEqual([roots])
    expect(JSON.parse(await readFile(configFile(), 'utf8')).store).toEqual({ backend: 'local', path: lib })
    expect(await sources()).toContain('scan')

    const removed = await send('/api/settings/roots', { method: 'POST', body: { action: 'remove', dir: roots } })
    expect(removed.json()).toEqual({ projectRoots: [] })
    expect((await send('/api/settings')).json()).toEqual({ projectRoots: [] })
    expect(await sources()).not.toContain('scan')
  })

  it('refuses a missing, relative or non-folder path and a bad body', async () => {
    await start()
    const post = (body: unknown) => send('/api/settings/roots', { method: 'POST', body })
    expect((await post({ action: 'add', dir: join(tmp, 'nope') })).status).toBe(400)
    expect((await post({ action: 'add', dir: 'relative/dir' })).status).toBe(400)
    expect((await post({ action: 'add', dir: join(tmp, 'roots', 'secret.txt') })).status).toBe(400)
    expect((await post({ action: 'rename', dir: tmp })).status).toBe(400)
    await mkdir(join(home, 'code'))
    expect((await post({ action: 'add', dir: '~/code' })).json()).toEqual({ projectRoots: [join(home, 'code')] })
    await post({ action: 'remove', dir: join(home, 'code') })
    expect((await post({ dir: tmp })).status).toBe(400)
    expect((await send('/api/settings/roots')).status).toBe(405)
    expect((await send('/api/settings')).json()).toEqual({ projectRoots: [] })
  })
})

describe('dashboard server: /files', () => {
  it('serves a diagram from a project in a folder with a space', async () => {
    await start()
    const id = await projectId()
    const res = await send(filesPath('docs/forge/architecture.html', id), { token: null })
    expect(res.status).toBe(200)
    expect(res.text).toBe('<html>architecture</html>')
    expect(res.headers['content-type']).toMatch(/text\/html/)
    expect(res.headers['content-security-policy']).toMatch(/sandbox/)
    const graph = await send(filesPath('graphify-out/graph.html', id), { token: null })
    expect(graph.status).toBe(200)
    expect((await send(filesPath('docs/forge/architecture%2Ehtml', id), { token: null })).status).toBe(200)
  })

  it('serves a nested graphify-out, but nothing else in that folder tree', async () => {
    await start()
    const id = await projectId()
    const nested = await send(filesPath('lib/graphify-out/graph.html', id), { token: null })
    expect(nested.status).toBe(200)
    expect(nested.text).toBe('<html>lib graph</html>')
    expect((await send(filesPath('lib/other.html', id), { token: null })).status).toBe(404)
    expect((await send(filesPath('lib/graphify-out/notes.txt', id), { token: null })).status).toBe(404)
  })

  it('returns 404 for traversal, bad extensions, other folders, wrong token, and unknown projects', async () => {
    await start()
    const id = await projectId()
    const bad = [
      filesPath('../state.json', id),
      filesPath('docs/forge/../../secret.txt', id),
      filesPath('%2e%2e/%2e%2e/secret.txt', id),
      filesPath('docs/forge/%2e%2e/%2e%2e/secret.txt', id),
      filesPath('docs\\..\\..\\secret.txt', id),
      filesPath('docs%5cforge%5c..%5c..%5csecret.txt', id),
      filesPath('docs%2fforge%2f..%2f..%2fsecret.txt', id),
      filesPath('docs/forge/notes.txt', id),
      filesPath('src/index.html', id),
      filesPath('docs/forge', id),
      filesPath('docs/forge/', id),
      filesPath(encodeURIComponent(join(project, 'docs', 'forge', 'architecture.html')), id),
      filesPath('docs/forge/architecture.html%00.html', id),
      filesPath('docs/forge/architecture.html', id, 'wrongtoken'),
      filesPath('docs/forge/architecture.html', '000000000000'),
      filesPath('docs/forge/architecture.html', '..'),
      `/files/${dash!.token}`,
    ]
    for (const path of bad) {
      const res = await send(path, { token: null })
      expect(res.status, path).toBe(404)
      expect(res.text, path).not.toMatch(/secret|source|notes/)
    }
  })

  it('does not follow a link out of docs/forge', async () => {
    await start()
    const id = await projectId()
    try {
      await symlink(join(project, 'src'), join(project, 'docs', 'forge', 'out'), 'junction')
    } catch {
      return // links not permitted here
    }
    const res = await send(filesPath('docs/forge/out/index.html', id), { token: null })
    expect(res.status).toBe(404)
  })
})

describe('safeSegments', () => {
  it('decodes each segment and rejects any that could step out', () => {
    expect(safeSegments('docs/forge/a%20b.html')).toEqual(['docs', 'forge', 'a b.html'])
    for (const bad of ['..', 'docs/../x.html', '%2e%2e/x.html', '%2E%2E/x.html', 'docs%2f..%2fx.html', 'docs%5cx.html',
      'docs\\x.html', 'C:/x.html', 'C%3a%5cx.html', 'a.html%00', 'docs//x.html', '', '%E0%A4%A', 'x.html:stream']) {
      expect(safeSegments(bad), bad).toBeNull()
    }
  })
})

describe('dashboard server: optimise and apply', () => {
  it('with no claude, optimise is unavailable and refused', async () => {
    await start({ runClaude: null })
    expect((await send('/api/overview')).json().optimiseAvailable).toBe(false)
    expect((await send('/api/optimise', { method: 'POST' })).status).toBe(409)
  })

  it('optimise → poll → apply merges the pair and the lesson list shrinks by one', async () => {
    const prompts: string[] = []
    const runClaude: RunClaude = async p => { prompts.push(p); return MERGE_REPLY }
    await start({ runClaude })
    expect((await send('/api/overview')).json().optimiseAvailable).toBe(true)
    const started = await send('/api/optimise', { method: 'POST' })
    expect(started.status).toBe(200)
    const run = await untilFinished(started.json().runId)
    expect(prompts.length).toBe(1)
    expect(run.total).toBe(1)
    expect(run.done).toBe(1)
    const proposal = run.proposals.find((p: { verdict: string }) => p.verdict === 'merge')
    expect(proposal).toBeDefined()

    const applied = await send('/api/apply', { method: 'POST', body: { proposalId: proposal.id } })
    expect(applied.status).toBe(200)
    expect(applied.json().lesson.id).toBe('http-client-timeout')
    expect(applied.json().removed).toEqual(['outbound-request-timeouts'])
    expect((await send('/api/lessons')).json()).toHaveLength(2)

    // the same proposal cannot be applied twice
    expect((await send('/api/apply', { method: 'POST', body: { proposalId: proposal.id } })).status).toBe(404)
  })

  it('one run at a time: a second optimise while one runs is 409', async () => {
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    const runClaude: RunClaude = async () => { await gate; return MERGE_REPLY }
    await start({ runClaude })
    const first = await send('/api/optimise', { method: 'POST' })
    expect(first.status).toBe(200)
    expect((await send('/api/optimise', { method: 'POST' })).status).toBe(409)
    release()
    await untilFinished(first.json().runId)
    expect((await send('/api/optimise', { method: 'POST' })).status).toBe(200)
  })

  it('apply refuses an unknown id, a bad body, a non-merge proposal, and stale sources', async () => {
    const replies = [JSON.stringify({ verdict: 'distinct', reason: 'different rules' })]
    await start({ runClaude: async () => replies.shift() ?? MERGE_REPLY })
    expect((await send('/api/apply', { method: 'POST', body: { proposalId: 'nope' } })).status).toBe(404)
    expect((await send('/api/apply', { method: 'POST', body: [] })).status).toBe(400)
    const bad = await send('/api/apply', { method: 'POST', body: undefined, headers: { 'content-type': 'application/json' } })
    expect(bad.status).toBe(400)

    let run = await untilFinished((await send('/api/optimise', { method: 'POST' })).json().runId)
    const distinct = run.proposals[0]
    expect(distinct.verdict).toBe('distinct')
    const r1 = await send('/api/apply', { method: 'POST', body: { proposalId: distinct.id } })
    expect(r1.status).toBe(422)
    expect(r1.json().error).toMatch(/only a merge/)

    // a pair kept apart is not counted or sent to Claude again
    expect((await send('/api/overview')).json().stats.nearDuplicatePairs).toBe(0)
    run = await untilFinished((await send('/api/optimise', { method: 'POST' })).json().runId)
    expect(run.proposals).toEqual([])

    await rm(join(home, '.claude', 'forge', 'kept-apart.json'))
    run = await untilFinished((await send('/api/optimise', { method: 'POST' })).json().runId)
    const merge = run.proposals[0]
    await writeFile(join(lib, `${B.id}.md`), serializeLesson({ ...B, body: B.body + ' Changed elsewhere.' }))
    const r2 = await send('/api/apply', { method: 'POST', body: { proposalId: merge.id } })
    expect(r2.status).toBe(409)
    expect(r2.json().error).toMatch(/changed since/)
  })

  /** A store over the test library whose merge runs `merge` in place of the real one. */
  function storeWith(merge: (real: LocalStore, into: Lesson, from: string[]) => Promise<MergeResult>, calls: string[] = []) {
    return () => {
      const real = new LocalStore(lib)
      return Object.assign(Object.create(real) as LocalStore, {
        merge: (into: Lesson, from: string[]) => { calls.push('merge'); return merge(real, into, from) },
      })
    }
  }

  async function mergeProposal() {
    const run = await untilFinished((await send('/api/optimise', { method: 'POST' })).json().runId)
    return run.proposals.find((p: { verdict: string }) => p.verdict === 'merge')
  }

  it('a local store reports pushed: null and the dropped tags', async () => {
    await start({ runClaude: async () => MERGE_REPLY })
    const applied = await send('/api/apply', { method: 'POST', body: { proposalId: (await mergeProposal()).id } })
    expect(applied.status).toBe(200)
    expect(applied.json().pushed).toBeNull()
    expect(applied.json().droppedTags).toEqual(['domain:auth'])
  })

  it('merged locally but the push failed: 200 with pushed false and the reason; the proposal is dropped', async () => {
    const createStore = storeWith(async (real, into, from) => {
      await real.merge(into, from) // the local commit lands…
      throw new Error('push rejected: remote unreachable') // …then the push fails
    })
    await start({ runClaude: async () => MERGE_REPLY, createStore })
    const proposal = await mergeProposal()
    const res = await send('/api/apply', { method: 'POST', body: { proposalId: proposal.id } })
    expect(res.status).toBe(200)
    const body = res.json()
    expect(body.pushed).toBe(false)
    expect(body.pushError).toMatch(/push rejected/)
    expect(body.lesson.id).toBe('http-client-timeout')
    expect(body.removed).toEqual(['outbound-request-timeouts'])
    expect(body.droppedTags).toEqual(['domain:auth'])
    expect((await send('/api/lessons')).json()).toHaveLength(2)
    expect((await send('/api/apply', { method: 'POST', body: { proposalId: proposal.id } })).status).toBe(404)
  })

  it('a failure before the merge lands is 500 with the message, and the proposal stays', async () => {
    const createStore = storeWith(async () => { throw new Error('could not pull the lesson library: offline') })
    await start({ runClaude: async () => MERGE_REPLY, createStore })
    const proposal = await mergeProposal()
    const res = await send('/api/apply', { method: 'POST', body: { proposalId: proposal.id } })
    expect(res.status).toBe(500)
    expect(res.json().error).toMatch(/could not pull/)
    expect((await send('/api/lessons')).json()).toHaveLength(3)
    // still applicable once the cause is fixed: a retry is not called stale
    const again = await send('/api/apply', { method: 'POST', body: { proposalId: proposal.id } })
    expect(again.status).toBe(500)
    expect(again.json().error).not.toMatch(/changed since/)
  })

  it('apply waits for an in-flight sync before merging', async () => {
    let release!: () => void
    let syncs = 0
    const calls: string[] = []
    const sync = fakeSync(() => {
      syncs++
      if (syncs === 1) return Promise.resolve()
      return new Promise<void>(r => { release = () => { calls.push('sync done'); r() } })
    })
    const createStore = storeWith((real, into, from) => real.merge(into, from), calls)
    await start({ runClaude: async () => MERGE_REPLY, createStore, sync })
    const proposal = await mergeProposal()
    await send('/api/refresh', { method: 'POST' })
    const applied = send('/api/apply', { method: 'POST', body: { proposalId: proposal.id } })
    await new Promise(r => setTimeout(r, 50))
    expect(calls).toEqual([])
    release()
    expect((await applied).status).toBe(200)
    expect(calls).toEqual(['sync done', 'merge'])
  })
})

describe('forge dashboard (CLI)', () => {
  it('prints the URL and stops cleanly', async () => {
    const out: string[] = [], err: string[] = []
    const opened: string[] = []
    const code = await main(['dashboard', '--no-open'], {
      home, cwd: tmp, out: s => out.push(s), err: s => err.push(s),
      openUrl: u => opened.push(u), untilStopped: () => Promise.resolve(),
    })
    expect(err).toEqual([])
    expect(code).toBe(0)
    expect(out.join('\n')).toMatch(/^Forge dashboard: http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+$/m)
    expect(opened).toEqual([])
  })

  it('opens the browser unless --no-open', async () => {
    const opened: string[] = []
    const code = await main(['dashboard'], {
      home, cwd: tmp, out: () => {}, err: () => {},
      openUrl: u => opened.push(u), untilStopped: () => Promise.resolve(),
    })
    expect(code).toBe(0)
    expect(opened).toHaveLength(1)
    expect(opened[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?t=/)
  })

  it('rejects a bad --port', async () => {
    const err: string[] = []
    expect(await main(['dashboard', '--port', 'abc'], { home, cwd: tmp, out: () => {}, err: s => err.push(s) })).toBe(2)
    expect(err.join('\n')).toMatch(/--port/)
  })

  /** Runs `forge dashboard`; `stop()` resolves its untilStopped. */
  function run(argv: string[]) {
    const out: string[] = [], err: string[] = [], opened: string[] = []
    let stop!: () => void
    const stopped = new Promise<void>(r => { stop = r })
    const done = main(['dashboard', ...argv], {
      home, cwd: tmp, out: s => out.push(s), err: s => err.push(s),
      openUrl: u => opened.push(u), untilStopped: () => stopped,
    })
    return { out, err, opened, stop, done }
  }
  // Windows starts servers and processes more slowly (see testTimeout in vitest.config.ts)
  async function until<T>(fn: () => Promise<T | null | false | undefined>, ms = process.platform === 'win32' ? 15_000 : 5000): Promise<T> {
    const end = Date.now() + ms
    for (;;) {
      const v = await fn()
      if (v) return v
      if (Date.now() > end) throw new Error('timed out waiting')
      await new Promise(r => setTimeout(r, 20))
    }
  }
  // main() writes dashboard.json, then releases its lock, then prints the ready line:
  // a test that reads the output must wait for the line, not only for the file.
  const readyLine = (a: { out: string[] }) => until(async () => a.out.find(l => l.startsWith('Forge dashboard: ')))
  const runningUp = () => until(async () => {
    const r = await readRunning(home)
    return r && r.pid === process.pid && (await isHealthy(r.url)) ? r : null
  })

  it('writes the running file while it runs and removes it after', async () => {
    const a = run(['--no-open'])
    const info = await runningUp()
    expect(info.url).toBe((await readyLine(a)).slice('Forge dashboard: '.length))
    a.stop()
    expect(await a.done).toBe(0)
    expect(await readRunning(home)).toBeNull()
  })

  it('opens the running server instead of starting a second one', async () => {
    const a = run(['--no-open'])
    const info = await runningUp()
    const b = run([])
    expect(await b.done).toBe(0)
    expect(b.out.join('\n')).toContain(`Forge dashboard is already running: ${info.url}`)
    expect(b.out.join('\n')).not.toMatch(/^Forge dashboard: /m)
    expect(b.opened).toEqual([info.url])
    a.stop()
    expect(await a.done).toBe(0)
  })

  /** A dashboard of another Forge version, named by the running file. The pid is not alive. */
  async function otherVersion(version: string | null, extra: object = {}) {
    const other = await startDashboard({ home, staticDir, runClaude: null, version, ...extra }, 0)
    await writeRunning(home, { url: other.url, pid: DEAD_PID, startedAt: 'before' })
    return other
  }

  it.each([['0.1.0'], [null]])('stops an older running dashboard (version %s) and starts this one', async version => {
    const old = await otherVersion(version)
    const a = run([])
    await old.stopped
    const url = (await readyLine(a)).slice('Forge dashboard: '.length)
    expect(url).not.toBe(old.url)
    expect((await readRunning(home))?.url).toBe(url)
    await until(async () => a.opened.length)
    expect(a.opened).toEqual([url])
    expect(a.out.join('\n')).toMatch(/Stopped the older Forge dashboard/)
    expect(a.out.join('\n')).not.toContain('already running')
    a.stop()
    expect(await a.done).toBe(0)
  })

  /** A dashboard as 0.26.0 answers (no version) that never stops; `seen` counts its health checks. */
  async function stubborn() {
    const token = 'ab12'
    const state = { seen: 0, url: '', close: async () => {} }
    const server = createServer((req, res) => {
      if (req.url === '/api/health') state.seen++
      res.end(JSON.stringify({ ok: true, proof: healthProof(token) }))
    })
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    state.url = `http://127.0.0.1:${(server.address() as { port: number }).port}/?t=${token}`
    state.close = async () => { server.closeAllConnections(); await new Promise(r => server.close(r)) }
    await writeRunning(home, { url: state.url, pid: DEAD_PID, startedAt: 'before' })
    return state
  }

  it('opens an older dashboard that does not stop, and says so', async () => {
    const old = await stubborn()
    try {
      const b = run([])
      expect(await b.done).toBe(0)
      expect(b.opened).toEqual([old.url])
      expect(b.err.join('\n')).toMatch(/did not stop/)
      expect(existsSync(join(home, '.claude', 'forge', 'dashboard.lock'))).toBe(false)
    } finally { await old.close() }
  }, 20_000) // it waits out the whole 4 s that an older server gets to stop

  describe('while another start holds the lock', () => {
    const lock = () => join(home, '.claude', 'forge', 'dashboard.lock')
    const hold = () => writeFile(lock(), JSON.stringify({ pid: process.pid, at: Date.now() }))

    it('does not open the older dashboard, but the one that replaces it', async () => {
      const old = await stubborn()
      const next = await startDashboard({ home, staticDir, runClaude: null }, 0)
      try {
        await hold()
        const b = run([])
        await until(async () => old.seen >= 3) // the first look, then at least one full turn of the wait
        expect(b.opened).toEqual([])
        await writeRunning(home, { url: next.url, pid: DEAD_PID, startedAt: 'after' })
        expect(await b.done).toBe(0)
        expect(b.opened).toEqual([next.url])
      } finally { await rm(lock(), { force: true }); await next.close(); await old.close() }
    })

    it('opens the older dashboard once the other start has kept it', async () => {
      const old = await stubborn()
      try {
        await hold()
        const b = run([])
        await until(async () => old.seen >= 3)
        await rm(lock())
        expect(await b.done).toBe(0)
        expect(b.opened).toEqual([old.url])
      } finally { await rm(lock(), { force: true }); await old.close() }
    })
  })

  it('--port naming the older dashboard\'s port replaces it there; another port leaves it running', async () => {
    const old = await otherVersion('0.1.0')
    const port = new URL(old.url).port
    const other = run(['--no-open', '--port', String(await freePort())])
    await readyLine(other)
    expect(await isHealthy(old.url)).toBe(true)
    other.stop()
    expect(await other.done).toBe(0)
    await writeRunning(home, { url: old.url, pid: DEAD_PID, startedAt: 'before' })
    const same = run(['--no-open', '--port', port])
    await old.stopped
    expect(new URL((await readyLine(same)).slice('Forge dashboard: '.length)).port).toBe(port)
    same.stop()
    expect(await same.done).toBe(0)
  })

  it('stopIfIdle waits until the old server has let go of the running file', async () => {
    const a = await startDashboard({ home, staticDir, runClaude: null }, 0)
    const info = { url: a.url, pid: process.pid, startedAt: 'before' }
    await writeRunning(home, info)
    const from = Date.now()
    expect(await stopIfIdle(home, info, 700)).toBe('stopped') // the file stays, so only the limit ends the wait
    expect(Date.now() - from).toBeGreaterThanOrEqual(700)

    const b = await startDashboard({ home, staticDir, runClaude: null }, 0)
    const again = { ...info, url: b.url }
    await writeRunning(home, again)
    void b.stopped.then(() => rm(join(home, '.claude', 'forge', 'dashboard.json')))
    const then = Date.now()
    expect(await stopIfIdle(home, again, 20_000)).toBe('stopped')
    expect(Date.now() - then).toBeLessThan(10_000)
  })

  it('never replaces a newer running dashboard', async () => {
    const newer = await otherVersion('999.0.0')
    try {
      const b = run([])
      expect(await b.done).toBe(0)
      expect(b.opened).toEqual([newer.url])
      expect(await isHealthy(newer.url)).toBe(true)
    } finally { await newer.close() }
  })

  it('keeps an older dashboard that is busy, and says so', async () => {
    const hold = heldInstall()
    const old = await otherVersion('0.1.0', hold.deps)
    try {
      const url = new URL(old.url)
      const install = fetch(`${url.origin}/api/optional/install`, {
        method: 'POST', headers: { 'x-forge-token': old.token, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'context-mode' }),
      })
      await hold.started
      const b = run([])
      expect(await b.done).toBe(0)
      expect(b.opened).toEqual([old.url])
      expect(b.err.join('\n')).toMatch(/0\.1\.0.*still running/)
      expect(await isHealthy(old.url)).toBe(true)
      hold.finish()
      await install
    } finally { hold.finish(); await old.close() }
  })

  it('a stale running file starts a new server', async () => {
    for (const bad of [
      JSON.stringify({ url: 'http://127.0.0.1:1/?t=00', pid: 999999, startedAt: 'x' }),
      '{not json',
    ]) {
      await mkdir(join(home, '.claude', 'forge'), { recursive: true })
      await writeFile(join(home, '.claude', 'forge', 'dashboard.json'), bad)
      const a = run(['--no-open'])
      const info = await runningUp()
      await readyLine(a)
      expect(a.out.join('\n')).toMatch(/^Forge dashboard: http:\/\/127\.0\.0\.1:\d+\/\?t=/m)
      expect(info.url).not.toContain(':1/')
      a.stop()
      expect(await a.done).toBe(0)
    }
  })

  // dashboard.json names a live pid (this process), but its port is held by something
  // that is not that dashboard: it must not be reused, and the file is rewritten.
  it.each([
    ['accepts the connection but never answers (the 1 s probe timeout)', () => {}],
    ['answers 200 hello to everything (another program reused the port)', (_q: unknown, res: { writeHead: (n: number) => void; end: (s: string) => void }) => { res.writeHead(200); res.end('hello') }],
    ['answers {"ok":true} to everything, as many health endpoints do', (_q: unknown, res: { writeHead: (n: number) => void; end: (s: string) => void }) => { res.writeHead(200); res.end('{"ok":true}') }],
  ] as const)('a running file whose port %s starts a new server', async (_label, handler) => {
    const other = createServer(handler as never)
    await new Promise<void>(r => other.listen(0, '127.0.0.1', r))
    const port = (other.address() as { port: number }).port
    const staleUrl = `http://127.0.0.1:${port}/?t=0123abcd`
    try {
      await mkdir(join(home, '.claude', 'forge'), { recursive: true })
      await writeFile(join(home, '.claude', 'forge', 'dashboard.json'), JSON.stringify({ url: staleUrl, pid: process.pid, startedAt: '2026-12-20T00:00:00.000Z' }))
      const a = run(['--no-open'])
      const info = await runningUp()
      await readyLine(a)
      expect(a.out.join('\n')).not.toContain('already running')
      expect(info.url).not.toBe(staleUrl)
      expect(info.startedAt).not.toBe('2026-12-20T00:00:00.000Z')
      a.stop()
      expect(await a.done).toBe(0)
    } finally {
      other.closeAllConnections()
      await new Promise(r => other.close(r))
    }
  })

  async function freePort() {
    const probe = createServer()
    await new Promise<void>(r => probe.listen(0, '127.0.0.1', r))
    const { port } = probe.address() as { port: number }
    await new Promise(r => probe.close(r))
    return port
  }

  it('--port naming another port starts a new server', async () => {
    const a = run(['--no-open'])
    const first = await runningUp()
    const port = await freePort()
    const b = run(['--no-open', '--port', String(port)])
    const second = await until(async () => {
      const r = await readRunning(home)
      return r && r.url !== first.url ? r : null
    })
    expect(new URL(second.url).port).toBe(String(port))
    await readyLine(b)
    expect(b.out.join('\n')).not.toContain('already running')
    b.stop()
    expect(await b.done).toBe(0)
    a.stop()
    expect(await a.done).toBe(0)
  })

  it('Stop in the page ends the command', async () => {
    const out: string[] = []
    const done = main(['dashboard', '--no-open'], {
      home, cwd: tmp, out: s => out.push(s), err: () => {}, untilStopped: () => new Promise<void>(() => {}),
    })
    const info = await runningUp()
    const url = new URL(info.url)
    const res = await new Promise<number>((resolve, reject) => {
      const req = request({
        host: '127.0.0.1', port: url.port, path: '/api/stop', method: 'POST',
        headers: { host: `127.0.0.1:${url.port}`, 'x-forge-token': url.searchParams.get('t')! },
      }, r => { r.resume().on('end', () => resolve(r.statusCode!)) })
      req.on('error', reject)
      req.end()
    })
    expect(res).toBe(200)
    expect(await done).toBe(0)
    expect(await readRunning(home)).toBeNull()
  })

  it('waits for a starter that holds the lock', async () => {
    const lock = join(home, '.claude', 'forge', 'dashboard.lock')
    await mkdir(join(home, '.claude', 'forge'), { recursive: true })
    await writeFile(lock, JSON.stringify({ pid: process.pid, at: Date.now() }))
    const other = await startDashboard({ home, staticDir, runClaude: async () => '' }, 0)
    try {
      setTimeout(() => { void writeRunning(home, { url: other.url, pid: 424242, startedAt: 'now' }) }, 300)
      const b = run([])
      expect(await b.done).toBe(0)
      expect(b.opened).toEqual([other.url])
      expect(b.out.join('\n')).toContain('already running')
    } finally {
      await other.close()
      await rm(lock, { force: true })
      await rm(join(home, '.claude', 'forge', 'dashboard.json'), { force: true })
    }
  })

  it('re-checks the running file after it gets the lock', async () => {
    // The first look finds a file whose server hangs; while the probe waits, another starter finishes.
    const hang = createServer(() => {})
    await new Promise<void>(r => hang.listen(0, '127.0.0.1', r))
    const hangPort = (hang.address() as { port: number }).port
    const other = await startDashboard({ home, staticDir, runClaude: async () => '' }, 0)
    try {
      await writeRunning(home, { url: `http://127.0.0.1:${hangPort}/?t=00`, pid: 999999, startedAt: 'x' })
      const b = run([])
      await new Promise(r => setTimeout(r, 300))
      await writeRunning(home, { url: other.url, pid: 424242, startedAt: 'now' })
      expect(await b.done).toBe(0)
      expect(b.opened).toEqual([other.url])
      expect(b.out.join('\n')).toContain(`already running: ${other.url}`)
      expect((await readRunning(home))?.url).toBe(other.url)
    } finally {
      await other.close()
      hang.closeAllConnections()
      await new Promise(r => hang.close(r))
      await rm(join(home, '.claude', 'forge', 'dashboard.json'), { force: true })
    }
  })

  it('index.html has the Stop button', async () => {
    const html = await readFile(join(__dirname, '..', 'dashboard', 'index.html'), 'utf8')
    expect(html).toMatch(/<header>[\s\S]*id="stop"[\s\S]*<\/header>/)
  })

  it('has one Help tab, last, that holds How Forge works', async () => {
    const html = await readFile(join(__dirname, '..', 'dashboard', 'index.html'), 'utf8')
    const app = await readFile(join(__dirname, '..', 'dashboard', 'app.js'), 'utf8')
    expect(html).toMatch(/id="tab-btn-companions"[\s\S]*id="tab-btn-settings"[\s\S]*id="tab-btn-help"/)
    expect(html).not.toContain('tab-explainer')
    expect(app).toContain("'companions', 'settings', 'help']")
    expect(app).toContain('function renderExplainer')
  })

  it('checks currentTab only against tabs that exist', async () => {
    const app = await readFile(join(__dirname, '..', 'dashboard', 'app.js'), 'utf8')
    const tabs = [...app.match(/const TABS = \[(.*)\]/)![1].matchAll(/'(\w+)'/g)].map(m => m[1])
    const used = [...app.matchAll(/currentTab [!=]== '(\w+)'/g)].map(m => m[1])
    expect(used.length).toBeGreaterThan(0)
    expect(used.filter(t => !tabs.includes(t))).toEqual([])
  })

  it('has the Library card confirm sentences in Settings', async () => {
    const app = await readFile(join(__dirname, '..', 'dashboard', 'app.js'), 'utf8')
    expect(app).toContain('function settingsLibraryCard(')
    expect(app).toContain('`Clone ${repo} into ${folder} and use it for all projects without a .forge.json. The old config is kept as config.json.bak.`')
    expect(app).toContain('`Use ${folder} as the library for all projects without a .forge.json. The old config is kept as config.json.bak.`')
    expect(app).toContain('A project with its own .forge.json keeps its own library.')
  })

  describe('shortcut', () => {
    const repoRoot = join(__dirname, '..')
    const stub = async () => ({ code: 1, stdout: '' })
    const shortcut = async (argv: string[], shortcutEnv: Record<string, unknown> = {}) => {
      const out: string[] = [], err: string[] = []
      const code = await main(['dashboard', 'shortcut', ...argv], {
        home, cwd: tmp, out: s => out.push(s), err: s => err.push(s),
        shortcutEnv: { platform: 'linux', run: stub, forgeRoot: repoRoot, ...shortcutEnv },
      })
      return { code, out, err }
    }
    const appEntry = () => join(home, '.local', 'share', 'applications', 'forge-dashboard.desktop')
    const deskEntry = () => join(home, 'Desktop', 'forge-dashboard.desktop')

    it('--json lists what it wrote', async () => {
      await mkdir(join(home, 'Desktop'), { recursive: true })
      const r = await shortcut(['--json'])
      expect(r.code).toBe(0)
      const parsed = JSON.parse(r.out.join('\n'))
      expect(parsed.removed).toEqual([])
      expect(parsed.written).toContain(appEntry())
      expect(parsed.written).toContain(deskEntry())
    })

    it('prints each written path on its own line without --json', async () => {
      const r = await shortcut([])
      expect(r.code).toBe(0)
      expect(r.out.join('\n').split('\n')).toContain(appEntry())
    })

    it('--no-desktop writes no desktop copy', async () => {
      await mkdir(join(home, 'Desktop'), { recursive: true })
      const r = await shortcut(['--no-desktop', '--json'])
      expect(r.code).toBe(0)
      expect(JSON.parse(r.out.join('\n')).written).not.toContain(deskEntry())
      expect(existsSync(deskEntry())).toBe(false)
      expect(existsSync(appEntry())).toBe(true)
    })

    it('--remove deletes the files', async () => {
      await mkdir(join(home, 'Desktop'), { recursive: true })
      await shortcut([])
      const r = await shortcut(['--remove', '--json'])
      expect(r.code).toBe(0)
      const parsed = JSON.parse(r.out.join('\n'))
      expect(parsed.written).toEqual([])
      expect(parsed.removed).toContain(appEntry())
      expect(existsSync(appEntry())).toBe(false)
      expect(existsSync(deskEntry())).toBe(false)
      expect(existsSync(join(home, '.claude', 'forge', 'launcher'))).toBe(false)
    })

    it('warns when the Forge root has no tsx, still writes', async () => {
      const root = join(tmp, 'fake-root')
      await mkdir(join(root, 'src', 'dashboard'), { recursive: true })
      await mkdir(join(root, 'assets', 'icons'), { recursive: true })
      await copyFile(join(repoRoot, 'src', 'dashboard', 'launcher.mjs'), join(root, 'src', 'dashboard', 'launcher.mjs'))
      for (const f of ['forge.ico', 'forge.icns', 'forge.png']) await copyFile(join(repoRoot, 'assets', 'icons', f), join(root, 'assets', 'icons', f))
      const r = await shortcut([], { forgeRoot: root })
      expect(r.code).toBe(0)
      expect(r.err.join('\n')).toMatch(/first click installs/i)
      expect(existsSync(appEntry())).toBe(true)
    })

    it('an unsupported platform is a usage error', async () => {
      const r = await shortcut([], { platform: 'aix' })
      expect(r.code).toBe(2)
      expect(r.err.join('\n')).toMatch(/Windows, macOS and Linux/)
      expect(r.err.join('\n')).toMatch(/usage:/)
    })

    it('starts no server', async () => {
      await shortcut([])
      expect(existsSync(join(home, '.claude', 'forge', 'dashboard.json'))).toBe(false)
    })

    it('USAGE lists both forms', async () => {
      const r = await shortcut([], { platform: 'aix' })
      expect(r.err.join('\n')).toContain('forge dashboard shortcut [--no-desktop] [--json]')
      expect(r.err.join('\n')).toContain('forge dashboard shortcut --remove [--json]')
    })
  })
})

describe('dashboard server: sync now', () => {
  const gitConfig = () => writeFile(join(home, '.claude', 'forge', 'config.json'),
    JSON.stringify({ store: { backend: 'git', remote: 'o/n', path: lib } }))

  it('a local library answers done and pushed false', async () => {
    await start({ sync: undefined })
    const res = await send('/api/library/sync', { method: 'POST' })
    expect(res.status).toBe(200)
    expect(res.json()).toMatchObject({ state: 'done', pushed: false })
  })

  it('a git library pulls, then pushes when ahead', async () => {
    await gitConfig()
    const pushed: string[] = []
    await start({ pushIfAhead: async p => { pushed.push(p); return true } })
    const res = await send('/api/library/sync', { method: 'POST' })
    expect(res.status).toBe(200)
    expect(res.json().pushed).toBe(true)
    expect(pushed).toEqual([lib])
  })

  it('a push failure comes back as failed with the reason', async () => {
    await gitConfig()
    await start({ pushIfAhead: async () => { throw new Error('push rejected') } })
    const res = await send('/api/library/sync', { method: 'POST' })
    expect(res.status).toBe(200)
    expect(res.json()).toMatchObject({ state: 'failed', error: 'push rejected', pushed: false })
  })

  it('a failed pull skips the push', async () => {
    await gitConfig()
    let pushes = 0
    const failing = { status: () => ({ state: 'failed' as const, at: 'x', error: 'offline' }), start: () => Promise.resolve() }
    await start({ sync: failing, pushIfAhead: async () => { pushes++; return true } })
    const res = await send('/api/library/sync', { method: 'POST' })
    expect(res.json()).toMatchObject({ state: 'failed', error: 'offline', pushed: false })
    expect(pushes).toBe(0)
  })

  it('waits for a pull already in flight instead of starting another', async () => {
    let release!: () => void
    let starts = 0
    const gate = new Promise<void>(r => { release = r })
    await start({ sync: fakeSync(() => { starts++; return starts === 1 ? gate : Promise.resolve() }) })
    expect(starts).toBe(1)
    let settled = false
    const pending = send('/api/library/sync', { method: 'POST' }).then(r => { settled = true; return r })
    await new Promise(r => setTimeout(r, 100))
    expect(settled).toBe(false)
    expect(starts).toBe(1)
    release()
    expect((await pending).status).toBe(200)
    expect(starts).toBe(1)
  })

  it('is refused while an Apply is running', async () => {
    const createStore = () => Object.assign(Object.create(new LocalStore(lib)) as LocalStore, {
      merge: () => new Promise<MergeResult>(() => {}),
    })
    await start({ runClaude: async () => MERGE_REPLY, createStore })
    const run = await untilFinished((await send('/api/optimise', { method: 'POST' })).json().runId)
    const proposal = run.proposals.find((p: { verdict: string }) => p.verdict === 'merge')
    void send('/api/apply', { method: 'POST', body: { proposalId: proposal.id } }).catch(() => {})
    await new Promise(r => setTimeout(r, 100))
    expect((await send('/api/library/sync', { method: 'POST' })).status).toBe(409)
  })

  it('refresh is refused while an Apply is running', async () => {
    const createStore = () => Object.assign(Object.create(new LocalStore(lib)) as LocalStore, {
      merge: () => new Promise<MergeResult>(() => {}),
    })
    await start({ runClaude: async () => MERGE_REPLY, createStore })
    const run = await untilFinished((await send('/api/optimise', { method: 'POST' })).json().runId)
    const proposal = run.proposals.find((p: { verdict: string }) => p.verdict === 'merge')
    void send('/api/apply', { method: 'POST', body: { proposalId: proposal.id } }).catch(() => {})
    await new Promise(r => setTimeout(r, 100))
    const res = await send('/api/refresh', { method: 'POST' })
    expect(res.status).toBe(409)
    expect(res.json().error).toMatch(/Apply/)
  })
})

describe('dashboard server: switch library', () => {
  const configFile = () => join(home, '.claude', 'forge', 'config.json')
  const switchTo = (body: unknown) => send('/api/library/switch', { method: 'POST', body })
  /** An initStore stand-in that writes a local config the way the real one does. */
  const fakeInit = (calls: InitOptions[] = []): typeof initStore => async o => {
    calls.push(o)
    const store = { backend: 'local' as const, path: o.path }
    const old = JSON.parse(await readFile(configFile(), 'utf8'))
    await writeFile(configFile(), JSON.stringify({ ...old, store }))
    return store
  }

  it('refuses bad bodies with the reason', async () => {
    await start({ initStore: fakeInit() })
    for (const body of [
      { backend: 'local', path: 'relative/lessons' },
      { backend: 'git', repo: '-x', path: join(tmp, 'clone') },
      { backend: 'git', repo: 'ext::sh -c touch% /tmp/pwned', path: join(tmp, 'clone') },
    ]) {
      const res = await switchTo(body)
      expect(res.status).toBe(400)
      expect(res.json().error).toMatch(/full path|give the repo/)
    }
  })

  it('switches the store everywhere and clears old proposals', async () => {
    const next = join(tmp, 'next-lib')
    await mkdir(next, { recursive: true })
    await start({ runClaude: async () => MERGE_REPLY, initStore: fakeInit() })
    const run = await untilFinished((await send('/api/optimise', { method: 'POST' })).json().runId)
    const proposal = run.proposals.find((p: { verdict: string }) => p.verdict === 'merge')

    const res = await switchTo({ backend: 'local', path: next })
    expect(res.status).toBe(200)
    expect(res.json()).toEqual({ library: { backend: 'local', path: next, remote: null, url: null, source: 'machine' } })
    const o = (await send('/api/overview')).json()
    expect(o.store.path).toBe(next)
    expect(o.stats.total).toBe(0)
    expect((await send('/api/lessons')).json()).toEqual([])
    expect((await send('/api/apply', { method: 'POST', body: { proposalId: proposal.id } })).status).toBe(404)
  })

  it('an initStore failure answers 400 and keeps the old store', async () => {
    await start({ initStore: async () => { throw new Error('x exists and is not empty') } })
    const res = await switchTo({ backend: 'git', repo: 'o/n', path: join(tmp, 'clone') })
    expect(res.status).toBe(400)
    expect(res.json().error).toBe('x exists and is not empty')
    expect((await send('/api/overview')).json().store.path).toBe(lib)
  })

  it('is refused while Optimise runs, and a second switch is refused while one runs', async () => {
    let release!: () => void
    const optimiseGate = new Promise<void>(r => { release = r })
    const runClaude: RunClaude = async () => { await optimiseGate; return MERGE_REPLY }
    await start({ runClaude, initStore: fakeInit() })
    const started = await send('/api/optimise', { method: 'POST' })
    expect((await switchTo({ backend: 'local', path: join(tmp, 'a') })).status).toBe(409)
    release()
    await untilFinished(started.json().runId)

    let finish!: () => void
    const gate = new Promise<void>(r => { finish = r })
    let entered!: () => void
    const switching = new Promise<void>(r => { entered = r })
    const slow: typeof initStore = async o => { entered(); await gate; return fakeInit()(o) }
    await dash!.close()
    await start({ initStore: slow })
    const first = switchTo({ backend: 'local', path: join(tmp, 'a') })
    await switching
    expect((await switchTo({ backend: 'local', path: join(tmp, 'b') })).status).toBe(409)
    finish()
    expect((await first).status).toBe(200)
  })

  it('calls initStore with force and without create, import or project', async () => {
    const calls: InitOptions[] = []
    await start({ initStore: fakeInit(calls) })
    const clone = join(tmp, 'clone')
    await switchTo({ backend: 'git', repo: 'o/n', path: clone })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ home, repo: 'o/n', path: clone, local: false, force: true })
    expect(calls[0].create).toBeUndefined()
    expect(calls[0].importFrom).toBeUndefined()
    expect(calls[0].projectDir).toBeUndefined()
  })

  /** Starts a switch whose initStore waits until `finish` is called. */
  async function heldSwitch() {
    let finish!: () => void
    const gate = new Promise<void>(r => { finish = r })
    await start({ initStore: async o => { await gate; return fakeInit()(o) } })
    const pending = switchTo({ backend: 'local', path: join(tmp, 'held') })
    await new Promise(r => setTimeout(r, 50))
    return { finish, pending }
  }

  it('refuses a project-roots change while a switch runs, and leaves the config alone', async () => {
    const { finish, pending } = await heldSwitch()
    const before = await readFile(configFile(), 'utf8')
    const res = await send('/api/settings/roots', { method: 'POST', body: { action: 'add', dir: tmp } })
    expect(res.status).toBe(409)
    expect(res.json().error).toMatch(/being switched/)
    expect(await readFile(configFile(), 'utf8')).toBe(before)
    finish()
    expect((await pending).status).toBe(200)
  })

  it('refuses Sync now while a switch runs', async () => {
    const { finish, pending } = await heldSwitch()
    const res = await send('/api/library/sync', { method: 'POST' })
    expect(res.status).toBe(409)
    expect(res.json().error).toMatch(/being switched/)
    finish()
    expect((await pending).status).toBe(200)
  })

  it('uses the store initStore returned when the written config cannot be read back', async () => {
    const roots = join(tmp, 'roots')
    await writeFile(configFile(), JSON.stringify({ store: { backend: 'local', path: lib }, dashboard: { projectRoots: [roots] } }))
    const next = join(tmp, 'next-lib')
    await start({
      initStore: async o => {
        await writeFile(configFile(), JSON.stringify({ store: { backend: 'local', path: o.path }, dashboard: { projectRoots: 'bad' } }))
        return { backend: 'local' as const, path: o.path }
      },
    })
    const res = await switchTo({ backend: 'local', path: next })
    expect(res.status).toBe(200)
    expect((await send('/api/overview')).json().store.path).toBe(next)
    expect((await send('/api/settings')).json()).toEqual({ projectRoots: [roots] })
  })

  it('with the real initStore, a local switch keeps the project roots', async () => {
    const roots = join(tmp, 'roots')
    await writeFile(configFile(), JSON.stringify({ store: { backend: 'local', path: lib }, dashboard: { projectRoots: [roots] } }))
    await start()
    const next = join(tmp, 'next-lib')
    const res = await switchTo({ backend: 'local', path: next })
    expect(res.status).toBe(200)
    expect(res.json().library).toMatchObject({ backend: 'local', path: next, source: 'machine' })
    expect((await send('/api/settings')).json()).toEqual({ projectRoots: [roots] })
    expect(JSON.parse(await readFile(configFile(), 'utf8')).dashboard.projectRoots).toEqual([roots])
    expect((await send('/api/overview')).json().store.path).toBe(next)
  })

  describe('GET /api/explainer', () => {
    it('answers the explainer with the library', async () => {
      await start()
      const r = await send('/api/explainer')
      expect(r.status).toBe(200)
      const body = r.json()
      expect(body.stages.map((s: { id: string }) => s.id)).toContain('scope')
      expect(body.library).toHaveProperty('url')
      expect(body.library.source).toBe('machine')
      expect(body.library.sync).toBeDefined()
    })

    it('answers 500 naming explainer.json when it is missing', async () => {
      await start({ explainerRoot: join(tmp, 'nowhere') })
      const r = await send('/api/explainer')
      expect(r.status).toBe(500)
      expect(r.json().error).toMatch(/explainer\.json/)
      expect(r.json().stages.map((s: { id: string }) => s.id)).toEqual(['scope', 'architecture', 'design', 'build'])
    })
  })
})

describe('dashboard server: companion upgrade', () => {
  const ENTRIES: any[] = JSON.parse(readFileSync(join(__dirname, '..', 'references', 'companions.json'), 'utf8')).companions
  const taste = ENTRIES.find(c => c.name === 'taste-skill')
  const design = ENTRIES.find(c => c.name === 'design-motion-principles')
  const listing = (e: any) => `${e.commit}\trefs/tags/${e.tag}\n`
  const installedAs = async (version: string) => {
    await mkdir(join(home, '.claude', 'plugins'), { recursive: true })
    await writeFile(join(home, '.claude', 'plugins', 'installed_plugins.json'),
      JSON.stringify({ version: 2, plugins: { 'taste-skill@taste-skill': [{ version }] } }))
  }
  const post = (name: unknown) => send('/api/companions/upgrade', { method: 'POST', body: { name } })
  const deps = (over: Partial<DashboardDeps> = {}): Partial<DashboardDeps> => ({
    lsRemote: async repo => listing(ENTRIES.find(c => c.repo === repo)),
    checkoutHead: async () => taste.commit,
    ...over,
  })

  it('says which runners exist, and offers each companion by whether its button can work', async () => {
    await start(deps({ runCli: async () => '', runNpx: null }))
    const o = (await send('/api/overview')).json()
    expect(o.upgradeAvailable).toEqual({ claude: true, npx: false })
    expect(o.companions.find((r: any) => r.name === 'taste-skill')).toMatchObject({ offered: true, action: 'Install' })
    expect(o.companions.find((r: any) => r.name === 'design-motion-principles')).toMatchObject({ offered: false })
  })

  it('answers 404 for an unknown companion, 405 for a GET', async () => {
    await start(deps({ runCli: async () => '', runNpx: async () => '' }))
    expect((await post('nope')).status).toBe(404)
    expect((await post(undefined)).status).toBe(404)
    expect((await send('/api/companions/upgrade')).status).toBe(405)
  })

  it('answers 503 when the needed runner is missing', async () => {
    await start(deps({ runCli: null, runNpx: null }))
    const a = await post('taste-skill')
    expect(a.status).toBe(503)
    expect(a.json().error).toBe('claude CLI not found; run the command yourself')
    const b = await post(design.name)
    expect(b.status).toBe(503)
    expect(b.json().error).toBe('npx not found; run the command yourself')
  })

  it('upgrades by name with the fixed steps and answers with the row read again', async () => {
    const calls: string[][] = []
    await start(deps({
      runCli: async a => { calls.push(a); if (a[1] === 'install') await installedAs(taste.tag.replace(/^v/, '')); return 'ok' },
      runNpx: null,
    }))
    const res = await send('/api/companions/upgrade', { method: 'POST', body: { name: 'taste-skill', upgrade: { npx: ['evil'] } } })
    expect(res.status).toBe(200)
    expect(calls.map(c => c.slice(0, 3).join(' '))).toEqual(['plugin marketplace remove', 'plugin marketplace add', 'plugin install taste-skill@taste-skill'])
    expect(res.json()).toMatchObject({ ok: true, level: 'done', row: { name: 'taste-skill', state: 'current' } })
    expect(res.json().output).toContain('$ claude plugin install taste-skill@taste-skill')
  })

  it('answers 502 with the output when a step fails', async () => {
    await start(deps({ runCli: async a => { if (a[1] === 'install') throw new Error('exited with code 1: boom'); return '' }, runNpx: null }))
    const res = await post('taste-skill')
    expect(res.status).toBe(502)
    expect(res.json().error).toMatch(/boom/)
  })

  it('shares the install lock with Install: 409 while one runs', async () => {
    const cm = loadOptional().find(p => p.name === 'context-mode')!.pin!
    let release: () => void = () => {}
    const gate = new Promise<void>(r => { release = r })
    let onCall: () => void = () => {}
    const called = new Promise<void>(r => { onCall = r })
    await start(deps({
      runCli: async () => { onCall(); await gate; return '' },
      runNpx: null,
      lsRemote: async () => `${cm.commit}\trefs/tags/${cm.tag}\n`,
      checkoutHead: async () => cm.commit,
    }))
    const first = send('/api/optional/install', { method: 'POST', body: { name: 'context-mode' } })
    await called
    const second = await post('taste-skill')
    expect(second.status).toBe(409)
    expect(second.json().error).toMatch(/install or upgrade is still running/)
    release()
    await first
  })

  it('refuses Install while an upgrade runs, and is free again after one that failed', async () => {
    let fail: () => void = () => {}
    const gate = new Promise<void>((_, reject) => { fail = () => reject(new Error('boom')) })
    let onCall: () => void = () => {}
    const called = new Promise<void>(r => { onCall = r })
    await start(deps({ runCli: async () => { onCall(); await gate; return '' }, runNpx: null }))
    const first = post('taste-skill')
    await called
    const second = await send('/api/optional/install', { method: 'POST', body: { name: 'context-mode' } })
    expect(second.status).toBe(409)
    fail()
    expect((await first).status).toBe(502)
    expect((await post('taste-skill')).status).toBe(502) // not 409
  })

  it('answers 409 to Upgrade and Install while the CLI runs one', async () => {
    const calls: string[][] = []
    await start(deps({ runCli: async a => { calls.push(a); return '' }, runNpx: null }))
    await withInstallLock(home, async () => {
      expect((await post('taste-skill')).status).toBe(409)
      expect((await send('/api/optional/install', { method: 'POST', body: { name: 'context-mode' } })).status).toBe(409)
    })
    expect(calls).toEqual([])
    expect((await post('taste-skill')).status).toBe(200)
  })

  it('shows the run while it goes: command lines, output without control codes, then the result', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>(r => { release = r })
    let onCall: () => void = () => {}
    const called = new Promise<void>(r => { onCall = r })
    await start(deps({
      runCli: async (a, onOutput) => {
        if (a[1] === 'marketplace' && a[2] === 'add') { onOutput?.('\x1b[?25l10%\r'); onOutput?.('50%\x1b[?25h\n'); onCall(); await gate }
        return '\x1b[?25lok\x1b[?25h'
      },
      runNpx: null,
    }))
    const progress = async () => (await send('/api/install-progress')).json().run
    expect(await progress()).toBeNull()
    const first = post('taste-skill')
    await called
    const going = await progress()
    expect(going).toMatchObject({ kind: 'companion', name: 'taste-skill', action: 'Install', finished: false })
    expect(going.elapsedMs).toBeGreaterThanOrEqual(0)
    expect(going.output).toContain(`Checking the release tag of ${taste.repo}...\n$ claude plugin marketplace remove taste-skill\n`)
    expect(going.output).toMatch(/\n50%$/)
    release()
    const res = await first
    expect(res.json().output).toContain('\nok\n')
    expect(res.json().output).not.toContain('\x1b')
    expect(await progress()).toMatchObject({ id: going.id, finished: true, level: 'warn', message: res.json().message })
  })

  it('keeps the error of a failed run, also for an optional plugin', async () => {
    const cm = loadOptional().find(p => p.name === 'context-mode')!.pin!
    await start(deps({ runCli: async () => { throw new Error('\x1b[31mboom\x1b[0m') }, runNpx: null, lsRemote: async () => `${cm.commit}\trefs/tags/${cm.tag}\n`, checkoutHead: async () => cm.commit }))
    const res = await send('/api/optional/install', { method: 'POST', body: { name: 'context-mode' } })
    expect(res.status).toBe(502)
    const { run } = (await send('/api/install-progress')).json()
    expect(run).toMatchObject({ kind: 'optional', name: 'context-mode', finished: true, error: res.json().error })
    expect(run.error).toMatch(/\nboom$/)
  })

  it('gives the progress only with the token, and only to GET', async () => {
    await start(deps())
    expect((await send('/api/install-progress', { token: null })).status).toBe(401)
    expect((await send('/api/install-progress', { method: 'POST' })).status).toBe(405)
  })

  it('upgrades a skill through git and npx, from a checkout in the npx folder', async () => {
    const git: string[][] = [], npx: string[][] = []
    const npxDir = join(tmp, 'npx')
    await start(deps({
      runCli: null, runNpx: async a => { npx.push(a); return 'added' }, npxDir,
      runGit: async a => { git.push(a); return a[2] === 'rev-parse' ? design.commit : '' },
    }))
    expect((await post(design.name)).status).toBe(200)
    expect(git[0].at(-1)).toBe(join(npxDir, 'checkout', design.name))
    expect(npx).toEqual([[`skills@${design.upgrade.skills}`, 'add', `./checkout/${design.name}`, '--skill', design.name, '-g', '-a', 'claude-code', '-y']])
  })

  it('answers 409 and runs nothing when the row offers no upgrade', async () => {
    const calls: string[][] = []
    await installedAs(taste.tag.replace(/^v/, ''))
    await start(deps({ runCli: async a => { calls.push(a); return '' }, runNpx: null }))
    const res = await post('taste-skill')
    expect(res.status).toBe(409)
    expect(res.json()).toEqual({ error: 'taste-skill has no upgrade to offer right now; reload the page', code: 'not-offered' })
    expect(calls).toEqual([])
  })

  it('runs the steps for a row that is behind', async () => {
    const calls: string[][] = []
    await installedAs('0.0.1')
    await start(deps({ runCli: async a => { calls.push(a); return '' }, runNpx: null }))
    expect((await post('taste-skill')).status).toBe(200)
    expect(calls.length).toBe(4)
  })
})
