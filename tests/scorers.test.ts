import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FORGE_BLUEPRINT, extendBlueprint } from '../src/blueprint.js'
import { loadScorers, parseScorer, rubricPoints, scorersFor, slugify, validateScorers, ScorerError } from '../src/scorers.js'
import { main } from '../src/cli.js'

const NOW = '2026-12-17T10:00:00.000Z'
const FILE = 'x/scorer.md'

const LABELS = `labels:
  - value: good
    score: 1.0
  - value: bad
    score: 0.3
passingScore: 0.7`
const BODY = '# Rubric\n\n1. **First point.** text\n2. **Second point.** text\n'
const doc = (front: string, body = BODY) => `---\n${front}\n---\n${body}`
const OK = `name: Thing\nstages: [scope]\n${LABELS}`
const parse = (raw: string) => parseScorer(raw, 'x', FILE, 'project')

describe('rubricPoints', () => {
  it('takes the bold name of each numbered point, without its trailing punctuation', () => {
    expect(rubricPoints('1. **Non-goals are decisions.** text\n2. **First release is sliced** more'))
      .toEqual(['Non-goals are decisions', 'First release is sliced'])
    expect(rubricPoints('1. **Named:** text')).toEqual(['Named'])
  })
})

describe('slugify', () => {
  it('lower-cases and dashes a point name', () => {
    expect(slugify('Non-goals are decisions')).toBe('non-goals-are-decisions')
  })
})

describe('parseScorer', () => {
  it('reads a valid scorer', () => {
    const s = parse(doc(OK))
    expect(s).toMatchObject({ slug: 'x', name: 'Thing', stages: ['scope'], passingScore: 0.7, origin: 'project', file: FILE })
    expect(s.points).toEqual(['First point', 'Second point'])
    expect(s.labels).toHaveLength(2)
  })

  it('accepts x- keys', () => {
    expect(() => parse(doc(`${OK}\nx-team: core`))).not.toThrow()
  })

  const rejects = (why: string, raw: string, text: string | RegExp) =>
    it(`rejects ${why}`, () => {
      expect(() => parse(raw)).toThrow(ScorerError)
      expect(() => parse(raw)).toThrow(text)
      expect(() => parse(raw)).toThrow(FILE)
    })

  rejects('a missing name', doc(`stages: [scope]\n${LABELS}`), 'name')
  rejects('an empty body', doc(OK, '\n'), 'rubric')
  rejects('a body with no bold numbered point', doc(OK, '# Rubric\n\nBe good.\n'), 'numbered')
  rejects('duplicate point names', doc(OK, '1. **Same.** a\n2. **Same.** b\n'), 'Same')
  rejects('one label', doc(`name: T\nstages: [scope]\nlabels:\n  - value: good\n    score: 1\npassingScore: 0.7`), 'labels')
  rejects('a duplicate label value', doc(`name: T\nstages: [scope]\nlabels:\n  - value: a\n    score: 1\n  - value: a\n    score: 0.2\npassingScore: 0.7`), 'duplicate')
  rejects('a score of 1.2', doc(`name: T\nstages: [scope]\nlabels:\n  - value: a\n    score: 1.2\n  - value: b\n    score: 0.2\npassingScore: 0.7`), 'score')
  rejects('no label at or above passingScore', doc(`name: T\nstages: [scope]\nlabels:\n  - value: a\n    score: 0.5\n  - value: b\n    score: 0.2\npassingScore: 0.7`), 'at or above')
  rejects('no label below passingScore', doc(`name: T\nstages: [scope]\nlabels:\n  - value: a\n    score: 0.9\n  - value: b\n    score: 0.8\npassingScore: 0.7`), 'below')
  rejects('points whose names make the same slug', doc(OK, '1. **Same point.** a\n2. **Same-point.** b\n'), 'same name')
  rejects('a point whose name has no letters or digits', doc(OK, '1. **!!!** a\n'), 'no letters or digits')
  rejects('samplingRate', doc(`${OK}\nsamplingRate: 100`), 'not accepted')
  rejects('an unknown key', doc(`${OK}\ncolour: red`), 'colour')
})

