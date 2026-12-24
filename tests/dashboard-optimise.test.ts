import { describe, it, expect } from 'vitest'
import { join } from 'node:path'
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { apply, buildPrompt, claudeRunner, groupPairs, suggest, toProposal, type Proposal, type RunClaude } from '../src/dashboard/optimise.js'
import { serializeLesson, type Lesson } from '../src/lesson.js'
import { LocalStore } from '../src/store/local.js'
import type { SimilarPair } from '../src/similarity.js'

function lesson(id: string, body: string, tags: string[], project: string, status: Lesson['status'] = 'observed'): Lesson {
  return {
    id, scope: 'portable', status, tags, body,
    retired_reason: status === 'retired' ? 'wrong' : null,
    evidence: [{ project, ref: `PR #${id.length}`, date: '2026-10-03' }],
  }
}

const a = lesson('http-client-timeout',
  'Set a timeout on every outbound HTTP client. A client with no timeout blocks a worker for hours when the peer hangs.',
  ['stack:next', 'domain:auth'], 'alpha')
const b = lesson('outbound-request-timeouts',
  'Set a timeout on each outbound HTTP request. Without a timeout, a hung upstream blocks the worker forever.',
  ['stack:next', 'domain:network'], 'beta', 'confirmed')
const c = lesson('verify-webhook-raw-body',
  'Verify webhook signatures over the raw request body. A re-serialized JSON body changes the bytes, so every signature fails.',
  ['stack:go', 'skill:backend'], 'gamma')
const d = lesson('pin-node-version',
  'Pin the Node version in the repo. A different Node on CI breaks the lockfile install.',
  ['stack:node'], 'delta')
const e = lesson('pin-node-engine',
  'Pin the Node engine in package.json. CI with another Node version fails the install.',
  ['stack:node'], 'epsilon')

const pair = (x: Lesson, y: Lesson, score: number): SimilarPair => ({ a: x, b: y, score })

const mergeReply = (over: Record<string, unknown> = {}) => JSON.stringify({
  verdict: 'merge',
  reason: 'Both say: set a timeout on outbound HTTP calls.',
  keep: 'http-client-timeout',
  tags: ['stack:next', 'domain:network'],
  body: 'Set a timeout on every outbound HTTP call. A call with no timeout blocks a worker when the peer hangs.',
  ...over,
})

describe('groupPairs', () => {
  it('joins A–B and B–C into one group, best group first', () => {
    const groups = groupPairs([pair(a, b, 0.9), pair(d, e, 0.7), pair(b, c, 0.5)], 10)
    expect(groups.map(g => g.map(l => l.id).sort())).toEqual([
      [a.id, b.id, c.id].sort(),
      [d.id, e.id].sort(),
    ])
  })
  it('orders groups by their best score, whatever order the pairs come in', () => {
    const groups = groupPairs([pair(b, c, 0.4), pair(d, e, 0.7), pair(a, b, 0.9)], 10)
    expect(groups[0].map(l => l.id).sort()).toEqual([a.id, b.id, c.id].sort())
  })
  it('respects cap', () => {
    const groups = groupPairs([pair(a, b, 0.9), pair(d, e, 0.7), pair(b, c, 0.5)], 1)
    expect(groups).toHaveLength(1)
    expect(groups[0].map(l => l.id).sort()).toEqual([a.id, b.id, c.id].sort())
  })
})

describe('buildPrompt', () => {
  const prompt = buildPrompt([a, b])
  it('carries every lesson in full', () => {
    expect(prompt).toContain(a.id)
    expect(prompt).toContain(a.body)
    expect(prompt).toContain(b.body)
    expect(prompt).toContain('domain:network')
  })
  it('carries the output contract verbatim', () => {
    expect(prompt).toContain('{"verdict":"merge"|"special-case"|"distinct","reason":"…","keep":"<one source id>","tags":["…"],"body":"…"}')
  })
  it('carries dedupe steps 2–3 from skills/lessons/SKILL.md', async () => {
    const skill = await readFile(new URL('../skills/lessons/SKILL.md', import.meta.url), 'utf8')
    const step2 = skill.split(/\r?\n/).find(l => l.startsWith('2. The score only finds candidates'))!
    const step3 = skill.split(/\r?\n/).find(l => l.startsWith('3. For each group to merge'))!
    expect(prompt).toContain(step2)
    expect(prompt).toContain(step3)
    expect(prompt).not.toContain('4. Show each proposed merge')
  })
})

