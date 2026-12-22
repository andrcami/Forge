import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { FORGE_BLUEPRINT, gateProblems, type Blueprint } from './blueprint.js'
import type { PointResult } from './judge.js'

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

/** The latest grade of one stage by one scorer. */
export interface ScoreEntry {
  label: string; score: number; passingScore: number; passed: boolean
  summary: string; points: PointResult[]; graded: string; digest: string
  model: string; costUsd?: number
}
export interface FailedScore { failed: string; graded: string }

/** A document approved below the pass mark; kept apart from `scores` so a re-score cannot erase it. */
export interface Finding {
  stage: string; scorer: string; scorerSlug: string; label: string; score: number; passingScore: number
  unmet: Array<{ point: string; note: string }>; approved: string; stale: boolean; harvested: string | null
}

export interface ForgeState {
  phase: Phase
  sizeClass: SizeClass | null
  /** Set by /forge:adopt when the project was brought under Forge after the fact. Absent means 'new'. */
  origin?: 'new' | 'adopted'
  /** Set by scope: whether any user-facing UI is in scope. Absent in pre-design state files. */
  hasUI?: boolean | null
  approvals: Partial<Record<Phase, string | null>>
  escalation: Escalation | null
  /** Answers to a stage's human gates, set by `forge approve <stage> --gate <name>`. */
  gates?: Record<Phase, Record<string, { approved: string; note?: string }>>
  /** Set by build: how the plan runs. */
  execution?: { parallel: boolean; maxAgents: number; decided?: string }
  /** Latest grades: stage -> scorer name -> entry. Replaced on each `forge score`. */
  scores?: Record<string, Record<string, ScoreEntry | FailedScore>>
  /** Appended by `forge approve` when the approved document graded below the pass mark. */
  findings?: Finding[]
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
