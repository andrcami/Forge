import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, readFile, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main } from '../src/cli.js'
import { loadBlueprint } from '../src/blueprint.js'
import { digestOf } from '../src/scores.js'
import { loadScorers, scorersFor } from '../src/scorers.js'
import type { JudgeRunner } from '../src/judge.js'

let root: string, home: string, out: string[], err: string[]
let prompts: string[]
let runner: JudgeRunner

const NOW = '2026-12-17T10:00:00.000Z'
const io = () => ({ home, cwd: root, out: (s: string) => out.push(s), err: (s: string) => err.push(s), now: () => NOW, judge: runner })
const run = (...argv: string[]) => main(argv, io())
const text = () => out.join('\n')
const stateFile = () => join(root, 'docs', 'forge', 'state.json')
const readJson = async () => JSON.parse(await readFile(stateFile(), 'utf8'))
const writeDoc = async (rel: string, body: string) => {
  await mkdir(join(root, rel, '..'), { recursive: true })
  await writeFile(join(root, rel), body)
}
const writeState = (over: object = {}) =>
  writeDoc('docs/forge/state.json', JSON.stringify({ phase: 'scope', sizeClass: 'product', hasUI: true, approvals: {}, escalation: null, ...over }))

/** A judge that marks the first `met` points of the scope rubric met and the rest unmet, with the given label. */
async function verdictFor(stage: string, label: string, metCount: number) {
  const scorer = scorersFor(await loadScorers(root, await loadBlueprint(root)), stage)[0]
  return JSON.stringify({
    label,
    points: scorer.points.map((point, i) => ({ point, met: i < metCount, note: `note ${i}` })),
    summary: 'because',
  })
}
const reply = (t: string): JudgeRunner => async p => { prompts.push(p); return { text: t, costUsd: 0.01 } }

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'forge-scores-'))
  home = join(root, 'home')
  out = []; err = []; prompts = []
  runner = async () => { throw new Error('the runner should not be called') }
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('forge score — refusals', () => {
  it('refuses without state.json and starts no judge', async () => {
    await writeDoc('docs/forge/scope.md', '# Scope')
    expect(await run('score', 'scope')).toBe(1)
    expect(err.join('\n')).toContain('the scope phase writes state.json first')
    expect(prompts).toEqual([])
  })

  it('refuses a stage skipped for this project with the gate reason', async () => {
    await writeState({ hasUI: false, approvals: { scope: NOW, architecture: NOW } })
    await writeDoc('DESIGN.md', '# Design')
    expect(await run('score', 'design')).toBe(1)
    expect(err.join('\n')).toContain('no user-facing UI')
    expect(prompts).toEqual([])
  })

  it('says there is nothing to grade when no output file exists', async () => {
    await writeState()
    expect(await run('score', 'scope')).toBe(1)
    expect(err.join('\n')).toContain('nothing to grade')
    expect(prompts).toEqual([])
  })

  it('refuses an output that is a symlink to a file outside the project, and sends nothing to the judge', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'forge-outside-'))
    try {
      await writeFile(join(outside, 'secret.md'), 'private key')
      await writeState()
      await mkdir(join(root, 'docs', 'forge'), { recursive: true })
      try { await symlink(join(outside, 'secret.md'), join(root, 'docs', 'forge', 'scope.md'), 'file') } catch { return } // Windows without symlink rights
      expect(await run('score', 'scope')).toBe(1)
      expect(err.join('\n')).toContain('resolves outside the project')
      expect(prompts).toEqual([])
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('is off when machine config says scoring: false, and leaves state alone', async () => {
    await writeState()
    await writeDoc('docs/forge/scope.md', '# Scope')
    await writeDoc('home/.claude/forge/config.json', JSON.stringify({ scoring: false }))
    const before = await readFile(stateFile(), 'utf8')
    expect(await run('score', 'scope')).toBe(0)
    expect(text()).toContain('scoring is off')
    expect(await readFile(stateFile(), 'utf8')).toBe(before)
    expect(prompts).toEqual([])
  })
})

describe('forge score — a stage no scorer grades', () => {
  it('says so, exits 0, starts no judge and leaves state alone', async () => {
    await writeState()
    await writeDoc('docs/forge/blueprint.json', JSON.stringify({ version: 1, stages: { extra: { prompt: 'do it', outputs: ['extra.md'], requires: ['scope'] } } }))
    await writeDoc('extra.md', '# extra')
    await writeState({ approvals: { scope: NOW } })
    const before = await readFile(stateFile(), 'utf8')
    expect(await run('score', 'extra')).toBe(0)
    expect(text()).toContain('no scorer grades extra')
    expect(prompts).toEqual([])
    expect(await readFile(stateFile(), 'utf8')).toBe(before)
  })
})

