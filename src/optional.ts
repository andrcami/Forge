/**
 * Optional plugins: ones that help in a Forge session but that Forge does not
 * need (references/optional-plugins.json). Shared by `forge optional` and the
 * dashboard. There is no tested version to compare against: a row says only
 * whether the plugin is installed, and how to install it.
 *
 * Installing runs the steps the reference file fixes, through the claude CLI
 * with no shell, so nothing a caller sends ends up on a command line.
 */
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { binExists, resolveClaudeBin, systemDeps, type ClaudeBinDeps } from './claude-bin.js'
import { gitLsRemoteAsync, type LsRemoteAsync } from './pin-check.js'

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

export interface OptionalRow {
  name: string; repo: string; plugin: string; why: string; note?: string
  state: 'installed' | 'not installed'
  /** the installed version, when Claude Code records one */
  installed: string | null
  /** the install steps as one command line, for people who run it themselves */
  command: string
}

/** Runs `claude` with these arguments and resolves with its output; rejects on a non-zero exit. */
export type RunCli = (args: string[]) => Promise<string>

const readJson = (file: string): any => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null } }

export function loadOptional(root: string = ROOT): OptionalPlugin[] {
  return readJson(join(root, 'references', 'optional-plugins.json'))?.plugins ?? []
}

/** `name@marketplace` → installed version (or '' when unrecorded), from Claude Code's record. Handles both layouts. */
function installedPlugins(home: string): Map<string, string> {
  const rec = readJson(join(home, '.claude', 'plugins', 'installed_plugins.json'))
  const out = new Map<string, string>()
  for (const [key, v] of Object.entries<any>(rec?.plugins ?? {})) {
    const entries = (Array.isArray(v) ? v : [v]).filter(e => e && typeof e === 'object')
    if (entries.length) out.set(key, String(entries[0].version ?? ''))
  }
  return out
}

export const commandLine = (p: OptionalPlugin) => p.install.map(step => ['claude', ...step].join(' ')).join(' && ')

/** Each optional plugin and whether it is installed on this machine. Local files only. */
export function optionalRows(home: string = homedir(), root: string = ROOT): OptionalRow[] {
  const installed = installedPlugins(home)
  return loadOptional(root).map(p => {
    const version = installed.get(p.plugin)
    return {
      name: p.name, repo: p.repo, plugin: p.plugin, why: p.why, ...(p.note ? { note: p.note } : {}),
      state: version === undefined ? 'not installed' : 'installed',
      installed: version || null,
      command: commandLine(p),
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
export async function installOptional(p: OptionalPlugin, run: RunCli, lsRemote: LsRemoteAsync = gitLsRemoteAsync, checkoutHead: CheckoutHead = gitCheckoutHead()): Promise<string> {
  await checkPin(p, lsRemote)
  const out: string[] = []
  for (const [i, step] of p.install.entries()) {
    const line = `$ claude ${step.join(' ')}`
    const isMarketplaceAdd = step[0] === 'plugin' && step[1] === 'marketplace' && step[2] === 'add'
    try {
      out.push(line, (await run(step)).trim())
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (!(isMarketplaceAdd && i < p.install.length - 1)) throw new Error([...out, line, msg.trim()].filter(Boolean).join('\n'))
      out.push(line, `(skipped: ${msg.trim()})`)
    }
    if (isMarketplaceAdd && p.pin) {
      const marketplace = p.plugin.split('@')[1] ?? p.name
      const at = await checkoutHead(marketplace)
      if (at !== p.pin.commit.toLowerCase()) {
        throw new Error([...out, `the ${marketplace} marketplace checkout is at ${at ?? 'an unknown commit'}, not the reviewed commit ${p.pin.commit} (${p.repo}#${p.pin.tag}); not installing. If it was added before without the pin, run \`claude plugin marketplace remove ${marketplace}\` and install again.`].filter(Boolean).join('\n'))
      }
    }
  }
  return out.filter(Boolean).join('\n')
}

/** The real `claude` runner, or null when no claude binary is found. Two minutes a step. */
export function cliRunner(deps: ClaudeBinDeps = systemDeps, spawnFn: typeof spawn = spawn, timeoutMs = 120_000): RunCli | null {
  const bin = resolveClaudeBin(deps)
  if (!binExists(bin, deps)) return null
  return args => new Promise<string>((resolve, reject) => {
    const child = spawnFn(bin, args, { cwd: tmpdir(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let stdout = '', stderr = '', settled = false
    const finish = (f: () => void) => { if (!settled) { settled = true; clearTimeout(timer); f() } }
    const timer = setTimeout(() => { child.kill(); finish(() => reject(new Error(`claude timed out after ${Math.round(timeoutMs / 1000)}s`))) }, timeoutMs)
    child.stdout?.setEncoding('utf8').on('data', (d: string) => { stdout += d })
    child.stderr?.setEncoding('utf8').on('data', (d: string) => { stderr += d })
    child.on('error', err => finish(() => reject(err)))
    child.on('close', code => finish(() => code === 0
      ? resolve(stdout)
      : reject(new Error(`exited with code ${code}: ${(stderr || stdout).trim().slice(-500)}`))))
  })
}
