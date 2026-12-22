import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { readState, type ForgeState } from './state.js'
import { readProjectLessons } from './project-lessons.js'

/** Joined under home. Content: { projects: string[] } of absolute project paths. */
export const REGISTRY = ['.claude', 'forge', 'projects.json']

export interface ProjectInfo {
  id: string
  name: string
  path: string
  /**
   * ok: state file read. no-state: the folder exists but has no
   * docs/forge/state.json, so Forge's phases never ran or the file was lost.
   * no-forge: a git repo found by the scan with no state file and no project
   * lessons. missing: the folder is gone. unreadable: the state file is not valid.
   */
  status: 'ok' | 'no-state' | 'no-forge' | 'missing' | 'unreadable'
  error?: string
  state: ForgeState | null
  diagrams: { name: string; file: string }[]
  /** Every graphify-out folder found in the project, the top-level one first. Paths use '/'. */
  graphs: ProjectGraph[]
  source: ('registry' | 'scan')[]
  /**
   * ISO time of the latest activity seen: the newer of the git HEAD log
   * (commit, checkout, merge, reset) and docs/forge/state.json. Null when
   * neither exists. Read from file times, so no git process runs.
   */
  lastActivity: string | null
  /**
   * The git repository this folder is a checkout of, or null when it is not
   * one. Checkouts of one repository (the main folder and its worktrees)
   * share `id`, so the dashboard can show them as one project.
   */
  repo: ProjectRepo | null
}

export interface ProjectRepo {
  /** Same for every checkout of one repository: a hash of its shared git folder. */
  id: string
  /** True for the main checkout, false for a linked worktree. */
  main: boolean
  /** The checked-out branch, or null when HEAD is detached. */
  branch: string | null
  /** The short commit when HEAD is detached, else null. */
  detached: string | null
}

export interface ProjectGraph {
  /** The graphify-out folder, relative to the project. */
  dir: string
  html: string | null
  report: string | null
}

/** How deep graphsOf looks for graphify-out, and how many folders it reads at most. */
const GRAPH_DEPTH = 6
const GRAPH_DIR_LIMIT = 4000
/** Folders that hold dependencies, build output or git data, never a graph worth showing. */
const SKIP = new Set(['node_modules', '.git', '.next', '.nuxt', 'dist', 'build', 'out', 'target', 'vendor',
  'coverage', '.venv', 'venv', '__pycache__', '.turbo', '.cache'])

/** How many folder levels below a project root the scan looks. */
export const SCAN_DEPTH = 3

/** Identity of a path: resolved, and case-folded on Windows. */
const keyOf = (p: string) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))

const exists = (p: string) => stat(p).then(() => true, () => false)
const isDir = (p: string) => stat(p).then(s => s.isDirectory(), () => false)

async function readRegistry(home: string): Promise<string[]> {
  try {
    const parsed = JSON.parse(await readFile(join(home, ...REGISTRY), 'utf8'))
    return Array.isArray(parsed?.projects) ? parsed.projects.filter((p: unknown) => typeof p === 'string') : []
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw new Error(`cannot read ${join(home, ...REGISTRY)}: ${(e as Error).message}`)
  }
}

async function writeRegistry(home: string, projects: string[]): Promise<void> {
  const file = join(home, ...REGISTRY)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify({ projects }, null, 2) + '\n', 'utf8')
}

export async function registerProject(home: string, dir: string): Promise<boolean> {
  const projects = await readRegistry(home)
  const key = keyOf(dir)
  if (projects.some(p => keyOf(p) === key)) return false
  await writeRegistry(home, [...projects, resolve(dir)])
  return true
}

export async function unregisterProject(home: string, dir: string): Promise<boolean> {
  const projects = await readRegistry(home)
  const key = keyOf(dir)
  const kept = projects.filter(p => keyOf(p) !== key)
  if (kept.length === projects.length) return false
  await writeRegistry(home, kept)
  return true
}

