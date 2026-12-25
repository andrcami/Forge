/**
 * Companion skills: what is installed against what Forge was tested with, and
 * upstream's newest release. Shared by `forge companions` and the dashboard.
 * The status itself comes from hooks/companion-check.mjs.
 */
import { statSync } from 'node:fs'
import { dirname } from 'node:path'
// @ts-expect-error — a plain .mjs hook, no type declarations
import { companionStatus, compareInstalled } from '../hooks/companion-check.mjs'
import { otherScopeOf, type InstallScope } from './optional.js'
import { newestTag, type LsRemote, type LsRemoteAsync } from './pin-check.js'
import { recordedSkill } from './skill-installs.js'

/** The fixed steps that upgrade one companion: a plugin's marketplace and id, or the version of the `skills` package that installs a skill from a checkout of its tested commit. */
export type CompanionUpgrade =
  | { marketplace: string; plugin: string; update?: true }   // plugin; update: true = marketplace update, no re-pin
  | { skills: string }                                        // skill

export interface CompanionRow {
  kind: 'plugin' | 'skill'; skill?: string; upgrade?: CompanionUpgrade
  name: string; repo: string; tag: string; commit: string; state: string; installed: string | null; update: string; where?: string
  /** the installed version in words, when it is the tested release but its own manifest says another number */
  shown?: string
  /** for a skill whose files carry no version: when it was last installed or updated (ISO) */
  updatedAt?: string
  /** an install outside the user scope, which a re-pin cannot replace */
  otherScope?: InstallScope
  /** upstream's newest release tag, when looked up */
  latest?: string | null
  /** whether that release is the one Forge was tested with; null when upstream could not be read */
  latestTested?: boolean | null
  latestError?: string
}

/**
 * A skill with no version in its files: the release Forge recorded when it
 * installed them, while they are unchanged; else only when they were last updated.
 */
function unversionedSkill(home: string, r: CompanionRow): CompanionRow {
  const rec = recordedSkill(home, r.name, dirname(r.where!))
  if (rec) {
    const cmp = rec.commit === r.commit ? 0 : compareInstalled(rec.tag, r.tag)
    // another commit under the tested tag's number is not the tested release
    if (cmp !== null && (cmp !== 0 || rec.commit === r.commit)) {
      return { ...r, state: cmp < 0 ? 'behind' : cmp > 0 ? 'newer' : 'current', installed: rec.tag, updatedAt: rec.installedAt }
    }
  }
  try { return { ...r, updatedAt: statSync(r.where!).mtime.toISOString() } } catch { return r }
}

/** Each companion as installed on this machine (local files only, no network). */
export function companionRows(home: string, cwd: string): CompanionRow[] {
  return (companionStatus({ home, cwd }) as CompanionRow[]).map(row => {
    const r = row.kind === 'skill' && row.state === 'unknown' && row.where ? unversionedSkill(home, row) : row
    const otherScope = r.kind === 'plugin' && r.where ? otherScopeOf(home, r.where) : undefined
    return {
      ...r,
      ...(r.state === 'current' && compareInstalled(r.installed, r.tag) ? { shown: `${r.tag} (reports ${r.installed})` } : {}),
      ...(otherScope ? { otherScope } : {}),
    }
  })
}

/** One row with upstream's newest release filled in from `git ls-remote --tags` output. */
function rowWithTags(r: CompanionRow, tags: string): CompanionRow {
  const newest = newestTag(tags)
  if (!newest) return { ...r, latest: null, latestTested: null, latestError: 'no release tags upstream' }
  return { ...r, latest: newest.tag, latestTested: newest.sha === r.commit }
}

const rowUnread = (r: CompanionRow, e: unknown): CompanionRow =>
  ({ ...r, latest: null, latestTested: null, latestError: (e instanceof Error ? e.message : String(e)).split('\n')[0] })

/** Each companion's newest upstream release, and whether Forge was tested with it. Never throws. */
export function withLatest(rows: CompanionRow[], lsRemote: LsRemote): CompanionRow[] {
  return rows.map(r => {
    try { return rowWithTags(r, lsRemote(r.repo, ['--tags'])) } catch (e) { return rowUnread(r, e) }
  })
}

/** The same, without blocking the event loop; the repos are read in parallel. Never rejects. */
export function withLatestAsync(rows: CompanionRow[], lsRemote: LsRemoteAsync): Promise<CompanionRow[]> {
  return Promise.all(rows.map(async r => {
    try { return rowWithTags(r, await lsRemote(r.repo, ['--tags'])) } catch (e) { return rowUnread(r, e) }
  }))
}
