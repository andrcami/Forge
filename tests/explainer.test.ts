import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { FORGE_BLUEPRINT } from '../src/blueprint.js'
import { buildExplainer, EXPLAINER_FILE, EXTRA_STEPS, readCurated, type Curated, type StepText } from '../src/explainer.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const companions: string[] = JSON.parse(readFileSync(join(ROOT, 'references/companions.json'), 'utf8'))
  .companions.map((c: { name: string }) => c.name)

let curated: Curated
beforeAll(async () => { curated = await readCurated() })

/** Every entry that carries runs, references and concepts, with a label for failures. */
function entries(): [string, Omit<StepText, 'expects'>][] {
  return [
    ...Object.entries(curated.steps).map(([k, v]) => [`steps.${k}`, v] as [string, StepText]),
    ...Object.entries(curated.after).map(([k, v]) => [`after.${k}`, v] as [string, StepText]),
    ...Object.entries(curated.concerns).map(([k, v]) => [`concerns.${k}`, v] as [string, Omit<StepText, 'expects'>]),
  ]
}

describe('references/explainer.json', () => {
  it('lives in references/', () => {
    expect(EXPLAINER_FILE).toBe(join(ROOT, 'references', 'explainer.json'))
  })

  it('every blueprint stage has a step entry and no extra ones', () => {
    expect(Object.keys(curated.steps).sort()).toEqual(Object.keys(FORGE_BLUEPRINT.stages).sort())
  })

  it('every skills/ directory has a skills entry and no extra ones', () => {
    const dirs = readdirSync(join(ROOT, 'skills'), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)
    expect(Object.keys(curated.skills).sort()).toEqual(dirs.sort())
  })

  it('every skill step is in the closed set', () => {
    const allowed = new Set<string>([...Object.keys(FORGE_BLUEPRINT.stages), 'review', 'harvest', ...EXTRA_STEPS])
    for (const [name, { step }] of Object.entries(curated.skills)) {
      expect(allowed.has(step), `skills.${name}.step "${step}"`).toBe(true)
    }
  })

  it('forge and companion runs name real things', () => {
    for (const [where, e] of entries()) {
      for (const run of e.runs) {
        if (run.kind === 'forge') expect(existsSync(join(ROOT, 'skills', run.name, 'SKILL.md')), `${where}: forge ${run.name}`).toBe(true)
        if (run.kind === 'companion') expect(companions, `${where}: companion ${run.name}`).toContain(run.name)
        expect(['forge', 'companion', 'external', 'generated'], `${where}: kind ${run.kind}`).toContain(run.kind)
      }
    }
  })

  it('reference paths exist', () => {
    for (const [where, e] of entries()) {
      for (const ref of e.references) expect(existsSync(join(ROOT, ref)), `${where}: ${ref}`).toBe(true)
    }
  })

  it('concept ids are defined', () => {
    for (const [where, e] of entries()) {
      for (const id of e.concepts) expect(Object.keys(curated.concepts), `${where}: concept ${id}`).toContain(id)
    }
  })

  it('concerns cover the generated skills', () => {
    const templates = readdirSync(join(ROOT, 'references/templates'))
      .filter(f => f.endsWith('-skill.md')).map(f => f.slice(0, -'-skill.md'.length)).sort()
    expect(templates).toEqual(['design-system', 'gitflow', 'qa', 'security'])
    expect(Object.keys(curated.concerns).sort()).toEqual(templates)
  })

  it('after keys are review and harvest', () => {
    expect(Object.keys(curated.after).sort()).toEqual(['harvest', 'review'])
  })

  it('generated runs name real concern skills', () => {
    // The concern skills build can write: the first column of the table in build/SKILL.md.
    const build = readFileSync(join(ROOT, 'skills/build/SKILL.md'), 'utf8')
    const table = build.slice(build.indexOf('| Concern skill |')).split(/\r?\n\r?\n/)[0]
    const names = [...table.matchAll(/^\| `([a-z-]+)` \|/gm)].map(m => m[1])
    expect(names).toContain('qa')
    for (const [where, e] of entries()) {
      for (const run of e.runs) {
        if (run.kind === 'generated') expect(names, `${where}: generated ${run.name}`).toContain(run.name)
      }
    }
  })

  it('the library loop has its five steps', () => {
    expect(curated.library.loop.map(s => s.id)).toEqual(['record', 'harvest', 'confirm', 'pull', 'tidy'])
  })
})

describe('readCurated', () => {
  it('names the file when JSON is invalid', async () => {
    const file = join(await mkdtemp(join(tmpdir(), 'forge-explainer-')), 'broken.json')
    await writeFile(file, '{')
    await expect(readCurated(file)).rejects.toThrow(/broken\.json/)
  })

  it('names the file when it is missing', async () => {
    const file = join(await mkdtemp(join(tmpdir(), 'forge-explainer-')), 'missing.json')
    await expect(readCurated(file)).rejects.toThrow(/missing\.json/)
  })
})

describe('buildExplainer', () => {
  it('lists the stages in order with their requirements', async () => {
    const ex = await buildExplainer()
    expect(ex.stages.map(s => s.id)).toEqual(['scope', 'architecture', 'design', 'build'])
    expect(ex.stages.find(s => s.id === 'build')!.requires).toContainEqual({ stage: 'design', when: { hasUI: true } })
  })

  it('reads every skill with a description, and the companions with tags', async () => {
    const ex = await buildExplainer()
    expect(ex.skills).toHaveLength(readdirSync(join(ROOT, 'skills')).filter(d => existsSync(join(ROOT, 'skills', d, 'SKILL.md'))).length)
    for (const s of ex.skills) expect(s.description.length, s.name).toBeGreaterThan(0)
    expect(ex.companions.find(c => c.name === 'superpowers')!.tag).toMatch(/^v/)
  })

  it('names explainer.json when the root lacks it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'forge-explainer-'))
    await expect(buildExplainer(root)).rejects.toThrow(/explainer\.json/)
  })
})
