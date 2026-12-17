import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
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
   * missing: the folder is gone. unreadable: the state file is not valid.
   */
  status: 'ok' | 'no-state' | 'missing' | 'unreadable'
  error?: string
  state: ForgeState | null
  diagrams: { name: string; file: string }[]
  graph: { html: string | null; report: string | null }
  source: ('registry' | 'scan')[]
}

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

async function graphOf(path: string): Promise<ProjectInfo['graph']> {
  const html = 'graphify-out/graph.html'
  const report = 'graphify-out/GRAPH_REPORT.md'
  return {
    html: (await exists(join(path, html))) ? html : null,
    report: (await exists(join(path, report))) ? report : null,
  }
}

/** A folder that holds project lessons in .claude/skills, with or without Forge's state file. */
async function hasProjectLessons(dir: string): Promise<boolean> {
  if (!(await isDir(join(dir, '.claude', 'skills')))) return false
  try { return (await readProjectLessons(dir)).length > 0 } catch { return false }
}

async function inspect(path: string, source: ProjectInfo['source']): Promise<ProjectInfo> {
  const key = keyOf(path)
  const info: ProjectInfo = {
    id: createHash('sha256').update(key).digest('hex').slice(0, 12),
    name: basename(path), path, status: 'ok', state: null,
    diagrams: [], graph: { html: null, report: null }, source,
  }
  if (!(await isDir(path))) return { ...info, status: 'missing', error: 'folder not found' }
  try {
    info.state = await readState(path)
  } catch (e) {
    info.status = 'unreadable'
    info.error = (e as Error).message
  }
  if (info.status === 'ok' && info.state === null) {
    info.status = 'no-state'
    info.error = 'docs/forge/state.json not found'
  }
  info.diagrams = await diagramsOf(path)
  info.graph = await graphOf(path)
  return info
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
  for (const root of roots) {
    let children: string[]
    try { children = await readdir(root) } catch { continue }
    for (const c of children) {
      const dir = join(root, c)
      if (await exists(join(dir, 'docs', 'forge', 'state.json')) || await hasProjectLessons(dir)) add(dir, 'scan')
    }
  }
  const infos = await Promise.all([...found.values()].map(({ path, source }) =>
    inspect(path, (['registry', 'scan'] as const).filter(s => source.has(s)))))
  return infos.sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path))
}
