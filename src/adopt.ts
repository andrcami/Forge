/**
 * The adopt data layer: what `/forge:adopt` leaves behind and how it resumes.
 * The progress and survey files live in `<git-common-dir>/forge/adopt/`, never
 * in the work tree, so every worktree of the repository shares them.
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { simpleGit } from 'simple-git'
import { gateProblems, loadBlueprint } from './blueprint.js'
import { readState } from './state.js'

export type ItemStatus = 'pending' | 'done' | 'skipped'
export interface AdoptItem { id: string; title: string; status: ItemStatus }
export type AdoptStage = 'none' | 'surveyed' | 'documented' | 'planned' | 'building' | 'done'

const STATUSES: ItemStatus[] = ['pending', 'done', 'skipped']

/** A progress line that does not parse; `line` is 1-based. */
export class ProgressError extends Error {
  constructor(message: string, public line: number) {
    super(`progress file line ${line}: ${message}`)
  }
}

/** `<git-common-dir>/forge/adopt`, the same folder from every worktree. */
export async function adoptDir(cwd: string): Promise<string> {
  const common = (await simpleGit(cwd).revparse(['--git-common-dir'])).trim()
  return join(isAbsolute(common) ? common : resolve(cwd, common), 'forge', 'adopt')
}

const ITEM = /^- \[([a-z]+)\] (\S+) — (.+)$/

export function parseProgress(text: string): AdoptItem[] {
  const items: AdoptItem[] = []
  const lines = text.split(/\r?\n/)
  lines.forEach((raw, i) => {
    const line = raw.trimEnd()
    if (line === '' || line.startsWith('# ')) return
    const m = ITEM.exec(line)
    if (!m) throw new ProgressError(`expected "- [pending] <id> — <title>", got "${line}"`, i + 1)
    if (!STATUSES.includes(m[1] as ItemStatus)) throw new ProgressError(`unknown status "${m[1]}"`, i + 1)
    if (items.some(x => x.id === m[2])) throw new ProgressError(`duplicate item id "${m[2]}"`, i + 1)
    items.push({ id: m[2], title: m[3].trim(), status: m[1] as ItemStatus })
  })
  return items
}

export function formatProgress(items: AdoptItem[]): string {
  return '# Forge adopt progress\n' + items.map(i => `- [${i.status}] ${i.id} — ${i.title}`).join('\n') + '\n'
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true, () => false)
}

const progressPath = async (cwd: string) => join(await adoptDir(cwd), 'progress.md')

export async function writePlan(cwd: string, items: Omit<AdoptItem, 'status'>[], replace = false): Promise<string> {
  const path = await progressPath(cwd)
  if (!replace && await exists(path)) throw new Error('an adopt plan already exists; pass replace to overwrite it')
  const full: AdoptItem[] = items.map(i => ({ id: i.id, title: i.title, status: 'pending' }))
  const text = formatProgress(full)
  parseProgress(text) // refuse ids or titles that would not read back
  await mkdir(await adoptDir(cwd), { recursive: true })
  await writeFile(path, text)
  return path
}

/** null when there is no progress file; throws ProgressError when it does not parse. */
export async function readProgress(cwd: string): Promise<AdoptItem[] | null> {
  let text: string
  try { text = await readFile(await progressPath(cwd), 'utf8') } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
  return parseProgress(text)
}

export async function markItem(cwd: string, id: string, status: 'done' | 'skipped'): Promise<AdoptItem[]> {
  const items = await readProgress(cwd)
  if (!items) throw new Error('no adopt plan yet')
  const item = items.find(i => i.id === id)
  if (!item) throw new Error(`no adopt item "${id}"; items are ${items.map(i => i.id).join(', ')}`)
  item.status = status
  await writeFile(await progressPath(cwd), formatProgress(items))
  return items
}

