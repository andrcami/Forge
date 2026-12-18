/**
 * Scorers: rubric files, after the Open Factory Spec's. A scorer is a directory
 * with a scorer.md — frontmatter (name, stages, labels, passingScore) and a
 * rubric of numbered points, each opening with a bold name. Forge ships one per
 * phase (references/scorers/<slug>/scorer.md); a project adds its own under
 * docs/forge/scorers/<slug>/scorer.md, validated as strictly as the blueprint.
 */
import { parseFrontmatter } from './frontmatter.js'
import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { Blueprint } from './blueprint.js'

export interface Label { value: string; score: number; description?: string }

export interface Scorer {
  /** The scorer's directory name. */
  slug: string
  name: string
  description?: string
  stages: string[]
  labels: Label[]
  passingScore: number
  /** The body: the rubric. */
  rubric: string
  /** The bold name of each numbered point, in order. */
  points: string[]
  origin: 'forge' | 'project'
  /** Where it was read from, for messages. */
  file: string
}

export class ScorerError extends Error {}

export const PROJECT_SCORERS = join('docs', 'forge', 'scorers')
const FORGE_SCORERS = fileURLToPath(new URL('../references/scorers', import.meta.url))
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/
const KEYS = ['name', 'description', 'stages', 'labels', 'passingScore']
// OFS fields Forge has no use for: no workers, no task scope, and every run is graded.
const REFUSED = ['workers', 'scopeMode', 'samplingRate', 'output']

function fail(where: string, msg: string): never {
  throw new ScorerError(`${where}: ${msg}`)
}

const unit = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1

/** The bold name opening each numbered point, minus a trailing "." or ":". */
export function rubricPoints(body: string): string[] {
  return [...body.matchAll(/^[ \t]*\d+\.[ \t]+\*\*(.+?)\*\*/gm)].map(m => m[1].trim().replace(/[.:]+$/, '').trim())
}

/** 'Non-goals are decisions' -> 'non-goals-are-decisions'. */
export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

function parseLabels(v: unknown, passing: number, where: string): Label[] {
  if (!Array.isArray(v) || v.length < 2) fail(where, 'labels needs two or more entries')
  const seen = new Set<string>()
  const labels = v.map((l, i) => {
    const w = `${where}: labels[${i}]`
    if (typeof l !== 'object' || l === null || Array.isArray(l)) fail(w, 'must be an object')
    const o = l as Record<string, unknown>
    for (const k of Object.keys(o)) if (!['value', 'score', 'description'].includes(k)) fail(w, `unknown key "${k}" (allowed: value, score, description)`)
    if (typeof o.value !== 'string' || !o.value.trim()) fail(w, 'needs a "value"')
    if (seen.has(o.value)) fail(w, `duplicate label value "${o.value}"`)
    seen.add(o.value)
    if (!unit(o.score)) fail(w, 'score is a number from 0 to 1')
    if (o.description !== undefined && typeof o.description !== 'string') fail(w, 'description is text')
    return { value: o.value, score: o.score, ...(o.description === undefined ? {} : { description: o.description }) }
  })
  if (!labels.some(l => l.score >= passing)) fail(where, `no label has a score at or above passingScore ${passing}, so nothing could pass`)
  if (!labels.some(l => l.score < passing)) fail(where, `no label has a score below passingScore ${passing}, so nothing could fail`)
  return labels
}

