import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  FORGE_BLUEPRINT, extendBlueprint, parseBlueprint, loadBlueprint, gateProblems, approve, next, order, view, mermaid,
  BlueprintError, type Blueprint,
} from '../src/blueprint.js'
import { main } from '../src/cli.js'
import type { ForgeState } from '../src/state.js'

const NOW = '2026-12-17T10:00:00.000Z'
const state = (over: Partial<ForgeState> = {}): ForgeState => ({
  phase: 'scope', sizeClass: 'product', hasUI: true, approvals: {}, escalation: null, ...over,
})
const escalation = { from: 'architecture', owner: 'scope', conflict: 'c', proposal: 'p', raised: NOW }

/** A project blueprint with a threat-model stage before build, and a gate on architecture. */
const PROJECT = {
  version: 1,
  stages: {
    'threat-model': {
      prompt: { file: 'docs/forge/stages/threat-model.md' },
      outputs: ['docs/forge/threat-model.md'],
      requires: ['architecture'],
      skip: [{ when: { sizeClass: ['throwaway', 'tool'] }, reason: 'only a product gets a threat model' }],
    },
    architecture: { gates: { 'schema-signoff': { prompt: 'Does the data owner approve the schema?' } } },
    build: { requires: ['threat-model'] },
  },
}
const extended = (): Blueprint => extendBlueprint(FORGE_BLUEPRINT, structuredClone(PROJECT))

describe("Forge's blueprint", () => {
  it('runs scope, architecture, design, build in that order', () => {
    expect(order(FORGE_BLUEPRINT)).toEqual(['scope', 'architecture', 'design', 'build'])
  })

  it('names the next stage for each size class', () => {
    const scoped = (over: Partial<ForgeState>) => state({ approvals: { scope: NOW }, ...over })
    expect(next(FORGE_BLUEPRINT, null)?.name).toBe('scope')
    expect(next(FORGE_BLUEPRINT, scoped({ sizeClass: 'throwaway' }))?.name).toBe('build')
    expect(next(FORGE_BLUEPRINT, scoped({ sizeClass: 'tool', hasUI: false }))?.name).toBe('architecture')
    expect(next(FORGE_BLUEPRINT, scoped({ approvals: { scope: NOW, architecture: NOW } }))?.name).toBe('design')
    expect(next(FORGE_BLUEPRINT, scoped({ hasUI: false, approvals: { scope: NOW, architecture: NOW } }))?.name).toBe('build')
  })

  it('lets only the owner of an open escalation run, and names it next', () => {
    const s = state({ approvals: { scope: NOW }, escalation })
    expect(gateProblems(FORGE_BLUEPRINT, s, 'scope')).toEqual([])
    expect(gateProblems(FORGE_BLUEPRINT, s, 'architecture')[0]).toMatch(/escalation .* owned by the scope phase/s)
    expect(next(FORGE_BLUEPRINT, s)?.name).toBe('scope')
  })

  it('shows skipped stages with their reason', () => {
    const v = view(FORGE_BLUEPRINT, state({ sizeClass: 'throwaway', approvals: { scope: NOW } }))
    expect(v.find(x => x.name === 'design')).toMatchObject({ status: 'skipped', why: [expect.stringMatching(/throwaway/)] })
  })
})

