/**
 * The "How Forge works" explainer. The structure (stages, skills, companions)
 * comes from the files that define it; the human-written text lives in
 * references/explainer.json, and tests/explainer.test.ts ties the two together.
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FORGE_BLUEPRINT, order, reqStage, reqWhen, type Condition, type Skip } from './blueprint.js'
import { parseFrontmatter } from './frontmatter.js'

/** What runs at a step: a Forge skill, a pinned companion, a skill Forge calls but does not pin, or a concern skill build writes. */
export type RunKind = 'forge' | 'companion' | 'external' | 'generated'
export interface Run { kind: RunKind; name: string; why?: string }
export interface StepText { purpose: string; expects: string[]; runs: Run[]; references: string[]; concepts: string[] }
export interface Curated {
  /** Keys are the blueprint's stage ids. */
  steps: Record<string, StepText>
  after: Record<'review' | 'harvest', StepText>
  /** The concern skills build generates: security, qa, design-system, gitflow. */
  concerns: Record<string, Omit<StepText, 'expects'>>
  library: { loop: { id: string; text: string }[] }
  skills: Record<string, { step: string }>
  concepts: Record<string, string>
}

/** The steps a skill can belong to besides a blueprint stage and review/harvest. */
export const EXTRA_STEPS = ['adopt', 'library', 'setup', 'project-stages'] as const

export const EXPLAINER_FILE = fileURLToPath(new URL('../references/explainer.json', import.meta.url))

/** The curated explainer text. Throws an Error that names the file when it is missing or not valid JSON. */
export async function readCurated(file: string = EXPLAINER_FILE): Promise<Curated> {
  let raw: string
  try { raw = await readFile(file, 'utf8') } catch (e) {
    throw new Error(`cannot read ${file}: ${(e as Error).message}`)
  }
  try { return JSON.parse(raw) as Curated } catch (e) {
    throw new Error(`${file} is not valid JSON: ${(e as Error).message}`)
  }
}

export interface ExplainerStage {
  id: string; command: string; outputs: string[]; approval: boolean
  requires: { stage: string; when?: Condition }[]
  skip: Skip[]
  gates: { id: string; prompt: string; when?: Condition }[]
}
export interface Explainer {
  stages: ExplainerStage[]
  curated: Curated
  skills: { name: string; description: string; step: string }[]
  companions: { name: string; repo: string; kind: string; tag: string }[]
}

const FORGE_ROOT = fileURLToPath(new URL('..', import.meta.url))

/** The steps of the flow, from the blueprint alone, so they can be drawn even when explainer.json is broken. */
export function explainerStages(): ExplainerStage[] {
  return order(FORGE_BLUEPRINT).map(id => {
    const st = FORGE_BLUEPRINT.stages[id]
    return {
      id, command: st.command, outputs: st.outputs, approval: st.approval,
      requires: st.requires.map(r => ({ stage: reqStage(r), ...(reqWhen(r) ? { when: reqWhen(r) } : {}) })),
      skip: st.skip,
      gates: Object.entries(st.gates).map(([gid, g]) => ({ id: gid, prompt: g.prompt, ...(g.when ? { when: g.when } : {}) })),
    }
  })
}

/** The explainer's data: stages from the blueprint, skills and companions from their files, text from explainer.json. */
export async function buildExplainer(root: string = FORGE_ROOT): Promise<Explainer> {
  const curated = await readCurated(join(root, 'references', 'explainer.json'))
  const stages = explainerStages()
  const skills: Explainer['skills'] = []
  for (const dir of (await readdir(join(root, 'skills'), { withFileTypes: true })).filter(d => d.isDirectory())) {
    const file = join(root, 'skills', dir.name, 'SKILL.md')
    let raw: string
    try { raw = await readFile(file, 'utf8') } catch { continue }
    const { data } = parseFrontmatter(raw)
    skills.push({
      name: String(data.name ?? dir.name),
      description: String(data.description ?? ''),
      step: curated.skills?.[dir.name]?.step ?? '',
    })
  }
  const file = join(root, 'references', 'companions.json')
  let companions: Explainer['companions']
  try {
    companions = (JSON.parse(await readFile(file, 'utf8')).companions as Explainer['companions'])
      .map(c => ({ name: c.name, repo: c.repo, kind: c.kind, tag: c.tag }))
  } catch (e) { throw new Error(`cannot read ${file}: ${(e as Error).message}`) }
  return { stages, curated, skills, companions }
}
