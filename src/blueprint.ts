/**
 * The blueprint: Forge's phase graph as data, after the Open Factory Spec's
 * blueprints. Forge ships one (references/blueprint.json); a project may extend
 * it with docs/forge/blueprint.json — add stages with their own prompts, add
 * requirements and human gates to Forge's stages — but never remove what Forge
 * requires. The gate the skills run (`forge gate <stage>`), the approval they
 * stamp (`forge approve <stage>`), and the next step they name (`forge flow next`)
 * all come from here, so the rules live in one tested place, not in each skill.
 */
import { readFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { isAbsolute, join } from 'node:path'
import type { ForgeState, SizeClass } from './state.js'

export interface Condition {
  sizeClass?: SizeClass[]
  hasUI?: boolean | null
}
export type Requirement = string | { stage: string; when?: Condition }
export interface Gate {
  /** When the gate opens. Absent: always. */
  when?: Condition
  /** What the person is asked before the stage may be approved. */
  prompt: string
}
export interface Skip { when: Condition; reason: string }

export interface Stage {
  /** How a person starts the stage. */
  command: string
  /** A project stage's instructions: inline text, or a file in the project. Forge's stages have skills instead. */
  prompt?: string | { file: string }
  outputs: string[]
  /** Whether the stage ends in an approval that later stages can require. */
  approval: boolean
  requires: Requirement[]
  skip: Skip[]
  gates: Record<string, Gate>
  /** Where it came from: Forge's blueprint or the project's. */
  origin: 'forge' | 'project'
}

export interface Blueprint {
  version: 1
  /** In declaration order: Forge's stages, then the project's. */
  stages: Record<string, Stage>
  /** The project file that extended it, if any. */
  extendedBy: string | null
}

export const PROJECT_BLUEPRINT = join('docs', 'forge', 'blueprint.json')
const NAME = /^[a-z][a-z0-9-]*$/
const RESERVED = new Set(['start', 'end'])
const SIZE_CLASSES: SizeClass[] = ['throwaway', 'tool', 'product']

export class BlueprintError extends Error {}

// --- loading -----------------------------------------------------------------

function fail(where: string, msg: string): never {
  throw new BlueprintError(`${where}: ${msg}`)
}

function asObject(v: unknown, where: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fail(where, 'must be an object')
  return v as Record<string, unknown>
}

function onlyKeys(o: Record<string, unknown>, allowed: string[], where: string): void {
  for (const k of Object.keys(o)) {
    if (k === '$comment') continue
    if (!allowed.includes(k)) fail(where, `unknown key "${k}" (allowed: ${allowed.join(', ')})`)
  }
}

function parseCondition(v: unknown, where: string): Condition {
  const o = asObject(v, where)
  onlyKeys(o, ['sizeClass', 'hasUI'], where)
  const c: Condition = {}
  if ('sizeClass' in o) {
    if (!Array.isArray(o.sizeClass) || o.sizeClass.length === 0 || o.sizeClass.some(s => !SIZE_CLASSES.includes(s as SizeClass))) {
      fail(where, `sizeClass is a non-empty list of ${SIZE_CLASSES.join(', ')}`)
    }
    c.sizeClass = o.sizeClass as SizeClass[]
  }
  if ('hasUI' in o) {
    if (o.hasUI !== true && o.hasUI !== false && o.hasUI !== null) fail(where, 'hasUI is true, false or null')
    c.hasUI = o.hasUI as boolean | null
  }
  if (Object.keys(c).length === 0) fail(where, 'an empty condition — leave "when" out instead')
  return c
}

function parseRequires(v: unknown, where: string): Requirement[] {
  if (!Array.isArray(v)) fail(where, 'must be a list')
  return v.map((r, i) => {
    const w = `${where}[${i}]`
    if (typeof r === 'string') return r
    const o = asObject(r, w)
    onlyKeys(o, ['stage', 'when'], w)
    if (typeof o.stage !== 'string') fail(w, 'needs "stage"')
    return o.when === undefined ? o.stage : { stage: o.stage, when: parseCondition(o.when, `${w}.when`) }
  })
}

function parseSkip(v: unknown, where: string): Skip[] {
  if (!Array.isArray(v)) fail(where, 'must be a list')
  return v.map((s, i) => {
    const w = `${where}[${i}]`
    const o = asObject(s, w)
    onlyKeys(o, ['when', 'reason'], w)
    if (typeof o.reason !== 'string' || !o.reason.trim()) fail(w, 'needs a "reason"')
    return { when: parseCondition(o.when, `${w}.when`), reason: o.reason }
  })
}

function parseGates(v: unknown, where: string): Record<string, Gate> {
  const o = asObject(v, where)
  const gates: Record<string, Gate> = {}
  for (const [name, g] of Object.entries(o)) {
    const w = `${where}.${name}`
    if (!NAME.test(name)) fail(w, 'gate names are lower-case letters, digits and dashes')
    const go = asObject(g, w)
    onlyKeys(go, ['when', 'prompt'], w)
    if (typeof go.prompt !== 'string' || !go.prompt.trim()) fail(w, 'needs a "prompt": what the person is asked')
    gates[name] = { prompt: go.prompt, ...(go.when === undefined ? {} : { when: parseCondition(go.when, `${w}.when`) }) }
  }
  return gates
}

/** A relative path that stays inside the project: not absolute, no drive letter, no `..` segment under either separator. */
function insideProject(f: string): boolean {
  return !isAbsolute(f) && !/^[a-zA-Z]:/.test(f) && !f.split(/[\\/]/).includes('..')
}

function parseOutputs(v: unknown, where: string): string[] {
  if (!Array.isArray(v) || v.some(x => typeof x !== 'string')) fail(where, 'must be a list of paths')
  for (const f of v as string[]) if (!insideProject(f)) fail(where, `must be paths inside the project, not ${f}`)
  return v as string[]
}

function parsePrompt(v: unknown, where: string): string | { file: string } {
  if (typeof v === 'string' && v.trim()) return v
  const o = asObject(v, where)
  onlyKeys(o, ['file'], where)
  if (typeof o.file !== 'string' || !o.file) fail(where, 'is text, or { "file": "<path in the project>" }')
  const f = o.file
  if (!insideProject(f)) fail(where, `file must be a path inside the project, not ${f}`)
  return { file: f }
}

/** Forge's own blueprint, as written in references/blueprint.json. */
export function parseBlueprint(raw: unknown, where = 'blueprint'): Blueprint {
  const o = asObject(raw, where)
  onlyKeys(o, ['version', 'stages'], where)
  if (o.version !== 1) fail(where, 'version must be 1')
  const stages: Record<string, Stage> = {}
  for (const [name, s] of Object.entries(asObject(o.stages, `${where}.stages`))) {
    const w = `${where}.stages.${name}`
    if (!NAME.test(name) || RESERVED.has(name)) fail(w, 'stage names are lower-case letters, digits and dashes, and not start or end')
    const so = asObject(s, w)
    onlyKeys(so, ['command', 'prompt', 'outputs', 'approval', 'requires', 'skip', 'gates'], w)
    if (typeof so.command !== 'string') fail(w, 'needs a "command"')
    stages[name] = {
      command: so.command,
      ...(so.prompt === undefined ? {} : { prompt: parsePrompt(so.prompt, `${w}.prompt`) }),
      outputs: so.outputs === undefined ? [] : parseOutputs(so.outputs, `${w}.outputs`),
      approval: so.approval !== false,
      requires: so.requires === undefined ? [] : parseRequires(so.requires, `${w}.requires`),
      skip: so.skip === undefined ? [] : parseSkip(so.skip, `${w}.skip`),
      gates: so.gates === undefined ? {} : parseGates(so.gates, `${w}.gates`),
      origin: 'forge',
    }
  }
  const bp: Blueprint = { version: 1, stages, extendedBy: null }
  validate(bp, where)
  return bp
}

/**
 * Extend Forge's blueprint with a project's. The project can add stages (each
 * with a prompt), and add requirements and gates to Forge's stages. It cannot
 * remove a requirement, skip, or gate Forge declares, or change a Forge stage's
 * command or prompt: what Forge guarantees still holds in every project.
 */
export function extendBlueprint(base: Blueprint, raw: unknown, where = PROJECT_BLUEPRINT): Blueprint {
  const o = asObject(raw, where)
  onlyKeys(o, ['version', 'stages'], where)
  if (o.version !== 1) fail(where, 'version must be 1')
  const stages: Record<string, Stage> = structuredClone(base.stages)
  for (const [name, s] of Object.entries(asObject(o.stages ?? {}, `${where}.stages`))) {
    const w = `${where}.stages.${name}`
    const so = asObject(s, w)
    const own = stages[name]
    if (own && own.origin === 'forge') {
      // a Forge stage: only additions
      onlyKeys(so, ['requires', 'gates'], `${w} (a Forge stage takes only added requires and gates)`)
      if (so.requires !== undefined) own.requires.push(...parseRequires(so.requires, `${w}.requires`))
      if (so.gates !== undefined) {
        for (const [g, gate] of Object.entries(parseGates(so.gates, `${w}.gates`))) {
          if (own.gates[g]) fail(`${w}.gates.${g}`, 'Forge already declares this gate')
          own.gates[g] = gate
        }
      }
      continue
    }
    if (!NAME.test(name) || RESERVED.has(name)) fail(w, 'stage names are lower-case letters, digits and dashes, and not start or end')
    onlyKeys(so, ['command', 'prompt', 'outputs', 'approval', 'requires', 'skip', 'gates'], w)
    if (so.prompt === undefined) fail(w, 'a project stage needs a "prompt": what to do in it (text, or { "file": "docs/forge/stages/<name>.md" })')
    if (so.command !== undefined && typeof so.command !== 'string') fail(w, '"command" is text')
    stages[name] = {
      command: (so.command as string | undefined) ?? `/forge:stage ${name}`,
      prompt: parsePrompt(so.prompt, `${w}.prompt`),
      outputs: so.outputs === undefined ? [] : parseOutputs(so.outputs, `${w}.outputs`),
      approval: so.approval !== false,
      requires: so.requires === undefined ? [] : parseRequires(so.requires, `${w}.requires`),
      skip: so.skip === undefined ? [] : parseSkip(so.skip, `${w}.skip`),
      gates: so.gates === undefined ? {} : parseGates(so.gates, `${w}.gates`),
      origin: 'project',
    }
  }
  const bp: Blueprint = { version: 1, stages, extendedBy: where }
  validate(bp, where)
  return bp
}

export const reqStage = (r: Requirement) => typeof r === 'string' ? r : r.stage
export const reqWhen = (r: Requirement) => typeof r === 'string' ? undefined : r.when

/** Every requirement names a stage that ends in an approval, and the graph has no cycle. */
function validate(bp: Blueprint, where: string): void {
  for (const [name, s] of Object.entries(bp.stages)) {
    for (const r of s.requires) {
      const target = bp.stages[reqStage(r)]
      if (!target) fail(`${where}: ${name}`, `requires an unknown stage "${reqStage(r)}"`)
      if (!target.approval) fail(`${where}: ${name}`, `requires "${reqStage(r)}", which ends without an approval, so nothing can follow it`)
      if (reqStage(r) === name) fail(`${where}: ${name}`, 'requires itself')
    }
  }
  order(bp, where)
}

/** The stages in the order they run: each after what it requires, ties in declaration order. */
export function order(bp: Blueprint, where = 'blueprint'): string[] {
  const names = Object.keys(bp.stages)
  const done: string[] = []
  const left = new Set(names)
  while (left.size) {
    const next = names.find(n => left.has(n) && bp.stages[n].requires.every(r => !left.has(reqStage(r))))
    if (!next) fail(where, `the requirements form a cycle among ${[...left].join(', ')}`)
    done.push(next)
    left.delete(next)
  }
  return done
}

const DEFAULT_FILE = fileURLToPath(new URL('../references/blueprint.json', import.meta.url))

/** Forge's blueprint, read once. */
export const FORGE_BLUEPRINT: Blueprint = parseBlueprint(JSON.parse(readFileSync(DEFAULT_FILE, 'utf8')), 'references/blueprint.json')

/** The project's blueprint: Forge's, extended by docs/forge/blueprint.json when the project has one. */
export async function loadBlueprint(projectDir: string): Promise<Blueprint> {
  const file = join(projectDir, PROJECT_BLUEPRINT)
  let raw: string
  try { raw = await readFile(file, 'utf8') } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return FORGE_BLUEPRINT
    throw e
  }
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { throw new BlueprintError(`${PROJECT_BLUEPRINT} is not valid JSON`) }
  const bp = extendBlueprint(FORGE_BLUEPRINT, parsed)
  for (const [name, s] of Object.entries(bp.stages)) {
    if (s.prompt && typeof s.prompt === 'object') {
      const ok = await stat(join(projectDir, s.prompt.file)).then(st => st.isFile(), () => false)
      if (!ok) throw new BlueprintError(`${PROJECT_BLUEPRINT}: stage ${name} names a prompt file that does not exist: ${s.prompt.file}`)
    }
  }
  return bp
}

