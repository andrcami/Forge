/**
 * Optimise → Apply. The server groups near-duplicate library lessons, asks
 * Claude (the Claude Code CLI, no tools) whether each group states one rule,
 * and turns each reply into a proposal. Claude writes only `verdict, reason,
 * keep, tags, body`; the server builds the rest of the lesson. Nothing changes
 * in the library until the user applies one proposal, and then only through
 * the store's own `merge`.
 */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { resolveClaudeBin, systemDeps, type ClaudeBinDeps } from '../claude-bin.js'
import { styleWarnings, validateLesson, type Lesson } from '../lesson.js'
import { SIMILAR_MIN, similarPairs, type SimilarPair } from '../similarity.js'
import { withoutKeptApart } from './kept-apart.js'
import type { LessonStore, MergeResult } from '../store/types.js'

/** Returns the reply text; rejects on a non-zero exit or a timeout. */
export type RunClaude = (prompt: string) => Promise<string>

const DEFAULT_TIMEOUT_MS = 120_000
/** Overridden by FORGE_OPTIMISE_MODEL. */
const DEFAULT_MODEL = 'sonnet'

/** True when `bin` names a file that exists, directly or on PATH. */
function binExists(bin: string, deps: ClaudeBinDeps): boolean {
  if (isAbsolute(bin)) return deps.exists(bin)
  const path = deps.env.PATH ?? deps.env.Path ?? ''
  return path.split(deps.platform === 'win32' ? ';' : ':')
    .filter(Boolean)
    .some(dir => deps.exists(join(dir, bin)))
}

/**
 * A runner for `claude -p`, or null when the binary cannot be found. The CLI
 * runs with no tools and no MCP servers, takes the prompt on stdin (no shell
 * quoting on Windows), and replies with its JSON envelope; this returns the
 * envelope's `result`. The model is FORGE_OPTIMISE_MODEL, else sonnet.
 */
