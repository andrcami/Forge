/**
 * Optional plugins: ones that help in a Forge session but that Forge does not
 * need (references/optional-plugins.json). Shared by `forge optional` and the
 * dashboard. The evals do not run with them, so the version to compare against
 * is the pinned release: a row says whether the plugin is installed, whether it
 * is older than the pin, and how to install or upgrade it.
 *
 * Installing runs the steps the reference file fixes, through the claude CLI
 * with no shell, so nothing a caller sends ends up on a command line.
 */
import { execFile, type spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
// @ts-expect-error — a plain .mjs hook, no type declarations
import { compareInstalled } from '../hooks/companion-check.mjs'
import { binExists, resolveClaudeBin, systemDeps, type ClaudeBinDeps } from './claude-bin.js'
import { gitLsRemoteAsync, type LsRemoteAsync } from './pin-check.js'
import { gitEnv } from './remote-git.js'
import { ProgramTimeout, runProgram, type OnOutput } from './run-program.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

export interface OptionalPlugin {
  name: string
  repo: string
  /** `name@marketplace`, as Claude Code records it */
  plugin: string
  why: string
  note?: string
  /** each step is the argument list of one `claude` call */
  install: string[][]
  /** the release the marketplace step pins (`repo#tag`), and the commit the tag named when it was checked */
  pin?: { tag: string; commit: string; checked: string }
}

/** Where a plugin is installed when that is not the user scope: 'project' or 'local', and the project's folder. */
export interface InstallScope { scope: string; project?: string }

export interface OptionalRow {
  name: string; repo: string; plugin: string; why: string; note?: string
  /** 'behind': installed, and older than the pinned release */
  state: 'installed' | 'behind' | 'not installed'
  /** the pinned release that Install and Upgrade bring, or null without a pin */
  pinned: string | null
  /** the installed version, when Claude Code records one */
  installed: string | null
  /** an install outside the user scope, which an upgrade cannot replace */
  otherScope?: InstallScope
  /** the install or upgrade steps as one command line, for people who run it themselves */
  command: string
}

/** Runs `claude` with these arguments and resolves with its output; rejects on a non-zero exit. */
export type RunCli = (args: string[], onOutput?: OnOutput) => Promise<string>

const readJson = (file: string): any => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null } }

export function loadOptional(root: string = ROOT): OptionalPlugin[] {
  return readJson(join(root, 'references', 'optional-plugins.json'))?.plugins ?? []
}

/** `name@marketplace` → installed version (or '' when unrecorded) and commit, from Claude Code's record. Handles both layouts. */
function installedPlugins(home: string): Map<string, { version: string; commit: string }> {
  const rec = readJson(join(home, '.claude', 'plugins', 'installed_plugins.json'))
  const out = new Map<string, { version: string; commit: string }>()
  for (const [key, v] of Object.entries<any>(rec?.plugins ?? {})) {
    const entries = (Array.isArray(v) ? v : [v]).filter(e => e && typeof e === 'object')
    if (entries.length) out.set(key, { version: String(entries[0].version ?? ''), commit: String(entries[0].gitCommitSha ?? '').toLowerCase() })
  }
  return out
}

/** The first install of `name@marketplace` outside the user scope, when there is one. */
export function otherScopeOf(home: string, id: string): InstallScope | undefined {
  const v = readJson(join(home, '.claude', 'plugins', 'installed_plugins.json'))?.plugins?.[id]
  const e = (Array.isArray(v) ? v : [v]).find(e => typeof e?.scope === 'string' && e.scope !== 'user')
  return e && { scope: e.scope, ...(typeof e.projectPath === 'string' ? { project: e.projectPath } : {}) }
}

/** Nothing was run: the plugin is installed outside the user scope too. */
export class OtherScope extends Error {}

export const commandLine = (p: OptionalPlugin, before: string[][] = []) => [...before, ...p.install].map(step => ['claude', ...step].join(' ')).join(' && ')

const marketplaceOf = (p: OptionalPlugin) => p.plugin.split('@')[1] ?? p.name
// removing a marketplace uninstalls its plugins and deletes their data; uninstalled this way first, the data folder stays
const uninstallStep = (p: OptionalPlugin, other?: InstallScope) => ['plugin', 'uninstall', p.plugin, ...(other ? ['--scope', other.scope] : []), '--keep-data']
const removeStep = (p: OptionalPlugin) => ['plugin', 'marketplace', 'remove', marketplaceOf(p)]

/** Each optional plugin and whether it is installed on this machine. Local files only. */
export function optionalRows(home: string = homedir(), root: string = ROOT): OptionalRow[] {
  const installed = installedPlugins(home)
  return loadOptional(root).map(p => {
    const at = installed.get(p.plugin)
    // the commit decides when it is the pinned one: a release can carry an old number in its manifest
    const behind = !!at && !!p.pin && at.commit !== p.pin.commit.toLowerCase() && (compareInstalled(at.version, p.pin.tag) ?? 0) < 0
    const other = at && otherScopeOf(home, p.plugin)
    return {
      name: p.name, repo: p.repo, plugin: p.plugin, why: p.why, ...(p.note ? { note: p.note } : {}),
      state: !at ? 'not installed' : behind ? 'behind' : 'installed',
      installed: at?.version || null,
      pinned: p.pin?.tag ?? null,
      command: commandLine(p, behind ? [uninstallStep(p, other), removeStep(p)] : []),
      ...(other ? { otherScope: other } : {}),
    }
  })
}

