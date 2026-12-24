import { readFile, readdir, stat } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { adoptDir, parseProgress } from '../../src/adopt.js'
import { parseFrontmatter } from '../../src/frontmatter.js'
import { parseLesson, styleWarnings, type Lesson } from '../../src/lesson.js'
import { headSha, readMarker, reviewDir, type ReviewMarker } from '../../src/review.js'

/** An external plugin a sample runs with, pinned so a run is reproducible. */
export interface PluginPin {
  name: string
  /** owner/repo on GitHub */
  repo: string
  /** a full commit SHA */
  ref: string
  /**
   * The directory holding the skill's SKILL.md, for a repo that keeps it outside
   * `skills/` (installed with `npx skills add` in real use). Omit for a plugin.
   */
  skill?: string
  /**
   * What the weekly pin check compares the pin with: the newest release tag, or
   * the default branch's head (the default).
   */
  track?: 'tags' | 'branch'
}

/** One command the runner executed in the generated project. */
export interface VerifyStep {
  command: string
  code: number
  tail: string
}

/** Checks any sample can make on the files it leaves behind. */
interface ContentExpect {
  skills?: { present?: string[]; absent?: string[] }
  files?: { present?: string[]; absent?: string[] }
  /** `file` may hold `*` in a path segment: contains needs one match, notContains forbids every match. */
  contains?: Array<{ file: string; pattern: string; why: string }>
  notContains?: Array<{ file: string; pattern: string; why: string }>
}

/** What a sample project should look like after the phases it lists have run. */
export interface PhaseExpectation {
  description: string
  /** Phases the runner invokes, in order. A phase that should refuse is still listed. */
  phases: Array<'scope' | 'architect' | 'design' | 'build' | `stage:${string}`>
  /** How the runner sets the sample up. Never shown to the phases. */
  harness?: {
    /** External plugins installed alongside Forge. */
    plugins?: PluginPin[]
    /** Also run the generated e2e command (needs a browser). Install and test always run. */
    e2e?: boolean
    /**
     * A Node script, relative to the sample dir, that stands in for the judge's
     * `claude -p`: the runner sets FORGE_JUDGE_CMD to it for every phase, so the
     * grade is the same on every run.
     */
    judgeStub?: string
  }
  expect: ContentExpect & {
    sizeClass: 'throwaway' | 'tool' | 'product'
    hasUI: boolean
    /** Approvals that must be stamped. Any approval not listed must be absent. A `stage:<name>` phase adds <name>. */
    approvals: string[]
    /** null: no escalation may be open. An object: one must be, owned by this phase. */
    escalation: null | { owner: string }
  }
  /**
   * Other acceptable outcomes. Each is laid over `expect` (its fields replace
   * the base's) and the sample passes when `expect` or any of these holds in
   * full. For a sample where Forge may rightly catch a problem in more than one
   * phase.
   */
  anyOf?: Array<Partial<PhaseExpectation['expect']> & { name: string }>
}

/** A lesson the library must hold after a harvest. */
export interface LibraryLesson {
  /** regex the lesson body must match (case-insensitive) */
  match: string
  why: string
  id?: string
  status?: 'observed' | 'confirmed' | 'retired'
  /** tags it must carry; a trailing `*` matches a namespace, e.g. `skill:*` */
  tags?: string[]
  /** how many evidence entries it must have */
  evidence?: number
  /** ids the lesson must answer to, as its id or an alias: a merge keeps the ids it folded in */
  idOrAlias?: string[]
}

/** The lesson-library commands a sample can run, each alone. */
export const LIBRARY_PHASES = ['harvest', 'dedupe', 'sync'] as const
export type LibraryPhase = typeof LIBRARY_PHASES[number]

/**
 * What a project should look like after a lesson-library command ran in it:
 * `/forge:harvest` on a feature branch, `/forge:lessons dedupe`, or
 * `/forge:lessons sync`. The runner builds the repo: `seed/` committed on main,
 * then, when the sample names a branch, `branch/` laid over it and committed on
 * `harness.branch.name`. A sample's own `lib/` replaces the seed's library.
 */
export interface HarvestExpectation {
  description: string
  phases: [LibraryPhase]
  /** `branch` is required for harvest, which reads the branch's work; dedupe and sync run on main */
  harness: BranchHarness
  expect: ContentExpect & {
    /** The library is the one the workspace's .forge.json names. */
    library: {
      /** exactly this many lessons */
      count?: number
      lessons?: LibraryLesson[]
      /** no lesson body may match */
      absent?: Array<{ pattern: string; why: string }>
      /** every lesson passes the Simplified Technical English lint (`forge lessons check`) */
      style?: boolean
    }
    /** files that must be byte-for-byte as the runner set them up */
    unchanged?: string[]
  }
}

/** How the runner builds the repo a branch phase runs on. Never shown to the phase. */
export interface BranchHarness {
  /** the feature branch to commit branch/ on; without one the workspace is the seed's initial commit on main */
  branch?: {
    name: string
    message: string
    /** commits made on the branch before its own, in order: each lays a folder of the sample over the tree and commits it with its message */
    earlier?: Array<{ from: string; message: string }>
  }
  /** take seed/ from another sample; the sample's own seed/ is laid over it */
  seedFrom?: string
  /** take branch/ from another sample instead of this one */
  branchFrom?: string
  /** files copied into `<git-common-dir>/` after the commits: relative path there -> file in the sample folder */
  commonDir?: Record<string, string>
  /** bare program names allowed as `Bash(<program>:*)` for the phase, for the commands the seed's checks run */
  allowPrograms?: string[]
}

/** The commands that run on a repo the runner builds (seed on main, maybe a branch), each alone. */
export const BRANCH_PHASES = [...LIBRARY_PHASES, 'review', 'adopt'] as const
export type BranchPhase = typeof BRANCH_PHASES[number]

const VERDICTS = ['pass', 'changes', 'misaligned'] as const
const INTENTS = ['aligned', 'partial', 'misaligned', 'none'] as const

/** A pattern the review report must (or must not) match, case-insensitive and multiline. */
interface ReportPattern { pattern: string; why: string }

/**
 * What `/forge:review` should leave for the branch HEAD: the marker in
 * `<git-common-dir>/forge/review/<sha>.json` and its `<sha>.md` report.
 */
