/**
 * The Forge command line. Skills call this rather than editing lesson files and
 * running git themselves, so every write goes through the tested store: pull
 * first, validate, merge sightings, commit only the lesson directory, and treat
 * a failed push as an error.
 *
 *   forge lessons list [--tag <t>]… [--any-tag <t>]… [--stack <s>]… [--status <s>]… [--json]
 *   forge lessons search <words…> [the same filters] [--json]
 *   forge lessons tags [--json]
 *   forge lessons similar [--min <0..1>] [the same filters] [--json]
 *   forge lessons read <id> [--json]
 *   forge lessons check <file.md>
 *   forge lessons write <file.md>
 *   forge lessons retire <id> --reason "<why>"
 *   forge lessons merge <file.md> --from <id> [--from <id>]…
 *   forge lessons retag <old-tag> <new-tag>
 *   forge store info [--json]
 *   forge store init --repo <owner/name|git-url> --path <dir> [--create] [--import <dir>] [--force]
 *   forge store init --local [--path <dir>] [--import <dir>] [--force]
 *   forge store init --project [--repo … --path …]   (this project's .forge.json; clones what it names)
 *   forge projects add [dir]   (default: this project's git root; lets `forge dashboard` find it)
 *   forge projects remove <dir>
 *   forge projects list [--json]
 *   forge projects roots add|remove <dir> | roots list   (folders `forge dashboard` searches)
 *   forge chat-style [caveman|normal] [--level lite|full] [--json]
 *   forge companions [--offline] [--json]
 *   forge companions upgrade <name>   (re-install a companion at the version Forge was tested with)
 *   forge optional [--json] | optional install|upgrade <name>   (plugins that help but Forge does not need)
 *   forge flow [--json | --mermaid]        (the project's stages, and where it stands on each)
 *   forge flow next [--json]               (the stage to run next)
 *   forge flow check                       (validate docs/forge/blueprint.json)
 *   forge gate <stage> [--json]            (exit 0 when the stage may run now)
 *   forge approve <stage> [--gate <name>] [--note "<text>"]
 *   forge dashboard [--port <n>] [--no-open]   (local page on 127.0.0.1; one per user; runs until Ctrl+C or the page's Stop button)
 *   forge dashboard shortcut [--no-desktop] [--json]   (adds a "Forge Dashboard" icon to the app list and desktop)
 *   forge dashboard shortcut --remove [--json]
 *   forge score <stage> [--json]           (an independent judge grades the stage's documents)
 *   forge scores [--json]                  (the latest grades)
 *   forge scores findings [--unharvested] [--json]
 *   forge scores done <stage>              (mark the stage's findings as harvested)
 *   forge review status [--json]           (was this HEAD reviewed by /forge:review?)
 *   forge review mark --verdict … --intent … --source … --base <sha> [--panel a,b] [--findings <file.json>] [--test n=v]... [--report <file>]
 *   forge review findings [--unharvested] [--json]
 *   forge review done <sha>                (mark that review's findings as harvested)
 *   forge adopt status [--json]            (where /forge:adopt stands; exit 0 always)
 *   forge adopt plan <items.json> [--replace]   (items.json: [{ "id": "...", "title": "..." }])
 *   forge adopt done <id> | forge adopt skip <id>
 *   forge adopt count [--json]             (source files, and whether a code graph is worth building)
 *   forge adopt check-command --stdin      (the command on stdin; exit 0 safe, 1 unsafe, 2 usage)
 *
 * Tags may end in `*` to match a namespace: `--any-tag 'stack:*'`. `--stack go`
 * keeps lessons for that stack, for `stack:any`, and those with no stack tag.
 */
import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve, win32 } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'
import { simpleGit } from 'simple-git'
import { addProjectRoot, loadConfig, removeProjectRoot, resolveConfig, PROJECT_FILE } from './config.js'
import { parseLesson, serializeLesson, styleWarnings, type Lesson, type LessonStatus } from './lesson.js'
import { createStore } from './store/index.js'
import { nearDuplicateTags, ruleOf, search, SIMILAR_MIN, similarPairs } from './similarity.js'
import { initStore, type RunGh } from './setup.js'
import { listProjects, registerProject, unregisterProject } from './projects.js'
import { chatStyleStatus, describe, setChatStyle, type ChatStyle, type Level } from './chatstyle.js'
import { companionRows, withLatest, type CompanionRow } from './companions.js'
import { notOfferedReason, npxRunner, upgradeCompanion, upgradeOffered, type RunGit, type RunNpx } from './companion-upgrade.js'
import { withInstallLock } from './install-lock.js'
import { cliRunner, gitCheckoutHead, installOptional, loadOptional, optionalRows, upgradeOptional, type CheckoutHead, type RunCli } from './optional.js'
import { gitLsRemote, gitLsRemoteAsync, type LsRemote, type LsRemoteAsync } from './pin-check.js'
import { claudeRunner } from './dashboard/optimise.js'
import { startDashboard } from './dashboard/server.js'
import { removeShortcut, UnsupportedPlatform, writeShortcut, type ShortcutEnv } from './dashboard/shortcut.js'
import { systemRoot } from './dashboard/system-root.js'
import { acquireLock, isOlder, probe, readRunning, releaseLock, removeRunningIfOwn, stopIfIdle, writeRunning } from './dashboard/running.js'
import { FORGE_VERSION } from './version.js'
import { approve, gateProblems, loadBlueprint, mermaid, next, view, BlueprintError, PROJECT_BLUEPRINT, type Blueprint, type StageView } from './blueprint.js'
import { loadScorers, ScorerError } from './scorers.js'
import { digestOf, recordFindings, scoresCommand, stageDocs } from './scores.js'
import type { JudgeRunner } from './judge.js'
import { readState, writeState } from './state.js'
import { guardExeLookup } from './child-env.js'
import { adoptDir, adoptSettings, adoptStage, checkCommandSafety, countSourceFiles, graphThreshold, markItem, ProgressError, readProgress, writePlan, type AdoptItem } from './adopt.js'
import { allMarkers, markHarvested as markReviewHarvested, reviewStatus, unharvested, writeMarker, type ReviewFinding, type ReviewMarker } from './review.js'

const STATE_TEXT: Record<string, string> = {
  current: 'current', newer: 'newer than tested', behind: 'BEHIND', missing: 'not installed', unknown: 'installed, version unreadable',
}

/** The companion table: what is installed, against what Forge was tested with and upstream's newest release. */
function describeCompanions(rows: CompanionRow[]): string[] {
  const looked = rows.some(r => 'latestTested' in r)
  const latest = (r: CompanionRow) => !looked ? ''
    : r.latestTested === null ? ' latest ?        '
    : ` latest ${(r.latest ?? '').padEnd(9)}`
  const lines = rows.map(r => `${r.name.padEnd(26)} ${(r.shown ?? r.installed ?? '-').padEnd(10)} tested ${r.tag.padEnd(9)}${latest(r)} ${STATE_TEXT[r.state] ?? r.state}`)
  for (const r of rows.filter(r => r.state === 'behind')) lines.push(`update ${r.name}: ${r.update}`)
  const untested = rows.filter(r => r.latestTested === false)
  for (const r of untested) lines.push(`${r.name} ${r.latest} is out; Forge is tested with ${r.tag}. Installing it is your call until Forge's pin moves.`)
  if (untested.length) lines.push('Moving a pin: npm run pins:check prints the steps (needs an eval run).')
  const unread = rows.filter(r => r.latestError)
  if (unread.length) lines.push(`Could not read upstream for ${unread.map(r => `${r.name} (${r.latestError})`).join(', ')}.`)
  return lines
}

