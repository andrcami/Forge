import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import matter from 'gray-matter'
import {
  checkProject, isHarvest, unscopedPrune, validateExpectation, type Expectation, type HarvestExpectation, type PhaseExpectation,
} from '../evals/src/check.js'
import { spawnSync } from 'node:child_process'
import { judgePrompt, checkVerdict } from '../src/judge.js'
import { parseScorer } from '../src/scorers.js'
import { serializeLesson, type Lesson } from '../src/lesson.js'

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
    const all = every.filter((e): e is PhaseExpectation => !isHarvest(e))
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