export async function adoptStage(cwd: string): Promise<{ stage: AdoptStage; next: AdoptItem | null; problem?: string }> {
  const out = (stage: AdoptStage, next: AdoptItem | null = null) => ({ stage, next })
  const bad = (problem: string) => ({ stage: 'none' as AdoptStage, next: null, problem })

  const dir = await adoptDir(cwd)
  const hasProgress = await exists(join(dir, 'progress.md'))
  const hasSurvey = await exists(join(dir, 'survey.md'))

  let items: AdoptItem[] | null = null
  try { items = await readProgress(cwd) } catch (e) {
    if (e instanceof ProgressError) return bad(`the progress file is unreadable: ${e.message}`)
    throw e
  }

  let state: Awaited<ReturnType<typeof readState>>
  try { state = await readState(cwd) } catch (e) {
    if (e instanceof SyntaxError) return bad(`docs/forge/state.json does not parse: ${e.message}`)
    throw e
  }
  if (state && state.origin !== 'adopted') return bad('this project already uses Forge; run /forge:lessons sync')

  const status = await simpleGit(cwd).status()
  if (!hasProgress && !hasSurvey && !status.isClean()) {
    return bad('the work tree is dirty; commit or stash your changes before adopting')
  }
  if (status.detached) return bad('HEAD is detached; check out a branch before adopting')

  if (items && items.length) {
    const pending = items.find(i => i.status === 'pending') ?? null
    if (!pending) return out('done')
    if (items.some(i => i.status === 'done')) return out('building', pending)
    return out('planned', pending)
  }

  if (state) {
    const bp = await loadBlueprint(cwd)
    if (gateProblems(bp, state, 'build').length === 0) return out('documented')
  }
  if (hasSurvey) return out('surveyed')
  return out('none')
}

const SOURCE_EXT = new Set(['.go', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rb', '.java', '.kt', '.kts', '.scala', '.cs', '.fs',
  '.swift', '.m', '.mm', '.c', '.h', '.cc', '.cpp', '.hpp', '.rs', '.php', '.ex', '.exs', '.erl', '.clj', '.dart', '.lua', '.sql', '.vue', '.svelte'])
const SKIP_DIRS = new Set(['vendor', 'node_modules', 'dist', 'build', 'out', 'target', '.next', 'coverage', 'third_party', 'generated', '__generated__'])

/** Source files tracked by git, less vendored, built, and generated ones (counted in `excluded`). */
export async function countSourceFiles(cwd: string): Promise<{ count: number; excluded: number }> {
  const listed = await simpleGit(cwd).raw(['ls-files', '-z'])
  let count = 0
  let excluded = 0
  for (const path of listed.split('\0').filter(Boolean)) {
    const segs = path.split('/')
    const name = segs[segs.length - 1]
    const dot = name.lastIndexOf('.')
    if (dot < 0 || !SOURCE_EXT.has(name.slice(dot).toLowerCase())) continue
    const dropped = segs.slice(0, -1).some(s => SKIP_DIRS.has(s)) ||
      name.endsWith('.min.js') || name.endsWith('.pb.go') || /_generated\./.test(name)
    if (dropped) excluded++
    else count++
  }
  return { count, excluded }
}

/** The file count above which a code graph is worth building. `adopt.graphThreshold` in config, default 1500. */
export function graphThreshold(config: unknown): number {
  const v = (config as { adopt?: { graphThreshold?: unknown } } | null | undefined)?.adopt?.graphThreshold
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 1500
}

const UNSAFE: string[][] = [
  ['upgrade', 'head'], ['db', 'push'], ['terraform', 'apply'], ['kubectl', 'apply'], ['helm', 'install'], ['helm', 'upgrade'],
  ['docker', 'push'], ['npm', 'publish'], ['cargo', 'publish'], ['gem', 'push'], ['twine', 'upload'], ['git', 'clean'], ['git', 'reset'],
]
/** Denied as word prefixes: `migrat` catches migrate, migration, migrations. */
const DENIED_STEMS = ['deploy', 'release', 'publish', 'migrat', 'push']
const DENIED_WORDS = ['dd', 'mkfs', 'curl', 'wget']
const CHECK = /^(test|tests|lint|typecheck|type-check|check|build|vet|fmt-check|format-check|ci-test)(:[a-z0-9-]+)?$/
const ENV_ALLOWED = new Set(['CI', 'NODE_ENV', 'TZ', 'LANG', 'FORCE_COLOR', 'NO_COLOR'])
const ENV_ASSIGN = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/
const ENV_VALUE = /^[A-Za-z0-9_.-]*$/