export interface CliIO {
  home: string
  cwd: string
  out: (s: string) => void
  err: (s: string) => void
  /** for `forge companions`: reads upstream tags; defaults to `git ls-remote` */
  lsRemote?: LsRemote
  /** where a marketplace checkout is; tests replace it */
  checkoutHead?: CheckoutHead
  /** for `forge dashboard`: opens the URL; defaults to the system browser */
  openUrl?: (url: string) => void
  /** for `forge dashboard`: resolves when the server should stop; defaults to Ctrl+C */
  untilStopped?: () => Promise<void>
  /** for `forge dashboard shortcut`: replaces the platform, Forge root, node path, env or command runner (tests inject `platform` and `run`) */
  shortcutEnv?: Partial<ShortcutEnv>
  /** for `forge adopt check-command --stdin`: reads all of stdin; defaults to the process's stdin */
  stdin?: () => Promise<string>
  /** for `forge approve`: the timestamp to stamp; defaults to now */
  now?: () => string
  /** for `forge score`: replaces the `claude -p` judge (tests inject a fake) */
  judge?: JudgeRunner
  /** for `forge optional install`: runs `claude` with fixed arguments; null means no claude binary (tests inject a fake) */
  runCli?: RunCli | null
  /** for `forge companions upgrade` on a skill: runs `npx` with fixed arguments; null means no npx (tests inject a fake) */
  runNpx?: RunNpx | null
  /** for `forge companions upgrade` on a skill: git for its checkout, and the folder it is made in (tests inject both) */
  runGit?: RunGit
  npxDir?: string
  /** for `forge store init` with a GitHub slug: runs `gh`; defaults to the GitHub CLI (tests inject a fake) */
  runGh?: RunGh
}

/**
 * How to open a URL in the default browser. The URL must be ours
 * (http://127.0.0.1:<port>/?t=<hex>), checked before any shell sees it. On
 * Windows cmd.exe is named by absolute path: a bare `cmd` would be looked up in
 * the current folder first, where a planted file could win. (launcher.mjs has
 * the same rule as `windowsTool`; importing it here would run its `--launch`
 * check on the forge command line.) `systemRoot` refuses an empty, relative or
 * UNC %SystemRoot%.
 */
export function browserCommand(url: string, platform: NodeJS.Platform | string = process.platform, env: Record<string, string | undefined> = process.env): { cmd: string; args: string[]; verbatim: boolean } {
  if (!/^http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+$/.test(url)) throw new Error(`refusing to open ${url}`)
  if (platform === 'win32') return { cmd: win32.join(systemRoot(env), 'System32', 'cmd.exe'), args: ['/d', '/c', 'start', '""', url], verbatim: true }
  return { cmd: platform === 'darwin' ? 'open' : 'xdg-open', args: [url], verbatim: false }
}

/** Opens a URL in the default browser; see browserCommand. */
function openInBrowser(url: string): void {
  const { cmd, args, verbatim } = browserCommand(url)
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true, windowsVerbatimArguments: verbatim })
  child.on('error', () => { /* the URL is printed; the user can open it */ })
  child.unref()
}

/** Runs a command without a shell (so a multi-line PowerShell script arrives intact) and returns its exit code and stdout. */
function runCommand(cmd: string, args: string[], cwd: string): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], shell: false, windowsHide: true, cwd })
    let stdout = '', stderr = ''
    child.stdout.on('data', d => { stdout += d })
    child.stderr.on('data', d => { stderr += d })
    child.on('error', reject)
    child.on('close', code => resolve({ code: code ?? 1, stdout: code === 0 ? stdout : `${stdout}${stderr}` }))
  })
}

const untilCtrlC = () => new Promise<void>(resolve => process.once('SIGINT', () => resolve()))

const DASHBOARD_DIR = fileURLToPath(new URL('../dashboard/', import.meta.url))

class UsageError extends Error {}

/** The project a .forge.json belongs in: the git work tree containing cwd, else cwd. */
async function projectRoot(cwd: string): Promise<string> {
  try { return (await simpleGit(cwd).revparse(['--show-toplevel'])).trim() || cwd } catch { return cwd }
}

const USAGE = `usage:
  forge lessons list [--tag <t>]... [--any-tag <t>]... [--stack <s>]... [--status <s>]... [--json]
  forge lessons search <words...> [--tag <t>]... [--any-tag <t>]... [--stack <s>]... [--status <s>]... [--json]
  forge lessons tags [--json]
  forge lessons similar [--min <0..1>] [--tag <t>]... [--stack <s>]... [--status <s>]... [--json]
  forge lessons read <id> [--json]
  forge lessons check <file.md>
  forge lessons write <file.md>
  forge lessons retire <id> --reason "<why>"
  forge lessons merge <file.md> --from <id> [--from <id>]...
  forge lessons retag <old-tag> <new-tag>
  forge store info [--json]
  forge store init --repo <owner/name|git-url> --path <dir> [--create] [--import <dir>] [--force]
  forge store init --local [--path <dir>] [--import <dir>] [--force]
  forge store init --project [--repo <owner/name|git-url> --path <dir>] [--create] [--force]
  forge projects add [dir]
  forge projects remove <dir>
  forge projects list [--json]
  forge projects roots add|remove <dir>
  forge projects roots list
  forge chat-style [caveman|normal] [--level lite|full] [--json]
  forge companions [--offline] [--json]
  forge companions upgrade <name>
  forge optional [--json]
  forge optional install <name>
  forge optional upgrade <name>
  forge flow [--json | --mermaid]
  forge flow next [--json]
  forge flow check
  forge gate <stage> [--json]
  forge approve <stage> [--gate <name>] [--note "<text>"]
  forge dashboard [--port <n>] [--no-open]   (runs until Ctrl+C or Stop; opens the running one if any)
  forge dashboard shortcut [--no-desktop] [--json]
  forge dashboard shortcut --remove [--json]
  forge score <stage> [--json]
  forge scores [--json]
  forge scores findings [--unharvested] [--json]
  forge scores done <stage>
  forge review status [--json]
  forge review mark --verdict pass|changes|misaligned --intent aligned|partial|misaligned|none --source "<intent source>" --base <sha>
                    [--panel a,b,c] [--findings <file.json>] [--test name=passed|failed|"not run"]... [--report <file>]
  forge review findings [--unharvested] [--json]
  forge review done <sha>
  forge adopt status [--json]
  forge adopt plan <items.json> [--replace]
  forge adopt done <id>
  forge adopt skip <id>
  forge adopt count [--json]
  forge adopt check-command --stdin

--tag must all match; --any-tag needs one match; a trailing * matches a prefix.
--stack <s> keeps lessons tagged stack:<s> or stack:any, and those with no stack tag.
similar hides retired lessons unless --status asks for them; --min defaults to 0.35.`

interface Args { positional: string[]; flags: Map<string, string[]>; bools: Set<string> }

function parseArgs(argv: string[]): Args {
  const valued = new Set(['--gate', '--note', '--tag', '--any-tag', '--stack', '--status', '--reason', '--repo', '--path', '--import', '--level', '--min', '--from', '--port',
    '--verdict', '--intent', '--source', '--base', '--panel', '--findings', '--test', '--report'])
  const out: Args = { positional: [], flags: new Map(), bools: new Set() }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (valued.has(a)) {
      const v = argv[++i]
      if (v === undefined) throw new UsageError(`${a} needs a value`)
      out.flags.set(a, [...(out.flags.get(a) ?? []), v])
    } else if (a.startsWith('--')) out.bools.add(a)
    else out.positional.push(a)
  }
  return out
}

