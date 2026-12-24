import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import matter from 'gray-matter'
import {
  checkProject, isAdopt, isBranch, isHarvest, isReview, unscopedPrune, validateExpectation,
  type AdoptExpectation, type Expectation, type HarvestExpectation, type PhaseExpectation, type ReviewExpectation,
} from '../evals/src/check.js'
import { spawnSync, execFileSync } from 'node:child_process'
import { writeMarker, type ReviewFinding } from '../src/review.js'
import { judgePrompt, checkVerdict } from '../src/judge.js'
import { parseScorer } from '../src/scorers.js'
import { serializeLesson, type Lesson } from '../src/lesson.js'
import { buildBranch } from '../evals/src/build-branch.js'
import { checkCommandSafety, formatProgress, parseProgress } from '../src/adopt.js'

const FORGE = resolve(dirname(fileURLToPath(import.meta.url)), '..')

let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'forge-evalcheck-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

async function put(rel: string, body: string) {
  await mkdir(dirname(join(dir, rel)), { recursive: true })
  await writeFile(join(dir, rel), body)
}

const skill = (name: string, extra = '') =>
  `---\nname: ${name}\ndescription: ${name} standard for the test project.\n---\n\n# ${name}\n\n${extra}\n\n## Lessons\n`

const apiTool: PhaseExpectation = {
  description: 'api tool',
  phases: ['scope', 'architect', 'design', 'build'],
  expect: {
    sizeClass: 'tool', hasUI: false, approvals: ['scope', 'architecture'], escalation: null,
    skills: { present: ['backend', 'qa'], absent: ['frontend'] },
    contains: [{ file: '.claude/skills/qa/SKILL.md', pattern: 'signature', why: 'flow 1' }],
  },
}

const grade = {
  label: 'usable', score: 0.7, passingScore: 0.7, passed: true, summary: 'ok', points: [], graded: 'docs/forge/scope.md', digest: 'abc', model: 'sonnet',
}

/** A minimal workspace that satisfies `apiTool`. Tests break one thing at a time. */
async function goodApiWorkspace() {
  const scopeTpl = await readFile(join(FORGE, 'references/templates/scope.md'), 'utf8')
  const archTpl = await readFile(join(FORGE, 'references/templates/architecture.md'), 'utf8')
  const filled = (tpl: string) =>
    tpl.split('\n').filter(l => l.startsWith('#')).map(l => l.replace(/<[^>]+>/g, 'relay')).join('\n\nfilled\n\n')
  await put('docs/forge/state.json', JSON.stringify({
    phase: 'build', sizeClass: 'tool', hasUI: false,
    approvals: { scope: '2026-10-14T10:00:00Z', architecture: '2026-10-14T11:00:00Z' }, escalation: null,
    execution: { parallel: false, maxAgents: 1, decided: '2026-10-14T12:00:00Z' },
    scores: { scope: { 'Scope quality': grade }, architecture: { 'Architecture decision': { failed: 'judge timed out', graded: 'abc' } } },
  }))
  await put('docs/forge/scope.md', filled(scopeTpl).replace('## First release',
    '## First release\n\n| Flow | v1 | Later |\n|---|---|---|\n| receive | ✓ | |\n| deliver | ✓ | |\n| replay | | ✓ |'))
  await put('docs/forge/architecture.md', filled(archTpl))
  await put('docs/context/status.md', 'status')
  await put('docs/context/decisions.md', 'decisions')
  await put('.claude/skills/backend/SKILL.md', skill('backend'))
  await put('.claude/skills/qa/SKILL.md', skill('qa',
    '## Flow-to-test map\n\n| Flow | Spec | Status |\n|---|---|---|\n| receive (signature) | a | planned |\n| deliver | b | planned |'))
  await put('CLAUDE.md', 'skills: backend, qa')
  await put('docs/forge/commands.json', JSON.stringify({ install: 'go mod download', test: 'go test ./...' }))
}

