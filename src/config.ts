import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, isAbsolute, resolve } from 'node:path'
import type { StoreConfig } from './store/types.js'

export interface ForgeConfig {
  store: StoreConfig
  /** Machine-only: where `forge dashboard` looks for projects. Roots are expanded like store.path. */
  dashboard?: { projectRoots: string[] }
  /** Read from a project's .forge.json by `forge adopt count`. */
  adopt?: { graphThreshold?: number }
}

export const DEFAULT_CONFIG: ForgeConfig = {
  store: { backend: 'local', path: join(homedir(), '.claude', 'forge', 'lessons') },
}

function expand(p: string, home: string): string {
  if (p.startsWith('~/') || p === '~') return join(home, p.slice(1))
  return isAbsolute(p) ? p : join(home, p)
}

/**
 * Adds a folder to dashboard.projectRoots in the machine config, keeping every
 * other key. With no config file it writes one with the default local store.
 * Returns false when the folder is listed already.
 */
export async function addProjectRoot(home: string, dir: string): Promise<boolean> {
  return editProjectRoots(home, (roots, key) => (roots.some((r) => key(r) === key(dir)) ? null : [...roots, dir]))
}

/** Removes a folder from dashboard.projectRoots. Returns false when it was not listed. */
export async function removeProjectRoot(home: string, dir: string): Promise<boolean> {
  return editProjectRoots(home, (roots, key) => {
    const kept = roots.filter((r) => key(r) !== key(dir))
    return kept.length === roots.length ? null : kept
  })
}

async function editProjectRoots(
  home: string,
  edit: (roots: string[], key: (p: string) => string) => string[] | null,
): Promise<boolean> {
  const file = join(home, '.claude', 'forge', 'config.json')
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(await readFile(file, 'utf8'))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    parsed = { store: { backend: 'local', path: '~/.claude/forge/lessons' } }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${file} must hold a JSON object`)
  }
  const dashboard = (parsed.dashboard ?? {}) as { projectRoots?: unknown }
  const roots = dashboard.projectRoots ?? []
  if (!Array.isArray(roots) || !roots.every((r) => typeof r === 'string' && r.length > 0)) {
    throw new Error(`dashboard.projectRoots in ${file} must be an array of strings`)
  }
  const key = (p: string) => {
    const full = resolve(expand(p, home))
    return process.platform === 'win32' ? full.toLowerCase() : full
  }
  const next = edit(roots, key)
  if (next === null) return false
  parsed.dashboard = { ...dashboard, projectRoots: next }
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(parsed, null, 2) + '\n', 'utf8')
  return true
}

export async function loadConfig(home: string = homedir()): Promise<ForgeConfig> {
  const file = join(home, '.claude', 'forge', 'config.json')
  let raw: string
  try {
    raw = await readFile(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      return { store: { ...DEFAULT_CONFIG.store, path: expand('~/.claude/forge/lessons', home) } }
    }
    throw e
  }

  const parsed = JSON.parse(raw) as ForgeConfig
  const backend = parsed.store?.backend
  if (backend !== 'local' && backend !== 'git') {
    throw new Error(`unknown store backend in ${file}: ${String(backend)}`)
  }
  const config: ForgeConfig = { store: { ...parsed.store, path: expand(parsed.store.path, home) } }
  if (parsed.dashboard !== undefined) {
    const roots = (parsed.dashboard as { projectRoots?: unknown } | null)?.projectRoots
    if (!Array.isArray(roots) || !roots.every((r) => typeof r === 'string' && r.trim() !== '')) {
      throw new Error(`dashboard.projectRoots in ${file} must be an array of strings`)
    }
    config.dashboard = { projectRoots: roots.map((r) => expand(r, home)) }
  }
  return config
}

/** The project file that overrides the machine config for one project. */
export const PROJECT_FILE = '.forge.json'

export interface ResolvedConfig extends ForgeConfig {
  /** Where the config came from: a project's .forge.json, the machine config, or the default. */
  source: { kind: 'project' | 'machine' | 'default'; file: string | null }
}

function validate(parsed: ForgeConfig, file: string): void {
  const backend = parsed.store?.backend
  if (backend !== 'local' && backend !== 'git') {
    throw new Error(`unknown store backend in ${file}: ${String(backend)}`)
  }
  if (typeof parsed.store.path !== 'string' || !parsed.store.path) throw new Error(`store.path missing in ${file}`)
}

/**
 * The project's .forge.json if one exists in `cwd` or a parent (stopping at the
 * home directory), otherwise the machine config. A project file is meant to be
 * committed and shared, so its path should start with `~/`; a relative path is
 * taken relative to the project file.
 */
export async function resolveConfig(home: string = homedir(), cwd: string = process.cwd()): Promise<ResolvedConfig> {
  let dir = cwd
  for (;;) {
    const file = join(dir, PROJECT_FILE)
    let raw: string | null = null
    try { raw = await readFile(file, 'utf8') } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
    if (raw !== null) {
      let parsed: ForgeConfig
      try { parsed = JSON.parse(raw) } catch { throw new Error(`${file} is not valid JSON`) }
      validate(parsed, file)
      const p = parsed.store.path
      const path = p.startsWith('~') ? expand(p, home) : isAbsolute(p) ? p : join(dir, p)
      return { store: { ...parsed.store, path }, ...(parsed.adopt !== undefined ? { adopt: parsed.adopt } : {}), source: { kind: 'project', file } }
    }
    const parent = dirname(dir)
    if (dir === home || parent === dir) break
    dir = parent
  }
  const machine = join(home, '.claude', 'forge', 'config.json')
  const config = await loadConfig(home)
  const exists = await readFile(machine).then(() => true, () => false)
  return { ...config, source: exists ? { kind: 'machine', file: machine } : { kind: 'default', file: null } }
}