function tagMatches(pattern: string, tag: string): boolean {
  return pattern.endsWith('*') ? tag.startsWith(pattern.slice(0, -1)) : tag === pattern
}

/**
 * A lesson fits a stack when it names that stack, says `stack:any`, or names
 * no stack at all. A lesson tagged only for other stacks does not fit.
 */
function fitsStack(l: Lesson, stacks: string[]): boolean {
  if (stacks.length === 0) return true
  const own = l.tags.filter(t => t.startsWith('stack:'))
  if (own.length === 0 || own.includes('stack:any')) return true
  return stacks.some(s => own.includes(s.startsWith('stack:') ? s : `stack:${s}`))
}

export function filterLessons(lessons: Lesson[], all: string[], any: string[], statuses: string[], stacks: string[] = []): Lesson[] {
  return lessons.filter(l =>
    all.every(p => l.tags.some(t => tagMatches(p, t))) &&
    (any.length === 0 || any.some(p => l.tags.some(t => tagMatches(p, t)))) &&
    (statuses.length === 0 || statuses.includes(l.status)) &&
    fitsStack(l, stacks))
}

const round = (n: number) => Math.round(n * 100) / 100

const STATUS_ORDER: Record<LessonStatus, number> = { confirmed: 0, observed: 1, retired: 2 }

function summary(l: Lesson): string {
  const rule = ruleOf(l.body).replace(/\s+/g, ' ').trim()
  const extra = l.status === 'retired' ? `\n    retired: ${l.retired_reason}` : ''
  return `${l.status.padEnd(9)} ${l.id}  [${l.tags.join(', ')}]\n    ${rule}${extra}`
}

const STATUS_TEXT: Record<StageView['status'], string> = {
  approved: 'approved', skipped: 'skipped', ready: 'ready', waiting: 'waiting', parked: 'parked',
}

function describeStage(v: StageView, isNext: boolean): string[] {
  const head = `${(isNext ? '→ ' : '  ')}${v.name.padEnd(16)} ${STATUS_TEXT[v.status].padEnd(9)} ${v.command}${v.origin === 'project' ? '  (project stage)' : ''}`
  const lines = [head]
  for (const w of v.why) lines.push(`      ${w.split('\n')[0]}`)
  for (const g of v.gates) lines.push(`      gate ${g.name}: ${g.answered ? 'approved' : 'not yet answered'} — ${g.prompt}`)
  return lines
}

const sha7 = (s: string) => s.slice(0, 7)

function describeReview(m: ReviewMarker): string[] {
  const head = `${sha7(m.sha)}: ${m.verdict}, reviewed ${m.reviewedAt}${m.harvested ? `, harvested ${m.harvested}` : ''}`
  return [head, ...m.findings.flatMap(f => [
    `  ${f.severity} ${f.where} — ${f.what}`,
    `    rule: ${f.rule}, outcome: ${f.outcome}${f.lessonId ? `\n    lesson id: ${f.lessonId}` : ''}`,
  ])]
}

/** The findings file: a JSON array; a finding with no outcome is open. */
async function readFindingsFile(path: string): Promise<ReviewFinding[]> {
  let parsed: unknown
  try { parsed = JSON.parse(await readFile(path, 'utf8')) } catch (e) {
    throw new UsageError(`--findings ${path} is not readable JSON: ${(e as Error).message}`)
  }
  if (!Array.isArray(parsed)) throw new UsageError(`--findings ${path} must hold a JSON array of findings`)
  return parsed.map((f, i) => {
    if (!f || typeof f !== 'object' || Array.isArray(f)) throw new UsageError(`--findings entry ${i} is not an object`)
    return { outcome: 'open', ...f } as ReviewFinding
  })
}

/** forge review status|mark|findings|done: the marker /forge:review leaves for the reviewed HEAD. */
async function reviewCommand(rest: string[], io: CliIO, now: string): Promise<number> {
  const args = parseArgs(rest)
  const json = args.bools.has('--json')
  const [sub, sha] = args.positional
  const cwd = io.cwd
  const one = (flag: string) => args.flags.get(flag)?.at(-1)

  if (sub === 'status') {
    const st = await reviewStatus(cwd)
    if (json) { io.out(JSON.stringify(st, null, 2)); return 0 }
    const m = st.marker
    const at = sha7(m?.sha ?? st.sha)
    const since = st.carried ? ' (only lessons and context changed since)' : ''
    io.out(m ? (m.verdict === 'pass' ? `reviewed: pass at ${at}${since}`
        : m.verdict === 'misaligned' ? `reviewed: misaligned at ${at}${since}`
        : `reviewed: changes requested at ${at} (${m.blocks} blocking)${since}`)
      : st.latest ? `stale: last review at ${sha7(st.latest.sha)}, HEAD is ${sha7(st.sha)}`
      : 'not reviewed')
    return 0
  }

  if (sub === 'mark') {
    const verdict = one('--verdict'), intent = one('--intent'), source = one('--source'), base = one('--base')
    if (verdict !== 'pass' && verdict !== 'changes' && verdict !== 'misaligned') throw new UsageError('--verdict is pass, changes or misaligned')
    if (intent !== 'aligned' && intent !== 'partial' && intent !== 'misaligned' && intent !== 'none') throw new UsageError('--intent is aligned, partial, misaligned or none')
    if (!source) throw new UsageError('--source needs the intent source, e.g. "issue #12"')
    if (!base) throw new UsageError('--base needs the merge-base sha')
    const tests: ReviewMarker['tests'] = {}
    for (const t of args.flags.get('--test') ?? []) {
      const eq = t.indexOf('=')
      const name = t.slice(0, eq), value = t.slice(eq + 1)
      if (eq < 1 || (value !== 'passed' && value !== 'failed' && value !== 'not run')) throw new UsageError(`--test is name=passed, name=failed or name="not run", not ${t}`)
      tests[name] = value
    }
    const findingsPath = one('--findings')
    const findings = findingsPath ? await readFindingsFile(findingsPath) : []
    const reportPath = one('--report')
    let report: string | undefined
    if (reportPath) {
      try { report = await readFile(reportPath, 'utf8') } catch (e) { throw new UsageError(`--report ${reportPath} is not readable: ${(e as Error).message}`) }
    }
    const panel = (one('--panel') ?? '').split(',').map(p => p.trim()).filter(Boolean)
    const count = (sev: ReviewFinding['severity']) => findings.filter(f => f.severity === sev).length
    try {
      io.out(await writeMarker(cwd, { base, verdict, intent, intentSource: source, blocks: count('BLOCK'), warns: count('WARN'), panel, tests, findings }, report))
    } catch (e) {
      throw new UsageError((e as Error).message)
    }
    return 0
  }

  if (sub === 'findings') {
    const all = args.bools.has('--unharvested') ? await unharvested(cwd) : await allMarkers(cwd)
    if (json) io.out(JSON.stringify(all, null, 2))
    else if (!all.length) io.out('no findings')
    else io.out(all.flatMap(describeReview).join('\n'))
    return 0
  }

  if (sub === 'done') {
    if (!sha) throw new UsageError('review done needs the reviewed sha')
    if (!/^[0-9a-f]{40,64}$/i.test(sha)) throw new UsageError('review done needs the full reviewed sha (40 hex characters), not a short one')
    const count = await markReviewHarvested(cwd, sha, now)
    io.out(`${count} review${count === 1 ? '' : 's'} of ${sha7(sha)} marked harvested`)
    return 0
  }
  throw new UsageError(`unknown review command: ${sub ?? ''}`.trim())
}