// --- evaluating against the project's state ----------------------------------

export function matches(c: Condition | undefined, state: ForgeState | null): boolean {
  if (!c) return true
  if (c.sizeClass && !(state?.sizeClass && c.sizeClass.includes(state.sizeClass))) return false
  if ('hasUI' in c && (state?.hasUI ?? null) !== c.hasUI) return false
  return true
}

/** Why the stage is skipped for this project, or null when it runs. */
export function skipReason(bp: Blueprint, state: ForgeState | null, stage: string): string | null {
  return bp.stages[stage].skip.find(s => matches(s.when, state))?.reason ?? null
}

/** The gates that must be answered before the stage may be approved, in this project. */
export function openGates(bp: Blueprint, state: ForgeState | null, stage: string): string[] {
  return Object.entries(bp.stages[stage].gates).filter(([, g]) => matches(g.when, state)).map(([n]) => n)
}

export function gateAnswered(state: ForgeState | null, stage: string, gate: string): boolean {
  return Boolean(state?.gates?.[stage]?.[gate]?.approved)
}

function unknownStage(bp: Blueprint, stage: string): string {
  return `unknown stage "${stage}" — the stages are ${order(bp).join(', ')}`
}

/**
 * Why the stage may not run now, or an empty list when it may. An open
 * escalation parks the project: only the stage that owns it may run, to resolve it.
 */