/**
 * Refuses unless the pinned tag still names the commit the reference file
 * records. A tag can be moved upstream; the commit cannot. An annotated tag is
 * checked by the commit it points to (the peeled `^{}` line). Any failure to
 * ask the remote refuses too: the install does not go ahead unchecked.
 */
export async function checkPin(p: OptionalPlugin, lsRemote: LsRemoteAsync = gitLsRemoteAsync, pinFile = 'references/optional-plugins.json'): Promise<void> {
  if (!p.pin) return
  const ref = `refs/tags/${p.pin.tag}`
  const head = `refs/heads/${p.pin.tag}`
  let listing: string
  try {
    // no --tags filter: a branch with the tag's name would win the checkout, so it must show up too
    listing = await lsRemote(p.repo, [], [ref, `${ref}^{}`, head])
  } catch (e) {
    throw new Error(`could not check ${p.repo} tag ${p.pin.tag} against commit ${p.pin.commit}: ${e instanceof Error ? e.message.trim() : String(e)}`)
  }
  const shas = new Map(listing.split(/\r?\n/).map(l => l.trim().split(/\s+/)).filter(([sha, r]) => sha && r).map(([sha, r]) => [r, sha.toLowerCase()]))
  if (shas.has(head)) throw new Error(`${p.repo} has a branch named ${p.pin.tag} as well as the tag; not installing`)
  const found = shas.get(`${ref}^{}`) ?? shas.get(ref)
  if (!found) throw new Error(`${p.repo} has no tag ${p.pin.tag}; not installing`)
  if (found !== p.pin.commit.toLowerCase()) {
    throw new Error(`${p.repo} tag ${p.pin.tag} now names ${found}, not the reviewed commit ${p.pin.commit}; not installing. Check the release, then move the pin in ${pinFile}.`)
  }
}

/** The commit a marketplace's local checkout is at, or null when Claude Code has no checkout for it. */
export type CheckoutHead = (marketplace: string) => Promise<string | null>

const execFileAsync = promisify(execFile)