async function diagramsOf(path: string): Promise<ProjectInfo['diagrams']> {
  const dir = join(path, 'docs', 'forge')
  let names: string[]
  try { names = await readdir(dir) } catch { return [] }
  const set = new Set(names)
  return names
    .filter(n => n.endsWith('.html') && set.has(`${n.slice(0, -5)}.archify.json`))
    .sort()
    .map(n => ({ name: n.slice(0, -5), file: `docs/forge/${n}` }))
}

/**
 * Finds every graphify-out folder in the project, hidden folders included
 * (graphify can write to .claude/graphify-out), up to GRAPH_DEPTH levels and
 * GRAPH_DIR_LIMIT folders read. Links are not followed.
 */
async function graphsOf(path: string): Promise<ProjectGraph[]> {
  const found: string[] = []
  let budget = GRAPH_DIR_LIMIT
  const walk = async (rel: string[], depth: number): Promise<void> => {
    if (budget-- <= 0) return
    let entries: Dirent[]
    try { entries = await readdir(join(path, ...rel), { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (!e.isDirectory() || SKIP.has(e.name)) continue
      if (e.name === 'graphify-out') found.push([...rel, e.name].join('/'))
      else if (depth < GRAPH_DEPTH) await walk([...rel, e.name], depth + 1)
    }
  }
  await walk([], 1)
  const graphs: ProjectGraph[] = []
  for (const dir of found) {
    const html = `${dir}/graph.html`, report = `${dir}/GRAPH_REPORT.md`
    const g = {
      dir,
      html: (await exists(join(path, ...html.split('/')))) ? html : null,
      report: (await exists(join(path, ...report.split('/')))) ? report : null,
    }
    if (g.html || g.report) graphs.push(g)
  }
  const top = (g: ProjectGraph) => (g.dir === 'graphify-out' ? 0 : 1)
  return graphs.sort((a, b) => top(a) - top(b) || a.dir.localeCompare(b.dir))
}

/** A folder that holds project lessons in .claude/skills, with or without Forge's state file. */
async function hasProjectLessons(dir: string): Promise<boolean> {
  if (!(await isDir(join(dir, '.claude', 'skills')))) return false
  try { return (await readProjectLessons(dir)).length > 0 } catch { return false }
}

const mtime = (p: string) => stat(p).then(s => s.mtimeMs, () => null)

/**
 * A UNC or device path (`\\server\share`, `//server/share`, `\\?\…`, `\\.\…`).
 * Touching one on Windows can open an SMB connection and send the user's
 * NTLM hash to that server, so a path taken from a repo's files must never be one.
 */
export function isNetworkPath(p: string): boolean {
  return /^[\\/]{2}/.test(p)
}

/**
 * The git folder of a repo: `.git` itself, or the folder a worktree's `.git`
 * file names. That file comes from the repo, so it is not trusted: a network
 * path is refused before any file system call, and the folder must point back
 * to this project through its own `gitdir` file, as git writes for a worktree.
 */
async function gitDirOf(path: string): Promise<string | null> {
  const dotGit = join(path, '.git')
  if (await isDir(dotGit)) return dotGit
  try {
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(await readFile(dotGit, 'utf8'))
    if (!m || isNetworkPath(m[1])) return null
    const gitDir = resolve(path, m[1])
    if (isNetworkPath(gitDir)) return null
    const back = (await readFile(join(gitDir, 'gitdir'), 'utf8')).trim()
    return keyOf(resolve(gitDir, back)) === keyOf(dotGit) ? gitDir : null
  } catch { return null }
}

/**
 * Which repository a folder checks out, and what is checked out there. A
 * worktree's git folder names the shared one in its `commondir` file; like the
 * `.git` file, that comes from the repo, so a network path is refused.
 */
async function repoOf(path: string): Promise<ProjectRepo | null> {
  const gitDir = await gitDirOf(path)
  if (!gitDir) return null
  const main = keyOf(gitDir) === keyOf(join(path, '.git'))
  let common = gitDir
  if (!main) {
    try {
      const named = (await readFile(join(gitDir, 'commondir'), 'utf8')).trim()
      const dir = resolve(gitDir, named)
      if (named && !isNetworkPath(named) && !isNetworkPath(dir)) common = dir
    } catch { /* no commondir: the worktree stands alone */ }
  }
  let head = ''
  try { head = (await readFile(join(gitDir, 'HEAD'), 'utf8')).trim() } catch { /* unreadable HEAD */ }
  const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head)
  return {
    id: createHash('sha256').update(keyOf(common)).digest('hex').slice(0, 12),
    main,
    branch: ref ? ref[1] : null,
    detached: !ref && /^[0-9a-f]{7,}$/i.test(head) ? head.slice(0, 7) : null,
  }
}

async function lastActivityOf(path: string): Promise<string | null> {
  const gitDir = await gitDirOf(path)
  const times = await Promise.all([
    gitDir ? mtime(join(gitDir, 'logs', 'HEAD')) : null,
    mtime(join(path, 'docs', 'forge', 'state.json')),
  ])
  const ms = Math.max(...times.filter((t): t is number => t !== null))
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

async function inspect(path: string, source: ProjectInfo['source']): Promise<ProjectInfo> {
  const key = keyOf(path)
  const info: ProjectInfo = {
    id: createHash('sha256').update(key).digest('hex').slice(0, 12),
    name: basename(path), path, status: 'ok', state: null,
    diagrams: [], graphs: [], source, lastActivity: null, repo: null,
  }
  if (!(await isDir(path))) return { ...info, status: 'missing', error: 'folder not found' }
  try {
    info.state = await readState(path)
  } catch (e) {
    info.status = 'unreadable'
    info.error = (e as Error).message
  }
  if (info.status === 'ok' && info.state === null) {
    if (source.includes('registry') || await hasProjectLessons(path)) {
      info.status = 'no-state'
      info.error = 'docs/forge/state.json not found'
    } else {
      info.status = 'no-forge'
    }
  }
  info.diagrams = await diagramsOf(path)
  info.graphs = await graphsOf(path)
  info.lastActivity = await lastActivityOf(path)
  info.repo = await repoOf(path)
  return info
}

/**
 * Walks a root to SCAN_DEPTH levels. A folder with a state file, project
 * lessons or .git (a folder, or a file in a worktree) is a project, and the
 * walk does not go inside it. Hidden folders and node_modules are skipped,
 * and so are links, so a link loop cannot trap the walk.
 */
async function scan(dir: string, depth: number, add: (path: string) => void): Promise<void> {
  let entries: Dirent[]
  try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue
    const child = join(dir, e.name)
    if (await exists(join(child, 'docs', 'forge', 'state.json')) ||
        await exists(join(child, '.git')) ||
        await hasProjectLessons(child)) {
      add(child)
      continue
    }
    if (depth < SCAN_DEPTH) await scan(child, depth + 1, add)
  }
}

export async function listProjects(home: string, roots: string[]): Promise<ProjectInfo[]> {
  const found = new Map<string, { path: string; source: Set<'registry' | 'scan'> }>()
  const add = (path: string, source: 'registry' | 'scan') => {
    const key = keyOf(path)
    const hit = found.get(key)
    if (hit) hit.source.add(source)
    else found.set(key, { path: resolve(path), source: new Set([source]) })
  }
  for (const p of await readRegistry(home)) add(p, 'registry')
  for (const root of roots) await scan(root, 1, dir => add(dir, 'scan'))
  const infos = await Promise.all([...found.values()].map(({ path, source }) =>
    inspect(path, (['registry', 'scan'] as const).filter(s => source.has(s)))))
  const plain = (p: ProjectInfo) => (p.status === 'no-forge' ? 1 : 0)
  return infos.sort((a, b) => plain(a) - plain(b) || a.name.localeCompare(b.name) || a.path.localeCompare(b.path))
}
