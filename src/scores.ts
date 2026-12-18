/**
 * Scoring a stage and keeping what comes of it: `forge score` grades a stage's
 * output files with each scorer that targets it and records the latest grade;
 * `forge approve` turns a below-pass grade into a finding; `forge scores`
 * lists grades and findings for harvest. Scoring never blocks a phase.
 */
import { createHash } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative } from 'node:path'
import { gateProblems, loadBlueprint, matches, order, reqStage, reqWhen, skipReason, type Blueprint } from './blueprint.js'
import { claudeRunner, judge, scoringSettings, type JudgeDoc, type JudgeRunner } from './judge.js'
import { loadScorers, scorersFor, slugify, type Scorer } from './scorers.js'
import { readState, writeState, type FailedScore, type Finding, type ForgeState, type ScoreEntry } from './state.js'

/** A stage that cannot be scored, with the reason to show. */
export class ScoreRefusal extends Error {}

/**
 * The file's text, or null when it is missing or not a file. The blueprint
 * already refuses paths that leave the project; this also refuses a symlink
 * that points outside it, because the text goes to the judge.
 */
async function readIfFile(projectDir: string, rel: string): Promise<string | null> {
  try {
    const file = join(projectDir, rel)
    if (!(await stat(file)).isFile()) return null
    const [root, real] = [await realpath(projectDir), await realpath(file)]
    const back = relative(root, real)
    if (back === '' || back.startsWith('..') || isAbsolute(back)) throw new ScoreRefusal(`${rel} resolves outside the project`)
    return await readFile(real, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

async function filesOf(projectDir: string, outputs: string[], role: JudgeDoc['role']): Promise<JudgeDoc[]> {
  const docs: JudgeDoc[] = []
  for (const path of outputs) {
    if (path.endsWith('/')) continue
    const text = await readIfFile(projectDir, path)
    if (text !== null) docs.push({ path, text, role })
  }
  return docs
}

/** What the judge sees: the stage's output files (graded), then those of the stages it requires here (context). */
export async function stageDocs(projectDir: string, bp: Blueprint, stage: string): Promise<JudgeDoc[]> {
  const state = await readState(projectDir)
  const graded = await filesOf(projectDir, bp.stages[stage].outputs, 'graded')
  const context: JudgeDoc[] = []
  for (const r of bp.stages[stage].requires) {
    const need = reqStage(r)
    if (!matches(reqWhen(r), state) || skipReason(bp, state, need)) continue
    for (const d of await filesOf(projectDir, bp.stages[need].outputs, 'context')) {
      if (![...graded, ...context].some(x => x.path === d.path)) context.push(d)
    }
  }
  return [...graded, ...context]
}

/** sha256 over the graded documents, sorted by path. */
export function digestOf(docs: JudgeDoc[]): string {
  const h = createHash('sha256')
  // Plain comparison and LF line ends, so a checkout on another machine hashes the same.
  for (const d of docs.filter(x => x.role === 'graded').sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
    h.update(`${d.path}\0${d.text.replace(/\r\n?/g, '\n')}\0`)
  }
  return h.digest('hex')
}

const num = (n: number) => String(Math.round(n * 100) / 100)

export function describeScore(name: string, e: ScoreEntry | FailedScore): string[] {
  if ('failed' in e) return [`${name}: the grade is unavailable (${e.failed})`]
  return [
    `${name}: ${e.label}, score ${num(e.score)} (passing ${num(e.passingScore)}) — ${e.passed ? 'passed' : 'not passed'}`,
    ...(e.summary ? [`  ${e.summary}`] : []),
    ...e.points.filter(p => !p.met).map(p => `  unmet: ${p.point} — ${p.note}`),
  ]
}

/** Judges each scorer for the stage in turn and returns the state with the stage's scores replaced. */
export async function scoreStage(projectDir: string, stage: string,
  deps: { runner: JudgeRunner; model: string; now: () => string }): Promise<{ state: ForgeState; lines: string[]; scored: boolean }> {
  const bp = await loadBlueprint(projectDir)
  const state = await readState(projectDir)
  if (!state) throw new ScoreRefusal(`there is no docs/forge/state.json — the ${order(bp)[0]} phase writes state.json first`)
  const problems = gateProblems(bp, state, stage)
  if (problems.length) throw new ScoreRefusal(problems.join('\n'))
  const scorers = scorersFor(await loadScorers(projectDir, bp), stage)
  if (!scorers.length) return { state, lines: [`no scorer grades ${stage}`], scored: false }
  const docs = await stageDocs(projectDir, bp, stage)
  if (!docs.some(d => d.role === 'graded')) {
    throw new ScoreRefusal(`nothing to grade: ${stage} has no output file yet (${bp.stages[stage].outputs.join(', ') || 'it writes none'})`)
  }
  const digest = digestOf(docs)

  const results: Record<string, ScoreEntry | FailedScore> = {}
  const lines: string[] = []
  for (const scorer of scorers) {
    const graded = deps.now()
    const r = await judge(scorer, docs, deps.runner)
    if ('failed' in r) results[scorer.name] = { failed: r.failed, graded }
    else {
      const score = scorer.labels.find(l => l.value === r.verdict.label)!.score
      results[scorer.name] = {
        label: r.verdict.label, score, passingScore: scorer.passingScore, passed: score >= scorer.passingScore,
        summary: r.verdict.summary, points: r.verdict.points, graded, digest, model: deps.model,
        ...(r.costUsd === undefined ? {} : { costUsd: r.costUsd }),
      }
    }
    lines.push(...describeScore(scorer.name, results[scorer.name]))
  }
  return { state: { ...state, scores: { ...state.scores, [stage]: results } }, lines, scored: true }
}

/** At approval: flags a stale score and appends a finding for each score of the stage below its pass mark. */
export function recordFindings(state: ForgeState, stage: string, currentDigest: string, now: string,
  scorers: Scorer[]): { state: ForgeState; lines: string[] } {
  const lines: string[] = []
  const findings: Finding[] = [...(state.findings ?? [])]
  for (const [name, e] of Object.entries(state.scores?.[stage] ?? {})) {
    if ('failed' in e) continue
    const stale = e.digest !== currentDigest
    if (stale) lines.push(`the ${name} score is stale: ${stage}'s documents changed after it was graded — run forge score ${stage} again before the next approval`)
    if (e.passed) continue
    const unmet = e.points.filter(p => !p.met).map(p => ({ point: p.point, note: p.note }))
    findings.push({
      stage, scorer: name, scorerSlug: scorers.find(s => s.name === name)?.slug ?? slugify(name),
      label: e.label, score: e.score, passingScore: e.passingScore, unmet, approved: now, stale, harvested: null,
    })
    lines.push(`finding recorded: ${name} graded ${e.label} (${num(e.score)}, passing ${num(e.passingScore)}) with ${unmet.length} unmet point${unmet.length === 1 ? '' : 's'}`)
  }
  if (findings.length === (state.findings ?? []).length) return { state, lines }
  return { state: { ...state, findings }, lines }
}

export function markHarvested(state: ForgeState, stage: string, now: string): { state: ForgeState; count: number } {
  let count = 0
  const findings = (state.findings ?? []).map(f => {
    if (f.stage !== stage || f.harvested) return f
    count++
    return { ...f, harvested: now }
  })
  return { state: count ? { ...state, findings } : state, count }
}

/** What the CLI hands these commands. */
export interface ScoresContext {
  root: string
  bp: Blueprint
  state: ForgeState | null
  home: string
  verb: 'score' | 'scores'
  positional: string[]
  bools: Set<string>
  out: (s: string) => void
  err: (s: string) => void
  now: string
  judge?: JudgeRunner
}

/** The lesson id a harvest should use for an unmet point, so the same point failing elsewhere is a second sighting. */
export const lessonIdFor = (f: Finding, point: string) => `scorer-${f.scorerSlug}-${slugify(point)}`

export async function scoresCommand(c: ScoresContext): Promise<number> {
  const json = c.bools.has('--json')
  if (c.verb === 'score') {
    const stage = c.positional[0]
    if (!stage) { c.err('score needs a stage name'); return 1 }
    const settings = scoringSettings(c.home, c.root)
    if (!settings.enabled) { c.out('scoring is off'); return 0 }
    try {
      const { state, lines, scored } = await scoreStage(c.root, stage, { runner: c.judge ?? claudeRunner(settings.model), model: settings.model, now: () => c.now })
      if (!scored) { c.out(json ? '{}' : lines.join('\n')); return 0 }
      // The judge takes minutes; re-read so only this stage's scores replace what is on disk now.
      const fresh = await readState(c.root) ?? state
      await writeState(c.root, { ...fresh, scores: { ...fresh.scores, [stage]: state.scores![stage] } })
      c.out(json ? JSON.stringify(state.scores![stage], null, 2) : lines.join('\n'))
      return 0
    } catch (e) {
      if (!(e instanceof ScoreRefusal)) throw e
      c.err(e.message)
      return 1
    }
  }

  const [sub, stage] = c.positional
  if (sub === 'findings') {
    const all = (c.state?.findings ?? []).filter(f => !c.bools.has('--unharvested') || !f.harvested)
    if (json) {
      c.out(JSON.stringify(all.map(f => ({ ...f, unmet: f.unmet.map(u => ({ ...u, lessonId: lessonIdFor(f, u.point) })) })), null, 2))
    } else if (!all.length) c.out('no findings')
    else c.out(all.flatMap(f => [
      `${f.stage}: ${f.scorer} — ${f.label} (${num(f.score)}, passing ${num(f.passingScore)}), approved ${f.approved}${f.stale ? ', stale' : ''}${f.harvested ? `, harvested ${f.harvested}` : ''}`,
      ...f.unmet.map(u => `  ${u.point} — ${u.note}\n    lesson id: ${lessonIdFor(f, u.point)}`),
    ]).join('\n'))
    return 0
  }
  if (sub === 'done') {
    if (!stage) { c.err('scores done needs a stage name'); return 1 }
    if (!c.state) { c.err('no docs/forge/state.json yet'); return 1 }
    const { state, count } = markHarvested(c.state, stage, c.now)
    if (count) await writeState(c.root, state)
    c.out(`${count} finding${count === 1 ? '' : 's'} of ${stage} marked harvested`)
    return 0
  }
  if (sub) { c.err(`unknown scores command: ${sub}`); return 1 }
  const scores = c.state?.scores ?? {}
  if (json) c.out(JSON.stringify(scores, null, 2))
  else if (!Object.keys(scores).length) c.out('no grades yet')
  else c.out(Object.entries(scores).flatMap(([st, byScorer]) =>
    Object.entries(byScorer).flatMap(([name, e]) => describeScore(`${st}/${name}`, e))).join('\n'))
  return 0
}
