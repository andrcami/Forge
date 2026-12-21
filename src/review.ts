/**
 * The review marker: what `/forge:review` leaves behind for the reviewed HEAD.
 * It lives in `<git-common-dir>/forge/review/<sha>.json` (plus an optional
 * `<sha>.md` report), never in the work tree, and is shared by every worktree
 * of the repository. A later commit makes it stale because the key is the sha.
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { simpleGit } from 'simple-git'

export type ReviewVerdict = 'pass' | 'changes' | 'misaligned'
export type Severity = 'BLOCK' | 'WARN' | 'SUGGEST'

export interface ReviewFinding {
  severity: Severity
  where: string          // "internal/deliver/send.go:42"
  what: string
  rule: string           // skill rule, decision id, or lesson id
  lessonId?: string      // set when the rule is a library lesson
  outcome: 'open' | 'confirmed' | 'rejected'
}

export interface ReviewMarker {
  sha: string            // the HEAD that was reviewed
  base: string           // the merge base it was reviewed against
  verdict: ReviewVerdict
  intent: 'aligned' | 'partial' | 'misaligned' | 'none'
  intentSource: string   // "issue #12", "plan docs/plans/x.md", "branch and commits", "none"
  blocks: number
  warns: number
  panel: string[]        // concern skills that reviewed, e.g. ["backend", "qa", "security"]
  tests: Record<string, 'passed' | 'failed' | 'not run'>
  findings: ReviewFinding[]
  reviewedAt: string     // ISO
  harvested: string | null
}

const VERDICTS: ReviewVerdict[] = ['pass', 'changes', 'misaligned']
const SEVERITIES: Severity[] = ['BLOCK', 'WARN', 'SUGGEST']
const OUTCOMES: ReviewFinding['outcome'][] = ['open', 'confirmed', 'rejected']
const INTENTS: ReviewMarker['intent'][] = ['aligned', 'partial', 'misaligned', 'none']

/** `<git-common-dir>/forge/review`, the same folder from every worktree. */
export async function reviewDir(cwd: string): Promise<string> {
  const common = (await simpleGit(cwd).revparse(['--git-common-dir'])).trim()
  return join(isAbsolute(common) ? common : resolve(cwd, common), 'forge', 'review')
}

export async function headSha(cwd: string): Promise<string> {
  return (await simpleGit(cwd).revparse(['HEAD'])).trim()
}

/** Throws with the first reason the marker is not a coherent review. */
function validate(m: Omit<ReviewMarker, 'sha' | 'reviewedAt' | 'harvested'>): void {
  if (!VERDICTS.includes(m.verdict)) throw new Error(`review marker: unknown verdict ${String(m.verdict)}`)
  if (!INTENTS.includes(m.intent)) throw new Error(`review marker: unknown intent ${String(m.intent)}`)
  for (const f of m.findings) {
    if (!SEVERITIES.includes(f.severity)) throw new Error(`review marker: unknown finding severity ${String(f.severity)}`)
    if (!OUTCOMES.includes(f.outcome)) throw new Error(`review marker: unknown finding outcome ${String(f.outcome)}`)
  }
  for (const k of ['blocks', 'warns'] as const) {
    if (!Number.isInteger(m[k]) || m[k] < 0) throw new Error(`review marker: ${k} must be an integer of at least 0`)
    const sev = k === 'blocks' ? 'BLOCK' : 'WARN'
    const n = m.findings.filter(f => f.severity === sev).length
    if (m[k] !== n) throw new Error(`review marker: ${k} is ${m[k]} but findings hold ${n} ${sev}`)
  }
  if (m.verdict === 'pass' && m.blocks > 0) throw new Error('review marker: a pass verdict cannot have blocks')
  if (m.intent === 'misaligned' && m.verdict !== 'misaligned') throw new Error('review marker: misaligned intent needs a misaligned verdict')
}

/** Writes `<sha>.json` (and `<sha>.md` when a report is given) for the current HEAD; returns the JSON path. */
export async function writeMarker(cwd: string, m: Omit<ReviewMarker, 'sha' | 'reviewedAt' | 'harvested'>, report?: string): Promise<string> {
  validate(m)
  const dir = await reviewDir(cwd)
  const sha = await headSha(cwd)
  await mkdir(dir, { recursive: true })
  const marker: ReviewMarker = { ...m, sha, reviewedAt: new Date().toISOString(), harvested: null }
  const path = join(dir, `${sha.toLowerCase()}.json`)
  await writeFile(path, JSON.stringify(marker, null, 2) + '\n')
  if (report !== undefined) await writeFile(join(dir, `${sha.toLowerCase()}.md`), report)
  return path
}

async function readFileMarker(path: string): Promise<ReviewMarker | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as ReviewMarker
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

/** The marker for `sha` (default HEAD), or null when that commit was not reviewed. */
export async function readMarker(cwd: string, sha?: string): Promise<ReviewMarker | null> {
  const given = sha ?? await headSha(cwd)
  if (!/^[0-9a-f]{40,64}$/i.test(given)) return null // the sha names a file; never let it carry a path
  const key = given.toLowerCase()
  return readFileMarker(join(await reviewDir(cwd), `${key}.json`))
}

export async function allMarkers(cwd: string): Promise<ReviewMarker[]> {
  const dir = await reviewDir(cwd)
  let names: string[]
  try { names = (await readdir(dir)).filter(n => n.endsWith('.json')) } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
  // a marker file that does not parse is skipped, not fatal: one bad file must not hide the rest
  const found = await Promise.all(names.map(n => readFileMarker(join(dir, n)).catch(() => null)))
  return found.filter((m): m is ReviewMarker => m !== null).sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt))
}

/** The marker for the current HEAD, plus the newest marker on any sha. */
export async function reviewStatus(cwd: string): Promise<{ sha: string; marker: ReviewMarker | null; latest: ReviewMarker | null }> {
  const sha = await headSha(cwd)
  const all = await allMarkers(cwd)
  return { sha, marker: all.find(m => m.sha === sha) ?? null, latest: all[0] ?? null }
}

/** Markers harvest has not folded back yet, newest first. */
export async function unharvested(cwd: string): Promise<ReviewMarker[]> {
  return (await allMarkers(cwd)).filter(m => m.harvested === null)
}

/** Stamps the marker for `sha` as harvested; returns how many it changed (0 when none, or already harvested). */
export async function markHarvested(cwd: string, sha: string, now: string): Promise<number> {
  const m = await readMarker(cwd, sha)
  if (!m || m.harvested) return 0
  await writeFile(join(await reviewDir(cwd), `${sha.toLowerCase()}.json`), JSON.stringify({ ...m, harvested: now }, null, 2) + '\n')
  return 1
}