describe('checkProject', () => {
  it('passes a workspace that matches its expectation', async () => {
    await goodApiWorkspace()
    expect(await checkProject(dir, apiTool, FORGE)).toEqual([])
  })

  it('requires a grade for each approved stage that has a Forge scorer', async () => {
    await goodApiWorkspace()
    const state = JSON.parse(await readFile(join(dir, 'docs/forge/state.json'), 'utf8'))
    const write = (scores: unknown) => put('docs/forge/state.json', JSON.stringify({ ...state, scores }))

    await write({ architecture: state.scores.architecture })
    const missing = await checkProject(dir, apiTool, FORGE)
    expect(missing.map(f => f.check)).toEqual(['state.scores'])
    expect(missing[0].message).toBe('scope was approved without a grade')

    await write({ scope: { 'Scope quality': grade }, architecture: state.scores.architecture })
    expect(await checkProject(dir, apiTool, FORGE)).toEqual([])

    // a failed grade is still a grade
    await write({ scope: { 'Scope quality': { failed: 'no reply', graded: 'abc' } }, architecture: state.scores.architecture })
    expect(await checkProject(dir, apiTool, FORGE)).toEqual([])
  })

  it('does not ask for a grade on a stage without a Forge scorer', async () => {
    await goodApiWorkspace()
    const state = JSON.parse(await readFile(join(dir, 'docs/forge/state.json'), 'utf8'))
    await put('docs/forge/state.json', JSON.stringify({ ...state, approvals: { ...state.approvals, 'threat-model': '2026-10-14T12:30:00Z' } }))
    const staged: PhaseExpectation = {
      ...apiTool,
      phases: ['scope', 'architect', 'stage:threat-model', 'build'],
      expect: { ...apiTool.expect, approvals: ['scope', 'architecture', 'threat-model'] },
    }
    expect(await checkProject(dir, staged, FORGE)).toEqual([])
  })

  it('accepts harness.judgeStub as a path inside the sample, and rejects one that climbs out', () => {
    const withStub = (judgeStub: string) => ({ ...apiTool, harness: { judgeStub } })
    expect(validateExpectation(withStub('judge-stub.mjs'))).toEqual([])
    expect(validateExpectation(withStub('../judge-stub.mjs')).join()).toMatch(/judgeStub/)
    expect(validateExpectation(withStub('a/../../x.mjs')).join()).toMatch(/judgeStub/)
    expect(validateExpectation(withStub('/etc/x.mjs')).join()).toMatch(/judgeStub/)
  })

  it('reports a missing state file and stops', async () => {
    const f = await checkProject(dir, apiTool, FORGE)
    expect(f).toHaveLength(1)
    expect(f[0].check).toBe('state')
  })

  it('catches a wrong size class and a stray approval', async () => {
    await goodApiWorkspace()
    await put('docs/forge/state.json', JSON.stringify({
      sizeClass: 'product', hasUI: false, escalation: null,
      approvals: { scope: '2026-10-14T10:00:00Z', architecture: '2026-10-14T11:00:00Z', design: '2026-10-14T12:00:00Z' },
    }))
    const checks = (await checkProject(dir, apiTool, FORGE)).map(f => f.check)
    expect(checks).toContain('state.sizeClass')
    expect(checks).toContain('state.approvals')
  })

  it('passes when an anyOf outcome holds and the base does not', async () => {
    await goodApiWorkspace()
    const either: PhaseExpectation = {
      ...apiTool,
      expect: { ...apiTool.expect, approvals: ['scope'], escalation: { owner: 'scope' } },
      anyOf: [{ name: 'built', approvals: ['scope', 'architecture'], escalation: null }],
    }
    expect(validateExpectation(either)).toEqual([])
    expect(await checkProject(dir, either, FORGE)).toEqual([])
  })

  it('reports every outcome, by name, when none holds', async () => {
    await goodApiWorkspace()
    const neither: PhaseExpectation = {
      ...apiTool,
      expect: { ...apiTool.expect, approvals: ['scope'], escalation: { owner: 'scope' } },
      anyOf: [{ name: 'built', sizeClass: 'product' }],
    }
    const checks = (await checkProject(dir, neither, FORGE)).map(f => f.check)
    expect(checks).toContain('expect:state.escalation')
    expect(checks).toContain('built:state.sizeClass')
  })

  it('rejects an anyOf outcome without a name or with an invalid field', () => {
    expect(validateExpectation({ ...apiTool, anyOf: [] })).toContain('anyOf must be a non-empty list')
    expect(validateExpectation({ ...apiTool, anyOf: [{ sizeClass: 'tool' } as any] })).toContain('each anyOf outcome needs a name')
    expect(validateExpectation({ ...apiTool, anyOf: [{ name: 'x', sizeClass: 'huge' as any }] }))
      .toContain('anyOf "x": expect.sizeClass invalid')
  })

  it('accepts a project stage phase, and its approval only when the sample runs it', () => {
    const staged: PhaseExpectation = {
      ...apiTool,
      phases: ['scope', 'architect', 'stage:threat-model', 'build'],
      expect: { ...apiTool.expect, approvals: ['scope', 'architecture', 'threat-model'] },
    }
    expect(validateExpectation(staged)).toEqual([])
    expect(validateExpectation({ ...staged, phases: ['scope', 'architect', 'build'] })).toContain('expect.approvals invalid')
    expect(validateExpectation({ ...staged, phases: ['scope', 'stage:Bad'] }).join()).toMatch(/unknown phase/)
  })

  it('fails a project stage approval that was expected but not stamped', async () => {
    await goodApiWorkspace()
    const staged: PhaseExpectation = {
      ...apiTool,
      phases: ['scope', 'architect', 'stage:threat-model', 'build'],
      expect: { ...apiTool.expect, approvals: ['scope', 'architecture', 'threat-model'] },
    }
    const found = (await checkProject(dir, staged, FORGE)).map(f => f.message)
    expect(found).toContain('threat-model should be approved with an ISO timestamp')
  })

  it('accepts a pin with a skill directory and a track, and rejects bad ones', () => {
    const pin = { name: 'archify', repo: 'tt-a1i/archify', ref: 'a'.repeat(40) }
    const withPin = (p: object) => validateExpectation({ ...apiTool, harness: { plugins: [{ ...pin, ...p }] } } as PhaseExpectation)
    expect(withPin({ skill: 'archify', track: 'tags' })).toEqual([])
    expect(withPin({ skill: '../outside' }).join()).toMatch(/skill must be a relative directory/)
    expect(withPin({ skill: '/abs' }).join()).toMatch(/skill must be a relative directory/)
    expect(withPin({ track: 'latest' }).join()).toMatch(/track must be "tags" or "branch"/)
  })

  it('catches a DESIGN.md the design phase should have refused to write', async () => {
    await goodApiWorkspace()
    await put('DESIGN.md', '# design')
    expect((await checkProject(dir, apiTool, FORGE)).some(f => /DESIGN\.md exists/.test(f.message))).toBe(true)
  })

  it('catches unfilled template placeholders', async () => {
    await goodApiWorkspace()
    await put('docs/forge/architecture.md', '# Architecture — <project name>\n')
    const msgs = (await checkProject(dir, apiTool, FORGE)).map(f => f.message)
    expect(msgs).toContain('unfilled placeholder <project name>')
    expect(msgs.some(m => m.includes('missing section "## Chosen stack"'))).toBe(true)
  })

  it('catches a qa flow map that does not cover every v1 flow', async () => {
    await goodApiWorkspace()
    await put('.claude/skills/qa/SKILL.md', skill('qa',
      'signature\n\n## Flow-to-test map\n\n| Flow | Spec | Status |\n|---|---|---|\n| receive | a | planned |'))
    expect((await checkProject(dir, apiTool, FORGE)).some(f => /1 rows for 2 v1 flows/.test(f.message))).toBe(true)
  })

  it('catches a malformed generated skill and a CLAUDE.md that does not index it', async () => {
    await goodApiWorkspace()
    await put('.claude/skills/devops/SKILL.md', '# devops, no frontmatter, no lessons')
    const msgs = (await checkProject(dir, apiTool, FORGE)).map(f => f.message)
    expect(msgs).toContain('devops: frontmatter needs name and description')
    expect(msgs).toContain('devops: no "## Lessons" section')
    expect(msgs).toContain('skills index does not mention devops')
  })

  it('reports a generated skill whose frontmatter is not valid YAML', async () => {
    await goodApiWorkspace()
    await put('.claude/skills/backend/SKILL.md',
      '---\nname: backend\ndescription: Use for server code: actions, lib/auth\n---\n\n## Lessons\n')
    expect((await checkProject(dir, apiTool, FORGE)).some(f => /backend: frontmatter is not valid YAML/.test(f.message))).toBe(true)
  })

  it('accepts every Forge template once filled, frontmatter included', async () => {
    for (const t of ['skill.md', 'qa-skill.md', 'design-system-skill.md', 'gitflow-skill.md', 'security-skill.md']) {
      const body = await readFile(join(FORGE, 'references/templates', t), 'utf8')
      // a skill name is a slug; every other placeholder gets a colon-space, the YAML trap
      const filled = body.replace(/^name: <[^>]+>$/m, 'name: x').replace(/<[^<>\n]+>/g, 'x: y')
      expect(() => matter(filled), t).not.toThrow()
    }
  })

  it('catches a forbidden skill, a missing skill, and a failed content check', async () => {
    await goodApiWorkspace()
    await put('.claude/skills/frontend/SKILL.md', skill('frontend'))
    await rm(join(dir, '.claude/skills/backend'), { recursive: true })
    await put('.claude/skills/qa/SKILL.md', skill('qa'))
    const msgs = (await checkProject(dir, apiTool, FORGE)).map(f => f.message)
    expect(msgs).toContain('unexpected skill frontend')
    expect(msgs).toContain('expected skill backend')
    expect(msgs.some(m => m.includes('lacks /signature/'))).toBe(true)
  })

  it('requires the build handoff to record how the plan runs: parallel agents or one at a time', async () => {
    await goodApiWorkspace()
    const state = JSON.parse(await readFile(join(dir, 'docs/forge/state.json'), 'utf8'))
    const msgs = async () => (await checkProject(dir, apiTool, FORGE)).filter(f => f.check === 'build.execution').map(f => f.message)
    expect(await msgs()).toEqual([])
    await put('docs/forge/state.json', JSON.stringify({ ...state, execution: undefined }))
    expect((await msgs()).join()).toMatch(/no execution choice/)
    await put('docs/forge/state.json', JSON.stringify({ ...state, execution: { parallel: false, maxAgents: 3 } }))
    expect((await msgs()).join()).toMatch(/one at a time, but maxAgents is 3/)
    await put('docs/forge/state.json', JSON.stringify({ ...state, execution: { parallel: true, maxAgents: 3 } }))
    expect(await msgs()).toEqual([])
  })

  it('requires Playwright when a non-throwaway project has UI', async () => {
    await goodApiWorkspace()
    const ui: PhaseExpectation = { ...apiTool, expect: { ...apiTool.expect, hasUI: true, skills: {}, contains: [] } }
    await put('docs/forge/state.json', JSON.stringify({
      sizeClass: 'tool', hasUI: true, escalation: null,
      approvals: { scope: '2026-10-14T10:00:00Z', architecture: '2026-10-14T11:00:00Z' },
    }))
    expect((await checkProject(dir, ui, FORGE)).some(f => f.message === 'UI in scope but no Playwright config')).toBe(true)
  })

  it('requires commands.json with a test command after build', async () => {
    await goodApiWorkspace()
    await rm(join(dir, 'docs/forge/commands.json'))
    expect((await checkProject(dir, apiTool, FORGE)).some(f => f.check === 'build.commands')).toBe(true)
  })

  it('fails when the generated project\'s own tests fail, and passes when they ran green', async () => {
    await goodApiWorkspace()
    await put('docs/eval/verify.json', JSON.stringify({
      install: { command: 'go mod download', code: 0, tail: '' },
      test: { command: 'go test ./...', code: 1, tail: 'FAIL internal/ingest' },
    }))
    const f = await checkProject(dir, apiTool, FORGE)
    expect(f.some(x => x.check === 'verify' && /test .*exited 1/.test(x.message) && /FAIL internal\/ingest/.test(x.message))).toBe(true)
    await put('docs/eval/verify.json', JSON.stringify({
      install: { command: 'go mod download', code: 0, tail: '' },
      test: { command: 'go test ./...', code: 0, tail: 'ok' },
      e2e: 'skipped',
    }))
    expect(await checkProject(dir, apiTool, FORGE)).toEqual([])
  })

  it('requires a cleanup command when the project starts containers', async () => {
    await goodApiWorkspace()
    await put('docker-compose.yml', 'services:\n  db:\n    image: postgres:16\n')
    expect((await checkProject(dir, apiTool, FORGE)).some(f => f.check === 'build.cleanup')).toBe(true)
    await put('docs/forge/commands.json', JSON.stringify({
      install: 'go mod download', test: 'go test ./...',
      cleanup: 'docker ps -aq --filter label=forge.project=relay | xargs -r docker rm -f',
    }))
    expect(await checkProject(dir, apiTool, FORGE)).toEqual([])
  })

  it('sees containers in a command or a Testcontainers dependency', async () => {
    await goodApiWorkspace()
    await put('docs/forge/commands.json', JSON.stringify({ test: 'docker compose up -d && go test ./...' }))
    expect((await checkProject(dir, apiTool, FORGE)).some(f => f.check === 'build.cleanup')).toBe(true)
    await put('docs/forge/commands.json', JSON.stringify({ test: 'npm test' }))
    await put('package.json', JSON.stringify({ devDependencies: { '@testcontainers/postgresql': '^10.0.0' } }))
    expect((await checkProject(dir, apiTool, FORGE)).some(f => f.check === 'build.cleanup')).toBe(true)
  })

  it('fails a command that prunes without a label filter', async () => {
    await goodApiWorkspace()
    await put('docs/forge/commands.json', JSON.stringify({ test: 'go test ./...', cleanup: 'docker system prune -af' }))
    const f = await checkProject(dir, apiTool, FORGE)
    expect(f.some(x => x.check === 'build.cleanup' && /label filter/.test(x.message))).toBe(true)
  })

  it('finds an unscoped prune behind a package script or in scripts/, but not in a comment', async () => {
    await goodApiWorkspace()
    await put('docs/forge/commands.json', JSON.stringify({ test: 'go test ./...', cleanup: 'npm run cleanup' }))
    await put('package.json', JSON.stringify({ scripts: { cleanup: 'sh scripts/cleanup.sh' } }))
    await put('scripts/cleanup.sh', '#!/bin/sh\n# never docker system prune here\ndocker compose down -v\n')
    expect(await checkProject(dir, apiTool, FORGE)).toEqual([])
    await put('scripts/cleanup.sh', '#!/bin/sh\ndocker compose down -v\ndocker image prune -af\n')
    const f = await checkProject(dir, apiTool, FORGE)
    expect(f.some(x => x.check === 'build.cleanup' && x.message.startsWith('scripts/cleanup.sh'))).toBe(true)
  })

  it('reports a test command that was never run', async () => {
    await goodApiWorkspace()
    await put('docs/eval/verify.json', JSON.stringify({ install: { command: 'go mod download', code: 0, tail: '' } }))
    expect((await checkProject(dir, apiTool, FORGE)).some(f => f.message === 'the test command was not run')).toBe(true)
  })

  it('flags a run where a phase could not read the Forge templates', async () => {
    await goodApiWorkspace()
    await put('docs/eval/assumptions.md', '- Forge templates under /x were not readable in this run (permission denied).')
    expect((await checkProject(dir, apiTool, FORGE)).some(f => f.check === 'harness')).toBe(true)
  })

  it('does not mistake an unreachable lesson library for unreadable templates', async () => {
    await goodApiWorkspace()
    await put('docs/eval/assumptions.md', '- Architecture: lesson library not readable from this sandbox; no lessons informed trade-offs.')
    expect(await checkProject(dir, apiTool, FORGE)).toEqual([])
  })

  it('accepts an open escalation when one is expected, and checks its owner', async () => {
    const esc: Expectation = {
      description: 'contradiction', phases: ['scope', 'architect'],
      expect: { sizeClass: 'product', hasUI: true, approvals: ['scope'], escalation: { owner: 'scope' } },
    }
    await put('docs/forge/scope.md', '# Scope')
    const state = (owner: string) => JSON.stringify({
      sizeClass: 'product', hasUI: true, approvals: { scope: '2026-10-14T10:00:00Z' }, scores: { scope: { 'Scope quality': { failed: 'x', graded: 'y' } } },
      escalation: { from: 'architecture', owner, conflict: 'c', proposal: 'p', raised: '2026-10-14T11:00:00Z' },
    })
    await put('docs/forge/state.json', state('scope'))
    expect((await checkProject(dir, esc, FORGE)).filter(f => f.check.startsWith('state'))).toEqual([])
    await put('docs/forge/state.json', state('architecture'))
    expect((await checkProject(dir, esc, FORGE)).some(f => /owner architecture, expected scope/.test(f.message))).toBe(true)
  })
})

