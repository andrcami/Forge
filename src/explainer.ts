/**
 * The "How Forge works" explainer. The structure (stages, skills, companions)
 * comes from the files that define it; the human-written text lives in
 * references/explainer.json, and tests/explainer.test.ts ties the two together.
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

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