describe('validateScorers', () => {
  it('rejects a project scorer that reuses a Forge scorer\'s directory name under another name', () => {
    const forge = { ...parse(doc(OK)), name: 'Forge one', slug: 'scope', origin: 'forge' as const, file: 'references/scorers/scope/scorer.md' }
    const mine = { ...parse(doc(OK)), name: 'Mine', slug: 'scope' }
    expect(() => validateScorers([forge, mine], FORGE_BLUEPRINT)).toThrow(/slug/)
  })

  const sc = (name: string, stages: string[]) => ({ ...parse(doc(OK)), name, stages })

  it('rejects a stage that is not in the blueprint', () => {
    expect(() => validateScorers([sc('A', ['nope'])], FORGE_BLUEPRINT)).toThrow(/nope/)
  })
  it('rejects a stage whose outputs are all directories', () => {
    // Forge's build stage also writes CLAUDE.md, so it needs a stage of the project's own to show this.
    const bp = extendBlueprint(FORGE_BLUEPRINT, { version: 1, stages: { assets: { prompt: 'Make assets.', outputs: ['public/img/'] } } })
    expect(() => validateScorers([sc('A', ['assets'])], bp)).toThrow(/assets/)
    expect(() => validateScorers([sc('A', ['build'])], bp)).not.toThrow()
  })
  it('rejects two scorers with one name', () => {
    expect(() => validateScorers([sc('A', ['scope']), sc('A', ['design'])], FORGE_BLUEPRINT)).toThrow(/cannot replace a Forge scorer/)
  })
})

describe("Forge's scorers", () => {
  let root: string, out: string[], err: string[]
  const run = (...argv: string[]) => main(argv, { home: join(root, 'home'), cwd: root, out: s => out.push(s), err: s => err.push(s), now: () => NOW })
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'forge-scorers-')); out = []; err = [] })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  it('are three, for scope, architecture and design, each with at least four points', async () => {
    const all = await loadScorers(root, FORGE_BLUEPRINT)
    expect(all.map(s => s.slug).sort()).toEqual(['architecture', 'design', 'scope'])
    expect(all.every(s => s.origin === 'forge')).toBe(true)
    for (const stage of ['scope', 'architecture', 'design']) {
      const [s, ...more] = scorersFor(all, stage)
      expect(more).toEqual([])
      expect(s.points.length).toBeGreaterThanOrEqual(4)
      expect(s.passingScore).toBe(0.7)
    }
    expect(scorersFor(all, 'build')).toEqual([])
  })

  it('refuse a scorer directory that is not kebab-case', async () => {
    await mkdir(join(root, 'docs/forge/scorers/Bad_Name'), { recursive: true })
    await writeFile(join(root, 'docs/forge/scorers/Bad_Name/scorer.md'), doc(OK))
    await expect(loadScorers(root, FORGE_BLUEPRINT)).rejects.toThrow(/Bad_Name.*kebab-case/)
  })

  it('add to a project\'s own scorers', async () => {
    await mkdir(join(root, 'docs/forge/scorers/mine'), { recursive: true })
    await writeFile(join(root, 'docs/forge/scorers/mine/scorer.md'), doc(OK))
    const all = await loadScorers(root, FORGE_BLUEPRINT)
    expect(all).toHaveLength(4)
    expect(all.find(s => s.slug === 'mine')?.origin).toBe('project')
  })

  it('make flow check fail, naming the file, when a project scorer is invalid', async () => {
    await mkdir(join(root, 'docs/forge/scorers/x'), { recursive: true })
    await writeFile(join(root, 'docs/forge/scorers/x/scorer.md'), doc(`stages: [scope]\n${LABELS}`))
    expect(await run('flow', 'check')).toBe(1)
    expect(err.join('\n')).toContain(join('docs', 'forge', 'scorers', 'x', 'scorer.md'))
  })

  it('are counted by flow check', async () => {
    expect(await run('flow', 'check')).toBe(0)
    expect(out.join('\n')).toContain('3 scorers')
  })
})