/** Reads the checkout from Claude Code's record (known_marketplaces.json) and asks git for its HEAD. */
export function gitCheckoutHead(home: string = homedir()): CheckoutHead {
  return async marketplace => {
    const dir = readJson(join(home, '.claude', 'plugins', 'known_marketplaces.json'))?.[marketplace]?.installLocation
    if (typeof dir !== 'string' || !dir) return null
    try {
      const { stdout } = await execFileAsync('git', ['-C', dir, 'rev-parse', 'HEAD'], {
        encoding: 'utf8', timeout: 30_000, windowsHide: true, cwd: tmpdir(),
        env: { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' },
      })
      return stdout.trim().toLowerCase() || null
    } catch { return null }
  }
}

/**
 * Checks the pin (checkPin), then runs one plugin's install steps in order,
 * and returns their output. Stops at the first failing step. Adding a
 * marketplace that is already added fails in some Claude Code versions; that
 * step's failure is ignored when the install step after it succeeds.
 *
 * For a pinned plugin, after the marketplace step (added or skipped) the
 * local checkout must be at the pinned commit before the install step runs.
 * That covers a tag moved between the check and the fetch, and a marketplace
 * that was already added from another ref.
 */
export async function installOptional(p: OptionalPlugin, run: RunCli, lsRemote: LsRemoteAsync = gitLsRemoteAsync, checkoutHead: CheckoutHead = gitCheckoutHead(), pinFile?: string): Promise<string> {
  await checkPin(p, lsRemote, pinFile)
  const out: string[] = []
  for (const [i, step] of p.install.entries()) {
    const line = `$ claude ${step.join(' ')}`
    const isMarketplaceAdd = step[0] === 'plugin' && step[1] === 'marketplace' && step[2] === 'add'
    try {
      out.push(line, (await run(step)).trim())
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (e instanceof ProgramTimeout || !(isMarketplaceAdd && i < p.install.length - 1)) throw new Error([...out, line, msg.trim()].filter(Boolean).join('\n'))
      out.push(line, `(skipped: ${msg.trim()})`)
    }
    if (isMarketplaceAdd && p.pin) {
      const marketplace = marketplaceOf(p)
      const at = await checkoutHead(marketplace)
      if (at !== p.pin.commit.toLowerCase()) {
        throw new Error([...out, `the ${marketplace} marketplace checkout is at ${at ?? 'an unknown commit'}, not the reviewed commit ${p.pin.commit} (${p.repo}#${p.pin.tag}); not installing. If it was added before without the pin, run \`claude plugin marketplace remove ${marketplace}\` and install again.`].filter(Boolean).join('\n'))
      }
    }
  }
  return out.filter(Boolean).join('\n')
}

/**
 * Moves a plugin to its pin: it is uninstalled with its data folder kept (when
 * `installed`), its marketplace is removed and added again at the pinned tag, and
 * the plugin installed from there. The pin is checked first: offline or a moved
 * tag must leave everything in place. A failed uninstall stops the run, because
 * the remove would then delete the data; so does an install in another scope,
 * which the uninstall leaves in place. Claude Code deletes the plugin's saved
 * options either way. Returns each step with its output; a failure throws with
 * the output so far, and says so when `missing` finds an installed plugin gone.
 */
export async function repinPlugin(p: OptionalPlugin, run: RunCli, lsRemote: LsRemoteAsync, checkoutHead: CheckoutHead, at: { installed: boolean; other?: InstallScope; missing: () => boolean }, pinFile?: string): Promise<string[]> {
  const { installed, other, missing } = at
  if (installed && other) {
    throw new OtherScope(`Nothing was run: ${p.name} is installed in ${other.scope} scope${other.project ? ` (${other.project})` : ''}, and an upgrade would delete its data. In that project, run \`claude ${uninstallStep(p, other).join(' ')}\`, then try again.`)
  }
  await checkPin(p, lsRemote, pinFile)
  const out: string[] = []
  const failed = (e: unknown) => new Error([
    installed && missing() ? `${p.name} is not installed any more: it was uninstalled for the upgrade, and the upgrade did not finish. Install it again when the cause below is fixed.` : '',
    ...out, (e instanceof Error ? e.message : String(e)).trim()].filter(Boolean).join('\n'))
  if (installed) {
    out.push(`$ claude ${uninstallStep(p).join(' ')}`)
    try {
      out.push((await run(uninstallStep(p))).trim())
    } catch (e) {
      throw failed(e)
    }
  }
  const line = `$ claude ${removeStep(p).join(' ')}`
  try {
    out.push(line, (await run(removeStep(p))).trim())
  } catch (e) {
    if (e instanceof ProgramTimeout) { out.push(line); throw failed(e) } // it may still run
    // not added yet, or added under another name: the add below decides
    out.push(line, `(skipped: ${(e instanceof Error ? e.message : String(e)).trim()})`)
  }
  try {
    // checks the pin again (the tag may move in between), then the checkout
    out.push(await installOptional(p, run, lsRemote, checkoutHead, pinFile))
  } catch (e) {
    throw failed(e)
  }
  return out
}

export interface OptionalOutcome { level: 'done' | 'warn'; message: string; output: string; row: OptionalRow | null }

/** Nothing was run: the plugin is not behind its pin (any more). */
export class NotBehind extends Error {}

function notBehind(name: string, row: OptionalRow | undefined): NotBehind {
  if (!row || row.state === 'not installed') return new NotBehind(`${name} is not installed. Run: forge optional install ${name}`)
  return new NotBehind(compareInstalled(row.installed, row.pinned) === null
    ? `Nothing was run: Forge cannot tell whether ${name} ${row.installed ?? '(version unknown)'} is older than the pinned ${row.pinned}.`
    : `Nothing was run: ${name} ${row.installed} is not older than the pinned ${row.pinned}.`)
}

/**
 * Upgrades an optional plugin that is behind its pin, then reads its row again
 * and says where it ended up. Call it inside the install lock: the row is read
 * here first, because a run that held the lock may have upgraded the plugin.
 */
export async function upgradeOptional(p: OptionalPlugin, run: RunCli, lsRemote: LsRemoteAsync, checkoutHead: CheckoutHead, reread: () => OptionalRow | undefined): Promise<OptionalOutcome> {
  if (!p.pin) throw new Error(`${p.name} has no pinned release to upgrade to`)
  const before = reread()
  if (before?.state !== 'behind') throw notBehind(p.name, before)
  const out = await repinPlugin(p, run, lsRemote, checkoutHead, { installed: true, other: before.otherScope, missing: () => reread()?.state === 'not installed' })
  const row = reread() ?? null
  const ok = row?.state === 'installed'
  return {
    level: ok ? 'done' : 'warn',
    message: ok ? `Now at ${p.pin.tag}. Start a new Claude Code session to load it.`
      : `The upgrade ran, but ${p.name} is at ${row?.installed ?? 'no version'}, not the pinned ${p.pin.tag}.`,
    output: out.filter(Boolean).join('\n'), row,
  }
}

/** The real `claude` runner, or null when no claude binary is found. Two minutes a step. */
export function cliRunner(deps: ClaudeBinDeps = systemDeps, spawnFn?: typeof spawn, timeoutMs = 120_000): RunCli | null {
  const bin = resolveClaudeBin(deps)
  if (!binExists(bin, deps)) return null
  return (args, onOutput) => runProgram('claude', bin, args, { cwd: tmpdir(), env: gitEnv(), spawnFn, timeoutMs, onOutput })
}