export function gateProblems(bp: Blueprint, state: ForgeState | null, stage: string): string[] {
  if (!bp.stages[stage]) return [unknownStage(bp, stage)]
  const esc = state?.escalation
  if (esc) {
    if (esc.owner === stage) return []
    return [
      `an escalation raised by the ${esc.from} phase is open and owned by the ${esc.owner} phase:\n` +
      `  conflict: ${esc.conflict}\n  proposal: ${esc.proposal}\n` +
      `Resolve it before continuing: run ${bp.stages[esc.owner]?.command ?? esc.owner}.`,
    ]
  }
  const s = bp.stages[stage]
  if (!state && s.requires.length) {
    const first = order(bp)[0]
    return [`cannot run ${stage}: no ${first} has been captured — run ${bp.stages[first].command} first`]
  }
  const skipped = skipReason(bp, state, stage)
  if (skipped) return [`cannot run ${stage}: ${skipped}`]
  const problems: string[] = []
  for (const r of s.requires) {
    if (!matches(reqWhen(r), state)) continue
    const need = reqStage(r)
    if (skipReason(bp, state, need)) continue
    if (!state?.approvals?.[need]) {
      problems.push(`cannot run ${stage}: the ${need} is not approved yet — run ${bp.stages[need].command}`)
    }
  }
  return problems
}

