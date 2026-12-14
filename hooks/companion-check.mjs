#!/usr/bin/env node
// Forge companion check (SessionStart). Compares the skills and plugins Forge
// works with, as installed on this machine, against the releases Forge's evals
// last passed with (references/companions.json). When one is older, asks Claude
// to mention it once, with the update command. No network: the tested versions
// ship with Forge. Silent when nothing is behind, when a companion is not
// installed or its version cannot be read, when turned off, and on any error.
// Never installs or updates anything.
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null } }
const readText = file => { try { return readFileSync(file, 'utf8') } catch { return null } }
const noticeFile = home => join(home, '.claude', 'forge', 'companions-notified.json')

export function loadCompanions(root = ROOT) {
  return readJson(join(root, 'references', 'companions.json'))?.companions ?? []
}

/** Numeric parts of a version (`v3.3.5`, `"3.3"`), or null when it is not one. */
function parts(v) {
  const m = /^v?(\d+(?:\.\d+)*)$/.exec(String(v ?? '').trim())
  return m ? m[1].split('.').map(Number) : null
}

/**
 * -1 when installed is older than tested, 0 when the same, 1 when newer, null
 * when either is not a version. Compared to the precision installed gives: a
 * skill that says "3.3" matches a tested v3.3.5.
 */
export function compareInstalled(installed, tested) {
  const a = parts(installed), b = parts(tested)
  if (!a || !b) return null
  for (let i = 0; i < a.length; i++) {
    const y = b[i] ?? 0
    if (a[i] !== y) return a[i] > y ? 1 : -1
  }
  return 0
}

/** Claude Code's record of installed plugins, as `name@marketplace` → entries. Handles both record layouts. */
function installedPlugins(home) {
  const rec = readJson(join(home, '.claude', 'plugins', 'installed_plugins.json'))
  const out = []
  for (const [key, v] of Object.entries(rec?.plugins ?? {})) {
    for (const e of Array.isArray(v) ? v : [v]) if (e && typeof e === 'object') out.push({ key, ...e })
  }
  return out
}

/** A SKILL.md frontmatter's `version`, or `metadata.version`. */
function skillVersion(body) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(body ?? '')?.[1]
  if (!fm) return null
  const top = /^version:\s*["']?([^"'\s]+)["']?\s*$/m.exec(fm)
  const nested = /^metadata:\s*\n(?:[ \t]+.*\n)*?[ \t]+version:\s*["']?([^"'\s]+)["']?/m.exec(fm + '\n')
  return top?.[1] ?? nested?.[1] ?? null
}

/** What is installed of one companion: where, and its version or commit when they can be read. */
export function findInstalled(c, { home = homedir(), cwd = process.cwd() } = {}) {
  if (c.kind === 'plugin') {
    const e = installedPlugins(home).find(p => p.key.split('@')[0] === c.name)
    if (!e) return null
    const version = parts(e.version) ? e.version
      : readJson(join(e.installPath ?? '', '.claude-plugin', 'plugin.json'))?.version ?? null
    return { where: e.key, version, commit: e.gitCommitSha ?? null }
  }
  const dirs = [join(cwd, '.claude', 'skills'), join(home, '.claude', 'skills'), join(cwd, '.agents', 'skills'), join(home, '.agents', 'skills')]
  for (const d of dirs) {
    const file = join(d, c.skill ?? c.name, 'SKILL.md')
    if (existsSync(file)) return { where: file, version: skillVersion(readText(file)), commit: null }
  }
  return null
}

/** Each companion's state: missing, unknown (installed, version unreadable), behind, current, or newer. */
export function companionStatus(opts = {}) {
  return loadCompanions(opts.root).map(c => {
    const inst = findInstalled(c, opts)
    if (!inst) return { ...c, state: 'missing', installed: null }
    if (inst.commit && inst.commit === c.commit) return { ...c, state: 'current', installed: inst.version ?? inst.commit.slice(0, 12), where: inst.where }
    const cmp = compareInstalled(inst.version, c.tag)
    const state = cmp === null ? 'unknown' : cmp < 0 ? 'behind' : cmp > 0 ? 'newer' : 'current'
    return { ...c, state, installed: inst.version, where: inst.where }
  })
}

export function message(behind) {
  const list = behind.map(c => `${c.name} ${c.installed} (tested: ${c.tag}; update: ${c.update})`).join('; ')
  return `Some skills Forge works with are older than the versions Forge was tested with: ${list}. ` +
    'Mention this to the user once, briefly, when it won\'t interrupt their task, with the update commands, ' +
    'and that a new session picks the update up. Do not run the updates yourself.'
}

/** Decide for one SessionStart: the hook's stdout, and the notices to record so each is given once. */
export function check({ home = homedir(), cwd = process.cwd(), root = ROOT, env = process.env } = {}) {
  if (env.FORGE_NO_UPDATE_CHECK) return { out: '', notified: null }
  if (readJson(join(home, '.claude', 'forge', 'config.json'))?.updateCheck === false) return { out: '', notified: null }
  const given = readJson(noticeFile(home)) ?? {}
  const behind = companionStatus({ home, cwd, root }).filter(c => c.state === 'behind' && given[c.name] !== `${c.installed}->${c.tag}`)
  if (!behind.length) return { out: '', notified: null }
  const notified = { ...given }
  for (const c of behind) notified[c.name] = `${c.installed}->${c.tag}`
  return { out: message(behind), notified }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const home = process.env.HOME || homedir()
    const { out, notified } = check({ home })
    if (notified) {
      mkdirSync(dirname(noticeFile(home)), { recursive: true })
      writeFileSync(noticeFile(home), JSON.stringify(notified, null, 2) + '\n')
    }
    if (out) process.stdout.write(out)
  } catch {}
  process.exit(0)
}