describe('toProposal', () => {
  it('builds the merged lesson from a valid merge reply', () => {
    const p = toProposal([a, b], mergeReply())
    expect(p.verdict).toBe('merge')
    expect(p.error).toBeUndefined()
    expect(p.id).toBeTruthy()
    expect(p.sources).toEqual([a, b])
    expect(p.merged!.id).toBe('http-client-timeout')
    expect(p.merged!.scope).toBe('portable')
    expect(p.merged!.status).toBe(a.status)
    expect(p.merged!.evidence).toEqual(a.evidence)
    expect(p.merged!.retired_reason).toBeNull()
    expect(p.merged!.tags).toEqual(['stack:next', 'domain:network'])
    expect(p.droppedTags).toEqual(['domain:auth'])
    expect(p.warnings).toEqual([])
  })
  it('takes the status and evidence of the kept source, never the reply', () => {
    const p = toProposal([a, b], mergeReply({ keep: b.id, status: 'retired', evidence: [{ project: 'x', ref: 'y', date: '2020-01-01' }] }))
    expect(p.merged!.status).toBe('confirmed')
    expect(p.merged!.evidence).toEqual(b.evidence)
  })
  it('reports style warnings on the merged body', () => {
    const p = toProposal([a, b], mergeReply({ body: 'The timeout is important for clients. Set one.' }))
    expect(p.verdict).toBe('merge')
    expect(p.warnings.length).toBeGreaterThan(0)
  })
  it('accepts a reply wrapped in a code fence', () => {
    expect(toProposal([a, b], '```json\n' + mergeReply() + '\n```').verdict).toBe('merge')
  })

  const junk: [string, string][] = [
    ['not JSON', 'Sure! These two lessons are the same.'],
    ['keep not a source id', mergeReply({ keep: 'some-other-lesson' })],
    ['tag outside known namespaces', mergeReply({ tags: ['stack:next', 'auth'] })],
    ['empty body', mergeReply({ body: '   ' })],
    ['unknown verdict', mergeReply({ verdict: 'maybe' })],
    ['tags not an array', mergeReply({ tags: 'stack:next' })],
  ]
  for (const [name, stdout] of junk) {
    it(`marks ${name} invalid with an error`, () => {
      const p = toProposal([a, b], stdout)
      expect(p.verdict).toBe('invalid')
      expect(p.error).toBeTruthy()
      expect(p.merged).toBeNull()
      expect(p.sources).toEqual([a, b])
    })
  }

  it('gives distinct no merged lesson', () => {
    const p = toProposal([a, c], JSON.stringify({ verdict: 'distinct', reason: 'Different rules.' }))
    expect(p.verdict).toBe('distinct')
    expect(p.reason).toBe('Different rules.')
    expect(p.merged).toBeNull()
    expect(p.droppedTags).toEqual([])
  })
  it('gives special-case no merged lesson, even when the reply carries a body', () => {
    const p = toProposal([a, b], mergeReply({ verdict: 'special-case' }))
    expect(p.verdict).toBe('special-case')
    expect(p.merged).toBeNull()
  })
})

describe('suggest', () => {
  it('turns a failed group into an invalid proposal and goes on', async () => {
    const calls: string[] = []
    const run: RunClaude = async prompt => {
      calls.push(prompt)
      if (calls.length === 1) throw new Error('claude exited with code 1')
      return JSON.stringify({ verdict: 'distinct', reason: 'Different rules.' })
    }
    const progress: [number, number][] = []
    const proposals = await suggest([a, b, c, d, e], run, { min: 0.2, onProgress: (done, total) => progress.push([done, total]) })
    expect(proposals).toHaveLength(2)
    expect(proposals[0].verdict).toBe('invalid')
    expect(proposals[0].error).toContain('claude exited with code 1')
    expect(proposals[1].verdict).toBe('distinct')
    expect(progress).toEqual([[0, 2], [1, 2], [2, 2]])
  })
  it('leaves retired lessons out of every group', async () => {
    const old = lesson('old-http-timeout', a.body, a.tags, 'zeta', 'retired')
    const seen: string[] = []
    const run: RunClaude = async prompt => { seen.push(prompt); return JSON.stringify({ verdict: 'distinct', reason: 'r' }) }
    const proposals = await suggest([a, old], run)
    expect(proposals).toEqual([])
    expect(seen).toEqual([])
  })
  it('stops at cap groups', async () => {
    const run: RunClaude = async () => JSON.stringify({ verdict: 'distinct', reason: 'r' })
    expect(await suggest([a, b, d, e], run, { min: 0.2, cap: 1 })).toHaveLength(1)
  })
})

async function storeWith(...lessons: Lesson[]): Promise<{ dir: string; store: LocalStore }> {
  const dir = await mkdtemp(join(tmpdir(), 'forge-optimise-'))
  const store = new LocalStore(dir)
  for (const l of lessons) await store.write(l)
  return { dir, store }
}