export type StageStatus = 'approved' | 'skipped' | 'ready' | 'waiting' | 'parked'

export interface StageView {
  name: string
  command: string
  status: StageStatus
  /** Why it is skipped, waiting, or parked. */
  why: string[]
  gates: Array<{ name: string; prompt: string; answered: boolean }>
  origin: 'forge' | 'project'
  approval: boolean
}

/** Every stage, in run order, with where this project stands on it. */
export function view(bp: Blueprint, state: ForgeState | null): StageView[] {
  return order(bp).map(name => {
    const s = bp.stages[name]
    const skipped = skipReason(bp, state, name)
    const problems = gateProblems(bp, state, name)
    const status: StageStatus = skipped ? 'skipped'
      : state?.approvals?.[name] ? 'approved'
      : state?.escalation && state.escalation.owner !== name ? 'parked'
      : problems.length ? 'waiting' : 'ready'
    return {
      name, command: s.command, status, origin: s.origin, approval: s.approval,
      why: skipped ? [skipped] : status === 'approved' ? [] : problems,
      gates: openGates(bp, state, name).map(g => ({ name: g, prompt: s.gates[g].prompt, answered: gateAnswered(state, name, g) })),
    }
  })
}

/** The stage to run next, or null when every stage is approved or skipped. */
export function next(bp: Blueprint, state: ForgeState | null): StageView | null {
  const stages = view(bp, state)
  if (state?.escalation) return stages.find(s => s.name === state.escalation!.owner) ?? null
  return stages.find(s => s.status === 'ready') ?? null
}

/**
 * Approve a stage, or one of its gates, after the person said yes. Refuses
 * when the stage may not run, ends without an approval, or has a gate not yet
 * answered. Approving the stage that owns an open escalation closes it.
 */