/** The first reason a part must never run, or null. `words` are whitespace words, as typed. */
function denied(words: string[]): string | null {
  const tokens = words.join(' ').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  for (const seq of UNSAFE) {
    for (let i = 0; i + seq.length <= tokens.length; i++) {
      if (seq.every((w, j) => tokens[i + j] === w)) return seq.join(' ')
    }
  }
  for (const t of tokens) {
    const stem = DENIED_STEMS.find(st => t.startsWith(st))
    if (stem) return stem
    if (DENIED_WORDS.includes(t)) return t
  }
  const rm = words.indexOf('rm')
  if (rm >= 0 && words.slice(rm + 1).some(w => /^-[a-zA-Z]*[rR]/.test(w) || w === '--recursive')) return 'rm -rf'
  if (words.includes('find') && words.includes('-delete')) return 'find -delete'
  return null
}

const WORD = /^[A-Za-z0-9_/.-]+$/
const INT = /^\d+$/
const DURATION = /^\d+(ms|s|m|h)?$/

/** A relative path or package pattern: no absolute, home, drive, or parent segment, and no leading dash. */
function isPath(a: string): boolean {
  return /^[A-Za-z0-9_.+][A-Za-z0-9_./@+:-]*$/.test(a) && !a.split('/').includes('..') && !/^[A-Za-z]:/.test(a)
}

interface ArgSpec {
  bool?: string[]
  val?: Record<string, RegExp>
  words?: string[]            // literal positional words (goals, `run`)
  paths?: boolean
  need?: string[]             // at least one of these flags or words must be present
}

/** null when every argument is allowed, else the first offending argument (or what is missing). */
function badArg(args: string[], spec: ArgSpec): { arg: string } | { missing: string } | null {
  const seen = new Set<string>()
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (spec.bool?.includes(a)) { seen.add(a); continue }
    if (a.startsWith('-')) {
      const eq = a.indexOf('=')
      const name = eq < 0 ? a : a.slice(0, eq)
      const re = spec.val?.[name]
      if (!re) return { arg: a }
      const v = eq < 0 ? args[++i] : a.slice(eq + 1)
      if (v === undefined || !re.test(v)) return { arg: a }
      seen.add(name)
      continue
    }
    if (spec.words?.includes(a)) { seen.add(a); continue }
    if (spec.paths && isPath(a)) continue
    return { arg: a }
  }
  if (spec.need && !spec.need.some(n => seen.has(n))) return { missing: spec.need.join(' or ') }
  return null
}

const GO: ArgSpec = {
  bool: ['-v', '-race', '-short', '-cover'], paths: true,
  val: { '-count': INT, '-timeout': DURATION, '-run': WORD, '-tags': /^[a-z0-9_,]+$/ },
}
const PATHS: ArgSpec = { paths: true }
const PATHVAL = { test: isPath } as RegExp

/** The spec for a JS tool run through npx --no-install or pnpm exec; null when the tool is not a check. */
function toolSpec(tool: string, args: string[]): ArgSpec | null {
  switch (tool) {
    case 'tsc': return { bool: ['--noEmit', '--pretty'], val: { '-p': PATHVAL, '--project': PATHVAL }, paths: true, need: ['--noEmit'] }
    case 'eslint': return { val: { '--max-warnings': INT, '--ext': /^[A-Za-z0-9_.,-]+$/ }, paths: true }
    case 'prettier': return { bool: ['--check', '-c'], paths: true, need: ['--check', '-c'] }
    case 'biome': return args[0] === 'check' ? { words: ['check'], paths: true } : null
    case 'vitest': return args[0] === 'run' ? { words: ['run'], paths: true } : null
    case 'jest': return PATHS
    case 'playwright': return args[0] === 'test' ? { words: ['test'], paths: true } : null
    default: return null
  }
}