export function claudeRunner(
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  deps: ClaudeBinDeps = systemDeps,
  spawnFn: typeof spawn = spawn,
): RunClaude | null {
  const bin = resolveClaudeBin(deps)
  if (!binExists(bin, deps)) return null
  // Pinned so verdicts do not drift with the user's default model.
  const model = deps.env.FORGE_OPTIMISE_MODEL || DEFAULT_MODEL
  const args = ['-p', '--output-format', 'json', '--model', model, '--tools', '', '--strict-mcp-config', '--no-session-persistence']
  return prompt => new Promise<string>((resolve, reject) => {
    const child = spawnFn(bin, args, { cwd: tmpdir(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (f: () => void) => { if (!settled) { settled = true; clearTimeout(timer); f() } }
    const timer = setTimeout(() => {
      child.kill()
      finish(() => reject(new Error(`claude timed out after ${Math.round(timeoutMs / 1000)}s`)))
    }, timeoutMs)
    child.stdout.setEncoding('utf8').on('data', (d: string) => { stdout += d })
    child.stderr.setEncoding('utf8').on('data', (d: string) => { stderr += d })
    child.on('error', err => finish(() => reject(err)))
    child.on('close', code => finish(() => {
      if (code !== 0) return reject(new Error(`claude exited with code ${code}: ${(stderr || stdout).trim().slice(-500)}`))
      try {
        const envelope = JSON.parse(stdout) as { result?: unknown; is_error?: boolean }
        if (envelope.is_error) return reject(new Error(`claude reported an error: ${String(envelope.result ?? '').slice(0, 500)}`))
        if (typeof envelope.result !== 'string') return reject(new Error('claude output has no result field'))
        resolve(envelope.result)
      } catch {
        reject(new Error(`claude output is not JSON: ${stdout.trim().slice(0, 200)}`))
      }
    }))
    child.stdin.on('error', () => { /* the close handler reports the failure */ })
    child.stdin.end(prompt, 'utf8')
  })
}

/**
 * Pairs that share a lesson join one group (union-find). Groups come best
 * score first, at most `cap` of them; lessons within a group by id.
 */
export function groupPairs(pairs: SimilarPair[], cap: number): Lesson[][] {
  const parent = new Map<string, string>()
  const lessons = new Map<string, Lesson>()
  const find = (id: string): string => {
    let root = id
    while (parent.get(root) !== root) root = parent.get(root)!
    parent.set(id, root)
    return root
  }
  for (const { a, b } of pairs) {
    for (const l of [a, b]) {
      if (!parent.has(l.id)) { parent.set(l.id, l.id); lessons.set(l.id, l) }
    }
    const ra = find(a.id), rb = find(b.id)
    if (ra !== rb) parent.set(rb, ra)
  }
  const best = new Map<string, number>()
  for (const { a, score } of pairs) {
    const r = find(a.id)
    best.set(r, Math.max(best.get(r) ?? 0, score))
  }
  const groups = new Map<string, Lesson[]>()
  for (const [id, l] of lessons) {
    const r = find(id)
    groups.set(r, [...(groups.get(r) ?? []), l])
  }
  return [...groups]
    .map(([root, g]) => ({ score: best.get(root)!, g: g.sort((x, y) => x.id.localeCompare(y.id)) }))
    .sort((x, y) => y.score - x.score || x.g[0].id.localeCompare(y.g[0].id))
    .slice(0, Math.max(0, cap))
    .map(x => x.g)
}

const SKILL_FILE = new URL('../../skills/lessons/SKILL.md', import.meta.url)

/** Steps 2–3 of the `dedupe` section of skills/lessons/SKILL.md, read at run time. */
function dedupeRules(): string {
  const text = readFileSync(SKILL_FILE, 'utf8').replace(/\r\n/g, '\n')
  const section = text.match(/^### `dedupe`\n([\s\S]*?)(?=^#{1,3} )/m)?.[1]
  const steps = section?.match(/^2\. [\s\S]*?(?=^4\. )/m)?.[0]
  if (!steps) throw new Error('cannot find dedupe steps 2–3 in skills/lessons/SKILL.md')
  return steps.trim()
}

const CONTRACT = '{"verdict":"merge"|"special-case"|"distinct","reason":"…","keep":"<one source id>","tags":["…"],"body":"…"}'

export function buildPrompt(group: Lesson[]): string {
  const lessons = group.map(l => [
    `--- lesson ${l.id}`,
    `status: ${l.status}`,
    `tags: ${l.tags.join(', ')}`,
    `evidence: ${l.evidence.map(e => `${e.project} ${e.ref} ${e.date}`).join('; ') || 'none'}`,
    '',
    l.body,
  ].join('\n')).join('\n\n')
  return [
    `These ${group.length} lessons from a Forge lesson library may state the same rule.`,
    'Decide, following these rules from the Forge `dedupe` procedure:',
    '',
    dedupeRules(),
    '',
    'You only decide and write text. The lesson id is `keep`, which must be one of the ids above;',
    'evidence and status come from the library, not from you. Tags must use the namespaces',
    'stack:, skill:, domain:, platform:, provider:, arch:.',
    '',
    `Reply with one JSON object only: ${CONTRACT}`,
    '`keep`, `tags` and `body` only for `merge`. No other text.',
    '',
    lessons,
  ].join('\n')
}

export interface Proposal {
  id: string
  sources: Lesson[]
  verdict: 'merge' | 'special-case' | 'distinct' | 'invalid'
  reason: string
  merged: Lesson | null
  warnings: string[]
  droppedTags: string[]
  error?: string
}

function parseReply(stdout: string): Record<string, unknown> {
  const text = stdout.trim().replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```$/, '').trim()
  let reply: unknown
  try {
    reply = JSON.parse(text)
  } catch {
    throw new Error(`reply is not JSON: ${text.slice(0, 200)}`)
  }
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) throw new Error('reply is not a JSON object')
  return reply as Record<string, unknown>
}

export function toProposal(group: Lesson[], stdout: string): Proposal {
  const base = { id: randomUUID(), sources: group, merged: null, warnings: [], droppedTags: [] }
  try {
    const reply = parseReply(stdout)
    const { verdict, reason } = reply
    if (verdict !== 'merge' && verdict !== 'special-case' && verdict !== 'distinct') {
      throw new Error(`verdict must be merge, special-case or distinct: ${JSON.stringify(verdict)}`)
    }
    if (typeof reason !== 'string') throw new Error('reason must be a string')
    if (verdict !== 'merge') return { ...base, verdict, reason }

    const kept = group.find(l => l.id === reply.keep)
    if (!kept) throw new Error(`keep must be one of ${group.map(l => l.id).join(', ')}: ${JSON.stringify(reply.keep)}`)
    if (!Array.isArray(reply.tags) || !reply.tags.every(t => typeof t === 'string')) throw new Error('tags must be an array of strings')
    if (typeof reply.body !== 'string') throw new Error('body must be a string')
    const merged = validateLesson({
      id: kept.id,
      scope: 'portable',
      status: kept.status,
      tags: [...new Set(reply.tags as string[])],
      evidence: kept.evidence,
      retired_reason: null,
      body: reply.body,
    })
    const droppedTags = [...new Set(group.flatMap(l => l.tags))].filter(t => !merged.tags.includes(t))
    return { ...base, verdict, reason, merged, warnings: styleWarnings(merged.body), droppedTags }
  } catch (e) {
    return { ...base, verdict: 'invalid', reason: '', error: e instanceof Error ? e.message : String(e) }
  }
}

/** One Claude call per group, in turn; a failed call makes that group invalid and the run goes on. */
export async function suggest(
  lessons: Lesson[],
  run: RunClaude,
  opts: { min?: number; cap?: number; kept?: Set<string>; onProgress?: (done: number, total: number) => void } = {},
): Promise<Proposal[]> {
  const active = lessons.filter(l => l.status !== 'retired')
  const pairs = withoutKeptApart(similarPairs(active, opts.min ?? SIMILAR_MIN), opts.kept ?? new Set())
  const groups = groupPairs(pairs, opts.cap ?? 10)
    .filter(g => g.every(l => l.status !== 'retired'))
  const proposals: Proposal[] = []
  opts.onProgress?.(0, groups.length)
  for (const group of groups) {
    try {
      proposals.push(toProposal(group, await run(buildPrompt(group))))
    } catch (e) {
      proposals.push({
        id: randomUUID(), sources: group, verdict: 'invalid', reason: '', merged: null, warnings: [], droppedTags: [],
        error: e instanceof Error ? e.message : String(e),
      })
    }
    opts.onProgress?.(proposals.length, groups.length)
  }
  return proposals
}

const CHANGED = 'lessons changed since this suggestion — run Optimise again'

/** Apply refused because a source changed since the proposal was made; nothing was written. */
export class StaleProposalError extends Error {
  constructor() { super(CHANGED) }
}
const sameTags = (x: string[], y: string[]) => JSON.stringify([...x].sort()) === JSON.stringify([...y].sort())

/**
 * Applies one merge proposal through the store. Refused if any source is gone,
 * now answers under another id, or has a different body or tags.
 */
export async function apply(p: Proposal, store: LessonStore): Promise<MergeResult> {
  if (p.verdict !== 'merge' || !p.merged) throw new Error(`only a merge proposal can be applied (this one is ${p.verdict})`)
  for (const s of p.sources) {
    const now = await store.read(s.id)
    if (!now || now.id !== s.id || now.body !== s.body || !sameTags(now.tags, s.tags)) throw new StaleProposalError()
  }
  // The merged lesson carries the kept source's evidence, and that source is in
  // `from` too; the store folds evidence by project and ref, so none is doubled.
  return store.merge(p.merged, p.sources.map(s => s.id))
}
