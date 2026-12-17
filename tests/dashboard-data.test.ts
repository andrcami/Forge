import { describe, it, expect } from 'vitest'
import { join } from 'node:path'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createSync, libraryDir, lessonStats, readLibrary } from '../src/dashboard/data.js'
import { serializeLesson, type Lesson } from '../src/lesson.js'

function lesson(id: string, body: string, tags: string[], date: string, status: Lesson['status'] = 'observed'): Lesson {
  return {
    id, scope: 'portable', status, tags, body,
    retired_reason: status === 'retired' ? 'wrong' : null,
    evidence: [{ project: 'p', ref: 'PR #1', date: '2000-01-01' }, { project: 'p', ref: 'PR #2', date }],
  }
}

const a = lesson('http-client-timeout',
  'Set a timeout on every outbound HTTP client. A client with no timeout blocks a worker for hours when the peer hangs.',
  ['stack:next', 'domain:auth'], '2026-10-03')
const b = lesson('outbound-request-timeouts',
  'Give each outbound HTTP request a timeout. Without a timeout, a hung upstream blocks the worker forever.',
  ['stack:next', 'domain:auth'], '2026-10-05', 'confirmed')
const c = lesson('verify-webhook-raw-body',
  'Verify webhook signatures over the raw request body. A re-serialized JSON body changes the bytes, so every signature fails.',
  ['stack:go', 'skill:backend'], '2026-09-01')
const retired = lesson('old-http-timeout',
  'Set a timeout on every outbound HTTP client. A client with no timeout blocks a worker for hours when the peer hangs.',
  ['stack:next', 'domain:auth'], '2026-12-01', 'retired')

describe('libraryDir', () => {
  it('joins path and subdir for git, defaulting to lessons', () => {
    expect(libraryDir({ backend: 'git', path: '/clone' })).toBe(join('/clone', 'lessons'))
    expect(libraryDir({ backend: 'git', path: '/clone', subdir: 'lib' })).toBe(join('/clone', 'lib'))
  })
  it('is the path itself for local', () => {
    expect(libraryDir({ backend: 'local', path: '/lessons' })).toBe('/lessons')
  })
})

describe('lessonStats', () => {
  const s = lessonStats([a, b, c, retired])
  it('counts totals, statuses, tags and stacks', () => {
    expect(s.total).toBe(4)
    expect(s.byStatus).toEqual({ observed: 2, confirmed: 1, retired: 1 })
    expect(s.byTag).toEqual([['domain:auth', 3], ['stack:next', 3], ['skill:backend', 1], ['stack:go', 1]])
    expect(s.byStack).toEqual([['stack:next', 3], ['stack:go', 1]])
  })
  it('counts near-duplicate pairs among active lessons only', () => {
    expect(s.nearDuplicatePairs).toBe(1)
  })
  it('lists the 5 newest active lessons by latest evidence date', () => {
    expect(s.newest).toEqual([
      { id: 'outbound-request-timeouts', date: '2026-10-05' },
      { id: 'http-client-timeout', date: '2026-10-03' },
      { id: 'verify-webhook-raw-body', date: '2026-09-01' },
    ])
  })
  it('reports near-duplicate tags', () => {
    const t = lessonStats([lesson('x-one', 'Alpha beta gamma.', ['stack:docker', 'platform:docker'], '2026-01-01')])
    expect(t.nearDuplicateTags).toEqual([['platform:docker', 'stack:docker']])
  })
})

describe('createSync', () => {
  it('records a failed pull without throwing', async () => {
    const sync = createSync({ backend: 'git', path: '/x', remote: 'r' }, async () => { throw new Error('offline') })
    expect(sync.status().state).toBe('idle')
    await expect(sync.start()).resolves.toBeUndefined()
    expect(sync.status()).toMatchObject({ state: 'failed', error: 'offline' })
    expect(sync.status().at).not.toBeNull()
  })
  it('records done after a successful pull', async () => {
    const sync = createSync({ backend: 'git', path: '/x', remote: 'r' }, async () => {})
    await sync.start()
    expect(sync.status()).toMatchObject({ state: 'done', error: null })
  })
  it('is pulling while the pull runs', async () => {
    let release!: () => void
    const sync = createSync({ backend: 'git', path: '/x', remote: 'r' }, () => new Promise<void>(r => { release = r }))
    const p = sync.start()
    expect(sync.status().state).toBe('pulling')
    release(); await p
    expect(sync.status().state).toBe('done')
  })
  it('local backend is done at once and never pulls', async () => {
    let pulled = false
    const sync = createSync({ backend: 'local', path: '/x' }, async () => { pulled = true })
    await sync.start()
    expect(sync.status().state).toBe('done')
    expect(pulled).toBe(false)
  })
})

describe('createSync edge cases', () => {
  it('git with no remote never pulls and is done', async () => {
    let pulled = false
    const sync = createSync({ backend: 'git', path: '/x' }, async () => { pulled = true })
    await sync.start()
    expect(sync.status()).toMatchObject({ state: 'done', error: null })
    expect(pulled).toBe(false)
  })
  it('overlapping starts share one pull', async () => {
    let calls = 0
    let release!: () => void
    const sync = createSync({ backend: 'git', path: '/x', remote: 'r' }, () => { calls++; return new Promise<void>(r => { release = r }) })
    const p1 = sync.start(), p2 = sync.start()
    expect(p2).toBe(p1)
    release(); await p1
    expect(calls).toBe(1)
    const p3 = sync.start()
    release(); await p3
    expect(calls).toBe(2)
  })
})

describe('readLibrary', () => {
  it('skips a malformed file and reports it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'forge-lib-'))
    await writeFile(join(dir, 'good-one.md'), serializeLesson({ ...c, id: 'good-one' }))
    await writeFile(join(dir, 'bad.md'), '---\nid: Not Kebab\n---\nbody')
    const r = await readLibrary({ backend: 'local', path: dir })
    expect(r.lessons.map(l => l.id)).toEqual(['good-one'])
    expect(r.skipped).toHaveLength(1)
    expect(r.skipped[0].file).toBe('bad.md')
    expect(r.skipped[0].error).toMatch(/id must be kebab-case/)
  })
  it('returns empty for a missing directory', async () => {
    expect(await readLibrary({ backend: 'local', path: join(tmpdir(), 'forge-nope-xyz') })).toEqual({ lessons: [], skipped: [] })
  })
})