/** Why `words` may not run, or null when it is one of the read-only check commands with allowed arguments. */
function allowed(words: string[]): { arg?: string; missing?: string } | 'program' | null {
  const [prog, a, b] = words
  const rest = words.slice(1)
  const run = (args: string[], spec: ArgSpec | null) => {
    if (!spec) return 'program' as const
    const bad = badArg(args, spec)
    return bad ? ('arg' in bad ? { arg: bad.arg } : { missing: bad.missing }) : null
  }
  const tool = (w: string[]) => run(w.slice(1), toolSpec(w[0], w.slice(1)))
  const exact = (args: string[]) => run(args, { words: args.length ? [args[0]] : [] })
  const none = (args: string[]) => (args.length ? { arg: args[0] } : null)
  switch (prog) {
    case 'go': return ['test', 'vet', 'build'].includes(a) ? run(words.slice(2), GO) : 'program'
    case 'golangci-lint': return a === 'run' ? run(words.slice(2), { val: { '--timeout': DURATION }, paths: true }) : 'program'
    case 'npm': case 'bun':
      if (a === 'test') return none(words.slice(2))
      return a === 'run' && CHECK.test(b ?? '') ? none(words.slice(3)) : 'program'
    case 'pnpm':
      if (a === 'test') return none(words.slice(2))
      if (a === 'run' && CHECK.test(b ?? '')) return none(words.slice(3))
      return a === 'exec' && words.length > 2 ? tool(words.slice(2)) : 'program'
    // not `yarn <tool>`: yarn runs a package.json script of that name before the binary
    case 'yarn':
      if (a === 'test' || CHECK.test(a ?? '')) return none(words.slice(2))
      return a === 'run' && CHECK.test(b ?? '') ? none(words.slice(3)) : 'program'
    // npx only with --no-install: a bare npx may download and run a package (R7)
    case 'npx': return a === '--no-install' && words.length > 2 ? tool(words.slice(2)) : 'program'
    case 'tsc': case 'eslint': return tool(words)
    case 'pytest': return run(rest, PYTEST)
    case 'python': case 'python3':
      if (a !== '-m') return 'program'
      if (b === 'pytest') return run(words.slice(3), PYTEST)
      if (b === 'mypy') return run(words.slice(3), MYPY)
      if (b === 'ruff') return allowed(['ruff', ...words.slice(3)])
      return b === 'unittest' ? run(words.slice(3), PATHS) : 'program'
    case 'ruff':
      if (a === 'check') return run(words.slice(2), { bool: ['--quiet'], paths: true })
      return a === 'format' ? run(words.slice(2), { bool: ['--check', '--quiet'], paths: true, need: ['--check'] }) : 'program'
    case 'mypy': return run(rest, MYPY)
    case 'flake8': case 'rspec': case 'rubocop': return run(rest, PATHS)
    case 'black': return run(rest, { bool: ['--check'], paths: true, need: ['--check'] })
    case 'cargo':
      if (a === 'fmt') return run(words.slice(2), { bool: ['--check'], need: ['--check'] })
      return ['test', 'check', 'clippy', 'build'].includes(a)
        ? run(words.slice(2), { bool: ['--all', '--workspace', '--all-targets', '--all-features', '-q', '--locked'] }) : 'program'
    // not ./mvnw or ./gradlew: a wrapper script is the repository's own code
    case 'mvn':
      return run(rest, { bool: ['-q', '-B', '-o', '--batch-mode', '--offline'], words: ['test', 'verify', 'compile', 'validate'],
        need: ['test', 'verify', 'compile', 'validate'] })
    case 'gradle':
      return run(rest, { bool: ['--offline', '-q', '--no-daemon'], words: ['test', 'check', 'build'], need: ['test', 'check', 'build'] })
    case 'dotnet':
      return a === 'test' || a === 'build'
        ? run(words.slice(2), { bool: ['--nologo', '--no-restore'], val: { '-v': /^(q|m|minimal|quiet)$/, '--verbosity': /^(q|m|minimal|quiet)$/ } }) : 'program'
    case 'bundle': return a === 'exec' && (b === 'rspec' || b === 'rubocop') ? run(words.slice(3), PATHS) : 'program'
    case 'make': case 'just': return CHECK.test(a ?? '') ? none(words.slice(2)) : 'program'
    default: return 'program'
  }
}
const PYTEST: ArgSpec = { bool: ['-q', '-v', '-x', '--no-header'], val: { '--maxfail': INT, '-k': WORD, '-m': WORD }, paths: true }
const MYPY: ArgSpec = { bool: ['--strict'], paths: true }