describe('apply', () => {
  it('merges the proposal: source files go, the merged lesson is readable', async () => {
    const { dir, store } = await storeWith(a, b, c)
    const p = toProposal([a, b], mergeReply())
    const result = await apply(p, store)
    expect(result.removed).toEqual([b.id])
    expect((await readdir(dir)).sort()).toEqual([`${a.id}.md`, `${c.id}.md`])
    const merged = await store.read(a.id)
    expect(merged!.body).toBe(p.merged!.body)
    expect(merged!.tags).toEqual(['stack:next', 'domain:network'])
    expect((await store.read(b.id))!.id).toBe(a.id)
  })
  it('stores no duplicate evidence (the kept source is both target and source)', async () => {
    const { store } = await storeWith(a, b)
    await apply(toProposal([a, b], mergeReply()), store)
    const merged = (await store.read(a.id))!
    const keys = merged.evidence.map(ev => `${ev.project}|${ev.ref}|${ev.date}`)
    expect(new Set(keys).size).toBe(keys.length)
    expect(merged.evidence).toHaveLength(2)
  })
  it('checks the sources as the merge finds them, not as a read before it did', async () => {
    const { dir, store } = await storeWith(a, { ...b, body: b.body + ' Edited.' })
    const before = Object.create(store, { read: { value: async (id: string) => [a, b].find(l => l.id === id) ?? null } }) as LocalStore
    before.merge = (into, from, check) => store.merge(into, from, check)
    await expect(apply(toProposal([a, b], mergeReply()), before)).rejects.toThrow('lessons changed since')
    expect((await readdir(dir)).sort()).toEqual([`${a.id}.md`, `${b.id}.md`].sort())
  })
  it('refuses when a source body changed on disk, and writes nothing', async () => {
    const { dir, store } = await storeWith(a, b)
    const p = toProposal([a, b], mergeReply())
    await writeFile(join(dir, `${b.id}.md`), serializeLesson({ ...b, body: b.body + ' Edited.' }), 'utf8')
    const before = await Promise.all([a, b].map(l => readFile(join(dir, `${l.id}.md`), 'utf8')))
    await expect(apply(p, store)).rejects.toThrow('lessons changed since this suggestion — run Optimise again')
    expect((await readdir(dir)).sort()).toEqual([`${a.id}.md`, `${b.id}.md`].sort())
    const after = await Promise.all([a, b].map(l => readFile(join(dir, `${l.id}.md`), 'utf8')))
    expect(after).toEqual(before)
  })
  it('refuses when a source is gone', async () => {
    const { store } = await storeWith(a)
    await expect(apply(toProposal([a, b], mergeReply()), store))
      .rejects.toThrow('lessons changed since this suggestion — run Optimise again')
  })
  it('refuses when a source tag changed', async () => {
    const { store } = await storeWith(a, { ...b, tags: ['stack:next'] })
    await expect(apply(toProposal([a, b], mergeReply()), store))
      .rejects.toThrow('lessons changed since this suggestion — run Optimise again')
  })
  it('refuses a distinct proposal', async () => {
    const { store } = await storeWith(a, c)
    const p = toProposal([a, c], JSON.stringify({ verdict: 'distinct', reason: 'Different rules.' }))
    await expect(apply(p, store)).rejects.toThrow()
    expect(await store.read(c.id)).not.toBeNull()
  })
  it('refuses an invalid proposal', async () => {
    const { store } = await storeWith(a, b)
    const p: Proposal = toProposal([a, b], 'junk')
    await expect(apply(p, store)).rejects.toThrow()
  })
})

describe('claudeRunner', () => {
  it('is null when the claude binary cannot be resolved', () => {
    const deps = { platform: 'win32' as const, env: { PATH: 'C:\\nowhere' }, exists: () => false, npmRoot: () => null, where: () => [] }
    expect(claudeRunner(1000, deps)).toBeNull()
  })
  it('is null on POSIX when claude is not on PATH', () => {
    const deps = { platform: 'linux' as const, env: { PATH: '/usr/bin:/bin' }, exists: () => false, npmRoot: () => null, where: () => [] }
    expect(claudeRunner(1000, deps)).toBeNull()
  })
  it('is a function when the binary exists', () => {
    const deps = { platform: 'linux' as const, env: { PATH: '/usr/bin' }, exists: (p: string) => p === join('/usr/bin', 'claude'), npmRoot: () => null, where: () => [] }
    expect(typeof claudeRunner(1000, deps)).toBe('function')
  })

  /** A spawn stand-in that records its args and replies with a JSON envelope. */
  function fakeSpawn(calls: string[][]) {
    return ((_bin: string, args: readonly string[]) => {
      calls.push([...args])
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill: () => true,
      })
      child.stdin.on('finish', () => {
        child.stdout.end(JSON.stringify({ result: 'ok' }))
        child.stderr.end()
        setImmediate(() => child.emit('close', 0))
      })
      return child
    }) as unknown as typeof import('node:child_process').spawn
  }
  const linuxDeps = (env: Record<string, string>) => ({
    platform: 'linux' as const, env: { PATH: '/usr/bin', ...env },
    exists: (p: string) => p === join('/usr/bin', 'claude'), npmRoot: () => null, where: () => [],
  })

  it('pins the model: sonnet by default', async () => {
    const calls: string[][] = []
    const run = claudeRunner(1000, linuxDeps({}), fakeSpawn(calls))!
    expect(await run('hi')).toBe('ok')
    const i = calls[0].indexOf('--model')
    expect(i).toBeGreaterThan(-1)
    expect(calls[0][i + 1]).toBe('sonnet')
  })
  it('pins the model: FORGE_OPTIMISE_MODEL overrides it', async () => {
    const calls: string[][] = []
    const run = claudeRunner(1000, linuxDeps({ FORGE_OPTIMISE_MODEL: 'opus' }), fakeSpawn(calls))!
    await run('hi')
    expect(calls[0][calls[0].indexOf('--model') + 1]).toBe('opus')
  })
})