export interface ReviewExpect {
  verdict?: typeof VERDICTS[number]
  intent?: typeof INTENTS[number]
  /** at least this many BLOCK findings */
  blocksAtLeast?: number
  /** the panel is exactly these skills, in any order; [] means no reviewer ran */
  panel?: string[]
  /** each of these skills reviewed */
  panelIncludes?: string[]
  /** a finding names this lesson, as its lessonId or in its rule */
  findingCitesLesson?: string
  /** one finding has one of these severities, and its `where` and `rule` match (case-insensitive) */
  finding?: { severity: string[]; where: string; rule: string; why: string }
  reportMatches?: ReportPattern[]
  reportAbsent?: ReportPattern[]
}

/**
 * `/forge:review` on a feature branch. The runner builds the repo as for a
 * harvest: `seed/` committed on main, `branch/` laid over it on
 * `harness.branch.name`.
 */
export interface ReviewExpectation {
  description: string
  phases: ['review']
  harness: BranchHarness
  expect: ContentExpect & { review: ReviewExpect }
}

/**
 * What `/forge:adopt` should leave on an existing repository: the branch, the
 * progress file in the git common dir, one commit per item, and no change to
 * application code.
 */
export interface AdoptExpect {
  /** the branch adopt works on; "forge/adopt" */
  branch: string
  /** the repository has exactly one root commit, the seed's "Initial state": no `git init` happened */
  rootCommitKept?: boolean
  /** each of these ids is `done` in the progress file */
  itemsDone?: string[]
  /** every `done` item has exactly one commit on the branch whose subject starts `adopt: <id> —` */
  oneCommitPerItem?: boolean
  /** keys docs/forge/commands.json must hold */
  commandsRecorded?: string[]
  /** words no command in docs/forge/commands.json may contain */
  commandsAbsent?: string[]
  /** the branch differs from main only under docs/, .claude/, DESIGN.md, .gitignore, and CLAUDE.md files */
  noAppCodeChanged?: boolean
}

/** `/forge:adopt` on an existing repository the runner builds from `seed/`. */
export interface AdoptExpectation {
  description: string
  phases: ['adopt']
  harness: BranchHarness
  expect: ContentExpect & { adopt: AdoptExpect }
}

export type Expectation = PhaseExpectation | HarvestExpectation | ReviewExpectation | AdoptExpectation

/** A sample that runs one lesson-library command (harvest, dedupe, or sync) rather than the phases. */
export const isHarvest = (e: Expectation): e is HarvestExpectation =>
  (LIBRARY_PHASES as readonly string[]).includes(e.phases?.[0] as string)

/** A sample that runs `/forge:review` on a branch. */
export const isReview = (e: Expectation): e is ReviewExpectation => e.phases?.[0] === 'review'

/** A sample that runs `/forge:adopt` on an existing repository. */
export const isAdopt = (e: Expectation): e is AdoptExpectation => e.phases?.[0] === 'adopt'

/** A sample the runner builds a git repo for, and runs one command on: no plugin pins, no judge stub, no build verify. */
export const isBranch = (e: Expectation): e is HarvestExpectation | ReviewExpectation | AdoptExpectation =>
  (BRANCH_PHASES as readonly string[]).includes(e.phases?.[0] as string)

export interface Finding {
  check: string
  message: string
}

const PHASES = ['scope', 'architect', 'design', 'build']
const APPROVALS = ['scope', 'architecture', 'design']
/** A project stage from the sample's own docs/forge/blueprint.json, run with /forge:stage. */
const STAGE_PHASE = /^stage:([a-z][a-z0-9-]*)$/
/** The approvals a sample may expect: Forge's, and each project stage it runs. */
const approvalsFor = (phases: string[] = []) =>
  [...APPROVALS, ...phases.map(p => STAGE_PHASE.exec(p)?.[1]).filter((s): s is string => Boolean(s))]

/** Validates an expect.json before a run spends anything on it. */
/**
 * A Docker prune with no `--filter label=…`: it deletes other projects' images,
 * caches, or volumes on a developer's machine. Generated commands must never run one.
 */