const ADOPT_ID = /^[a-z0-9-]+$/

/** items.json for `adopt plan`: an array of { id, title } with unique, simple ids. */
async function readAdoptItems(path: string): Promise<{ id: string; title: string }[]> {
  let parsed: unknown
  try { parsed = JSON.parse(await readFile(path, 'utf8')) } catch (e) {
    throw new UsageError(`${path} is not readable JSON: ${(e as Error).message}`)
  }
  if (!Array.isArray(parsed) || parsed.length === 0) throw new UsageError(`${path} must hold a non-empty JSON array of { "id", "title" }`)
  const seen = new Set<string>()
  return parsed.map((x, i) => {
    const o = x as { id?: unknown; title?: unknown } | null
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new UsageError(`${path} entry ${i} is not an object with id and title`)
    if (typeof o.id !== 'string' || !ADOPT_ID.test(o.id)) throw new UsageError(`${path} entry ${i}: id must match ^[a-z0-9-]+$, not ${JSON.stringify(o.id)}`)
    if (typeof o.title !== 'string' || !o.title.trim() || /[\r\n]/.test(o.title)) throw new UsageError(`${path} entry ${i}: title must be one non-empty line`)
    if (seen.has(o.id)) throw new UsageError(`${path} entry ${i}: duplicate id ${o.id}`)
    seen.add(o.id)
    return { id: o.id, title: o.title.trim() }
  })
}

const adoptCounts = (items: AdoptItem[]) => ({
  done: items.filter(i => i.status === 'done').length, skipped: items.filter(i => i.status === 'skipped').length,
  pending: items.filter(i => i.status === 'pending').length, total: items.length,
})

/** All of the process's stdin, as UTF-8. */
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const c of process.stdin) chunks.push(typeof c === 'string' ? Buffer.from(c) : c)
  return Buffer.concat(chunks).toString('utf8')
}

/** forge adopt status|plan|done|skip|count|check-command: what /forge:adopt leaves behind. Needs no library and no state.json. */
async function adoptCommand(rest: string[], io: CliIO): Promise<number> {
  const args = parseArgs(rest)
  const json = args.bools.has('--json')
  const [sub, arg] = args.positional
  const cwd = io.cwd

  if (sub === 'status') {
    // with no adopt directory (outside a git repository, git missing, …): report it, still exit 0
    try { await adoptDir(cwd) } catch (e) {
      const msg = ((e as Error).message ?? String(e)).trim()
      const problem = /not a git repository/i.test(msg) ? 'not a git repository' : msg.split('\n')[0] || 'git failed'
      io.out(json ? JSON.stringify({ stage: 'none', next: null, problem, survey: null, items: [], counts: adoptCounts([]) }, null, 2)
        : `adopt: problem — ${problem}`)
      return 0
    }
    const st = await adoptStage(cwd)
    const items = (st.problem ? null : await readProgress(cwd)) ?? []
    const counts = adoptCounts(items)
    if (json) {
      const survey = join(await adoptDir(cwd), 'survey.md')
      io.out(JSON.stringify({ stage: st.stage, next: st.next, ...(st.problem ? { problem: st.problem } : {}), survey: existsSync(survey) ? survey : null, items, counts }, null, 2))
      return 0
    }
    const next = st.next
    io.out(st.problem ? `adopt: problem — ${st.problem}`
      : st.stage === 'none' ? 'adopt: not started'
      : st.stage === 'surveyed' ? `adopt: surveyed (survey at ${join(await adoptDir(cwd), 'survey.md')})`
      : st.stage === 'documented' ? 'adopt: documents approved, no plan yet'
      : st.stage === 'planned' ? `adopt: planned, ${counts.total} items, next ${next?.id}`
      : st.stage === 'building' ? `adopt: building, ${counts.done} of ${counts.total} done, next ${next?.id} — ${next?.title}`
      : `adopt: done, ${counts.total} items`)
    return 0
  }

  if (sub === 'plan') {
    if (!arg) throw new UsageError('adopt plan needs an items file: forge adopt plan <items.json> [--replace]')
    const list = await readAdoptItems(arg)
    try {
      io.out(await writePlan(cwd, list, args.bools.has('--replace')))
    } catch (e) {
      throw new UsageError((e as Error).message)
    }
    return 0
  }

  if (sub === 'done' || sub === 'skip') {
    if (!arg) throw new UsageError(`adopt ${sub} needs an item id`)
    let items: AdoptItem[] | null
    try { items = await readProgress(cwd) } catch (e) {
      if (e instanceof ProgressError) throw new UsageError(`the progress file is unreadable: ${e.message}`)
      throw e
    }
    if (!items) throw new UsageError('there is no adopt plan yet; run forge adopt plan <items.json> first')
    if (!items.some(i => i.id === arg)) throw new UsageError(`no adopt item "${arg}"; items are ${items.map(i => i.id).join(', ')}`)
    await markItem(cwd, arg, sub === 'done' ? 'done' : 'skipped')
    io.out(`${arg}: ${sub === 'done' ? 'done' : 'skipped'}`)
    return 0
  }

  if (sub === 'count') {
    const { count, excluded } = await countSourceFiles(cwd)
    // adopt.graphThreshold from the nearest .forge.json; a file that does not parse warns and gives the default
    const { settings, warning } = await adoptSettings(cwd)
    if (warning) io.err(warning)
    const threshold = graphThreshold(settings)
    const over = count > threshold
    if (json) io.out(JSON.stringify({ count, excluded, threshold, over }, null, 2))
    else io.out(`${count} source files (${excluded} excluded); graph threshold ${threshold}: ${over ? 'over' : 'under'}`)
    return 0
  }

  if (sub === 'check-command') {
    // --stdin: the command arrives as data, so the shell never expands $(…) or backticks in it
    let cmd: string
    if (args.bools.has('--stdin')) {
      if (arg !== undefined) throw new UsageError('adopt check-command --stdin takes the command on stdin, not as an argument')
      const raw = await (io.stdin ?? readStdin)()
      cmd = raw.endsWith('\r\n') ? raw.slice(0, -2) : raw.endsWith('\n') ? raw.slice(0, -1) : raw
      if (cmd.includes('\0')) throw new UsageError('adopt check-command --stdin: the command holds a NUL byte')
      if (cmd.trim() === '') throw new UsageError('adopt check-command --stdin: no command on stdin')
    } else {
      if (arg === undefined) throw new UsageError('adopt check-command needs the command: forge adopt check-command --stdin')
      cmd = arg
    }
    const r = checkCommandSafety(cmd)
    io.out(r.safe ? 'safe' : `unsafe: ${r.reason}`)
    return r.safe ? 0 : 1
  }

  throw new UsageError(`unknown adopt command: ${sub ?? ''}`.trim())
}

