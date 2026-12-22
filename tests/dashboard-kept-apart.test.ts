import { describe, it, expect } from 'vitest'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { keptApartPath, loadKeptApart, pairKey, recordKeptApart, withoutKeptApart } from '../src/dashboard/kept-apart.js'
import { lessonStats } from '../src/dashboard/data.js'
import { suggest, type Proposal } from '../src/dashboard/optimise.js'
import type { Lesson } from '../src/lesson.js'

function lesson(id: string, body: string): Lesson {
  return { id, scope: 'portable', status: 'observed', tags: ['stack:next', 'domain:auth'], body, retired_reason: null, evidence: [{ project: 'p', ref: 'PR #1', date: '2026-10-03' }] }
}
// near-duplicates by wording (as in dashboard-data.test.ts)
const d = lesson('http-client-timeout', 'Set a timeout on every outbound HTTP client. A client with no timeout blocks a worker for hours when the peer hangs.')
const e = lesson('outbound-request-timeouts', 'Give each outbound HTTP request a timeout. Without a timeout, a hung upstream blocks the worker forever.')
const proposal = (verdict: Proposal['verdict'], sources: Lesson[]): Proposal =>
  ({ id: verdict, sources, verdict, reason: 'r', merged: null, warnings: [], droppedTags: [] })

describe('kept apart', () => {
  it('pairKey is the same either way round and changes when a body changes', () => {
    expect(pairKey(d, e)).toBe(pairKey(e, d))
    expect(pairKey(d, e)).not.toBe(pairKey({ ...d, body: d.body + ' More.' }, e))
  })

  it('records distinct and special-case verdicts, not merge or invalid, and loads them back', async () => {
    const home = await mkdtemp(join(tmpdir(), 'kept-apart-'))
    expect((await loadKeptApart(home)).size).toBe(0)
    const f = lesson('third-one', 'Something else entirely.')
    await recordKeptApart(home, [proposal('distinct', [d, e, f]), proposal('merge', [d, f]), proposal('invalid', [e, f])])
    const kept = await loadKeptApart(home)
    expect([...kept].sort()).toEqual([pairKey(d, e), pairKey(d, f), pairKey(e, f)].sort())
    await recordKeptApart(home, [proposal('special-case', [d, e])])
    expect(JSON.parse(await readFile(keptApartPath(home), 'utf8')).pairs).toHaveLength(3)
  })

  it('a kept-apart pair no longer counts as a near-duplicate or goes to Claude again', async () => {
    expect(lessonStats([d, e]).nearDuplicatePairs).toBe(1)
    const kept = new Set([pairKey(d, e)])
    expect(lessonStats([d, e], undefined, kept).nearDuplicatePairs).toBe(0)
    expect(withoutKeptApart([{ a: d, b: e, score: 1 }], kept)).toEqual([])
    let calls = 0
    expect(await suggest([d, e], async () => { calls++; return '{}' }, { kept })).toEqual([])
    expect(calls).toBe(0)
  })

  it('an edited lesson is asked about again', () => {
    const kept = new Set([pairKey(d, e)])
    expect(lessonStats([{ ...d, body: d.body + ' Use .nvmrc.' }, e], undefined, kept).nearDuplicatePairs).toBe(1)
  })
})