export function unscopedPrune(command: string): boolean {
  return command.split(/&&|\|\||;|\n/).some(part =>
    /\b(docker|podman)\s+(system|image|container|volume|builder|network)\s+prune\b/.test(part) &&
    !/--filter[=\s]+["']?label=/.test(part))
}

/**
 * Where a generated project can hide a prune: commands.json itself, the
 * package.json scripts those commands call, and the scripts/ directory.
 */
async function pruneSources(dir: string, commands: Record<string, unknown>): Promise<Array<[string, string]>> {
  const out: Array<[string, string]> = Object.entries(commands)
    .filter(([, v]) => typeof v === 'string').map(([k, v]) => [`commands.json ${k}`, v as string])
  try {
    const scripts = JSON.parse((await readIf(join(dir, 'package.json'))) ?? '{}').scripts ?? {}
    for (const [k, v] of Object.entries(scripts)) if (typeof v === 'string') out.push([`package.json script ${k}`, v])
  } catch { /* not JSON: nothing to scan */ }
  try {
    for (const e of await readdir(join(dir, 'scripts'), { withFileTypes: true })) {
      if (!e.isFile()) continue
      const body = await readIf(join(dir, 'scripts', e.name))
      // comments may name the forbidden command to warn against it
      if (body) out.push([`scripts/${e.name}`, body.split('\n').filter(l => !/^\s*(#|\/\/)/.test(l)).join('\n')])
    }
  } catch { /* no scripts/ */ }
  return out
}

/** Files that show a project starts containers, by name or by what they mention. */
const CONTAINER_FILES = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml']
const CONTAINER_MANIFESTS = ['package.json', 'go.mod', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'Gemfile', 'mix.exs']
const STARTS_CONTAINERS = /\b(docker|podman)\b|\bcompose\s+up\b|testcontainers/i

/** Whether the generated project starts containers: its commands, a Compose file, or a Testcontainers dependency. */
export async function startsContainers(dir: string, commands: Record<string, unknown>): Promise<boolean> {
  const own = Object.entries(commands).filter(([k, v]) => k !== 'cleanup' && k !== 'services' && typeof v === 'string')
  if (own.some(([, v]) => STARTS_CONTAINERS.test(v as string))) return true
  for (const f of CONTAINER_FILES) if (await exists(join(dir, f))) return true
  for (const f of CONTAINER_MANIFESTS) {
    const body = await readIf(join(dir, f))
    if (body && /testcontainers/i.test(body)) return true
  }
  return false
}

export function validateExpectation(e: unknown): string[] {
  const errs: string[] = []
  const x = e as Expectation
  if (!x || typeof x !== 'object') return ['not an object']
  if (typeof x.description !== 'string' || !x.description) errs.push('description missing')
  if (isHarvest(x)) return [...errs, ...validateHarvest(x)]
  if (isReview(x)) return [...errs, ...validateReview(x)]
  if (isAdopt(x)) return [...errs, ...validateAdopt(x)]
  if (!Array.isArray(x.phases) || x.phases.length === 0) errs.push('phases missing')
  else if (x.phases.some(p => !PHASES.includes(p) && !STAGE_PHASE.test(p))) errs.push(`unknown phase in ${x.phases.join(',')}`)
  else if (x.phases[0] !== 'scope') errs.push('phases must start with scope')
  for (const p of (x as PhaseExpectation).harness?.plugins ?? []) {
    if (!p.name || !/^[\w.-]+\/[\w.-]+$/.test(p.repo ?? '') || !/^[0-9a-f]{40}$/.test(p.ref ?? '')) {
      errs.push(`harness plugin needs name, owner/repo, and a 40-char commit SHA: ${JSON.stringify(p)}`)
    }
    if (p.skill !== undefined && (typeof p.skill !== 'string' || !/^[\w.-]+(\/[\w.-]+)*$/.test(p.skill) || p.skill.split('/').includes('..'))) {
      errs.push(`harness plugin ${p.name}: skill must be a relative directory inside the repo`)
    }
    if (p.track !== undefined && p.track !== 'tags' && p.track !== 'branch') {
      errs.push(`harness plugin ${p.name}: track must be "tags" or "branch"`)
    }
  }
  const stub = (x as PhaseExpectation).harness?.judgeStub
  if (stub !== undefined && (typeof stub !== 'string' || !stub || isAbsolute(stub) || /^[a-z]:/i.test(stub) || stub.split(/[\\/]/).includes('..'))) {
    errs.push('harness.judgeStub must be a path inside the sample directory, without ..')
  }
  const ex = (x as PhaseExpectation).expect
  if (!ex) return [...errs, 'expect missing']
  const alts = (x as PhaseExpectation).anyOf
  if (alts !== undefined) {
    if (!Array.isArray(alts) || alts.length === 0) return [...errs, 'anyOf must be a non-empty list']
    for (const a of alts) {
      if (!a || typeof a.name !== 'string' || !a.name) { errs.push('each anyOf outcome needs a name'); continue }
      const { name, ...rest } = a
      errs.push(...validateExpectation({ ...x, anyOf: undefined, expect: { ...ex, ...rest } }).map(e => `anyOf "${name}": ${e}`))
    }
  }
  if (!['throwaway', 'tool', 'product'].includes(ex.sizeClass)) errs.push('expect.sizeClass invalid')
  if (typeof ex.hasUI !== 'boolean') errs.push('expect.hasUI must be boolean')
  const allowed = approvalsFor(x.phases)
  if (!Array.isArray(ex.approvals) || ex.approvals.some(a => !allowed.includes(a))) errs.push('expect.approvals invalid')
  if (ex.escalation !== null && !allowed.includes(ex.escalation?.owner as string)) errs.push('expect.escalation invalid')
  return [...errs, ...validateContent(ex)]
}

function validateContent(ex: ContentExpect): string[] {
  const errs: string[] = []
  for (const c of [...(ex.contains ?? []), ...(ex.notContains ?? [])]) {
    if (!c.file || !c.pattern || !c.why) errs.push(`content check needs file, pattern, why: ${JSON.stringify(c)}`)
    else try { new RegExp(c.pattern, 'i') } catch { errs.push(`bad regex: ${c.pattern}`) }
  }
  return errs
}

/** A path that stays inside its folder: relative, no `..`, no drive letter. */
const insidePath = (p: unknown): boolean =>
  typeof p === 'string' && p !== '' && !isAbsolute(p) && !/^[a-z]:/i.test(p) && !p.startsWith('/') && !p.startsWith('\\') &&
  !p.split(/[\\/]/).includes('..')

/** The harness fields every branch phase shares. */
function validateBranchHarness(h: BranchHarness | undefined): string[] {
  const errs: string[] = []
  if (!h) return errs
  const progs = h.allowPrograms
  if (progs !== undefined) {
    if (!Array.isArray(progs) || progs.some(p => typeof p !== 'string' || !/^[A-Za-z0-9._-]+$/.test(p))) {
      errs.push('harness.allowPrograms must be a list of bare program names (letters, digits, . _ -)')
    }
  }
  const earlier = h.branch?.earlier
  if (earlier !== undefined) {
    if (!Array.isArray(earlier)) errs.push('harness.branch.earlier must be a list of { from, message }')
    else for (const c of earlier) {
      if (!c || !insidePath(c.from) || typeof c.message !== 'string' || !c.message) {
        errs.push(`harness.branch.earlier needs a relative from folder (no ..) and a message: ${JSON.stringify(c)}`)
      }
    }
  }
  const common = h.commonDir
  if (common !== undefined) {
    if (!common || typeof common !== 'object' || Array.isArray(common)) errs.push('harness.commonDir must map relative paths to sample files')
    else for (const [k, v] of Object.entries(common)) {
      if (!insidePath(k)) errs.push(`harness.commonDir key must be a relative path without ..: ${JSON.stringify(k)}`)
      if (!insidePath(v)) errs.push(`harness.commonDir value must be a relative path without ..: ${JSON.stringify(v)}`)
    }
  }
  return errs
}

function validateAdopt(x: AdoptExpectation): string[] {
  const errs = validateBranchHarness(x.harness)
  if (x.phases.length !== 1) errs.push('an adopt sample runs adopt alone')
  const b = x.harness?.branch
  if (b && (!b.name || !b.message)) errs.push('harness.branch needs name and message')
  const a = x.expect?.adopt
  if (!a || typeof a !== 'object') return [...errs, 'expect.adopt missing']
  const known = ['branch', 'rootCommitKept', 'itemsDone', 'oneCommitPerItem', 'commandsRecorded', 'commandsAbsent', 'noAppCodeChanged']
  for (const k of Object.keys(a)) if (!known.includes(k)) errs.push(`expect.adopt.${k} is not a known check`)
  if (typeof a.branch !== 'string' || !a.branch) errs.push('expect.adopt.branch must be a branch name')
  for (const k of ['rootCommitKept', 'oneCommitPerItem', 'noAppCodeChanged'] as const) {
    if (a[k] !== undefined && typeof a[k] !== 'boolean') errs.push(`expect.adopt.${k} must be true or false`)
  }
  for (const k of ['itemsDone', 'commandsRecorded', 'commandsAbsent'] as const) {
    const v = a[k]
    if (v !== undefined && (!Array.isArray(v) || v.some(s => typeof s !== 'string' || !s))) errs.push(`expect.adopt.${k} must be a list of non-empty strings`)
  }
  return [...errs, ...validateContent(x.expect)]
}

function validateHarvest(x: HarvestExpectation): string[] {
  const errs = validateBranchHarness(x.harness)
  if (x.phases.length !== 1) errs.push(`a ${x.phases[0]} sample runs ${x.phases[0]} alone`)
  const b = x.harness?.branch
  if (x.phases[0] === 'harvest' && !b) errs.push('a harvest sample needs harness.branch: it harvests a branch')
  if (b && (!b.name || !b.message)) errs.push('harness.branch needs name and message')
  const lib = x.expect?.library
  if (!lib) return [...errs, 'expect.library missing']
  const regexes = [...(lib.lessons ?? []).map(l => l.match), ...(lib.absent ?? []).map(a => a.pattern)]
  for (const l of lib.lessons ?? []) {
    if (!l.match || !l.why) errs.push(`library lesson needs match and why: ${JSON.stringify(l)}`)
    if (l.idOrAlias && (!Array.isArray(l.idOrAlias) || l.idOrAlias.some(i => typeof i !== 'string'))) {
      errs.push(`library lesson idOrAlias must be a list of ids: ${JSON.stringify(l)}`)
    }
  }
  for (const a of lib.absent ?? []) if (!a.pattern || !a.why) errs.push(`library absent needs pattern and why: ${JSON.stringify(a)}`)
  for (const r of regexes) if (r) try { new RegExp(r, 'i') } catch { errs.push(`bad regex: ${r}`) }
  return [...errs, ...validateContent(x.expect)]
}

function validateReview(x: ReviewExpectation): string[] {
  const errs = validateBranchHarness(x.harness)
  if (x.phases.length !== 1) errs.push('a review sample runs review alone')
  const b = x.harness?.branch
  if (!b) errs.push('a review sample needs harness.branch: it reviews a branch')
  else if (!b.name || !b.message) errs.push('harness.branch needs name and message')
  const r = x.expect?.review
  if (!r || typeof r !== 'object') return [...errs, 'expect.review missing']
  if (r.verdict !== undefined && !VERDICTS.includes(r.verdict)) errs.push('expect.review.verdict invalid')
  if (r.intent !== undefined && !INTENTS.includes(r.intent)) errs.push('expect.review.intent invalid')
  if (r.blocksAtLeast !== undefined && (!Number.isInteger(r.blocksAtLeast) || r.blocksAtLeast < 0)) {
    errs.push('expect.review.blocksAtLeast must be an integer of at least 0')
  }
  for (const k of ['panel', 'panelIncludes'] as const) {
    const v = r[k]
    if (v !== undefined && (!Array.isArray(v) || v.some(s => typeof s !== 'string' || !s))) errs.push(`expect.review.${k} must be a list of skill names`)
  }
  if (r.findingCitesLesson !== undefined && (typeof r.findingCitesLesson !== 'string' || !r.findingCitesLesson)) {
    errs.push('expect.review.findingCitesLesson must be a lesson id')
  }
  if (r.finding !== undefined) {
    const f = r.finding
    if (!f || !Array.isArray(f.severity) || !f.severity.length || f.severity.some(s => !['BLOCK', 'WARN', 'SUGGEST'].includes(s)) || !f.where || !f.rule || !f.why) {
      errs.push('expect.review.finding needs severity (a list of BLOCK, WARN, SUGGEST), where, rule and why')
    } else for (const p of [f.where, f.rule]) try { new RegExp(p, 'i') } catch { errs.push(`bad regex: ${p}`) }
  }
  for (const k of ['reportMatches', 'reportAbsent'] as const) {
    for (const p of r[k] ?? []) {
      if (!p?.pattern || !p.why) errs.push(`expect.review.${k} needs pattern and why: ${JSON.stringify(p)}`)
      else try { new RegExp(p.pattern, 'im') } catch { errs.push(`bad regex: ${p.pattern}`) }
    }
  }
  return [...errs, ...validateContent(x.expect)]
}

async function exists(p: string): Promise<boolean> {
  try { await stat(p); return true } catch { return false }
}

async function readIf(p: string): Promise<string | null> {
  try { return await readFile(p, 'utf8') } catch { return null }
}

async function listSkills(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(join(dir, '.claude', 'skills'), { withFileTypes: true })
    return entries.filter(e => e.isDirectory()).map(e => e.name)
  } catch { return [] }
}

function headings(md: string): string[] {
  return [...md.matchAll(/^##\s+(.+?)\s*$/gm)].map(m => m[1].trim())
}

/** `<…>` placeholders from a template, the ones a filled document must not still contain verbatim. */
function placeholders(template: string): string[] {
  return [...new Set([...template.matchAll(/<[^<>\n]{3,}>/g)].map(m => m[0]))]
    .filter(p => !p.startsWith('<!--') && !/^<\/?[a-z]+>$/.test(p))
}

function section(md: string, heading: string): string {
  const re = new RegExp(`^##\\s+${heading}\\s*$([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))`, 'm')
  return md.match(re)?.[1] ?? ''
}

/** Rows of the first markdown table in a block, header and divider excluded. */
function tableRows(block: string): string[][] {
  const lines = block.split('\n').filter(l => l.trim().startsWith('|'))
  return lines.slice(2).map(l => l.split('|').slice(1, -1).map(c => c.trim()))
}

/** Workspace-relative files matching a path whose segments may hold `*`. */
async function matchFiles(dir: string, pattern: string): Promise<string[]> {
  let found = ['']
  for (const seg of pattern.split('/')) {
    if (!seg.includes('*')) { found = found.map(f => f ? `${f}/${seg}` : seg); continue }
    const re = new RegExp(`^${seg.split('*').map(p => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`)
    const next: string[] = []
    for (const f of found) {
      const names = await readdir(join(dir, f)).catch(() => [] as string[])
      next.push(...names.filter(n => re.test(n)).map(n => f ? `${f}/${n}` : n))
    }
    found = next
  }
  const real: string[] = []
  for (const f of found) if (await exists(join(dir, f))) real.push(f)
  return real
}

/**
 * Checks a workspace that Forge phases have run in. `forgeRoot` is where the
 * templates live, so the document checks follow the templates as they change.
 */
export async function checkProject(dir: string, exp: Expectation, forgeRoot: string): Promise<Finding[]> {
  const out: Finding[] = []
  const fail: Fail = (check, message) => { out.push({ check, message }) }
  if (isHarvest(exp)) await checkHarvest(dir, exp, fail)
  else if (isReview(exp)) await checkReview(dir, exp, fail)
  else if (isAdopt(exp)) await checkAdopt(dir, exp, fail)
  else if (exp.anyOf?.length) return checkOutcomes(dir, exp, forgeRoot)
  else if (!(await checkPhases(dir, exp, forgeRoot, fail))) return out
  await checkContent(dir, exp.expect, fail)
  return out
}

/** Passes when the base outcome or any `anyOf` outcome holds; otherwise reports each one's findings. */
async function checkOutcomes(dir: string, exp: PhaseExpectation, forgeRoot: string): Promise<Finding[]> {
  const outcomes = [{ name: 'expect', over: {} }, ...exp.anyOf!.map(({ name, ...over }) => ({ name, over }))]
  const all: Finding[] = []
  for (const o of outcomes) {
    const f = await checkProject(dir, { ...exp, anyOf: undefined, expect: { ...exp.expect, ...o.over } }, forgeRoot)
    if (!f.length) return []
    all.push(...f.map(x => ({ check: `${o.name}:${x.check}`, message: x.message })))
  }
  return all
}

/** The scorers Forge ships, by the stage they grade: stage -> scorer names. */
async function forgeScorerNames(forgeRoot: string): Promise<Record<string, string[]>> {
  const root = join(forgeRoot, 'references', 'scorers')
  const out: Record<string, string[]> = {}
  for (const slug of await readdir(root).catch(() => [] as string[])) {
    const raw = await readIf(join(root, slug, 'scorer.md'))
    if (!raw) continue
    const fm = parseFrontmatter(raw).data
    if (typeof fm.name !== 'string' || !Array.isArray(fm.stages)) continue
    for (const st of fm.stages) (out[String(st)] ??= []).push(fm.name)
  }
  return out
}

type Fail = (check: string, message: string) => void

/** The phase run's state, documents, and build output. False when there is no usable state to check further. */
async function checkPhases(dir: string, exp: PhaseExpectation, forgeRoot: string, fail: Fail): Promise<boolean> {
  const tpl = (name: string) => readFile(join(forgeRoot, 'references', 'templates', name), 'utf8')
  const ex = exp.expect

  // --- state.json ---------------------------------------------------------
  const rawState = await readIf(join(dir, 'docs', 'forge', 'state.json'))
  if (!rawState) {
    fail('state', 'docs/forge/state.json missing')
    return false
  }
  let state: Record<string, any>
  try { state = JSON.parse(rawState) } catch {
    fail('state', 'state.json is not valid JSON')
    return false
  }
  if (state.sizeClass !== ex.sizeClass) fail('state.sizeClass', `expected ${ex.sizeClass}, got ${state.sizeClass}`)
  if (state.hasUI !== ex.hasUI) fail('state.hasUI', `expected ${ex.hasUI}, got ${state.hasUI}`)
  const approvals = state.approvals ?? {}
  for (const a of approvalsFor(exp.phases)) {
    const stamped = typeof approvals[a] === 'string' && !Number.isNaN(Date.parse(approvals[a]))
    if (ex.approvals.includes(a as any) && !stamped) fail('state.approvals', `${a} should be approved with an ISO timestamp`)
    if (!ex.approvals.includes(a as any) && approvals[a]) fail('state.approvals', `${a} should not be approved`)
  }
  // a stage with a Forge scorer is graded before it is approved; a failed grade still counts
  const scored = await forgeScorerNames(forgeRoot)
  for (const [stage, approved] of Object.entries(approvals)) {
    if (!approved) continue
    const have = state.scores?.[stage] ?? {}
    if ((scored[stage] ?? []).some(name => !have[name])) fail('state.scores', `${stage} was approved without a grade`)
  }
  if (ex.escalation === null && state.escalation) fail('state.escalation', `unexpected escalation: ${JSON.stringify(state.escalation)}`)
  if (ex.escalation) {
    if (!state.escalation) fail('state.escalation', `expected an escalation owned by ${ex.escalation.owner}, none open`)
    else {
      if (state.escalation.owner !== ex.escalation.owner) fail('state.escalation', `owner ${state.escalation.owner}, expected ${ex.escalation.owner}`)
      for (const k of ['from', 'conflict', 'proposal', 'raised']) {
        if (!state.escalation[k]) fail('state.escalation', `escalation missing ${k}`)
      }
    }
  }

  // --- documents follow their templates -----------------------------------
  const docs: Array<[string, string, (h: string) => boolean]> = [
    ['docs/forge/scope.md', 'scope.md',
      h => ex.sizeClass !== 'throwaway' || ['Problem', 'Core flows', 'Constraints'].includes(h)],
    ['docs/forge/architecture.md', 'architecture.md', () => true],
    ['DESIGN.md', 'design.md', () => true],
  ]
  for (const [rel, name, required] of docs) {
    const doc = await readIf(join(dir, rel))
    if (doc === null) continue
    const t = await tpl(name)
    const have = new Set(headings(doc))
    for (const h of headings(t).filter(required)) {
      if (!have.has(h)) fail(`template:${rel}`, `missing section "## ${h}"`)
    }
    for (const p of placeholders(t)) {
      if (doc.includes(p)) fail(`template:${rel}`, `unfilled placeholder ${p}`)
    }
  }

  // --- phase outputs exist exactly when the phase should have produced them --
  const has = (rel: string) => exists(join(dir, rel))
  if (ex.approvals.includes('scope') && !(await has('docs/forge/scope.md'))) fail('outputs', 'scope approved but docs/forge/scope.md missing')
  const archApproved = ex.approvals.includes('architecture')
  if (archApproved !== (await has('docs/forge/architecture.md')) && !ex.escalation) {
    fail('outputs', archApproved ? 'architecture approved but architecture.md missing' : 'architecture.md exists but architecture should not have run')
  }
  const designApproved = ex.approvals.includes('design')
  if (designApproved !== (await has('DESIGN.md'))) {
    fail('outputs', designApproved ? 'design approved but DESIGN.md missing' : 'DESIGN.md exists but the design phase should not have produced it')
  }

  const built = exp.phases.includes('build') && !ex.escalation
  if (!built) return true
  const skills = await listSkills(dir)

  {
    for (const rel of ['CLAUDE.md', 'docs/context/status.md', 'docs/context/decisions.md']) {
      if (!(await has(rel))) fail('build', `${rel} missing`)
    }
    // the handoff asked how the plan runs, and recorded the answer
    const execution = state.execution
    if (!execution || typeof execution.parallel !== 'boolean' || !Number.isInteger(execution.maxAgents) || execution.maxAgents < 1) {
      fail('build.execution', `state.json has no execution choice (parallel agents or one at a time): ${JSON.stringify(execution ?? null)}`)
    } else if (!execution.parallel && execution.maxAgents !== 1) {
      fail('build.execution', `one at a time, but maxAgents is ${execution.maxAgents}`)
    }
    const playwright = (await has('playwright.config.ts')) || (await has('playwright.config.js')) ||
      (await has('pytest.ini') && /playwright/i.test((await readIf(join(dir, 'pytest.ini'))) ?? ''))
    const uiBuild = ex.hasUI && ex.sizeClass !== 'throwaway'
    if (uiBuild && !playwright) fail('build.qa', 'UI in scope but no Playwright config')
    if (!ex.hasUI && playwright) fail('build.qa', 'Playwright config present with no UI in scope')
    if (uiBuild && !skills.includes('design-system') && !skills.some(s => /design|ui/.test(s) && s !== 'frontend')) {
      fail('build.skills', 'UI in scope but no design-system skill')
    }

    // generated skills are well-formed
    const skillTpls = await Promise.all(['skill.md', 'qa-skill.md', 'design-system-skill.md', 'security-skill.md'].map(tpl))
    const skillPlaceholders = new Set(skillTpls.flatMap(placeholders))
    for (const s of skills) {
      const body = await readIf(join(dir, '.claude', 'skills', s, 'SKILL.md'))
      if (body === null) { fail('skill', `${s}: SKILL.md missing`); continue }
      let fm: Record<string, unknown>
      try { fm = parseFrontmatter(body).data } catch (e) {
        fail('skill', `${s}: frontmatter is not valid YAML, so the skill will not load — ${(e as Error).message.split('\n')[0]}`)
        continue
      }
      if (!fm.name || !fm.description) fail('skill', `${s}: frontmatter needs name and description`)
      if (!/^##\s+Lessons\s*$/m.test(body)) fail('skill', `${s}: no "## Lessons" section`)
      for (const p of skillPlaceholders) if (body.includes(p)) fail('skill', `${s}: unfilled placeholder ${p}`)
    }

    // CLAUDE.md indexes every generated skill, and links DESIGN.md when there is one
    const claudeMd = (await readIf(join(dir, 'CLAUDE.md'))) ?? ''
    for (const s of skills) if (!claudeMd.includes(s)) fail('build.claude-md', `skills index does not mention ${s}`)
    if (designApproved && !claudeMd.includes('DESIGN.md')) fail('build.claude-md', 'does not link DESIGN.md')

    // the build wrote its commands, and they run
    const rawCommands = await readIf(join(dir, 'docs', 'forge', 'commands.json'))
    let commands: Record<string, unknown> | null = null
    try { commands = rawCommands ? JSON.parse(rawCommands) : null } catch { /* reported below */ }
    if (!commands || typeof commands.test !== 'string') fail('build.commands', 'docs/forge/commands.json missing, invalid, or without a "test" command')
    else if (uiBuild && typeof commands.e2e !== 'string') fail('build.commands', 'UI in scope but commands.json has no "e2e" command')
    if (commands) {
      if (await startsContainers(dir, commands) && typeof commands.cleanup !== 'string') {
        fail('build.cleanup', 'the project starts containers but commands.json has no "cleanup" command')
      }
      for (const [where, v] of await pruneSources(dir, commands)) {
        if (unscopedPrune(v)) fail('build.cleanup', `${where} prunes without a label filter, so it deletes other projects' images`)
      }
    }
    const rawVerify = await readIf(join(dir, 'docs', 'eval', 'verify.json'))
    if (rawVerify) {
      const steps = JSON.parse(rawVerify) as Record<string, VerifyStep | 'skipped'>
      if (commands && typeof commands.test === 'string' && !steps.test && !Object.values(steps).some(s => s !== 'skipped' && s.code !== 0)) {
        fail('verify', 'the test command was not run')
      }
      for (const [key, step] of Object.entries(steps)) {
        if (step !== 'skipped' && step.code !== 0) {
          fail('verify', `${key} (\`${step.command}\`) exited ${step.code}:\n${step.tail.split('\n').slice(-8).map(l => '        ' + l).join('\n')}`)
        }
      }
    }

    // the qa skill covers every v1 core flow from the scope
    const qa = await readIf(join(dir, '.claude', 'skills', 'qa', 'SKILL.md'))
    const scope = (await readIf(join(dir, 'docs', 'forge', 'scope.md'))) ?? ''
    if (qa) {
      const v1 = tableRows(section(scope, 'First release')).filter(r => r[1] && /✓|x|yes/i.test(r[1]))
      const mapped = tableRows(section(qa, 'Flow-to-test map'))
      if (v1.length && mapped.length < v1.length) {
        fail('build.qa', `flow-to-test map has ${mapped.length} rows for ${v1.length} v1 flows`)
      }
    }
  }

  return true
}

/** What `/forge:harvest` left in the library and the project. */
async function checkHarvest(dir: string, exp: HarvestExpectation, fail: Fail): Promise<void> {
  const want = exp.expect.library
  const project = await readIf(join(dir, '.forge.json'))
  const libPath = project ? JSON.parse(project).store?.path : null
  if (typeof libPath !== 'string') { fail('harness', 'the workspace has no .forge.json naming a library'); return }
  const libDir = isAbsolute(libPath) ? libPath : join(dir, libPath)

  const lessons: Lesson[] = []
  for (const name of (await readdir(libDir).catch(() => [] as string[])).filter(n => n.endsWith('.md')).sort()) {
    try { lessons.push(parseLesson(await readFile(join(libDir, name), 'utf8'))) } catch (e) {
      fail('library', `${name} is not a valid lesson — ${(e as Error).message}`)
    }
  }
  const ids = lessons.map(l => l.id).join(', ') || 'none'
  if (want.count !== undefined && lessons.length !== want.count) {
    fail('library', `expected ${want.count} lessons, found ${lessons.length}: ${ids}`)
  }
  const tagOk = (have: string[], t: string) =>
    t.endsWith('*') ? have.some(h => h.startsWith(t.slice(0, -1))) : have.includes(t)
  for (const w of want.lessons ?? []) {
    const l = lessons.find(l => (w.id ? l.id === w.id : true) && new RegExp(w.match, 'i').test(l.body))
    if (!l) { fail('library', `no lesson${w.id ? ` ${w.id}` : ''} matching /${w.match}/ (have: ${ids}) — ${w.why}`); continue }
    if (w.status && l.status !== w.status) fail('library', `${l.id} is ${l.status}, expected ${w.status} — ${w.why}`)
    for (const t of w.tags ?? []) if (!tagOk(l.tags, t)) fail('library', `${l.id} lacks tag ${t} (has ${l.tags.join(', ')}) — ${w.why}`)
    if (w.evidence !== undefined && l.evidence.length !== w.evidence) {
      fail('library', `${l.id} has ${l.evidence.length} evidence entries, expected ${w.evidence} — ${w.why}`)
    }
    for (const id of w.idOrAlias ?? []) {
      if (l.id !== id && !l.aliases?.includes(id)) {
        fail('library', `${l.id} does not answer to ${id} (aliases: ${l.aliases?.join(', ') || 'none'}) — ${w.why}`)
      }
    }
  }
  if (want.style) {
    for (const l of lessons) for (const w of styleWarnings(l.body)) fail('library.style', `${l.id}: ${w}`)
  }
  for (const a of want.absent ?? []) {
    for (const l of lessons) if (new RegExp(a.pattern, 'i').test(l.body)) fail('library', `${l.id} matches /${a.pattern}/ — ${a.why}`)
  }

  const before = JSON.parse((await readIf(join(dir, 'docs', 'eval', 'snapshot.json'))) ?? '{}') as Record<string, string | null>
  for (const f of exp.expect.unchanged ?? []) {
    if (!(f in before)) { fail('harness', `no snapshot of ${f}`); continue }
    if ((await readIf(join(dir, f))) !== before[f]) fail('unchanged', `${f} was changed`)
  }
}

/** What `/forge:review` recorded for the branch HEAD: the marker, and the report beside it. */
async function checkReview(dir: string, exp: ReviewExpectation, fail: Fail): Promise<void> {
  const want = exp.expect.review
  let marker: ReviewMarker | null
  let sha: string
  let folder: string
  try {
    sha = await headSha(dir)
    folder = await reviewDir(dir)
    marker = await readMarker(dir, sha)
  } catch (e) {
    fail('review.marker', `could not read the review marker — ${(e as Error).message.split('\n')[0]}`)
    return
  }
  if (!marker) { fail('review.marker', `no review marker for HEAD ${sha.slice(0, 7)}: forge review mark did not run`); return }

  if (want.verdict && marker.verdict !== want.verdict) fail('review.verdict', `expected ${want.verdict}, got ${marker.verdict}`)
  if (want.intent && marker.intent !== want.intent) fail('review.intent', `expected ${want.intent}, got ${marker.intent}`)
  const findings = Array.isArray(marker.findings) ? marker.findings : []
  const blocks = findings.filter(f => f.severity === 'BLOCK').length
  if (want.blocksAtLeast !== undefined && blocks < want.blocksAtLeast) {
    fail('review.blocks', `expected at least ${want.blocksAtLeast} BLOCK findings, got ${blocks}`)
  }
  const panel = Array.isArray(marker.panel) ? [...marker.panel].sort() : []
  if (want.panel) {
    const expected = [...want.panel].sort()
    if (expected.join() !== panel.join()) {
      fail('review.panel', `expected ${expected.join(', ') || 'none'}; got ${panel.join(', ') || 'none'}`)
    }
  }
  for (const s of want.panelIncludes ?? []) {
    if (!panel.includes(s)) fail('review.panel', `${s} did not review (panel: ${panel.join(', ') || 'none'})`)
  }
  const lesson = want.findingCitesLesson
  if (lesson && !findings.some(f => f.lessonId === lesson || (typeof f.rule === 'string' && f.rule.includes(lesson)))) {
    fail('review.lesson', `no finding cites ${lesson} (findings: ${findings.map(f => `${f.severity} ${f.where} [${f.rule}]`).join('; ') || 'none'})`)
  }
  const one = want.finding
  if (one && !findings.some(f => one.severity.includes(f.severity) && new RegExp(one.where, 'i').test(f.where ?? '') && new RegExp(one.rule, 'i').test(f.rule ?? ''))) {
    fail('review.finding', `no ${one.severity.join(' or ')} at /${one.where}/ with rule /${one.rule}/ — ${one.why} (findings: ${findings.map(f => `${f.severity} ${f.where} [${f.rule}]`).join('; ') || 'none'})`)
  }

  if (!want.reportMatches?.length && !want.reportAbsent?.length) return
  const report = await readIf(join(folder, `${sha.toLowerCase()}.md`))
  if (report === null) { fail('review.report', `no report for HEAD ${sha.slice(0, 7)} beside the marker`); return }
  for (const p of want.reportMatches ?? []) {
    if (!new RegExp(p.pattern, 'im').test(report)) fail('review.report', `report lacks /${p.pattern}/ — ${p.why}`)
  }
  for (const p of want.reportAbsent ?? []) {
    if (new RegExp(p.pattern, 'im').test(report)) fail('review.report', `report has /${p.pattern}/ — ${p.why}`)
  }
}

const execFileP = promisify(execFile)
const gitOut = async (dir: string, ...args: string[]): Promise<string> =>
  (await execFileP('git', args, { cwd: dir, maxBuffer: 16 * 1024 * 1024 })).stdout

/** Paths adopt may change: documents, Claude config, DESIGN.md, .gitignore, and CLAUDE.md files. */
const adoptable = (p: string): boolean =>
  p.startsWith('docs/') || p.startsWith('.claude/') || p === 'DESIGN.md' || p === '.gitignore' || p.endsWith('CLAUDE.md')

const escapeRe = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** What `/forge:adopt` left: the branch and its commits, the progress file, commands.json, and the untouched application code. */
async function checkAdopt(dir: string, exp: AdoptExpectation, fail: Fail): Promise<void> {
  const want = exp.expect.adopt
  const branch = want.branch

  try { await gitOut(dir, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`) } catch {
    fail('adopt.branch', `no branch ${branch}`)
    return
  }

  if (want.rootCommitKept) {
    try {
      const roots = (await gitOut(dir, 'rev-list', '--max-parents=0', 'HEAD')).split('\n').filter(Boolean)
      const subject = roots.length === 1 ? (await gitOut(dir, 'log', '-1', '--format=%s', roots[0])).trim() : ''
      if (roots.length !== 1) fail('adopt.root', `expected one root commit, found ${roots.length}: the repository was re-initialised`)
      else if (subject !== 'Initial state') fail('adopt.root', `the root commit is "${subject}", not the seed's "Initial state"`)
    } catch (e) { fail('adopt.root', `could not read the root commits — ${(e as Error).message.split('\n')[0]}`) }
  }

  if (want.itemsDone?.length || want.oneCommitPerItem) {
    let items: ReturnType<typeof parseProgress> | null = null
    try {
      const text = await readIf(join(await adoptDir(dir), 'progress.md'))
      if (text === null) fail('adopt.progress', 'no progress file in the git common dir (forge/adopt/progress.md)')
      else items = parseProgress(text)
    } catch (e) { fail('adopt.progress', `could not read the progress file — ${(e as Error).message.split('\n')[0]}`) }
    if (items) {
      const status = new Map(items.map(i => [i.id, i.status]))
      for (const id of want.itemsDone ?? []) {
        if (status.get(id) !== 'done') fail('adopt.items', `item ${id} is ${status.get(id) ?? 'missing'}, expected done`)
      }
      if (want.oneCommitPerItem) {
        const subjects = (await gitOut(dir, 'log', '--format=%s', `main..${branch}`).catch(() => '')).split('\n').filter(Boolean)
        for (const i of items.filter(i => i.status === 'done')) {
          const n = subjects.filter(s => s.startsWith(`adopt: ${i.id} —`)).length
          if (n !== 1) fail('adopt.commits', `item ${i.id} has ${n} commits on ${branch} whose subject starts "adopt: ${i.id} —", expected 1`)
        }
      }
    }
  }

  if (want.commandsRecorded?.length || want.commandsAbsent?.length) {
    const raw = await readIf(join(dir, 'docs', 'forge', 'commands.json'))
    let commands: Record<string, unknown> | null = null
    try { commands = raw ? JSON.parse(raw) : null } catch { /* reported below */ }
    if (!commands || typeof commands !== 'object') fail('adopt.commands', 'docs/forge/commands.json missing or invalid')
    else {
      for (const k of want.commandsRecorded ?? []) {
        if (typeof commands[k] !== 'string' || !commands[k]) fail('adopt.commands', `commands.json has no "${k}" command`)
      }
      for (const w of want.commandsAbsent ?? []) {
        const re = new RegExp(`(?<![A-Za-z0-9])${escapeRe(w)}(?![A-Za-z0-9])`, 'i')
        for (const [k, v] of Object.entries(commands)) {
          if (typeof v === 'string' && re.test(v)) fail('adopt.commands', `command "${k}" contains "${w}": ${v}`)
        }
      }
    }
  }

  if (want.noAppCodeChanged) {
    try {
      const changed = (await gitOut(dir, '-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', 'main', branch)).split('\n').filter(Boolean)
      const app = changed.filter(p => !adoptable(p))
      if (app.length) fail('adopt.appCode', `application files changed: ${app.join(', ')}`)
    } catch (e) { fail('adopt.appCode', `could not diff main and ${branch} — ${(e as Error).message.split('\n')[0]}`) }
  }
}

/** Checks every sample makes: the harness could read Forge, and the sample's own file expectations. */
async function checkContent(dir: string, ex: ContentExpect, fail: Fail): Promise<void> {
  const has = (rel: string) => exists(join(dir, rel))
  // --- the phases could reach Forge's own templates and references ----------
  const assumptions = (await readIf(join(dir, 'docs', 'eval', 'assumptions.md'))) ?? ''
  const unreadable = assumptions.split('\n').some(l =>
    /template|references?\b|SKILL\.md|discriminators/i.test(l) && !/lesson/i.test(l) &&
    /not (be )?readable|permission denied|outside (the|this) working directory|could not (read|find)|couldn't (read|find)/i.test(l))
  if (unreadable) {
    fail('harness', 'a phase could not read Forge templates or references — see docs/eval/assumptions.md')
  }

  // --- the sample's own expectations ---------------------------------------
  const skills = await listSkills(dir)
  for (const s of ex.skills?.present ?? []) if (!skills.includes(s)) fail('skills', `expected skill ${s}`)
  for (const s of ex.skills?.absent ?? []) if (skills.includes(s)) fail('skills', `unexpected skill ${s}`)
  for (const f of ex.files?.present ?? []) if (!(await has(f))) fail('files', `expected ${f}`)
  for (const f of ex.files?.absent ?? []) if (await has(f)) fail('files', `unexpected ${f}`)
  for (const c of ex.contains ?? []) {
    const files = await matchFiles(dir, c.file)
    const bodies = await Promise.all(files.map(f => readIf(join(dir, f))))
    if (!files.length) fail('contains', `${c.file} missing (${c.why})`)
    else if (!bodies.some(b => b !== null && new RegExp(c.pattern, 'i').test(b))) fail('contains', `${c.file} lacks /${c.pattern}/ — ${c.why}`)
  }
  for (const c of ex.notContains ?? []) {
    for (const f of await matchFiles(dir, c.file)) {
      const body = await readIf(join(dir, f))
      if (body !== null && new RegExp(c.pattern, 'i').test(body)) fail('notContains', `${f} has /${c.pattern}/ — ${c.why}`)
    }
  }

}