export function parseScorer(raw: string, slug: string, file: string, origin: 'forge' | 'project'): Scorer {
  let parsed: { data: Record<string, unknown>; content: string }
  try { parsed = parseFrontmatter(raw) } catch (e) { fail(file, `frontmatter is not valid YAML (${(e as Error).message.split('\n')[0]})`) }
  const o = parsed.data as Record<string, unknown>
  for (const k of Object.keys(o)) {
    if (REFUSED.includes(k)) fail(file, `"${k}" is not accepted: Forge has no workers or task scope, and every run is graded`)
    if (!KEYS.includes(k) && !k.startsWith('x-')) fail(file, `unknown key "${k}" (allowed: ${KEYS.join(', ')}, and x- keys)`)
  }
  if (typeof o.name !== 'string' || !o.name.trim()) fail(file, 'needs a "name"')
  if (o.description !== undefined && typeof o.description !== 'string') fail(file, 'description is text')
  if (!Array.isArray(o.stages) || o.stages.length === 0 || o.stages.some(s => typeof s !== 'string')) fail(file, 'stages is a non-empty list of stage names')
  if (!unit(o.passingScore)) fail(file, 'passingScore is a number from 0 to 1')
  const labels = parseLabels(o.labels, o.passingScore, file)
  const rubric = parsed.content.trim()
  if (!rubric) fail(file, 'the rubric (the body) is empty')
  const points = rubricPoints(rubric)
  if (points.length === 0) fail(file, 'the rubric has no numbered point with a bold name, like "1. **Non-goals are decisions.** ..."')
  const slugs = points.map(slugify)
  const empty = points.find((_, i) => !slugs[i])
  if (empty !== undefined) fail(file, `the point "${empty}" has no letters or digits in its name`)
  const dup = points.find((_, i) => slugs.indexOf(slugs[i]) !== i)
  if (dup !== undefined) fail(file, `two points have the same name once written as a slug: "${dup}"`)
  return {
    slug, name: o.name, ...(o.description === undefined ? {} : { description: o.description }),
    stages: o.stages as string[], labels, passingScore: o.passingScore, rubric, points, origin, file,
  }
}

/** Every stage a scorer names exists and writes a file; no name is used twice. */
export function validateScorers(scorers: Scorer[], bp: Blueprint): void {
  const names = new Map<string, Scorer>()
  const slugsSeen = new Map<string, Scorer>()
  for (const s of scorers) {
    const first = names.get(s.name)
    if (first) {
      fail(s.file, `the name "${s.name}" is already used by ${first.file}; a project cannot replace a Forge scorer, and names are unique`)
    }
    names.set(s.name, s)
    const sameSlug = slugsSeen.get(s.slug)
    if (sameSlug) fail(s.file, `the directory name "${s.slug}" is already used by ${sameSlug.file}; a project cannot replace a Forge scorer, and slugs are unique`)
    slugsSeen.set(s.slug, s)
    for (const stage of s.stages) {
      const st = bp.stages[stage]
      if (!st) fail(s.file, `stage "${stage}" is not in the blueprint (the stages are ${Object.keys(bp.stages).join(', ')})`)
      if (!st.outputs.some(p => !p.endsWith('/'))) fail(s.file, `stage "${stage}" writes no file to grade (its outputs are ${st.outputs.length ? 'directories' : 'none'})`)
    }
  }
}

async function readDir(dir: string, origin: 'forge' | 'project', shown: (slug: string) => string): Promise<Scorer[]> {
  let slugs: string[]
  try {
    slugs = (await readdir(dir, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => e.name).sort()
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
  const out: Scorer[] = []
  for (const slug of slugs) {
    if (!KEBAB.test(slug)) fail(shown(slug), 'a scorer directory is named in lower-case letters, digits and dashes (kebab-case)')
    let raw: string
    try { raw = await readFile(join(dir, slug, 'scorer.md'), 'utf8') } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') fail(shown(slug), 'a scorer directory needs a scorer.md')
      throw e
    }
    out.push(parseScorer(raw, slug, shown(slug), origin))
  }
  return out
}

/** Forge's scorers, then the project's, validated against the project's blueprint. */
export async function loadScorers(projectDir: string, bp: Blueprint): Promise<Scorer[]> {
  const forge = await readDir(FORGE_SCORERS, 'forge', slug => join('references', 'scorers', slug, 'scorer.md'))
  const project = await readDir(join(projectDir, PROJECT_SCORERS), 'project', slug => join(PROJECT_SCORERS, slug, 'scorer.md'))
  const all = [...forge, ...project]
  validateScorers(all, bp)
  return all
}

export function scorersFor(scorers: Scorer[], stage: string): Scorer[] {
  return scorers.filter(s => s.stages.includes(stage))
}
