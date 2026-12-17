import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { FORGE_BLUEPRINT, gateProblems, type Blueprint } from './blueprint.js'

/** Forge's phases are scope, architecture, design and build; a project's blueprint may add more. */
export type Phase = string
export type SizeClass = 'throwaway' | 'tool' | 'product'

export interface Escalation {
  from: Phase
  owner: Phase
  conflict: string
  proposal: string
  raised: string
}

export interface ForgeState {
  phase: Phase
  sizeClass: SizeClass | null
  /** Set by scope: whether any user-facing UI is in scope. Absent in pre-design state files. */
  hasUI?: boolean | null
  approvals: Partial<Record<Phase, string | null>>
  escalation: Escalation | null
  /** Answers to a stage's human gates, set by `forge approve <stage> --gate <name>`. */
  gates?: Record<Phase, Record<string, { approved: string; note?: string }>>
  /** Set by build: how the plan runs. */
  execution?: { parallel: boolean; maxAgents: number; decided?: string }
}

export class PhaseGateError extends Error {}

const STATE_PATH = join('docs', 'forge', 'state.json')

export async function readState(projectDir: string): Promise<ForgeState | null> {
  try {
    return JSON.parse(await readFile(join(projectDir, STATE_PATH), 'utf8')) as ForgeState
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

export async function writeState(projectDir: string, state: ForgeState): Promise<void> {
  const file = join(projectDir, STATE_PATH)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(state, null, 2) + '\n', 'utf8')
}

/**
 * The gate, as the blueprint states it (references/blueprint.json, extended by
 * the project's docs/forge/blueprint.json when one is passed). Scope always runs.
 * Architecture needs an approved scope. Design needs an approved architecture and
 * UI in scope. Build needs an approved architecture, and an approved design when
 * UI is in scope — except for a throwaway, which skips both. An open escalation
 * parks the project: only the phase that owns it may run, to resolve it.
 */
export function assertPhaseAllowed(state: ForgeState | null, phase: Phase, bp: Blueprint = FORGE_BLUEPRINT): void {
  const problems = gateProblems(bp, state, phase)
  if (problems.length) throw new PhaseGateError(problems.join('\n'))
}