/** forge flow / forge gate / forge approve: the blueprint, against this project's state. Needs no lesson library. */
async function flowCommand(argv: string[], io: CliIO): Promise<number> {
  if (argv[0] === 'adopt') return adoptCommand(argv.slice(1), io)
  if (argv[0] === 'review') return reviewCommand(argv.slice(1), io, io.now?.() ?? new Date().toISOString())
  const root = await projectRoot(io.cwd)
  const bp: Blueprint = await loadBlueprint(root)
  const state = await readState(root)
  const [verb, ...rest] = argv
  const args = parseArgs(rest)
  const json = args.bools.has('--json')

  if (verb === 'score' || verb === 'scores') {
    return scoresCommand({ root, bp, state, home: io.home, verb, positional: args.positional, bools: args.bools,
      out: io.out, err: io.err, now: io.now?.() ?? new Date().toISOString(), judge: io.judge })
  }

  if (verb === 'flow') {
    const sub = args.positional[0]
    if (sub === 'check') {
      const scorers = await loadScorers(root, bp)
      const own = Object.values(bp.stages).filter(s => s.origin === 'project').length
      io.out(bp.extendedBy
        ? `${PROJECT_BLUEPRINT} is valid: ${Object.keys(bp.stages).length} stages, ${own} of them the project's, ${scorers.length} scorers`
        : `no ${PROJECT_BLUEPRINT} — this project uses Forge's blueprint as it is, ${scorers.length} scorers`)
      return 0
    }
    if (sub === 'next') {
      const n = next(bp, state)
      if (json) io.out(JSON.stringify(n, null, 2))
      else if (!n) io.out('every stage is approved or skipped — the flow is complete')
      else io.out(`next: ${n.name} — ${n.command}${n.why.length && n.status !== 'ready' && !state?.escalation ? `\n  ${n.why.join('\n  ')}` : ''}` +
        (state?.escalation ? `\n  (an escalation owned by ${n.name} is open; this run resolves it)` : ''))
      return 0
    }
    if (sub) throw new UsageError(`unknown flow command: ${sub}`)
    if (args.bools.has('--mermaid')) { io.out(mermaid(bp, state)); return 0 }
    const views = view(bp, state)
    if (json) { io.out(JSON.stringify({ blueprint: bp.extendedBy ?? 'forge', stages: views }, null, 2)); return 0 }
    const n = next(bp, state)?.name
    io.out([
      `blueprint: Forge's${bp.extendedBy ? `, extended by ${bp.extendedBy}` : ''}`,
      ...(state ? [`size class: ${state.sizeClass ?? 'not set'}, UI in scope: ${state.hasUI ?? 'not set'}`] : ['no docs/forge/state.json yet']),
      ...views.flatMap(v => describeStage(v, v.name === n)),
    ].join('\n'))
    return 0
  }

  const stage = args.positional[0]
  if (!stage) throw new UsageError(`${verb} needs a stage name`)

  if (verb === 'gate') {
    const problems = gateProblems(bp, state, stage)
    const s = bp.stages[stage]
    if (json) {
      io.out(JSON.stringify({ stage, ok: problems.length === 0, problems,
        ...(s ? { command: s.command, outputs: s.outputs, prompt: s.prompt ?? null,
          gates: view(bp, state).find(v => v.name === stage)?.gates ?? [] } : {}) }, null, 2))
      return problems.length ? 1 : 0
    }
    if (problems.length) { for (const p of problems) io.err(p); return 1 }
    const v = view(bp, state).find(x => x.name === stage)!
    const lines = [`ok: ${stage} may run${state?.escalation?.owner === stage ? ' — it owns the open escalation; resolve it' : ''}`]
    if (s.outputs.length) lines.push(`outputs: ${s.outputs.join(', ')}`)
    if (s.prompt) lines.push(typeof s.prompt === 'string' ? `prompt: ${s.prompt}` : `prompt: read ${s.prompt.file}`)
    for (const g of v.gates) {
      lines.push(`gate ${g.name} (${g.answered ? 'approved' : 'ask before approving the stage'}): ${g.prompt}`)
    }
    io.out(lines.join('\n'))
    return 0
  }

  if (verb === 'approve') {
    const now = io.now?.() ?? new Date().toISOString()
    const { state: after, message } = approve(bp, state, stage, { gate: args.flags.get('--gate')?.[0], note: args.flags.get('--note')?.[0], now })
    let final = after
    const extra: string[] = []
    if (!args.flags.has('--gate') && state?.scores?.[stage]) {
      // Scoring never blocks a phase: a scorer file that will not load costs the findings, not the approval.
      try {
        const recorded = recordFindings(after, stage, digestOf(await stageDocs(root, bp, stage)), now, await loadScorers(root, bp))
        final = recorded.state
        extra.push(...recorded.lines)
      } catch (e) {
        extra.push(`findings could not be recorded: ${(e as Error).message}`)
      }
    }
    await writeState(root, final)
    io.out(message)
    for (const l of extra) io.out(l)
    if (!args.flags.has('--gate')) {
      const n = next(bp, after)
      io.out(n ? `next: ${n.name} — ${n.command}` : 'every stage is approved or skipped — the flow is complete')
    }
    return 0
  }
  throw new UsageError(`unknown command: ${verb}`)
}

