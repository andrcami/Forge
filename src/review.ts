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

export const OLD_SECURITY_SKILL_NOTICE =
  'Security skill predates the framework sections: run the refresh in /forge:build (Refresh an existing security skill).'

/** Added when only lockfiles changed and nobody reviewed them. */
export const LOCKFILE_NOT_REVIEWED = 'No security reviewer is recorded for this lockfile change.'

const LOCKFILES = new Set([
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'deno.lock',
  'go.sum', 'go.work.sum', 'Cargo.lock', 'Gemfile.lock', 'composer.lock', 'poetry.lock', 'Pipfile.lock', 'pdm.lock', 'uv.lock',
  'packages.lock.json', 'gradle.lockfile', 'mix.lock', 'pubspec.lock', 'Podfile.lock', 'Package.resolved', 'flake.lock', '.terraform.lock.hcl',
  'Chart.lock', 'MODULE.bazel.lock', 'pylock.toml', 'pixi.lock', 'rebar.lock', 'paket.lock', 'Cartfile.resolved', 'buildscript-gradle.lockfile',
])

/** Whether every file changed since `base` is a lockfile. False when git cannot tell. */
async function onlyLockfiles(cwd: string, base: string): Promise<boolean> {
  try {
    // the user's git config must not hide a changed file: diff.relative and diff.ignoreSubmodules can
    const out = await simpleGit(cwd).raw(['diff', '--name-only', '--no-renames', '--no-relative', '--ignore-submodules=none', '-z', '--end-of-options', `${base}...HEAD`, '--'])
    const files = out.split('\0').filter(Boolean)
    return files.length > 0 && files.every(f => LOCKFILES.has(f.slice(f.lastIndexOf('/') + 1)))
  } catch { return false }
}

/**
 * A security skill generated before the framework sections has no `## Frameworks`
 * heading. When the security reviewer ran against one, the report must say so:
 * the notice goes after the `Panel:` line, or first when there is none.
 *
 * Such a skill normally has no supply chain row either (both came with 0.24.0), so a
 * change to lockfiles only gets no reviewer at all. The report then says that too.
 * A misaligned review stops before the panel, for a reason of its own.
 */
async function withOldSkillNotice(cwd: string, m: Pick<ReviewMarker, 'panel' | 'verdict' | 'base'>, report: string): Promise<string> {
  if (report.includes(OLD_SECURITY_SKILL_NOTICE)) return report
  const reviewed = m.panel.includes('security')
  if (!reviewed && (m.panel.length > 0 || m.verdict === 'misaligned')) return report
  const top = (await simpleGit(cwd).revparse(['--show-toplevel'])).trim()
  let skill: string
  try { skill = await readFile(join(top, '.claude', 'skills', 'security', 'SKILL.md'), 'utf8') } catch { return report }
  if (/^##\s+Frameworks\b/m.test(skill)) return report
  if (!reviewed && !(await onlyLockfiles(cwd, m.base))) return report
  const notice = reviewed ? OLD_SECURITY_SKILL_NOTICE : `${LOCKFILE_NOT_REVIEWED} ${OLD_SECURITY_SKILL_NOTICE}`
  const lines = report.split('\n')
  const at = lines.findIndex(l => /^Panel:/.test(l))
  if (at < 0) return `${notice}\n\n${report}`
  lines.splice(at + 1, 0, notice)
  return lines.join('\n')
}

/**
 * Writes `<sha>.json` (and `<sha>.md` when a report is given) for the current HEAD; returns the JSON path.
 * The report gains the old-skill notice when it applies (see withOldSkillNotice).
 */
export async function writeMarker(cwd: string, m: Omit<ReviewMarker, 'sha' | 'reviewedAt' | 'harvested'>, report?: string): Promise<string> {
  validate(m)
  const dir = await reviewDir(cwd)
  const sha = await headSha(cwd)
  await mkdir(dir, { recursive: true })
  const marker: ReviewMarker = { ...m, sha, reviewedAt: new Date().toISOString(), harvested: null }
  const path = join(dir, `${sha.toLowerCase()}.json`)
  await writeFile(path, JSON.stringify(marker, null, 2) + '\n')
  if (report !== undefined) await writeFile(join(dir, `${sha.toLowerCase()}.md`), await withOldSkillNotice(cwd, m, report))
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
  // a marker file that does not parse, or parses to something that is not a marker, is skipped,
  // not fatal: one bad file must not hide the rest
  const found = await Promise.all(names.map(n => readFileMarker(join(dir, n)).catch(() => null)))
  return found.filter(isMarker).sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt))
}

function isMarker(m: unknown): m is ReviewMarker {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return false
  const r = m as Record<string, unknown>
  return typeof r.sha === 'string' && typeof r.reviewedAt === 'string'
}

/** Paths harvest writes after a review. A change to only these carries the review over to the new HEAD. */
export const CARRY_PATH = /^(?:docs\/context\/.+|\.claude\/skills\/[^/]+\/SKILL\.md)$/

/**
 * The newest marker whose sha is an ancestor of `sha`, when every path changed since it is a
 * lesson or context path (CARRY_PATH); else null. Mirrors the hook's carry-over.
 */
async function carriedMarker(cwd: string, sha: string, all: ReviewMarker[]): Promise<ReviewMarker | null> {
  const git = simpleGit(cwd)
  for (const m of all) {
    if (m.sha === sha || !/^[0-9a-f]{40,64}$/i.test(m.sha)) continue
    let ancestor = false
    try { ancestor = (await git.raw(['merge-base', m.sha, sha])).trim().toLowerCase() === m.sha.toLowerCase() } catch { continue }
    if (!ancestor) continue
    const changed = (await git.raw(['-c', 'core.quotepath=false', 'diff', '--no-renames', '--no-ext-diff', '--name-only', m.sha, sha])).split(/\r?\n/).filter(Boolean)
    return changed.every(p => CARRY_PATH.test(p)) ? m : null
  }
  return null
}

/**
 * The marker for the current HEAD, plus the newest marker on any sha. When HEAD has no marker of
 * its own but only lessons and context changed since a reviewed ancestor, that marker counts for
 * HEAD and `carried` is true (harvest commits after the review must not make it stale).
 */
export async function reviewStatus(cwd: string): Promise<{ sha: string; marker: ReviewMarker | null; latest: ReviewMarker | null; carried: boolean }> {
  const sha = await headSha(cwd)
  const all = await allMarkers(cwd)
  const own = all.find(m => m.sha === sha) ?? null
  const carried = own ? null : await carriedMarker(cwd, sha, all)
  return { sha, marker: own ?? carried, latest: all[0] ?? null, carried: carried !== null }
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