describe('approve', () => {
  it('stamps the approval and the phase', () => {
    const { state: s, message } = approve(FORGE_BLUEPRINT, state(), 'scope', { now: NOW })
    expect(s.approvals.scope).toBe(NOW)
    expect(s.phase).toBe('scope')
    expect(message).toBe('scope approved')
  })

  it('refuses a stage whose requirements are not approved', () => {
    expect(() => approve(FORGE_BLUEPRINT, state(), 'architecture', { now: NOW })).toThrow(/scope is not approved/)
  })

  it('refuses without a state file, and refuses build, which ends without an approval', () => {
    expect(() => approve(FORGE_BLUEPRINT, null, 'scope', { now: NOW })).toThrow(/state.json does not exist/)
    const s = state({ approvals: { scope: NOW, architecture: NOW, design: NOW } })
    expect(() => approve(FORGE_BLUEPRINT, s, 'build', { now: NOW })).toThrow(/without an approval/)
  })

  it('closes the escalation the approved stage owns', () => {
    const { state: s, message } = approve(FORGE_BLUEPRINT, state({ approvals: { scope: NOW }, escalation }), 'scope', { now: NOW })
    expect(s.escalation).toBeNull()
    expect(message).toMatch(/escalation from architecture is closed/)
  })

  it('holds a stage until each of its gates is answered', () => {
    const bp = extended()
    let s = state({ approvals: { scope: NOW } })
    expect(() => approve(bp, s, 'architecture', { now: NOW })).toThrow(/schema-signoff: Does the data owner/)
    s = approve(bp, s, 'architecture', { gate: 'schema-signoff', note: 'approved by the data owner', now: NOW }).state
    expect(s.gates?.architecture?.['schema-signoff']).toEqual({ approved: NOW, note: 'approved by the data owner' })
    expect(approve(bp, s, 'architecture', { now: NOW }).state.approvals.architecture).toBe(NOW)
  })

  it('refuses an unknown gate or stage', () => {
    expect(() => approve(extended(), state({ approvals: { scope: NOW } }), 'architecture', { gate: 'nope', now: NOW })).toThrow(/no gate "nope"/)
    expect(() => approve(FORGE_BLUEPRINT, state(), 'deploy', { now: NOW })).toThrow(/unknown stage "deploy"/)
  })
})

describe('a project blueprint', () => {
  it('adds a stage in its place, with a default command', () => {
    const bp = extended()
    expect(order(bp)).toEqual(['scope', 'architecture', 'design', 'threat-model', 'build'])
    expect(bp.stages['threat-model']).toMatchObject({ command: '/forge:stage threat-model', origin: 'project', approval: true })
  })

  it('makes build wait for the added stage, unless that stage is skipped', () => {
    const bp = extended()
    const ready = { scope: NOW, architecture: NOW, design: NOW }
    expect(gateProblems(bp, state({ approvals: ready }), 'build')).toEqual([
      'cannot run build: the threat-model is not approved yet — run /forge:stage threat-model',
    ])
    expect(gateProblems(bp, state({ sizeClass: 'tool', approvals: ready }), 'build')).toEqual([])
  })

  it("keeps Forge's own rules: a Forge stage takes only added requires and gates", () => {
    const tryIt = (stages: object) => () => extendBlueprint(FORGE_BLUEPRINT, { version: 1, stages })
    expect(tryIt({ design: { skip: [] } })).toThrow(/takes only added requires and gates/)
    expect(tryIt({ build: { command: '/x' } })).toThrow(/takes only added requires and gates/)
    expect(FORGE_BLUEPRINT.stages.architecture.gates).toEqual({})
  })

  it('rejects a broken graph or stage', () => {
    const tryIt = (stages: object) => () => extendBlueprint(FORGE_BLUEPRINT, { version: 1, stages })
    expect(tryIt({ review: { prompt: 'Review it.', requires: ['nope'] } })).toThrow(/unknown stage "nope"/)
    expect(tryIt({ review: { prompt: 'Review it.', requires: ['build'] } })).toThrow(/ends without an approval/)
    expect(tryIt({ a: { prompt: 'a', requires: ['b'] }, b: { prompt: 'b', requires: ['a'] } })).toThrow(/cycle/)
    expect(tryIt({ review: { requires: ['scope'] } })).toThrow(/needs a "prompt"/)
    expect(tryIt({ review: { prompt: { file: '../outside.md' } } })).toThrow(/inside the project/)
    expect(tryIt({ review: { prompt: 'x', outputs: ['../../.ssh/id_rsa'] } })).toThrow(/inside the project/)
    expect(tryIt({ review: { prompt: 'x', outputs: ['docs\\..\\..\\secret.md'] } })).toThrow(/inside the project/)
    expect(tryIt({ review: { prompt: 'x', outputs: ['/etc/passwd'] } })).toThrow(/inside the project/)
    expect(tryIt({ review: { prompt: 'x', outputs: ['C:secret.md'] } })).toThrow(/inside the project/)
    expect(tryIt({ End: { prompt: 'x' } })).toThrow(/stage names/)
    expect(tryIt({ review: { prompt: 'x', skip: [{ when: { sizeClass: ['huge'] }, reason: 'r' }] } })).toThrow(/sizeClass/)
    expect(tryIt({ review: { prompt: 'x', colour: 'red' } })).toThrow(/unknown key "colour"/)
    expect(() => extendBlueprint(FORGE_BLUEPRINT, { version: 2, stages: {} })).toThrow(/version must be 1/)
  })

  it('draws as a Mermaid flowchart', () => {
    const m = mermaid(extended(), state({ approvals: { scope: NOW } }))
    expect(m).toMatch(/^flowchart TD/)
    expect(m).toContain('s_architecture --> s_threat_model')
    expect(m).toContain('s_design -. UI in scope .-> s_build')
    expect(m).toContain('scope ✓')
    expect(m).toContain('architecture ← next')
  })
})