export async function main(argv: string[], io: CliIO): Promise<number> {
  // before any child process: no bare-name program comes from the current folder (see child-env.ts)
  guardExeLookup()
  try {
    // `chat-style` takes its choice where other groups take a subcommand
    if (argv[0] === 'chat-style') {
      const args = parseArgs(argv.slice(1))
      const style = args.positional[0]
      const level = args.flags.get('--level')?.[0]
      if (style && style !== 'caveman' && style !== 'normal') throw new UsageError(`chat-style is caveman or normal, not ${style}`)
      if (level && level !== 'lite' && level !== 'full') throw new UsageError(`--level is lite or full, not ${level}`)
      if (level && style !== 'caveman') throw new UsageError('--level goes with chat-style caveman')
      if (style) for (const line of await setChatStyle(io.home, style as ChatStyle, level as Level | undefined)) io.out(line)
      const status = await chatStyleStatus(io.home)
      io.out(args.bools.has('--json') ? JSON.stringify(status, null, 2) : describe(status).join('\n'))
      return 0
    }

    if (argv[0] === 'companions' && argv[1] === 'upgrade') {
      const name = argv[2]
      const rows = companionRows(io.home, io.cwd)
      const entry = rows.find(r => r.name === name)
      if (!entry || !entry.upgrade) {
        io.err(`unknown companion: ${name ?? '(none)'}; known: ${rows.filter(r => r.upgrade).map(r => r.name).join(', ')}`)
        return 1
      }
      const lsRemote = io.lsRemote
      const runCli = io.runCli === undefined ? cliRunner() : io.runCli
      const runNpx = io.runNpx === undefined ? npxRunner() : io.runNpx
      // a missing program is left to upgradeCompanion, which names it
      const runnable = 'skills' in entry.upgrade ? !!runNpx : !!runCli
      if (runnable && !upgradeOffered(entry, io.home, { claude: !!runCli, npx: !!runNpx })) {
        io.err(`Nothing was run: ${notOfferedReason(entry)}.\nTo update it yourself: ${entry.update}`)
        return 1
      }
      try {
        const outcome = await withInstallLock(io.home, () => upgradeCompanion(entry, {
          runCli,
          runNpx,
          runGit: io.runGit,
          npxDir: io.npxDir,
          lsRemote: lsRemote ? async (repo, flags, patterns) => lsRemote(repo, flags, patterns) : gitLsRemoteAsync,
          checkoutHead: io.checkoutHead ?? gitCheckoutHead(io.home),
        }, () => companionRows(io.home, io.cwd).find(r => r.name === name)))
        if (outcome.output) io.out(outcome.output)
        io.out(outcome.message)
        return 0
      } catch (e) {
        io.err(e instanceof Error ? e.message : String(e))
        return 1
      }
    }

    if (argv[0] === 'companions') {
      const flags = parseArgs(argv.slice(1)).bools
      let rows: CompanionRow[] = companionRows(io.home, io.cwd)
      if (!flags.has('--offline')) rows = withLatest(rows, io.lsRemote ?? gitLsRemote)
      io.out(flags.has('--json') ? JSON.stringify(rows, null, 2) : describeCompanions(rows).join('\n'))
      return 0
    }

    if (argv[0] === 'optional') {
      if (argv[1] === 'install' || argv[1] === 'upgrade') {
        const name = argv[2]
        const plugin = loadOptional().find(p => p.name === name)
        if (!plugin) {
          io.err(`unknown optional plugin: ${name ?? '(none)'}; known: ${loadOptional().map(p => p.name).join(', ')}`)
          return 1
        }
        const run = io.runCli === undefined ? cliRunner() : io.runCli
        if (!run) { io.err(`claude CLI not found. Run it yourself: ${optionalRows(io.home).find(r => r.name === name)!.command}`); return 1 }
        const sync = io.lsRemote
        const lsRemote: LsRemoteAsync = sync ? async (repo, flags, patterns) => sync(repo, flags, patterns) : gitLsRemoteAsync
        const checkoutHead = io.checkoutHead ?? gitCheckoutHead(io.home)
        const row = () => optionalRows(io.home).find(r => r.name === name)
        try {
          if (argv[1] === 'upgrade') {
            const now = row()!
            if (now.state !== 'behind') {
              io.err(now.state === 'installed' ? `Nothing was run: ${name} ${now.installed ?? '(version unknown)'} is not older than the pinned ${now.pinned}.` : `${name} is not installed. Run: forge optional install ${name}`)
              return 1
            }
            const outcome = await withInstallLock(io.home, () => upgradeOptional(plugin, run, lsRemote, checkoutHead, row))
            io.out(outcome.output)
            io.out(outcome.message)
            return 0
          }
          io.out(await withInstallLock(io.home, () => installOptional(plugin, run, lsRemote, checkoutHead)))
        } catch (e) {
          io.err(e instanceof Error ? e.message : String(e))
          return 1
        }
        io.out(`${name} installed. Start a new Claude Code session to load it.`)
        return 0
      }
      const rows = optionalRows(io.home)
      if (parseArgs(argv.slice(1)).bools.has('--json')) { io.out(JSON.stringify(rows, null, 2)); return 0 }
      for (const r of rows) {
        io.out(`${r.name.padEnd(26)} ${r.state === 'not installed' ? r.state : `installed ${r.installed ?? ''}`.trim()}${r.state === 'behind' ? `, BEHIND the pinned ${r.pinned}` : ''}`)
        io.out(`  ${r.why}`)
        if (r.state !== 'installed') io.out(`  ${r.state === 'behind' ? 'upgrade' : 'install'}: forge optional ${r.state === 'behind' ? 'upgrade' : 'install'} ${r.name}   (or: ${r.command})`)
        if (r.state === 'behind') io.out('  The upgrade reinstalls the plugin, and Claude Code then deletes the options and data it saved for it.')
      }
      return 0
    }

    if (argv[0] === 'flow' || argv[0] === 'gate' || argv[0] === 'approve' || argv[0] === 'score' || argv[0] === 'scores' || argv[0] === 'review' || argv[0] === 'adopt') return await flowCommand(argv, io)

    if (argv[0] === 'dashboard' && argv[1] === 'shortcut') {
      const args = parseArgs(argv.slice(2))
      const env: ShortcutEnv = {
        platform: process.platform, home: io.home, forgeRoot: fileURLToPath(new URL('../', import.meta.url)),
        nodePath: process.execPath, env: process.env, run: (cmd, args) => runCommand(cmd, args, io.home), ...io.shortcutEnv,
      }
      const json = args.bools.has('--json')
      let written: string[] = [], removed: string[] = []
      try {
        if (args.bools.has('--remove')) removed = await removeShortcut(env)
        else {
          written = await writeShortcut(env, { desktop: !args.bools.has('--no-desktop') })
          if (!existsSync(join(env.forgeRoot, 'node_modules', 'tsx'))) io.err(`warning: ${env.forgeRoot} has no installed dependencies yet; the first click installs them, which can take a minute.`)
        }
      } catch (e) {
        if (e instanceof UnsupportedPlatform) throw new UsageError(e.message)
        throw e
      }
      if (json) io.out(JSON.stringify({ written, removed }))
      else for (const p of [...written, ...removed]) io.out(p)
      return 0
    }

    if (argv[0] === 'dashboard') {
      const args = parseArgs(argv.slice(1))
      const portArg = args.flags.get('--port')?.[0]
      const port = portArg === undefined ? 0 : Number(portArg)
      if (!/^\d+$/.test(portArg ?? '0') || port > 65535) throw new UsageError(`--port is a number from 0 to 65535, not ${portArg}`)
      const open = (url: string) => {
        if (args.bools.has('--no-open')) return
        try { (io.openUrl ?? openInBrowser)(url) } catch (e) { io.err(`could not open a browser: ${(e as Error).message}`) }
      }
      const reuse = (url: string) => { io.out(`Forge dashboard is already running: ${url}`); open(url) }
      const runningPort = (url: string) => { try { return new URL(url).port } catch { return '' } }
      const sameRequest = (url: string) => portArg === undefined || String(port) === runningPort(url)

      /** The dashboard this command would open, and whether an older Forge started it. */
      const find = async () => {
        const info = await readRunning(io.home)
        const up = info && sameRequest(info.url) ? await probe(info.url) : null
        return info && up ? { ...info, version: up.version, older: isOlder(up.version, FORGE_VERSION) } : null
      }

      const current = await find()
      if (current && !current.older) { reuse(current.url); return 0 }

      const lockPath = join(io.home, '.claude', 'forge', 'dashboard.lock')
      if (!(await acquireLock(lockPath))) {
        // Another process is starting a dashboard: wait for it to answer.
        // Longer than a starter needs to stop an older one, shorter than the launcher waits (15 s).
        const end = Date.now() + 12_000
        for (;;) {
          // Read the lock first: once it is gone, an older dashboard still up is one the starter kept.
          const settled = !existsSync(lockPath)
          const r = await find()
          if (r && (settled || !r.older)) { reuse(r.url); return 0 }
          if (Date.now() >= end) {
            if (!r) break
            io.err(`another forge dashboard start did not finish, so this opens the older one (${r.version ?? '0.26.0 or older'})`)
            reuse(r.url)
            return 0
          }
          await new Promise(res => setTimeout(res, 200))
        }
        io.err('another forge dashboard is starting; try again')
        return 1
      }
      // A starter that held the lock before us may have finished since our first look.
      let dash: Awaited<ReturnType<typeof startDashboard>>
      try {
        const again = await find()
        if (again) {
          const name = `the older Forge dashboard (${again.version ?? '0.26.0 or older'})`
          const result = again.older ? await stopIfIdle(io.home, again) : 'current'
          if (result !== 'stopped') {
            if (result === 'busy') io.err(`kept ${name}: work is still running there (an install, an upgrade, Optimise, Apply, or a library sync or switch). Run this again when it is done, or use Stop in its page first, to get ${FORGE_VERSION}.`)
            if (result === 'failed') io.err(`${name} did not stop. Use Stop in its page, then run this again to get ${FORGE_VERSION}.`)
            reuse(again.url)
            return 0
          }
          io.out(`Stopped ${name}.`)
        }
        dash = await startDashboard({ home: io.home, staticDir: DASHBOARD_DIR, runClaude: claudeRunner(), runCli: io.runCli === undefined ? cliRunner() : io.runCli, runNpx: io.runNpx === undefined ? npxRunner() : io.runNpx }, port)
        try {
          await writeRunning(io.home, { url: dash.url, pid: process.pid, startedAt: new Date().toISOString() })
        } catch (e) { await dash.close().catch(() => {}); throw e }
      } finally {
        await releaseLock(lockPath)
      }
      io.out(`Forge dashboard: ${dash.url}`)
      open(dash.url)
      io.out('Press Ctrl+C or use Stop in the page to stop.')
      try {
        await Promise.race([(io.untilStopped ?? untilCtrlC)(), dash.stopped])
      } finally {
        await dash.close().catch(() => {})
        await removeRunningIfOwn(io.home, process.pid)
      }
      return 0
    }

    const [group, cmd, ...rest] = argv
    const args = parseArgs(rest)
    const json = args.bools.has('--json')
    const one = (f: string) => args.flags.get(f)?.[0]
    const expand = (p: string) => resolve(io.cwd, p.replace(process.platform === 'win32' ? /^~(?=$|[\\/])/ : /^~(?=$|\/)/, io.home))

    // before loadConfig: init is what creates the config
    if (group === 'store' && cmd === 'init') {
      const local = args.bools.has('--local')
      const projectDir = args.bools.has('--project') ? await projectRoot(io.cwd) : undefined
      let repo = one('--repo')
      let path = one('--path') ?? (local ? join(io.home, '.claude', 'forge', 'lessons') : undefined)
      // --project with nothing else: clone what the committed .forge.json names
      if (projectDir && !repo && !local) {
        const named = await resolveConfig(io.home, projectDir)
        if (named.source.kind !== 'project' || named.store.backend !== 'git' || !named.store.remote) {
          throw new UsageError(`no git library is named in ${join(projectDir, PROJECT_FILE)} — pass --repo and --path`)
        }
        repo = named.store.remote
        path = named.store.path
      }
      if (!path) throw new UsageError('store init needs --path <dir> for the clone')
      if (!local && !repo) throw new UsageError('store init needs --repo <owner/name|git-url>, or --local')
      await initStore({
        home: io.home, repo, path: expand(path), local, projectDir,
        create: args.bools.has('--create'), force: args.bools.has('--force'),
        importFrom: one('--import') ? expand(one('--import')!) : undefined, log: io.out, runGh: io.runGh,
      })
      return main(['store', 'info'], io)
    }

    // the project registry needs no library
    if (group === 'projects') {
      if (cmd === 'roots') {
        const [sub, target] = args.positional
        if (sub === 'list') {
          const roots = (await loadConfig(io.home)).dashboard?.projectRoots ?? []
          if (!roots.length) io.out('no project roots — run: forge projects roots add <dir>')
          for (const r of roots) io.out(r)
          return 0
        }
        if (sub !== 'add' && sub !== 'remove') throw new UsageError('use: forge projects roots add|remove <dir>, or roots list')
        if (!target) throw new UsageError(`projects roots ${sub} needs a folder`)
        const dir = expand(target)
        if (sub === 'add') io.out((await addProjectRoot(io.home, dir)) ? `added ${dir}` : `already listed: ${dir}`)
        else io.out((await removeProjectRoot(io.home, dir)) ? `removed ${dir}` : `not listed: ${dir}`)
        return 0
      }
      if (cmd === 'add') {
        const dir = args.positional[0] ? expand(args.positional[0]) : await projectRoot(io.cwd)
        // an eval run's workspace is a throwaway temp folder: keep it off the user's dashboard
        if (process.env.FORGE_EVAL) { io.out(`not registered (eval run): ${dir}`); return 0 }
        io.out((await registerProject(io.home, dir)) ? `registered ${dir}` : `already registered: ${dir}`)
        return 0
      }
      if (cmd === 'remove') {
        if (!args.positional[0]) throw new UsageError('projects remove needs a project folder')
        const dir = expand(args.positional[0])
        io.out((await unregisterProject(io.home, dir)) ? `removed ${dir}` : `not registered: ${dir}`)
        return 0
      }
      if (cmd === 'list') {
        const projects = await listProjects(io.home, (await loadConfig(io.home)).dashboard?.projectRoots ?? [])
        if (json) io.out(JSON.stringify(projects, null, 2))
        else if (!projects.length) io.out('no projects — run: forge projects add')
        else for (const p of projects) io.out(`${p.name}  ${p.status}  ${p.state?.phase ?? '-'}  ${p.path}`)
        return 0
      }
      throw new UsageError(`unknown command: projects ${cmd ?? ''}`.trim())
    }

    // a lint: needs no library
    if (group === 'lessons' && cmd === 'check') {
      const file = args.positional[0]
      if (!file) throw new UsageError('lessons check needs a lesson file')
      const lesson = parseLesson(await readFile(resolve(io.cwd, file), 'utf8'))
      const warnings = styleWarnings(lesson.body)
      for (const w of warnings) io.err(`style: ${w}`)
      io.out(warnings.length ? `${lesson.id}: valid, ${warnings.length} style warning(s)` : `${lesson.id}: valid`)
      return 0
    }

    const config = await resolveConfig(io.home, io.cwd)
    const from = config.source.file ?? 'the default (no config file)'
    const cloned = config.store.backend !== 'git' || await stat(config.store.path).then(() => true, () => false)
    if (!cloned && !(group === 'store' && cmd === 'info')) {
      throw new Error(`the lesson library ${from} names is not cloned at ${config.store.path} — run /forge:setup` +
        (config.source.kind === 'project' ? ' (or: forge store init --project)' : ''))
    }
    const store = createStore(config.store)

    const filtered = async (statuses = args.flags.get('--status') ?? []) =>
      filterLessons(await store.list(), args.flags.get('--tag') ?? [], args.flags.get('--any-tag') ?? [],
        statuses, args.flags.get('--stack') ?? [])

    if (group === 'lessons' && cmd === 'list') {
      const lessons = (await filtered())
        .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.id.localeCompare(b.id))
      if (json) io.out(JSON.stringify(lessons, null, 2))
      else io.out(lessons.length ? lessons.map(summary).join('\n') : 'no matching lessons')
      return 0
    }

    if (group === 'lessons' && cmd === 'search') {
      const query = args.positional.join(' ')
      if (!query.trim()) throw new UsageError('lessons search needs some words to look for')
      const hits = search(await filtered(), query)
      if (json) io.out(JSON.stringify(hits.map(h => ({ score: round(h.score), ...h.lesson })), null, 2))
      else io.out(hits.length ? hits.map(h => `${round(h.score).toFixed(2)}  ${summary(h.lesson)}`).join('\n') : 'no matching lessons')
      return 0
    }

    if (group === 'lessons' && cmd === 'tags') {
      const counts = new Map<string, number>()
      for (const l of await store.list()) for (const t of l.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
      const tags = [...counts].sort(([a, x], [b, y]) =>
        a.split(':')[0].localeCompare(b.split(':')[0]) || y - x || a.localeCompare(b))
      const near = nearDuplicateTags(tags.map(([t]) => t))
      if (json) io.out(JSON.stringify({ tags: Object.fromEntries(tags), nearDuplicates: near }, null, 2))
      else {
        io.out(tags.length ? tags.map(([t, n]) => `${String(n).padStart(4)}  ${t}`).join('\n') : 'no tags yet')
        for (const [a, b] of near) io.out(`similar tags: ${a} and ${b} — use one`)
      }
      return 0
    }

    if (group === 'lessons' && cmd === 'similar') {
      const min = Number(one('--min') ?? SIMILAR_MIN)
      if (!(min >= 0 && min <= 1)) throw new UsageError('--min is a number from 0 to 1')
      const statuses = args.flags.get('--status') ?? ['confirmed', 'observed']
      const pairs = similarPairs(await filtered(statuses), min)
      if (json) io.out(JSON.stringify(pairs.map(p => ({ score: round(p.score), a: p.a.id, b: p.b.id })), null, 2))
      else io.out(pairs.length
        ? pairs.map(p => `${round(p.score).toFixed(2)}  ${p.a.id}  ~  ${p.b.id}\n    ${ruleOf(p.a.body).replace(/\s+/g, ' ').trim()}\n    ${ruleOf(p.b.body).replace(/\s+/g, ' ').trim()}`).join('\n')
        : `no pairs scored ${min} or more`)
      return 0
    }

    if (group === 'lessons' && cmd === 'retag') {
      const [from, to] = args.positional
      if (!from || !to) throw new UsageError('lessons retag needs the old tag and the new tag')
      if (from.includes('*') || to.includes('*')) throw new UsageError('lessons retag takes exact tags, not patterns')
      const changed = await store.retag(from, to)
      io.out(changed.length ? `retagged ${changed.length} lesson(s): ${changed.join(', ')}` +
        `${config.store.backend === 'git' && config.store.remote ? ' — committed and pushed' : ''}` : `no lesson carries ${from}`)
      return 0
    }

    if (group === 'lessons' && cmd === 'merge') {
      const file = args.positional[0]
      const from = args.flags.get('--from') ?? []
      if (!file || from.length === 0) throw new UsageError('lessons merge needs the merged lesson file and at least one --from <id>')
      const lesson = parseLesson(await readFile(resolve(io.cwd, file), 'utf8'))
      for (const w of styleWarnings(lesson.body)) io.err(`style: ${w}`)
      const { lesson: merged, removed, droppedTags } = await store.merge(lesson, from)
      const folded = removed.length ? `, folding in ${removed.join(', ')}` : ''
      io.out(`merged into ${merged.id} (${merged.status}, ${merged.evidence.length} evidence)${folded}` +
        `${config.store.backend === 'git' && config.store.remote ? ' — committed and pushed' : ''}`)
      if (droppedTags.length) io.out(`dropped tags: ${droppedTags.join(', ')}`)
      return 0
    }

    if (group === 'lessons' && cmd === 'read') {
      const id = args.positional[0]
      if (!id) throw new UsageError('lessons read needs an id')
      const lesson = await store.read(id)
      if (!lesson) { io.err(`lesson not found: ${id}`); return 1 }
      io.out(json ? JSON.stringify(lesson, null, 2) : serializeLesson(lesson))
      return 0
    }

    if (group === 'lessons' && cmd === 'write') {
      const file = args.positional[0]
      if (!file) throw new UsageError('lessons write needs a lesson file')
      const lesson = parseLesson(await readFile(resolve(io.cwd, file), 'utf8'))
      for (const w of styleWarnings(lesson.body)) io.err(`style: ${w}`)
      const { before, after } = await store.write(lesson)
      const id = after.id
      const via = id !== lesson.id ? ` (${lesson.id} was merged into it)` : ''
      const outcome = !before ? `added ${id} as ${after.status}`
        : before.status !== after.status ? `promoted ${id}: ${before.status} → ${after.status}${via}`
        : `updated ${id} (${after.status}, ${after.evidence.length} evidence)${via}`
      io.out(`${outcome}${config.store.backend === 'git' && config.store.remote ? ' — committed and pushed' : ''}`)
      return 0
    }

    if (group === 'lessons' && cmd === 'retire') {
      const id = args.positional[0]
      const reason = args.flags.get('--reason')?.[0]
      if (!id || !reason) throw new UsageError('lessons retire needs an id and --reason')
      await store.retire(id, reason)
      io.out(`retired ${id}`)
      return 0
    }

    if (group === 'store' && cmd === 'info') {
      const s = config.store
      const lessonsDir = s.backend === 'git' ? join(s.path, s.subdir ?? 'lessons') : s.path
      const exists = await stat(lessonsDir).then(st => st.isDirectory(), () => false)
      let remoteUrl: string | null = null
      let isRepo = false
      if (s.backend === 'git') {
        try {
          isRepo = await simpleGit(s.path).checkIsRepo()
          if (isRepo) remoteUrl = (await simpleGit(s.path).getRemotes(true)).find(r => r.name === 'origin')?.refs.push ?? null
        } catch { /* reported as not a repo */ }
      }
      const count = exists && cloned ? (await store.list()).length : 0
      const problems: string[] = []
      if (s.backend === 'git' && !isRepo) {
        problems.push(cloned ? `${s.path} is not a git repository`
          : `not cloned on this machine yet — run: forge store init${config.source.kind === 'project' ? ' --project' : ' --repo <repo> --path ' + s.path}`)
      }
      if (s.backend === 'git' && s.remote && remoteUrl && remoteUrl !== s.remote) {
        problems.push(`origin is ${remoteUrl}, but the config names ${s.remote}`)
      }
      if (!exists) problems.push(`lessons directory ${lessonsDir} does not exist yet (created on first write)`)
      const info = { source: config.source, backend: s.backend, path: s.path, subdir: s.subdir ?? null, remote: s.remote ?? null,
        origin: remoteUrl, lessonsDir, lessons: count, problems }
      if (json) io.out(JSON.stringify(info, null, 2))
      else io.out([
        `config:   ${config.source.kind === 'project' ? `project — ${config.source.file}` : config.source.kind === 'machine' ? `machine — ${config.source.file}` : 'default (no config file; run /forge:setup)'}`,
        `backend:  ${s.backend}`,
        `lessons:  ${lessonsDir} (${count})`,
        ...(s.backend === 'git' ? [`remote:   ${s.remote ?? '(none — local commits only)'}`] : []),
        ...problems.map(p => `problem:  ${p}`),
      ].join('\n'))
      return 0
    }

    throw new UsageError(argv.length ? `unknown command: ${argv.slice(0, 2).join(' ')}` : 'no command')
  } catch (e) {
    if (e instanceof BlueprintError || e instanceof ScorerError) { io.err(`forge: ${e.message}`); return 1 }
    io.err(e instanceof UsageError ? `${e.message}\n\n${USAGE}` : `forge: ${(e as Error).message}`)
    return e instanceof UsageError ? 2 : 1
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2), {
    home: homedir(), cwd: process.cwd(),
    out: s => process.stdout.write(s + '\n'), err: s => process.stderr.write(s + '\n'),
  }).then(code => {
    // Set the code and let Node exit when stdout drains. process.exit() here would
    // cut off output still queued for a pipe (64 KB of --json, for example).
    process.exitCode = code
  })
}
