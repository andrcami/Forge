/**
 * Data for the dashboard. The library is read straight from the local clone
 * with LocalStore — never through GitStore, whose every read pulls first — so
 * the page opens at once, offline or not. A background pull refreshes it.
 */
import { join } from 'node:path'
import { simpleGit } from 'simple-git'
import { LocalStore } from '../store/local.js'
import type { StoreConfig } from '../store/types.js'
import type { Lesson, LessonStatus } from '../lesson.js'
import { nearDuplicateTags, SIMILAR_MIN, similarPairs } from '../similarity.js'

export function libraryDir(store: StoreConfig): string {
  return store.backend === 'git' ? join(store.path, store.subdir ?? 'lessons') : store.path
}

/** Reads the library as it is on disk. Never pulls. */
export async function readLibrary(store: StoreConfig): Promise<Lesson[]> {
  return new LocalStore(libraryDir(store)).list()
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

export function lessonStats(lessons: Lesson[], min: number = SIMILAR_MIN): LessonStats {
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
    nearDuplicatePairs: similarPairs(active, min).length,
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
  pull: () => Promise<void> = () => simpleGit(store.path).pull().then(() => undefined),
): { status(): Sync; start(): Promise<void> } {
  let sync: Sync = { state: 'idle', at: null, error: null }
  const now = () => new Date().toISOString()
  return {
    status: () => ({ ...sync }),
    async start() {
      if (store.backend !== 'git') { sync = { state: 'done', at: now(), error: null }; return }
      sync = { state: 'pulling', at: null, error: null }
      try {
        await pull()
        sync = { state: 'done', at: now(), error: null }
      } catch (e) {
        sync = { state: 'failed', at: now(), error: e instanceof Error ? e.message : String(e) }
      }
    },
  }
}