describe('forge score', () => {
  beforeEach(async () => {
    await writeState()
    await writeDoc('docs/forge/scope.md', '# Scope\nbody')
  })

  it('records the grade, taking the score from the label', async () => {
    runner = reply(await verdictFor('scope', 'thin', 2))
    expect(await run('score', 'scope')).toBe(0)
    const e = (await readJson()).scores.scope['Scope quality']
    expect(e).toMatchObject({ label: 'thin', score: 0.3, passingScore: 0.7, passed: false, summary: 'because', model: 'sonnet', graded: NOW, costUsd: 0.01 })
    expect(e.points).toHaveLength(5)
    expect(e.digest).toMatch(/^[0-9a-f]{64}$/)
    const t = text()
    expect(t).toContain('Scope quality')
    expect(t).toContain('thin')
    expect(t).toContain('0.3')
    expect(t).toMatch(/not passed|fail/i)
    expect(t).toContain('because')
    expect(t).toContain('Surfaces and size class are stated')
    expect(t).toContain('note 4')
  })

  it('keeps what was written to state.json while the judge was running', async () => {
    const verdict = await verdictFor('scope', 'thin', 2)
    runner = async () => {
      const s = await readJson()
      await writeFile(stateFile(), JSON.stringify({
        ...s, approvals: { scope: NOW }, escalation: { reason: 'mid-judge' },
        scores: { architect: { Other: { failed: 'x', graded: NOW } } },
      }))
      return { text: verdict }
    }
    expect(await run('score', 'scope')).toBe(0)
    const s = await readJson()
    expect(s.approvals.scope).toBe(NOW)
    expect(s.escalation).toEqual({ reason: 'mid-judge' })
    expect(s.scores.architect.Other.failed).toBe('x')
    expect(s.scores.scope['Scope quality'].label).toBe('thin')
  })

  it('reports a pass', async () => {
    runner = reply(await verdictFor('scope', 'decisive', 5))
    expect(await run('score', 'scope')).toBe(0)
    expect((await readJson()).scores.scope['Scope quality'].passed).toBe(true)
    expect(text()).toMatch(/pass/i)
  })

  it('records a failed grade and exits 0 when the judge fails twice', async () => {
    runner = reply('not json')
    expect(await run('score', 'scope')).toBe(0)
    const e = (await readJson()).scores.scope['Scope quality']
    expect(e.failed).toContain('invalid twice')
    expect(e.graded).toBe(NOW)
    expect(text()).toMatch(/grade is unavailable/i)
    expect(prompts).toHaveLength(2)
  })

  it('prints json', async () => {
    runner = reply(await verdictFor('scope', 'usable', 3))
    expect(await run('score', 'scope', '--json')).toBe(0)
    expect(JSON.parse(text())['Scope quality'].label).toBe('usable')
  })

  it('gives architecture the scope as context', async () => {
    await writeState({ approvals: { scope: NOW } })
    await writeDoc('docs/forge/architecture.md', '# Architecture')
    runner = reply(await verdictFor('architecture', 'decisive', 5))
    await run('score', 'architecture')
    expect(prompts[0]).toContain('File: docs/forge/scope.md')
    expect(prompts[0]).toContain('File: docs/forge/architecture.md')
    expect(prompts[0].indexOf('docs/forge/architecture.md')).toBeLessThan(prompts[0].indexOf('docs/forge/scope.md'))
  })
})

describe('digestOf', () => {
  it('is the same for LF and CRLF text and for any path order', () => {
    const d = (path: string, text: string) => ({ path, text, role: 'graded' as const })
    expect(digestOf([d('a.md', 'x\ny\n')])).toBe(digestOf([d('a.md', 'x\r\ny\r\n')]))
    expect(digestOf([d('a.md', 'x\ny')])).toBe(digestOf([d('a.md', 'x\ry')]))
    expect(digestOf([d('a.md', '1'), d('B.md', '2')])).toBe(digestOf([d('B.md', '2'), d('a.md', '1')]))
  })
})

