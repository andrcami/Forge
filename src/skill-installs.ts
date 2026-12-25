/**
 * What Forge installed for a companion skill, for a skill whose files carry no
 * version number: the release, and a fingerprint of the installed files. While
 * the files still have that fingerprint, the installed release is known.
 * Kept in ~/.claude/forge/skill-installs.json; local files only, no network.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export interface SkillInstall { tag: string; commit: string; fingerprint: string; installedAt: string }

const recordFile = (home: string) => join(home, '.claude', 'forge', 'skill-installs.json')

function readRecords(home: string): Record<string, SkillInstall> {
  try {
    const v = JSON.parse(readFileSync(recordFile(home), 'utf8'))
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {}
  } catch { return {} }
}

/** Relative path → sha256 of each file under `dir`. Throws on anything but files and folders: a link's target can change unseen. */
function fileHashes(dir: string, prefix = '', out = new Map<string, string>()): Map<string, string> {
  for (const e of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name
    if (e.isDirectory()) fileHashes(dir, rel, out)
    else if (e.isFile()) out.set(rel, createHash('sha256').update(readFileSync(join(dir, rel))).digest('hex'))
    else throw new Error(`${rel} is not a plain file`)
  }
  return out
}

const fingerprint = (files: Map<string, string>) =>
  createHash('sha256').update(JSON.stringify([...files].sort(([a], [b]) => (a < b ? -1 : 1)))).digest('hex')

/** The folders under `dir` that hold a SKILL.md, without following links or entering .git. */
function skillFolders(dir: string): string[] {
  const below = readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && e.name !== '.git').flatMap(e => skillFolders(join(dir, e.name)))
  return existsSync(join(dir, 'SKILL.md')) ? [dir, ...below] : below
}

/** Whether each installed file is in `source` with the same content. The installer may leave files out, so `source` can hold more. */
function comesFrom(installed: Map<string, string>, source: string): boolean {
  return [...installed].every(([rel, hash]) => {
    try { return createHash('sha256').update(readFileSync(join(source, rel))).digest('hex') === hash } catch { return false }
  })
}

/**
 * Records that `installed` (a skill's folder) holds the release in `checkout`,
 * after comparing the files: an installer that reports success but left an old
 * copy in place must not count. Returns whether it was recorded; never throws.
 */
export function recordSkillInstall(home: string, name: string, release: { tag: string; commit: string }, installed: string, checkout: string, now = new Date()): boolean {
  try {
    const files = fileHashes(installed)
    if (!files.has('SKILL.md') || !skillFolders(checkout).some(dir => comesFrom(files, dir))) return false
    const records = { ...readRecords(home), [name]: { tag: release.tag, commit: release.commit, fingerprint: fingerprint(files), installedAt: now.toISOString() } }
    mkdirSync(dirname(recordFile(home)), { recursive: true })
    writeFileSync(recordFile(home), JSON.stringify(records, null, 2) + '\n')
    return true
  } catch { return false }
}

/** The recorded release of the skill in `installed`, or null without a record or when a file changed since. */
export function recordedSkill(home: string, name: string, installed: string): SkillInstall | null {
  const records = readRecords(home)
  const r = Object.hasOwn(records, name) ? records[name] : null
  if (!r || typeof r.tag !== 'string' || typeof r.commit !== 'string') return null
  try { return fingerprint(fileHashes(installed)) === r.fingerprint ? r : null } catch { return null }
}
