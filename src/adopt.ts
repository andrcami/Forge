/**
 * The adopt data layer: what `/forge:adopt` leaves behind and how it resumes.
 * The progress and survey files live in `<git-common-dir>/forge/adopt/`, never
 * in the work tree, so every worktree of the repository shares them.
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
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
  for (const path of listed.split('\0').map(p => p.trim()).filter(Boolean)) {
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
const ENV_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=\S*$/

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

/** Whether `words` is one of the read-only check commands. */
function allowed(words: string[]): boolean {
  const [prog, a, b] = words
  const rest = words.slice(1)
  if (rest.some(w => w === '--fix' || w === '--write')) return false
  const tool = (w: string[]): boolean => {
    const [t, first] = w
    switch (t) {
      case 'tsc': case 'eslint': case 'vitest': case 'jest': return true
      case 'prettier': return w.includes('--check')
      case 'biome': return first === 'check'
      case 'playwright': return first === 'test'
      default: return false
    }
  }
  switch (prog) {
    case 'go': return ['test', 'vet', 'build'].includes(a)
    case 'golangci-lint': return a === 'run'
    case 'npm': return a === 'test' || (a === 'run' && CHECK.test(b ?? ''))
    case 'pnpm': return a === 'test' || (a === 'run' && CHECK.test(b ?? '')) || (a === 'exec' && tool(words.slice(2)))
    case 'yarn': return a === 'test' || CHECK.test(a ?? '') || tool(rest)
    case 'bun': return a === 'test' || (a === 'run' && CHECK.test(b ?? ''))
    case 'npx': return tool(rest)
    case 'tsc': case 'eslint': return true
    case 'pytest': case 'mypy': case 'flake8': case 'rspec': case 'rubocop': return true
    case 'python': case 'python3': return a === '-m' && ['pytest', 'mypy', 'ruff', 'unittest'].includes(b)
    case 'ruff': return a === 'check' || (a === 'format' && words.includes('--check'))
    case 'black': return words.includes('--check')
    case 'cargo': return ['test', 'check', 'clippy', 'build'].includes(a) || (a === 'fmt' && words.includes('--check'))
    case 'mvn': case './mvnw': return ['test', 'verify', 'compile'].includes(a)
    case 'gradle': case './gradlew': return ['test', 'check', 'build'].includes(a)
    case 'dotnet': return a === 'test' || a === 'build'
    case 'bundle': return a === 'exec' && (b === 'rspec' || b === 'rubocop')
    case 'make': case 'just': return CHECK.test(a ?? '')
    default: return false
  }
}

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
  for (const part of cmd.split(/&&|\|\||;|\|/)) {
    const words = part.trim().split(/\s+/).filter(Boolean)
    while (words.length && ENV_ASSIGN.test(words[0])) words.shift()
    const bad = denied(words)
    if (bad) return { safe: false, reason: `"${part.trim()}" contains "${bad}"` }
    if (!words.length || !allowed(words)) return { safe: false, reason: `not an allowed check command: ${part.trim()}` }
  }
  return { safe: true }
}
