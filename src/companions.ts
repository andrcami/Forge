/**
 * Companion skills: what is installed against what Forge was tested with, and
 * upstream's newest release. Shared by `forge companions` and the dashboard.
 * The status itself comes from hooks/companion-check.mjs.
 */
// @ts-expect-error — a plain .mjs hook, no type declarations
import { companionStatus } from '../hooks/companion-check.mjs'
import { newestTag, type LsRemote } from './pin-check.js'

export interface CompanionRow {
  name: string; repo: string; tag: string; commit: string; state: string; installed: string | null; update: string; where?: string
  /** upstream's newest release tag, when looked up */
  latest?: string | null
  /** whether that release is the one Forge was tested with; null when upstream could not be read */
  latestTested?: boolean | null
  latestError?: string
}

/** Each companion as installed on this machine (local files only, no network). */
export function companionRows(home: string, cwd: string): CompanionRow[] {
  return companionStatus({ home, cwd }) as CompanionRow[]
}

/** Each companion's newest upstream release, and whether Forge was tested with it. Never throws. */
export function withLatest(rows: CompanionRow[], lsRemote: LsRemote): CompanionRow[] {
  return rows.map(r => {
    try {
      const newest = newestTag(lsRemote(r.repo, ['--tags']))
      if (!newest) return { ...r, latest: null, latestTested: null, latestError: 'no release tags upstream' }
      return { ...r, latest: newest.tag, latestTested: newest.sha === r.commit }
    } catch (e) {
      return { ...r, latest: null, latestTested: null, latestError: (e as Error).message.split('\n')[0] }
    }
  })
}