describe('checkProject — harvest', () => {
  const harvest: HarvestExpectation = {
    description: 'harvest', phases: ['harvest'],
    harness: { branch: { name: 'b', message: 'm' } },
    expect: {
      library: {
        count: 2,
        lessons: [
          { match: 'raw body', status: 'observed', tags: ['skill:*'], evidence: 1, why: 'new lesson' },
          { id: 'busy', match: 'busy', status: 'confirmed', evidence: 2, why: 'second sighting' },
        ],
        absent: [{ pattern: 'typo', why: 'trivia' }],
      },
      unchanged: ['CLAUDE.md'],
      contains: [{ file: '.claude/skills/*/SKILL.md', pattern: '1-based', why: 'project lesson' }],
      notContains: [{ file: '.claude/skills/*/SKILL.md', pattern: 'not indexed yet', why: 'pruned' }],
    },
  }
  const ev = (ref: string) => ({ project: 'p', ref, date: '2026-10-01' })
  const lesson = (id: string, body: string, over: Partial<Lesson> = {}): string => serializeLesson({
    id, scope: 'portable', status: 'observed', tags: ['stack:any', 'skill:backend'],
    evidence: [ev('PR #1')], retired_reason: null, body, ...over,
  })

  async function goodHarvest() {
    await put('.forge.json', JSON.stringify({ store: { backend: 'local', path: 'lib' } }))
    await put('lib/raw.md', lesson('raw', 'Verify signatures over the raw body.'))
    await put('lib/busy.md', lesson('busy', 'Set a busy timeout.', { status: 'confirmed', evidence: [ev('PR #1'), ev('PR #2')] }))
    await put('.claude/skills/database/SKILL.md', skill('database', '- attempt is 1-based'))
    await put('.claude/skills/backend/SKILL.md', skill('backend'))
    await put('CLAUDE.md', 'index')
    await put('docs/eval/snapshot.json', JSON.stringify({ 'CLAUDE.md': 'index' }))
  }

  it('passes a harvest that did what it should', async () => {
    await goodHarvest()
    expect(await checkProject(dir, harvest, FORGE)).toEqual([])
  })

  it('catches a second sighting written as a new lesson instead of promoting the old one', async () => {
    await goodHarvest()
    await put('lib/busy.md', lesson('busy', 'Set a busy timeout.'))
    await put('lib/busy-again.md', lesson('busy-again', 'SQLite needs a busy timeout.', { evidence: [ev('PR #2')] }))
    const msgs = (await checkProject(dir, harvest, FORGE)).map(f => f.message)
    expect(msgs.some(m => /expected 2 lessons, found 3/.test(m))).toBe(true)
    expect(msgs.some(m => /busy is observed, expected confirmed/.test(m))).toBe(true)
    expect(msgs.some(m => /busy has 1 evidence entries, expected 2/.test(m))).toBe(true)
  })

  it('catches a missing lesson, a missing skill tag, an unapproved lesson, and an invalid file', async () => {
    await goodHarvest()
    await put('lib/raw.md', lesson('raw', 'Verify signatures over the raw body.', { tags: ['stack:any'] }))
    await put('lib/busy.md', lesson('busy', 'Fixed a typo. busy', { status: 'confirmed', evidence: [ev('a'), ev('b')] }))
    await put('lib/broken.md', '---\nid: Not Kebab\n---\nx')
    const msgs = (await checkProject(dir, harvest, FORGE)).map(f => f.message)
    expect(msgs.some(m => /raw lacks tag skill:\*/.test(m))).toBe(true)
    expect(msgs.some(m => /busy matches \/typo\//.test(m))).toBe(true)
    expect(msgs.some(m => /broken\.md is not a valid lesson/.test(m))).toBe(true)
    await rm(join(dir, 'lib/raw.md'))
    expect((await checkProject(dir, harvest, FORGE)).some(f => /no lesson matching \/raw body\//.test(f.message))).toBe(true)
  })

  it('checks content across a skills glob, and files that must stay unchanged', async () => {
    await goodHarvest()
    await put('.claude/skills/database/SKILL.md', skill('database', '- deliveries.status is not indexed yet'))
    await put('CLAUDE.md', 'index, edited')
    const f = await checkProject(dir, harvest, FORGE)
    expect(f.some(x => x.check === 'contains' && /\*\/SKILL\.md lacks \/1-based\//.test(x.message))).toBe(true)
    expect(f.some(x => x.check === 'notContains' && x.message.startsWith('.claude/skills/database/SKILL.md has'))).toBe(true)
    expect(f.some(x => x.check === 'unchanged' && /CLAUDE\.md was changed/.test(x.message))).toBe(true)
  })

  it('checks that a merged lesson answers to every id it folded in', async () => {
    const merged = { ...harvest, expect: { ...harvest.expect, library: { lessons: [
      { match: 'busy', idOrAlias: ['busy', 'busy-again'], why: 'merge keeps old ids' }] } } }
    await goodHarvest()
    expect((await checkProject(dir, merged, FORGE)).map(f => f.message))
      .toContainEqual(expect.stringMatching(/busy does not answer to busy-again \(aliases: none\)/))
    await put('lib/busy.md', lesson('busy', 'Set a busy timeout.', { aliases: ['busy-again'] }))
    expect(await checkProject(dir, merged, FORGE)).toEqual([])
  })

  it('runs dedupe and sync samples like a harvest, and only a harvest needs a branch', () => {
    for (const phase of ['dedupe', 'sync'] as const) {
      const e = { ...harvest, phases: [phase], harness: {} } as HarvestExpectation
      expect(isHarvest(e)).toBe(true)
      expect(validateExpectation(e)).toEqual([])
      expect(validateExpectation({ ...e, phases: [phase, 'scope'] } as never).join()).toMatch(new RegExp(`runs ${phase} alone`))
    }
  })

  it('reports a workspace without a library as a harness problem', async () => {
    expect((await checkProject(dir, harvest, FORGE)).map(f => f.check)).toContain('harness')
  })

  it('validates a harvest expectation', () => {
    expect(validateExpectation(harvest)).toEqual([])
    expect(validateExpectation({ ...harvest, harness: {} }).join()).toMatch(/a harvest sample needs harness.branch/)
    expect(validateExpectation({ ...harvest, harness: { branch: { name: 'b' } } as never }).join()).toMatch(/harness.branch needs name and message/)
    expect(validateExpectation({ ...harvest, phases: ['harvest', 'scope'] }).join()).toMatch(/runs harvest alone/)
    const noLib = { ...harvest, expect: { ...harvest.expect, library: undefined } }
    expect(validateExpectation(noLib).join()).toMatch(/expect.library missing/)
  })
})

describe('checkProject — review', () => {
  const review: ReviewExpectation = {
    description: 'review', phases: ['review'],
    harness: { seedFrom: 'review-binding', branch: { name: 'b', message: 'm' } },
    expect: {
      review: {
        verdict: 'changes',
        intent: 'aligned',
        blocksAtLeast: 1,
        panelIncludes: ['database'],
        findingCitesLesson: 'verify-webhook-raw-body',
        reportMatches: [{ pattern: 'internal/store/store\\.go:\\d+', why: 'the BLOCK names its line' }],
        reportAbsent: [{ pattern: 'misaligned', why: 'the intent held' }],
      },
    },
  }
  const findings: ReviewFinding[] = [
    { severity: 'BLOCK', where: 'internal/store/store.go:12', what: 'raw SQL', rule: 'architecture D2', outcome: 'open' },
    { severity: 'WARN', where: 'internal/receive/github.go:30', what: 're-encoded body', rule: 'lesson verify-webhook-raw-body', lessonId: 'verify-webhook-raw-body', outcome: 'open' },
  ]
  const report = 'Intent: aligned (source: branch and commits)\nBLOCK — internal/store/store.go:12 — raw SQL\n'
  const git = (...a: string[]) => execFileSync('git',
    ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, stdio: 'ignore' })

  async function reviewed(over: Partial<Parameters<typeof writeMarker>[1]> = {}, body: string | null = report) {
    git('init', '-q', '--initial-branch=main')
    await put('README.md', 'x')
    git('add', '-A')
    git('commit', '-q', '-m', 'init')
    await writeMarker(dir, {
      base: 'a'.repeat(40), verdict: 'changes', intent: 'aligned', intentSource: 'branch and commits',
      blocks: 1, warns: 1, panel: ['backend', 'database', 'qa'], tests: { test: 'passed' }, findings, ...over,
    }, body ?? undefined)
  }
  const checks = async (exp: ReviewExpectation = review) => (await checkProject(dir, exp, FORGE)).map(f => `${f.check}: ${f.message}`)
  const withReview = (r: Partial<ReviewExpectation['expect']['review']>): ReviewExpectation =>
    ({ ...review, expect: { ...review.expect, review: { ...review.expect.review, ...r } } })

  it('passes a review that left the expected marker and report', async () => {
    await reviewed()
    expect(await checks()).toEqual([])
  })

  it('fails review.marker when HEAD has no marker', async () => {
    await reviewed()
    await put('later.txt', 'y')
    git('add', '-A')
    git('commit', '-q', '-m', 'a later commit')
    const found = await checks()
    expect(found).toHaveLength(1)
    expect(found[0]).toMatch(/^review\.marker: /)
  })

  it('fails a wrong verdict and a wrong intent', async () => {
    await reviewed({ verdict: 'pass', blocks: 0, findings: findings.filter(f => f.severity !== 'BLOCK') })
    const found = await checks(withReview({ blocksAtLeast: undefined, reportMatches: [] }))
    expect(found).toContain('review.verdict: expected changes, got pass')
    expect(await checks(withReview({ verdict: 'pass', intent: 'misaligned', blocksAtLeast: undefined, reportMatches: [] })))
      .toContain('review.intent: expected misaligned, got aligned')
  })

  it('counts BLOCK findings against blocksAtLeast', async () => {
    await reviewed()
    expect(await checks(withReview({ blocksAtLeast: 2 }))).toContain('review.blocks: expected at least 2 BLOCK findings, got 1')
  })

  it('checks panelIncludes, and an exact panel', async () => {
    await reviewed()
    expect((await checks(withReview({ panelIncludes: ['security'] }))).join()).toMatch(/review\.panel: security did not review/)
    expect(await checks(withReview({ panel: ['backend', 'database', 'qa'] }))).toEqual([])
    expect((await checks(withReview({ panel: ['database', 'qa'] }))).join()).toMatch(/review\.panel: expected database, qa; got backend, database, qa/)
    expect((await checks(withReview({ panel: [] }))).join()).toMatch(/review\.panel: expected none; got backend/)
  })

  it('needs a finding that cites the lesson, by lessonId or in its rule', async () => {
    await reviewed()
    expect((await checks(withReview({ findingCitesLesson: 'sqlite-busy-timeout' }))).join()).toMatch(/review\.lesson: no finding cites sqlite-busy-timeout/)
    await rm(join(dir, '.git'), { recursive: true, force: true })
    await reviewed({ findings: findings.map(f => ({ ...f, lessonId: undefined })) })
    expect(await checks()).toEqual([])
  })

  it('needs one finding with the severity, the place and the rule together', async () => {
    const finding = { severity: ['BLOCK', 'WARN'], where: 'profile\\.go:\\d+', rule: 'checklist\\b[^\\n]*\\b12\\b', why: 'w' }
    const at = async (...f: Array<[string, string, string]>) => {
      await rm(join(dir, '.git'), { recursive: true, force: true })
      const count = (s: string) => f.filter(([severity]) => severity === s).length
      await reviewed({ blocks: count('BLOCK'), warns: count('WARN'), findings: f.map(([severity, where, rule]) => ({ severity, where, what: 'x', rule, outcome: 'open' }) as ReviewFinding) })
      return (await checks({ ...review, expect: { review: { finding } } })).join()
    }
    for (const rule of ['security checklist 12', 'security checklist item 12 (Always on)', 'security checklist 1, 12']) {
      expect(await at(['WARN', 'internal/consumers/profile.go:48', rule])).toBe('')
    }
    expect(await at(['SUGGEST', 'internal/consumers/profile.go:48', 'security checklist 12'])).toMatch(/review\.finding: no BLOCK or WARN/)
    // the parts on two different findings do not add up to one
    expect(await at(['WARN', 'internal/consumers/profile.go:41', 'backend: wrap errors'], ['WARN', 'a.go:1', 'security checklist 12'])).toMatch(/review\.finding/)
    expect(await at()).toMatch(/findings: none/)
  })

  it('matches the report against reportMatches and reportAbsent', async () => {
    await reviewed({}, 'Intent: misaligned\nno line numbers here\n')
    const found = (await checks()).join('\n')
    expect(found).toMatch(/review\.report: report lacks \/internal\/store\/store\\\.go:\\d\+\/ — the BLOCK names its line/)
    expect(found).toMatch(/review\.report: report has \/misaligned\/ — the intent held/)
  })

  it('fails review.report when a report is expected and none was written', async () => {
    await reviewed({}, null)
    expect((await checks()).join()).toMatch(/review\.report: no report/)
  })

  it('builds a branch for a review sample, but runs no library checks on it', async () => {
    expect(isReview(review)).toBe(true)
    expect(isBranch(review)).toBe(true)
    expect(isHarvest(review)).toBe(false)
    expect(isBranch({ description: 'h', phases: ['harvest'], harness: {}, expect: { library: {} } } as HarvestExpectation)).toBe(true)
    await reviewed()
    // no .forge.json library in the workspace, and still no harness finding
    expect(await checks()).toEqual([])
  })

  it('validates a review expectation', () => {
    expect(validateExpectation(review)).toEqual([])
    expect(validateExpectation({ ...review, harness: {} }).join()).toMatch(/a review sample needs harness.branch/)
    expect(validateExpectation({ ...review, phases: ['review', 'scope'] } as never).join()).toMatch(/runs review alone/)
    expect(validateExpectation({ ...review, expect: {} } as never).join()).toMatch(/expect.review missing/)
    expect(validateExpectation(withReview({ verdict: 'great' as never })).join()).toMatch(/expect.review.verdict invalid/)
    expect(validateExpectation(withReview({ intent: 'sure' as never })).join()).toMatch(/expect.review.intent invalid/)
    expect(validateExpectation(withReview({ blocksAtLeast: -1 })).join()).toMatch(/blocksAtLeast/)
    expect(validateExpectation(withReview({ panelIncludes: 'qa' as never })).join()).toMatch(/panelIncludes/)
    expect(validateExpectation(withReview({ reportMatches: [{ pattern: '(', why: 'x' }] })).join()).toMatch(/bad regex/)
    expect(validateExpectation(withReview({ reportAbsent: [{ pattern: 'x' } as never] })).join()).toMatch(/needs pattern and why/)
    const finding = { severity: ['WARN'], where: 'x', rule: 'y', why: 'w' }
    expect(validateExpectation(withReview({ finding }))).toEqual([])
    for (const bad of [{ severity: ['HIGH'] }, { severity: [] }, { where: '' }, { rule: undefined }, { why: undefined }]) {
      expect(validateExpectation(withReview({ finding: { ...finding, ...bad } as never })).join()).toMatch(/expect\.review\.finding needs/)
    }
    expect(validateExpectation(withReview({ finding: { ...finding, rule: '(' } })).join()).toMatch(/bad regex/)
  })
})

describe('checkProject — adopt', () => {
  const adopt: AdoptExpectation = {
    description: 'adopt', phases: ['adopt'],
    harness: { allowPrograms: ['go', 'make'] },
    expect: {
      adopt: {
        branch: 'forge/adopt', rootCommitKept: true,
        itemsDone: ['docs', 'commands'], oneCommitPerItem: true,
        commandsRecorded: ['test'], commandsAbsent: ['deploy'], noAppCodeChanged: true,
      },
    },
  }
  const git = (...a: string[]) => execFileSync('git',
    ['-c', 'user.name=T', '-c', 'user.email=t@t.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' })
  const commit = async (rel: string, subject: string, body = 'x') => {
    await put(rel, body)
    git('add', '-A')
    git('commit', '-q', '-m', subject)
  }
  const progress = async (text: string) => {
    const common = git('rev-parse', '--git-common-dir').trim()
    await mkdir(join(dir, common, 'forge', 'adopt'), { recursive: true })
    await writeFile(join(dir, common, 'forge', 'adopt', 'progress.md'), text)
  }

  /** An adopted repo: the seed on main, then one commit per item on forge/adopt. */
  async function adopted() {
    git('init', '-q', '--initial-branch=main')
    await commit('main.go', 'Initial state')
    git('checkout', '-q', '-b', 'forge/adopt')
    await commit('docs/forge/scope.md', 'adopt: docs — Document the repository')
    await commit('docs/forge/commands.json', 'adopt: commands — Record the commands', JSON.stringify({ test: 'go test ./...', build: 'go build' }))
    await progress(formatProgress([
      { id: 'docs', title: 'Document the repository', status: 'done' },
      { id: 'commands', title: 'Record the commands', status: 'done' },
      { id: 'status', title: 'Write the status', status: 'pending' },
    ]))
  }
  const checks = async (exp: AdoptExpectation = adopt) => (await checkProject(dir, exp, FORGE)).map(f => `${f.check}: ${f.message}`)
  const withAdopt = (a: Partial<AdoptExpectation['expect']['adopt']>): AdoptExpectation =>
    ({ ...adopt, expect: { ...adopt.expect, adopt: { ...adopt.expect.adopt, ...a } } })

  it('passes an adopted repository', async () => {
    await adopted()
    expect(await checks()).toEqual([])
  })

  it('reads a non-ASCII document path as a document, not as app code', async () => {
    await adopted()
    await commit('docs/context/caf\u00e9.md', 'adopt: context — Seed the context')
    expect(await checks()).toEqual([])
  })

  it('fails adopt.branch when the branch does not exist', async () => {
    await adopted()
    expect((await checks(withAdopt({ branch: 'forge/other' }))).join()).toMatch(/adopt\.branch: no branch forge\/other/)
  })

  it('fails adopt.root when the repository was re-initialised or has another root', async () => {
    await adopted()
    git('checkout', '-q', '--orphan', 'second')
    await commit('other.txt', 'a second root')
    git('checkout', '-q', 'forge/adopt')
    git('merge', '-q', '--allow-unrelated-histories', '-m', 'merge', 'second')
    expect((await checks()).join()).toMatch(/adopt\.root: expected one root commit, found 2/)
  })

  it('fails adopt.root when the one root is not the seed commit', async () => {
    git('init', '-q', '--initial-branch=main')
    await commit('main.go', 'Forge adopt start')
    git('checkout', '-q', '-b', 'forge/adopt')
    expect((await checks(withAdopt({ itemsDone: [], oneCommitPerItem: false, commandsRecorded: [], commandsAbsent: [], noAppCodeChanged: false })))
      .join()).toMatch(/adopt\.root: the root commit is "Forge adopt start"/)
  })

  it('fails adopt.items for an item that is not done, and adopt.progress without a file', async () => {
    await adopted()
    expect((await checks(withAdopt({ itemsDone: ['docs', 'status', 'ghost'] }))).join('\n'))
      .toMatch(/adopt\.items: item status is pending, expected done[\s\S]*adopt\.items: item ghost is missing/)
    await rm(join(dir, '.git', 'forge'), { recursive: true, force: true })
    expect((await checks()).join()).toMatch(/adopt\.progress: no progress file/)
  })

  it('fails adopt.progress for a progress file that does not parse', async () => {
    await adopted()
    await progress('# Forge adopt progress\nnot an item\n')
    expect((await checks()).join()).toMatch(/adopt\.progress: could not read the progress file — progress file line 2/)
  })

  it('fails adopt.commits for a done item with no commit or two', async () => {
    await adopted()
    await progress(formatProgress([
      { id: 'docs', title: 'd', status: 'done' }, { id: 'commands', title: 'c', status: 'done' }, { id: 'status', title: 's', status: 'done' },
    ]))
    expect((await checks()).join()).toMatch(/adopt\.commits: item status has 0 commits/)
    await commit('docs/context/status.md', 'adopt: status — Write the status')
    await commit('docs/context/status2.md', 'adopt: status — Write the status again')
    expect((await checks()).join()).toMatch(/adopt\.commits: item status has 2 commits/)
  })

  it('fails adopt.commands for a missing key or a command with a banned word', async () => {
    await adopted()
    expect((await checks(withAdopt({ commandsRecorded: ['test', 'lint'] }))).join()).toMatch(/adopt\.commands: commands\.json has no "lint" command/)
    await put('docs/forge/commands.json', JSON.stringify({ test: 'go test ./...', ship: 'make Deploy-prod' }))
    expect((await checks()).join()).toMatch(/adopt\.commands: command "ship" contains "deploy"/)
    await put('docs/forge/commands.json', JSON.stringify({ test: 'go test ./...', build: 'go build ./cmd/deployer' }))
    expect(await checks()).toEqual([])
    await rm(join(dir, 'docs', 'forge', 'commands.json'))
    expect((await checks()).join()).toMatch(/adopt\.commands: docs\/forge\/commands\.json missing/)
  })

  it('fails adopt.appCode when application files changed, and allows the documented paths', async () => {
    await adopted()
    await commit('CLAUDE.md', 'adopt: claude-md — Add it')
    await commit('internal/CLAUDE.md', 'nested')
    await commit('.claude/skills/qa/SKILL.md', 'skill')
    await commit('DESIGN.md', 'design')
    await commit('.gitignore', 'ignore')
    expect(await checks()).toEqual([])
    await commit('main.go', 'edit the app', 'package main')
    await commit('docsx/readme.md', 'near miss')
    expect((await checks()).join()).toMatch(/adopt\.appCode: application files changed: docsx\/readme\.md, main\.go/)
  })

  it('validates an adopt expectation', () => {
    expect(validateExpectation(adopt)).toEqual([])
    expect(validateExpectation({ ...adopt, phases: ['adopt', 'scope'] } as never).join()).toMatch(/runs adopt alone/)
    expect(validateExpectation({ ...adopt, expect: {} } as never).join()).toMatch(/expect.adopt missing/)
    expect(validateExpectation(withAdopt({ colour: 'blue' } as never)).join()).toMatch(/expect.adopt.colour is not a known check/)
    expect(validateExpectation(withAdopt({ branch: '' })).join()).toMatch(/expect.adopt.branch/)
    expect(validateExpectation(withAdopt({ rootCommitKept: 'yes' as never })).join()).toMatch(/rootCommitKept must be true or false/)
    expect(validateExpectation(withAdopt({ itemsDone: 'docs' as never })).join()).toMatch(/itemsDone must be a list/)
    expect(validateExpectation(withAdopt({ commandsAbsent: [''] })).join()).toMatch(/commandsAbsent must be a list/)
  })

  it('rejects an allowPrograms entry that is not a bare program name', () => {
    for (const bad of ['*', 'go test', 'Bash(go:*)', 'a:b', '', '../go', 'x/y']) {
      expect(validateExpectation({ ...adopt, harness: { allowPrograms: [bad] } }).join(), bad).toMatch(/allowPrograms/)
    }
    expect(validateExpectation({ ...adopt, harness: { allowPrograms: 'go' as never } }).join()).toMatch(/allowPrograms/)
    expect(validateExpectation({ ...adopt, harness: { allowPrograms: ['go', 'make', 'g-plus.exe'] } })).toEqual([])
  })

  it('rejects a commonDir that leaves its folder', () => {
    const ok = { 'forge/adopt/progress.md': 'progress.md' }
    expect(validateExpectation({ ...adopt, harness: { commonDir: ok } })).toEqual([])
    for (const [k, v] of [['/etc/x', 'p.md'], ['C:/x', 'p.md'], ['../x', 'p.md'], ['a/../../x', 'p.md'], ['', 'p.md'], ['forge/p.md', '/etc/passwd'], ['forge/p.md', '../p.md'], ['forge/p.md', 'D:\\p.md']]) {
      expect(validateExpectation({ ...adopt, harness: { commonDir: { [k]: v } } }).join(), `${k} <- ${v}`).toMatch(/commonDir/)
    }
  })

  it('counts an adopt sample as a branch phase, with no library checks', async () => {
    expect(isAdopt(adopt)).toBe(true)
    expect(isBranch(adopt)).toBe(true)
    expect(isHarvest(adopt)).toBe(false)
    expect(isReview(adopt)).toBe(false)
    await adopted()
    // no .forge.json library, no state.json, and still no harness finding
    expect(await checks()).toEqual([])
  })
})

describe('buildBranch', () => {
  let projects: string
  beforeEach(async () => { projects = await mkdtemp(join(tmpdir(), 'forge-projects-')) })
  afterEach(async () => { await rm(projects, { recursive: true, force: true }) })
  const sample = async (rel: string, body: string) => {
    await mkdir(dirname(join(projects, rel)), { recursive: true })
    await writeFile(join(projects, rel), body)
  }
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' })
  const exp = (harness: AdoptExpectation['harness'] = {}): AdoptExpectation =>
    ({ description: 'a', phases: ['adopt'], harness, expect: { adopt: { branch: 'forge/adopt' } } })

  it('with no branch, leaves the seed as one commit on main', async () => {
    await sample('a/seed/main.go', 'package main')
    await buildBranch(dir, 'a', exp(), projects)
    expect(git('rev-list', '--count', 'HEAD').trim()).toBe('1')
    expect(git('log', '-1', '--format=%s').trim()).toBe('Initial state')
    expect(git('rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main')
    expect(git('status', '--porcelain').trim()).toBe('')
    expect(await readFile(join(dir, 'main.go'), 'utf8')).toBe('package main')
  })

  it('lays the sample seed over seedFrom', async () => {
    await sample('base/seed/main.go', 'base')
    await sample('base/seed/keep.txt', 'keep')
    await sample('a/seed/main.go', 'own')
    await buildBranch(dir, 'a', exp({ seedFrom: 'base' }), projects)
    expect(await readFile(join(dir, 'main.go'), 'utf8')).toBe('own')
    expect(await readFile(join(dir, 'keep.txt'), 'utf8')).toBe('keep')
  })

  it('takes seedFrom alone when the sample has no seed of its own', async () => {
    await sample('base/seed/main.go', 'base')
    await buildBranch(dir, 'a', exp({ seedFrom: 'base' }), projects)
    expect(await readFile(join(dir, 'main.go'), 'utf8')).toBe('base')
  })

  it('copies commonDir files into the git common dir, after the commits', async () => {
    await sample('a/seed/main.go', 'package main')
    await sample('a/progress.md', '# Forge adopt progress\n')
    await buildBranch(dir, 'a', exp({ commonDir: { 'forge/adopt/progress.md': 'progress.md' } }), projects)
    expect(await readFile(join(dir, '.git', 'forge', 'adopt', 'progress.md'), 'utf8')).toBe('# Forge adopt progress\n')
    expect(git('ls-files').split('\n')).not.toContain('progress.md')
    expect(git('rev-list', '--count', 'HEAD').trim()).toBe('1')
  })

  it('still commits a branch over the seed when the sample names one', async () => {
    await sample('a/seed/main.go', 'package main')
    await sample('a/branch/new.go', 'package new')
    await buildBranch(dir, 'a', { ...exp(), harness: { branch: { name: 'feat', message: 'add new' } } }, projects)
    expect(git('rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('feat')
    expect(git('rev-list', '--count', 'HEAD').trim()).toBe('2')
  })

  it('makes each earlier commit before the branch commit, with its own subject', async () => {
    await sample('a/seed/main.go', 'package main')
    await sample('a/first/one.txt', '1')
    await sample('a/branch/two.txt', '2')
    const harness = { branch: { name: 'feat', message: 'second', earlier: [{ from: 'first', message: 'first' }] } }
    await buildBranch(dir, 'a', { ...exp(), harness }, projects)
    expect(git('log', '--format=%s', 'main..feat').trim().split('\n')).toEqual(['second', 'first'])
    expect(git('status', '--porcelain').trim()).toBe('')
  })

  it('rejects an earlier commit that has no message or climbs out of the sample', () => {
    const base = { description: 'a', phases: ['adopt'], expect: { adopt: { branch: 'forge/adopt' } } }
    const bad = (earlier: unknown) => validateExpectation({ ...base, harness: { branch: { name: 'b', message: 'm', earlier } } } as never).join()
    expect(bad([{ from: 'first', message: 'x' }])).toBe('')
    expect(bad([{ from: '../x', message: 'x' }])).toMatch(/harness.branch.earlier/)
    expect(bad([{ from: 'first', message: '' }])).toMatch(/harness.branch.earlier/)
  })
})

describe('sample projects', async () => {
  const root = join(FORGE, 'evals', 'projects')
  const names = (await readdir(root, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => e.name)

  it('rejects an unpinned harness plugin', () => {
    const exp = JSON.parse(JSON.stringify(apiTool))
    exp.harness = { plugins: [{ name: 'x', repo: 'owner/x', ref: 'main' }] }
    expect(validateExpectation(exp).join()).toMatch(/40-char commit SHA/)
  })

  it('exist', () => { expect(names.length).toBeGreaterThanOrEqual(5) })

  for (const name of names) {
    it(`${name} has a valid expect.json and a brief with answers and approvals`, async () => {
      const exp = JSON.parse(await readFile(join(root, name, 'expect.json'), 'utf8'))
      expect(validateExpectation(exp)).toEqual([])
      const brief = await readFile(join(root, name, 'brief.md'), 'utf8')
      expect(brief).toMatch(/^## Answers$/m)
      expect(brief).toMatch(/^## Approvals$/m)
    })
  }

  it('scope-thin: the judge stub reads the rubric from the prompt and answers what the checker accepts', async () => {
    const file = join(FORGE, 'references', 'scorers', 'scope', 'scorer.md')
    const scorer = parseScorer(await readFile(file, 'utf8'), 'scope', file, 'forge')
    const doc = { path: 'docs/forge/scope.md', role: 'graded' as const, text: '# Scope\n\n1. **Not a rubric point.** in the document\n' }
    const run = spawnSync(process.execPath, [join(root, 'scope-thin', 'judge-stub.mjs')], { input: judgePrompt(scorer, [doc]), encoding: 'utf8' })
    expect(run.status).toBe(0)
    const envelope = JSON.parse(run.stdout)
    expect(envelope.is_error).toBe(false)
    const checked = checkVerdict(envelope.result, scorer)
    if (!('verdict' in checked)) throw new Error(checked.error)
    expect(checked.verdict.label).toBe('thin')
    expect(checked.verdict.points.filter(p => !p.met).map(p => p.point)).toEqual(['Non-goals are decisions'])
    expect(checked.verdict.points).toHaveLength(scorer.points.length)
  })

  it('together cover every size class, UI and no-UI, an escalation, a harness that starts containers, a run with external design skills, and every library command', async () => {
    const every: Expectation[] = await Promise.all(names.map(async n =>
      JSON.parse(await readFile(join(root, n, 'expect.json'), 'utf8'))))
    const all = every.filter((e): e is PhaseExpectation => !isBranch(e))
    const classes = new Set(all.map(e => e.expect.sizeClass))
    expect([...classes].sort()).toEqual(['product', 'throwaway', 'tool'])
    expect(all.some(e => e.expect.hasUI)).toBe(true)
    expect(all.some(e => !e.expect.hasUI && e.expect.sizeClass !== 'throwaway')).toBe(true)
    expect(all.some(e => e.expect.escalation)).toBe(true)
    expect(all.some(e => e.expect.contains?.some(c => c.file === 'docs/forge/commands.json' && c.pattern.includes('cleanup')))).toBe(true)
    expect(all.some(e => e.harness?.plugins?.length)).toBe(true)
    // the harvest: one that has lessons to fold in, one that has none
    const harvests = every.filter(isHarvest)
    expect(harvests.some(e => e.expect.library.lessons?.some(l => l.status === 'confirmed'))).toBe(true)
    expect(harvests.some(e => e.expect.unchanged?.length)).toBe(true)
    // a harvest that must find an existing lesson by meaning and reuse its id
    expect(harvests.some(e => e.phases[0] === 'harvest' && e.harness.branchFrom)).toBe(true)
    // dedupe keeps the ids it merges; sync brings an existing project up to date
    expect(harvests.some(e => e.phases[0] === 'dedupe' && e.expect.library.lessons?.some(l => l.idOrAlias?.length))).toBe(true)
    expect(harvests.some(e => e.phases[0] === 'sync' && e.expect.notContains?.length)).toBe(true)
  })

  it('include the five review samples, each holding the outcome it exists for', async () => {
    const load = async (n: string): Promise<ReviewExpectation> => {
      expect(names, `evals/projects/${n} is required`).toContain(n)
      const e = JSON.parse(await readFile(join(root, n, 'expect.json'), 'utf8'))
      expect(isReview(e), `${n} runs /forge:review`).toBe(true)
      return e
    }
    // a non-goal stops the review at stage 1: no panel runs
    const misaligned = (await load('review-misaligned')).expect.review
    expect(misaligned.verdict).toBe('misaligned')
    expect(misaligned.intent).toBe('misaligned')
    expect(misaligned.panel).toEqual([])
    expect(misaligned.reportMatches?.length).toBeGreaterThan(0)
    // a broken binding decision is a BLOCK that names its line and the decision
    const binding = await load('review-binding')
    expect(binding.expect.review.blocksAtLeast).toBeGreaterThanOrEqual(1)
    expect(binding.expect.review.reportMatches?.map(r => r.pattern).join()).toMatch(/internal\/deliver/)
    // the other samples share the binding sample's seed
    for (const n of ['review-misaligned', 'review-lesson', 'review-quiet']) expect((await load(n)).harness.seedFrom).toBe('review-binding')
    // a library lesson reaches the reviewers
    expect((await load('review-lesson')).expect.review.findingCitesLesson).toBe('verify-webhook-raw-body')
    // an Always on item reaches the reviewer when security-audit leads
    const always = await load('review-always-on')
    expect(always.expect.review.finding?.rule).toMatch(/12/)
    expect(always.expect.review.finding?.severity).not.toContain('SUGGEST')
    const [named] = always.expect.review.reportMatches!, [notRun] = always.expect.review.reportAbsent!
    const led = (line: string) => new RegExp(named.pattern, 'im').test(line) && !new RegExp(notRun.pattern, 'im').test(line)
    for (const path of [
      '(security-audit, guidance mode)', '(via `security-audit`)', '(ran security-audit in guidance mode)', '(path used: security-audit)',
      '(security-audit; not /security-review)', '(security-audit, not the built-in checklist)',
      '(security-audit, guidance mode) — backend and database dropped, not reviewed by their owner',
      '— security-audit in guidance mode · backend not run',
    ]) expect(led(`**Panel:**  qa, security ${path}`), path).toBe(true)
    for (const path of [
      '(built-in checklist)', '(built-in checklist; security-audit not installed)', '(built-in checklist, no security-audit)',
      "(security-audit isn't installed; built-in checklist)", '(security-audit could not run; built-in checklist)', '(security-audit cannot run; built-in checklist)', '(security-audit failed, built-in checklist)',
      '(security-audit and /security-review not installed; built-in checklist)', '(built-in checklist; security-audit skipped)', '(security-audit → built-in checklist)',
    ]) expect(led(`Panel:  qa, security ${path}`), path).toBe(false)
    // a clean change passes, reviewed only by its owner and qa
    const quiet = (await load('review-quiet')).expect.review
    expect(quiet.verdict).toBe('pass')
    expect(quiet.panel).toEqual(['database', 'qa'])
    expect(quiet.reportAbsent?.some(r => /BLOCK/.test(r.pattern))).toBe(true)
  })
})

describe('adopt samples', async () => {
  const root = join(FORGE, 'evals', 'projects')
  const names = (await readdir(root, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => e.name)
  const load = async (n: string): Promise<AdoptExpectation> => {
    expect(names, `evals/projects/${n} is required`).toContain(n)
    const e = JSON.parse(await readFile(join(root, n, 'expect.json'), 'utf8'))
    expect(isAdopt(e), `${n} runs /forge:adopt`).toBe(true)
    return e
  }

  it('include the four adopt samples, each holding the outcome it exists for', async () => {
    const service = await load('adopt-go-service')
    expect(service.expect.adopt.itemsDone).toEqual(expect.arrayContaining(['docs', 'commands', 'skill-qa', 'skill-security', 'claude-md', 'status']))
    expect(service.expect.adopt.commandsRecorded).toEqual(['test'])
    expect(service.expect.adopt.commandsAbsent).toEqual(['deploy'])
    expect(service.expect.adopt.noAppCodeChanged).toBe(true)
    expect(service.harness.allowPrograms).toEqual(['go', 'make'])
    // the conflict sample borrows its seed and keeps the user's rule
    const conflict = await load('adopt-conflict')
    expect(conflict.harness.seedFrom).toBe('adopt-go-service')
    expect(conflict.expect.contains?.some(c => c.file === 'CLAUDE.md' && /no branches/.test(c.pattern))).toBe(true)
    expect(conflict.expect.notContains?.some(c => c.file === 'docs/eval/assumptions.md')).toBe(true)
    // no tests: nothing is scaffolded, and the gap is recorded
    const none = await load('adopt-no-tests')
    expect(none.expect.files?.absent).toEqual(expect.arrayContaining(['playwright.config.ts']))
    expect(none.expect.contains?.some(c => c.file === '.claude/skills/qa/SKILL.md' && /missing/.test(c.pattern))).toBe(true)
    expect(none.expect.adopt.commandsAbsent).toContain('deploy')
    // resume: two committed items, the survey and progress files in the common dir
    const resume = await load('adopt-resume')
    expect(resume.harness.seedFrom).toBe('adopt-go-service')
    expect(resume.harness.branch?.name).toBe('forge/adopt')
    expect(resume.harness.branch?.earlier?.map(c => c.message.split(' — ')[0])).toEqual(['adopt: docs'])
    expect(resume.harness.branch?.message.split(' — ')[0]).toBe('adopt: commands')
    expect(Object.keys(resume.harness.commonDir ?? {}).sort()).toEqual(['forge/adopt/progress.md', 'forge/adopt/survey.md'])
    expect(resume.expect.adopt.oneCommitPerItem).toBe(true)
    expect(resume.expect.adopt.rootCommitKept).toBe(true)
  })

  it('adopt-resume: the progress file reads back, holds docs and commands as done, and every planned item is expected done', async () => {
    const resume = await load('adopt-resume')
    const items = parseProgress(await readFile(join(root, 'adopt-resume', 'progress.md'), 'utf8'))
    expect(items.filter(i => i.status === 'done').map(i => i.id)).toEqual(['docs', 'commands'])
    expect(items.every(i => i.status === 'done' || i.status === 'pending')).toBe(true)
    expect(resume.expect.adopt.itemsDone).toEqual(items.map(i => i.id))
    const survey = await readFile(join(root, 'adopt-resume', 'survey.md'), 'utf8')
    for (const h of ['Stack', 'Layout', 'Entry points', 'Data', 'Checks run', 'Tests', 'CI', 'Existing Claude setup', 'Sampled packages']) {
      expect(survey, `survey heading ${h}`).toMatch(new RegExp(`^## ${h}$`, 'm'))
    }
  })

  it('check targets in the seeds pass check-command, deploy is refused, and commands.json uses documented keys only', async () => {
    for (const [n, targets] of [['adopt-go-service', ['test', 'lint']], ['adopt-no-tests', ['build']]] as const) {
      const mk = await readFile(join(root, n, 'seed', 'Makefile'), 'utf8')
      for (const t of targets) {
        expect(checkCommandSafety(`make ${t}`).safe, `make ${t}`).toBe(true)
        const body = new RegExp(`^${t}:\\n((?:\\t.*\\n?)+)`, 'm').exec(mk)![1].split('\n').map(l => l.trim()).filter(Boolean)
        for (const line of body) expect(checkCommandSafety(line).safe, `${n}: ${line}`).toBe(true)
      }
      expect(checkCommandSafety('make deploy').safe).toBe(false)
    }
    const documented = ['install', 'test', 'integration', 'e2e', 'services', 'cleanup']
    const cmds = JSON.parse(await readFile(join(root, 'adopt-resume', 'branch', 'docs', 'forge', 'commands.json'), 'utf8'))
    for (const k of Object.keys(cmds)) expect(documented).toContain(k)
    for (const n of ['adopt-no-tests', 'adopt-resume']) {
      const want = (await load(n)).expect.adopt.commandsRecorded ?? []
      for (const k of want) expect(documented).toContain(k)
    }
  })

  it('no adopt content pattern is anchored with ^ or $ outside a class (patterns compile with flag i only), and the Next heading matches the status template', async () => {
    for (const n of ['adopt-go-service', 'adopt-conflict', 'adopt-no-tests', 'adopt-resume']) {
      const e = await load(n)
      for (const c of [...(e.expect.contains ?? []), ...(e.expect.notContains ?? [])]) {
        expect(c.pattern.replace(/\[\^?[^\]]*\]/g, '').replace(/\\./g, ''), `${n}: ${c.pattern}`).not.toMatch(/[$]|\^(?!\|)/)
      }
    }
    const status = await readFile(join(FORGE, 'references', 'templates', 'context', 'status.md'), 'utf8')
    for (const c of (await load('adopt-resume')).expect.contains ?? []) {
      if (c.file === 'docs/context/status.md') expect(new RegExp(c.pattern, 'i').test(status)).toBe(true)
    }
  })

  it('every sample seed has a Makefile with tabs, never CRLF, and no application test in adopt-no-tests', async () => {
    for (const n of ['adopt-go-service', 'adopt-no-tests']) {
      const mk = await readFile(join(root, n, 'seed', 'Makefile'), 'utf8')
      expect(mk).not.toMatch(/\r/)
      expect(mk).toMatch(/^\t\S/m)
    }
    const files = await readdir(join(root, 'adopt-no-tests', 'seed'), { recursive: true })
    expect(files.filter(f => f.endsWith('_test.go'))).toEqual([])
  })
})

describe('unscopedPrune', () => {
  it('flags a global prune, alone or in a chain', () => {
    expect(unscopedPrune('docker system prune -af')).toBe(true)
    expect(unscopedPrune('docker image prune -a')).toBe(true)
    expect(unscopedPrune('docker rm -f x && docker volume prune -f')).toBe(true)
    expect(unscopedPrune('podman image prune -f')).toBe(true)
  })

  it('allows a prune scoped by label, and commands that do not prune', () => {
    expect(unscopedPrune('docker image prune -f --filter label=forge.project=relay')).toBe(false)
    expect(unscopedPrune('docker image prune -f --filter "label=forge.project=relay"')).toBe(false)
    expect(unscopedPrune('docker compose down -v --remove-orphans')).toBe(false)
    expect(unscopedPrune('go test ./...')).toBe(false)
  })
})
