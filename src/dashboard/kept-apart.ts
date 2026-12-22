/**
 * Lesson pairs that Optimise looked at and kept apart (verdict `distinct` or
 * `special-case`). Without this record the same pair counts as a near-duplicate
 * on every page load, so the Optimise badge and the "Tidy the library" step
 * never clear. Kept in `~/.claude/forge/kept-apart.json`, machine-local like
 * the rest of the dashboard's state. A key holds both lessons' bodies (hashed),
 * so editing either lesson makes the pair count, and get asked about, again.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Lesson } from '../lesson.js'
import type { SimilarPair } from '../similarity.js'
import type { Proposal } from './optimise.js'

export const keptApartPath = (home: string) => join(home, '.claude', 'forge', 'kept-apart.json')

const side = (l: Lesson) => `${l.id}#${createHash('sha256').update(l.body).digest('hex').slice(0, 16)}`

/** One key per unordered pair of lesson versions. */
export function pairKey(a: Lesson, b: Lesson): string {
  return [side(a), side(b)].sort().join('|')
}

/** The kept-apart keys; none when the file is missing or unreadable. */
export async function loadKeptApart(home: string): Promise<Set<string>> {
  try {
    const pairs = JSON.parse(await readFile(keptApartPath(home), 'utf8')).pairs
    return new Set(Array.isArray(pairs) ? pairs.filter((p: unknown) => typeof p === 'string') : [])
  } catch {
    return new Set()
  }
}

/** Adds every pair inside each `distinct` or `special-case` proposal. */
export async function recordKeptApart(home: string, proposals: Proposal[]): Promise<void> {
  const fresh: string[] = []
  for (const p of proposals) {
    if (p.verdict !== 'distinct' && p.verdict !== 'special-case') continue
    for (let i = 0; i < p.sources.length; i++) {
      for (let j = i + 1; j < p.sources.length; j++) fresh.push(pairKey(p.sources[i], p.sources[j]))
    }
  }
  if (!fresh.length) return
  const kept = await loadKeptApart(home)
  for (const k of fresh) kept.add(k)
  const file = keptApartPath(home)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify({ pairs: [...kept].sort() }, null, 2) + '\n')
}

export function withoutKeptApart(pairs: SimilarPair[], kept: Set<string>): SimilarPair[] {
  return kept.size ? pairs.filter(p => !kept.has(pairKey(p.a, p.b))) : pairs
}
