/**
 * Data for the dashboard. The library is read straight from the local clone
 * with LocalStore — never through GitStore, whose every read pulls first — so
 * the page opens at once, offline or not. A background pull refreshes it.
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { backgroundGit, type RemoteGit } from '../remote-git.js'
import { withLibraryLock } from '../store/lock.js'
import { pullLibrary } from '../store/remote.js'
import type { StoreConfig } from '../store/types.js'
import { parseLesson, type Lesson, type LessonStatus } from '../lesson.js'
import { nearDuplicateTags, SIMILAR_MIN, similarPairs } from '../similarity.js'
import { withoutKeptApart } from './kept-apart.js'

export function libraryDir(store: StoreConfig): string {
  return store.backend === 'git' ? join(store.path, store.subdir ?? 'lessons') : store.path
}

export interface LibraryRead { lessons: Lesson[]; skipped: { file: string; error: string }[] }

/**
 * Reads the library as it is on disk. Never pulls. A file that does not parse
 * is skipped and reported, so one bad lesson does not blank the overview.
 */
export async function readLibrary(store: StoreConfig): Promise<LibraryRead> {
  const dir = libraryDir(store)
  let names: string[]
  try {
    names = await readdir(dir)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { lessons: [], skipped: [] }
    throw e
  }
  const lessons: Lesson[] = []
  const skipped: LibraryRead['skipped'] = []
  for (const file of names.filter(n => n.endsWith('.md')).sort()) {
    try {
      lessons.push(parseLesson(await readFile(join(dir, file), 'utf8')))
    } catch (e) {
      skipped.push({ file, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return { lessons, skipped }
}

export interface LessonStats {
  total: number
  byStatus: Record<LessonStatus, number>
  byTag: [string, number][]
  byStack: [string, number][]
  nearDuplicatePairs: number
  nearDuplicateTags: [string, string][]
  newest: { id: string; date: string }[]
}

function ranked(counts: Map<string, number>): [string, number][] {
  return [...counts].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
}

/** `kept`: pairs Optimise kept apart (see kept-apart.ts); they are not counted as near-duplicates. */
export function lessonStats(lessons: Lesson[], min: number = SIMILAR_MIN, kept: Set<string> = new Set()): LessonStats {
  const byStatus: Record<LessonStatus, number> = { observed: 0, confirmed: 0, retired: 0 }
  const tags = new Map<string, number>()
  for (const l of lessons) {
    byStatus[l.status]++
    for (const t of l.tags) tags.set(t, (tags.get(t) ?? 0) + 1)
  }
  const active = lessons.filter(l => l.status !== 'retired')
  const newest = active
    .map(l => ({ id: l.id, date: l.evidence.map(e => e.date).sort().at(-1) ?? '' }))
    .filter(n => n.date !== '')
    .sort((x, y) => y.date.localeCompare(x.date) || x.id.localeCompare(y.id))
    .slice(0, 5)
  const byTag = ranked(tags)
  return {
    total: lessons.length,
    byStatus,
    byTag,
    byStack: byTag.filter(([t]) => t.startsWith('stack:')),
    nearDuplicatePairs: withoutKeptApart(similarPairs(active, min), kept).length,
    nearDuplicateTags: nearDuplicateTags(byTag.map(([t]) => t)),
    newest,
  }
}

export interface Sync { state: 'idle' | 'pulling' | 'done' | 'failed'; at: string | null; error: string | null }

/**
 * Background sync of the clone. Local backends have nothing to pull. A failed
 * pull is recorded, never thrown: the page still shows the local clone.
 */
export function createSync(
  store: StoreConfig,
  pull: () => Promise<void> = () => withLibraryLock(store.path, () => pullLibrary(store.path, runGit)),
  runGit: RemoteGit = backgroundGit,
): { status(): Sync; start(): Promise<void> } {
  let sync: Sync = { state: 'idle', at: null, error: null }
  let inFlight: Promise<void> | null = null
  const now = () => new Date().toISOString()
  // A git store with no remote keeps local commits only, as GitStore does.
  const pulls = store.backend === 'git' && !!store.remote
  async function run(): Promise<void> {
    sync = { state: 'pulling', at: null, error: null }
    try {
      await pull()
      sync = { state: 'done', at: now(), error: null }
    } catch (e) {
      sync = { state: 'failed', at: now(), error: e instanceof Error ? e.message : String(e) }
    } finally {
      inFlight = null
    }
  }
  return {
    status: () => ({ ...sync }),
    start() {
      if (!pulls) { sync = { state: 'done', at: now(), error: null }; return Promise.resolve() }
      return (inFlight ??= run())
    },
  }
}