describe('forge approve — findings', () => {
  beforeEach(async () => {
    await writeState()
    await writeDoc('docs/forge/scope.md', '# Scope\nbody')
  })

  it('appends a finding for a below-pass grade, with the next line last', async () => {
    runner = reply(await verdictFor('scope', 'thin', 2))
    await run('score', 'scope')
    out = []
    expect(await run('approve', 'scope')).toBe(0)
    const s = await readJson()
    expect(s.approvals.scope).toBe(NOW)
    expect(s.findings).toHaveLength(1)
    expect(s.findings[0]).toMatchObject({ stage: 'scope', scorer: 'Scope quality', scorerSlug: 'scope', label: 'thin', score: 0.3, passingScore: 0.7, approved: NOW, stale: false, harvested: null })
    expect(s.findings[0].unmet.map((u: any) => u.point)).toHaveLength(3)
    const lines = out.join('\n').split('\n')
    expect(lines.at(-1)).toMatch(/^next:/)
    expect(lines.findIndex(l => /finding/i.test(l))).toBeLessThan(lines.length - 1)
  })

  it('a second approval of a below-pass stage appends a second finding', async () => {
    runner = reply(await verdictFor('scope', 'thin', 2))
    await run('score', 'scope')
    expect(await run('approve', 'scope')).toBe(0)
    expect(await run('approve', 'scope')).toBe(0)
    const s = await readJson()
    expect(s.findings).toHaveLength(2)
    expect(s.findings.map((f: any) => f.stage)).toEqual(['scope', 'scope'])
  })

  it('still approves when a scorer file is malformed, and says why', async () => {
    runner = reply(await verdictFor('scope', 'thin', 2))
    await run('score', 'scope')
    await writeDoc('docs/forge/scorers/x/scorer.md', 'not a scorer')
    out = []
    expect(await run('approve', 'scope')).toBe(0)
    expect((await readJson()).approvals.scope).toBe(NOW)
    expect(text()).toMatch(/findings could not be recorded.*scorer\.md/s)
  })

  it('adds no finding for a passing grade', async () => {
    runner = reply(await verdictFor('scope', 'decisive', 5))
    await run('score', 'scope')
    await run('approve', 'scope')
    expect((await readJson()).findings ?? []).toEqual([])
  })

  it('says a changed document makes the score stale, and still records the finding', async () => {
    runner = reply(await verdictFor('scope', 'thin', 2))
    await run('score', 'scope')
    await writeDoc('docs/forge/scope.md', '# Scope\nedited')
    out = []
    await run('approve', 'scope')
    expect(text()).toMatch(/stale/i)
    expect((await readJson()).findings[0].stale).toBe(true)
  })

  it('re-scoring after approval replaces the score but not the findings', async () => {
    runner = reply(await verdictFor('scope', 'thin', 2))
    await run('score', 'scope')
    await run('approve', 'scope')
    runner = reply(await verdictFor('scope', 'decisive', 5))
    await run('score', 'scope')
    const s = await readJson()
    expect(s.scores.scope['Scope quality'].label).toBe('decisive')
    expect(s.findings).toHaveLength(1)
  })
})

describe('forge scores', () => {
  beforeEach(async () => {
    await writeState()
    await writeDoc('docs/forge/scope.md', '# Scope\nbody')
    runner = reply(await verdictFor('scope', 'thin', 2))
    await run('score', 'scope')
    await run('approve', 'scope')
    out = []
  })

  it('lists findings with the portable lesson id, and done marks them harvested', async () => {
    expect(await run('scores', 'findings', '--unharvested', '--json')).toBe(0)
    const list = JSON.parse(text())
    expect(list).toHaveLength(1)
    expect(list[0].unmet[0].lessonId).toBe('scorer-scope-each-core-flow-has-a-check')

    out = []
    await run('scores', 'findings', '--unharvested')
    expect(text()).toContain('scorer-scope-each-core-flow-has-a-check')

    out = []
    expect(await run('scores', 'done', 'scope')).toBe(0)
    expect((await readJson()).findings[0].harvested).toBe(NOW)

    out = []
    await run('scores', 'findings', '--unharvested', '--json')
    expect(JSON.parse(text())).toEqual([])
  })

  it('lists the latest grades', async () => {
    expect(await run('scores', '--json')).toBe(0)
    expect(JSON.parse(text()).scope['Scope quality'].label).toBe('thin')
    out = []
    expect(await run('scores')).toBe(0)
    expect(text()).toContain('Scope quality')
  })
})