export function approve(bp: Blueprint, state: ForgeState | null, stage: string, opts: { gate?: string; note?: string; now: string }): { state: ForgeState; message: string } {
  if (!bp.stages[stage]) throw new BlueprintError(unknownStage(bp, stage))
  if (!state) throw new BlueprintError(`cannot approve ${stage}: docs/forge/state.json does not exist yet — the scope phase writes it`)
  const problems = gateProblems(bp, state, stage)
  if (problems.length) throw new BlueprintError(problems.join('\n'))
  const s = bp.stages[stage]
  const open = openGates(bp, state, stage)
  const next: ForgeState = structuredClone(state)

  if (opts.gate) {
    if (!s.gates[opts.gate]) throw new BlueprintError(`${stage} has no gate "${opts.gate}"${Object.keys(s.gates).length ? ` — its gates are ${Object.keys(s.gates).join(', ')}` : ''}`)
    if (!open.includes(opts.gate)) throw new BlueprintError(`the ${opts.gate} gate on ${stage} does not apply to this project`)
    next.gates = { ...next.gates, [stage]: { ...next.gates?.[stage], [opts.gate]: { approved: opts.now, ...(opts.note ? { note: opts.note } : {}) } } }
    return { state: next, message: `gate ${stage}/${opts.gate} approved` }
  }

  if (!s.approval) throw new BlueprintError(`${stage} ends without an approval; there is nothing to stamp`)
  const unanswered = open.filter(g => !gateAnswered(state, stage, g))
  if (unanswered.length) {
    throw new BlueprintError(`cannot approve ${stage}: ${unanswered.length} gate(s) not yet answered —\n` +
      unanswered.map(g => `  ${g}: ${s.gates[g].prompt}\n    when the person approves: forge approve ${stage} --gate ${g}`).join('\n'))
  }
  next.approvals = { ...next.approvals, [stage]: opts.now }
  next.phase = stage
  let message = `${stage} approved`
  if (state.escalation?.owner === stage) {
    next.escalation = null
    message += ` — the escalation from ${state.escalation.from} is closed`
  }
  return { state: next, message }
}

// --- drawing -----------------------------------------------------------------

function describeCondition(c: Condition): string {
  const parts: string[] = []
  if (c.sizeClass) parts.push(c.sizeClass.join(' or '))
  if ('hasUI' in c) parts.push(c.hasUI === true ? 'UI in scope' : c.hasUI === false ? 'no UI' : 'UI unknown')
  return parts.join(', ')
}

/** A Mermaid flowchart of the blueprint; with a state, each stage shows where the project stands. */
export function mermaid(bp: Blueprint, state: ForgeState | null = null): string {
  const lines = ['flowchart TD', '  start((start))']
  const views = state ? new Map(view(bp, state).map(v => [v.name, v])) : null
  const id = (n: string) => `s_${n.replace(/-/g, '_')}`
  const mark: Record<StageStatus, string> = { approved: ' ✓', skipped: ' (skipped)', ready: ' ← next', waiting: '', parked: '' }
  const nextName = state ? next(bp, state)?.name : undefined
  for (const name of order(bp)) {
    const s = bp.stages[name]
    const v = views?.get(name)
    const status = v ? (v.name === nextName ? ' ← next' : v.status === 'ready' ? '' : mark[v.status]) : ''
    const gates = Object.keys(s.gates).length ? `<br/>gates: ${Object.keys(s.gates).join(', ')}` : ''
    lines.push(`  ${id(name)}["${name}${status}<br/>${s.command}${gates}"]`)
    if (s.requires.length === 0) lines.push(`  start --> ${id(name)}`)
    for (const r of s.requires) {
      const w = reqWhen(r)
      lines.push(w ? `  ${id(reqStage(r))} -. ${describeCondition(w)} .-> ${id(name)}` : `  ${id(reqStage(r))} --> ${id(name)}`)
    }
    if (s.skip.length) lines.push(`  %% ${name} is skipped when: ${s.skip.map(k => describeCondition(k.when)).join('; ')}`)
  }
  const required = new Set(Object.values(bp.stages).flatMap(s => s.requires.map(reqStage)))
  lines.push('  finish((end))')
  for (const name of order(bp)) if (!required.has(name)) lines.push(`  ${id(name)} --> finish`)
  for (const [name, v] of views ?? []) {
    if (v.status === 'skipped') lines.push(`  style ${id(name)} stroke-dasharray: 5 5`)
  }
  return lines.join('\n')
}