describe('loading and the CLI', () => {
  let root: string, out: string[], err: string[]
  const run = (...argv: string[]) => main(argv, { home: join(root, 'home'), cwd: root, out: s => out.push(s), err: s => err.push(s), now: () => NOW })
  const put = async (rel: string, body: string) => {
    await mkdir(join(root, rel, '..'), { recursive: true })
    await writeFile(join(root, rel), body)
  }
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'forge-blueprint-')); out = []; err = [] })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  it("uses Forge's blueprint when the project has none", async () => {
    expect(await loadBlueprint(root)).toBe(FORGE_BLUEPRINT)
    expect(await run('flow', 'check')).toBe(0)
    expect(out.join('\n')).toMatch(/uses Forge's blueprint as it is/)
  })

  it('refuses a project stage whose prompt file is missing', async () => {
    await put('docs/forge/blueprint.json', JSON.stringify(PROJECT))
    await expect(loadBlueprint(root)).rejects.toThrow(BlueprintError)
    expect(await run('flow')).toBe(1)
    expect(err.join('\n')).toMatch(/prompt file that does not exist: docs\/forge\/stages\/threat-model.md/)
  })

  it('gates, approves and names the next stage', async () => {
    await put('docs/forge/blueprint.json', JSON.stringify(PROJECT))
    await put('docs/forge/stages/threat-model.md', 'List the trust boundaries.')
    expect(await run('gate', 'architecture')).toBe(1)
    expect(err.join('\n')).toMatch(/no scope has been captured/)

    await put('docs/forge/state.json', JSON.stringify(state()))
    expect(await run('approve', 'scope')).toBe(0)
    expect(out.join('\n')).toContain('next: architecture — /forge:architect')
    expect(await run('gate', 'architecture')).toBe(0)
    expect(out.join('\n')).toMatch(/gate schema-signoff \(ask before approving the stage\)/)

    expect(await run('approve', 'architecture')).toBe(1)
    expect(await run('approve', 'architecture', '--gate', 'schema-signoff', '--note', 'yes')).toBe(0)
    expect(await run('approve', 'architecture')).toBe(0)
    const saved = JSON.parse(await readFile(join(root, 'docs/forge/state.json'), 'utf8')) as ForgeState
    expect(saved.approvals).toEqual({ scope: NOW, architecture: NOW })

    out = []
    expect(await run('flow', 'next', '--json')).toBe(0)
    expect(JSON.parse(out[0]).name).toBe('design')
    out = []
    expect(await run('gate', 'threat-model', '--json')).toBe(0)
    expect(JSON.parse(out[0])).toMatchObject({ ok: true, prompt: { file: 'docs/forge/stages/threat-model.md' } })
  })

  it('needs no lesson library', async () => {
    expect(await run('flow')).toBe(0)
    expect(out.join('\n')).toMatch(/→ scope/)
  })
})

describe('parseBlueprint', () => {
  it('rejects a Forge blueprint whose requirement ends nowhere', () => {
    expect(() => parseBlueprint({ version: 1, stages: { a: { command: '/a', requires: ['b'] } } })).toThrow(/unknown stage "b"/)
  })
})