/**
 * Default-deny: a check command is safe only when it has no shell metacharacter that changes
 * what runs, every `&&`, `||`, `;`, `|` part is on the read-only allowlist, and no part holds a
 * denied word (deploy, release, publish, migrat*, push, recursive rm, git clean, curl, and so on).
 */
export function checkCommandSafety(cmd: string): { safe: boolean; reason?: string } {
  const noAnd = cmd.replace(/&&/g, '')
  const meta = /[\n\r]/.test(cmd) ? 'newline' : noAnd.includes('&') ? '&' : cmd.includes('$(') ? '$(' : cmd.includes('`') ? '`'
    : cmd.includes('>') ? '>' : cmd.includes('<') ? '<' : cmd.includes('\\') ? '\\' : null
  if (meta) return { safe: false, reason: `shell metacharacter: ${meta}` }
  const glob = [...'*?[]{}~()!#%'].find(c => cmd.includes(c))
  if (glob) return { safe: false, reason: `shell metacharacter: ${glob}` }
  for (const part of cmd.split(/&&|\|\||;|\|/)) {
    const words = part.trim().split(/\s+/).filter(Boolean)
    const env: string[] = []
    while (words.length && ENV_ASSIGN.test(words[0])) env.push(words.shift()!)
    const bad = denied([...env, ...words])
    if (bad) return { safe: false, reason: `"${part.trim()}" contains "${bad}"` }
    for (const e of env) {
      const m = ENV_ASSIGN.exec(e)!
      if (!ENV_ALLOWED.has(m[1]) || !ENV_VALUE.test(m[2])) return { safe: false, reason: `environment variable not allowed: ${m[1]}` }
    }
    // true, false and null set or reset the option before them (tsc 5 takes `--flag null`)
    const stray = words.find((w, i) => /^(true|false|null)$/i.test(w) || (i > 0 && w.startsWith('@')) || /['"$]/.test(w) || /=([/~\\]|[A-Za-z]:)/.test(w))
    if (stray) return { safe: false, reason: `argument not allowed: ${stray}` }
    const r = words.length ? allowed(words) : 'program'
    if (r === 'program' || (r && 'missing' in r && r.missing)) return { safe: false, reason: `not an allowed check command: ${part.trim()}` }
    if (r && 'arg' in r) return { safe: false, reason: `argument not allowed: ${r.arg}` }
  }
  return { safe: true }
}

/**
 * The `adopt` settings of the nearest `.forge.json` at or above `cwd`. A project file
 * need not name a store, so this reads the one key and nothing else. A file that does
 * not parse gives no settings and a `warning` naming it.
 */
export async function adoptSettings(cwd: string): Promise<{ settings: unknown; warning?: string }> {
  for (let dir = resolve(cwd); ;) {
    const file = join(dir, '.forge.json')
    let raw: string | null = null
    try { raw = await readFile(file, 'utf8') } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT' && (e as NodeJS.ErrnoException).code !== 'ENOTDIR') {
        return { settings: undefined, warning: `${file} is not readable (${(e as Error).message}); using the default graph threshold` }
      }
    }
    if (raw !== null) {
      try {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { settings: parsed }
      } catch { /* reported below */ }
      return { settings: undefined, warning: `${file} is not a JSON object; using the default graph threshold` }
    }
    const parent = dirname(dir)
    if (parent === dir) return { settings: undefined }
    dir = parent
  }
}
