/**
 * Upgrading one companion to the release Forge was tested with: the fixed
 * steps in references/companions.json, shared by the CLI and the dashboard's
 * Upgrade button.
 *
 * A plugin is re-pinned (repinPlugin): it is uninstalled with its data folder
 * kept, its marketplace is removed and added again at the tested tag, the pin and
 * the checkout are checked (installOptional), then the plugin is installed. A
 * plugin marked `update` (one from a shared marketplace) is updated through its
 * marketplace instead. A skill is installed from a
 * local checkout of its tested commit (after the tag check), by the pinned
 * version of the `skills` package, so what gets installed is the commit that
 * was tested and not whatever the tag names by then.
 * Nothing a caller sends ends up on a command line: every argument comes from
 * the reference file, or is a constant here (MARKETPLACE_REPOS).
 */
import type { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { binExists, systemDeps, type ClaudeBinDeps } from './claude-bin.js'
import { withNoCwdExe } from './child-env.js'
import type { CompanionRow } from './companions.js'
import { checkPin, repinPlugin, type CheckoutHead, type OptionalPlugin, type RunCli } from './optional.js'
import type { LsRemoteAsync } from './pin-check.js'
import { gitEnv } from './remote-git.js'
import { ProgramTimeout, runProgram, type OnOutput } from './run-program.js'
import { recordSkillInstall } from './skill-installs.js'

/** Where a shared marketplace comes from, for a machine that has not added it yet. */
const MARKETPLACE_REPOS: Record<string, string> = { 'claude-plugins-official': 'anthropics/claude-plugins-official' }

/** Runs `npx` with these arguments and resolves with its output; rejects on a non-zero exit. */
export type RunNpx = (args: string[], onOutput?: OnOutput) => Promise<string>

/** The folder npx runs from: the user's own, never a shared one like /tmp, and a project root of its own. */
export const NPX_DIR = join(homedir(), '.claude', 'forge', 'npx')

/** Creates the npx folder (user-only) with a minimal package.json, so npm looks no further up for a project. */
function ensureNpxDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const pkg = join(dir, 'package.json')
  if (!existsSync(pkg)) writeFileSync(pkg, JSON.stringify({ name: 'forge-npx', private: true }) + '\n', { mode: 0o600 })
}

/**
 * The real `npx` runner, or null when npx is not found. Two minutes a run.
 * On Windows npx is npx.cmd, which needs a shell; when npm's npx-cli.js sits
 * beside node, node runs it directly instead and no shell is used. Either way
 * the arguments are the fixed ones from the reference file, never caller data.
 * Runs from `dir` (default NPX_DIR), created on the first run.
 */
export function npxRunner(deps: ClaudeBinDeps = systemDeps, spawnFn?: typeof spawn, timeoutMs = 120_000, dir: string = NPX_DIR, execPath: string = process.execPath): RunNpx | null {
  const win = deps.platform === 'win32'
  const cli = join(dirname(execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js')
  const viaNode = win && deps.exists(cli)
  if (!viaNode && !binExists(win ? 'npx.cmd' : 'npx', deps)) return null
  const cmd = viaNode ? execPath : 'npx'
  const prefix = viaNode ? [cli] : []
  const shell = win && !viaNode
  return async (args, onOutput) => {
    ensureNpxDir(dir)
    return runProgram('npx', cmd, [...prefix, ...args], { shell, cwd: dir, env: withNoCwdExe(), spawnFn, timeoutMs, onOutput })
  }
}

/** Runs `git` with these arguments and resolves with its output; rejects on a non-zero exit. */
export type RunGit = (args: string[], onOutput?: OnOutput) => Promise<string>

/** The real git runner: no shell, run from `cwd` (the user-only npx folder, never a shared one), five minutes a call: a checkout fetches the whole tree at that commit. */
export function gitRunner(cwd: string = NPX_DIR, timeoutMs = 300_000): RunGit {
  return (args, onOutput) => runProgram('git', 'git', args, { cwd, env: gitEnv(), timeoutMs, onOutput })
}

export interface UpgradeRunners {
  runCli: RunCli | null; runNpx: RunNpx | null; lsRemote: LsRemoteAsync; checkoutHead: CheckoutHead
  /** git for a skill's checkout; default gitRunner(npxDir) */
  runGit?: RunGit
  /** the folder runNpx runs from (npxRunner's `dir`), where a skill's checkout is made; default NPX_DIR */
  npxDir?: string
}
export interface UpgradeOutcome { level: 'done' | 'warn'; message: string; output: string; row: CompanionRow | null }

const norm = (p: string) => { const n = resolve(p); return process.platform === 'win32' ? n.toLowerCase() : n }

/** Whether a button is offered for this row; `home` locates ~/.claude/skills. */
export function upgradeOffered(r: CompanionRow, home: string, available: { claude: boolean; npx: boolean }): boolean {
  const u = r.upgrade
  if (!u || r.state === 'current' || r.state === 'newer') return false
  const missing = r.state === 'missing'
  if ('skills' in u) {
    if (!available.npx) return false
    // only a copy in the user's own skills folder: the steps install there, not into a project
    return missing || (!!r.where && norm(r.where).startsWith(norm(join(home, '.claude', 'skills')) + sep))
  }
  if (!available.claude) return false
  return missing || r.where === u.plugin
}

/** Why a row that has upgrade steps and its program is not offered them. */
export function notOfferedReason(r: CompanionRow): string {
  if (r.state === 'current') return `${r.name} is already at the tested ${r.tag}`
  if (r.state === 'newer') return `${r.name} ${r.installed ?? '(version unknown)'} is newer than the tested ${r.tag}`
  return `${r.name} is installed from another source${r.where ? ` (${r.where})` : ''}`
}

export function upgradeLabel(r: CompanionRow): 'Install' | 'Upgrade' {
  return r.state === 'missing' ? 'Install' : 'Upgrade'
}

/** Runs the steps in order, recording each; a failing step throws with the output so far. */
async function runSteps(prog: string, run: (args: string[]) => Promise<string>, steps: string[][], out: string[]): Promise<void> {
  for (const step of steps) {
    const line = `$ ${prog} ${step.join(' ')}`
    try {
      out.push(line, (await run(step)).trim())
    } catch (e) {
      const text = [...out, line, (e instanceof Error ? e.message : String(e)).trim()].filter(Boolean).join('\n')
      throw e instanceof ProgramTimeout ? new ProgramTimeout(text) : new Error(text)
    }
  }
}

/**
 * Checks out the tested commit into `<dir>/checkout/<skill>` and installs the
 * skill from there with `skills@<version>`. npx runs with cwd = dir, so the
 * checkout is passed as a relative path. `installed` gets the checkout after
 * the install, while it still exists. The checkout is removed afterwards,
 * whether or not the install worked.
 */
async function installSkill(r: CompanionRow, skill: string, version: string, runNpx: RunNpx, runGit: RunGit | undefined, dir: string, out: string[], installed: (checkout: string) => void): Promise<void> {
  ensureNpxDir(dir)
  const checkouts = join(dir, 'checkout')
  const checkout = join(checkouts, skill)
  rmSync(checkout, { recursive: true, force: true, maxRetries: 3 })
  mkdirSync(checkouts, { recursive: true, mode: 0o700 })
  const git = runGit ?? gitRunner(dir)
  try {
    await runSteps('git', git, [
      ['clone', '--no-checkout', '--filter=blob:none', `https://github.com/${r.repo}.git`, checkout],
      ['-C', checkout, 'checkout', '--detach', r.commit],
      ['-C', checkout, 'rev-parse', 'HEAD'],
    ], out)
    const head = out[out.length - 1].toLowerCase()
    if (head !== r.commit.toLowerCase()) {
      throw new Error([...out, `the ${r.name} checkout is at ${head || 'an unknown commit'}, not the tested commit ${r.commit}; not installing.`].filter(Boolean).join('\n'))
    }
    await runSteps('npx', runNpx, [[`skills@${version}`, 'add', `./checkout/${skill}`, '--skill', skill, '-g', '-a', 'claude-code', '-y']], out)
    installed(checkout)
  } finally {
    // a leftover checkout is cleared before the next run anyway; do not hide the step's own error behind this one
    try { rmSync(checkout, { recursive: true, force: true, maxRetries: 3 }) } catch { /* ignored */ }
  }
}

/**
 * Runs the companion's fixed steps, then reads its row again and says where it
 * ended up. With `home`, a skill's install is recorded there (skill-installs.ts).
 */
export async function upgradeCompanion(r: CompanionRow, runners: UpgradeRunners, reread: () => CompanionRow | undefined, home?: string): Promise<UpgradeOutcome> {
  const u = r.upgrade
  if (!u) throw new Error(`${r.name} has no upgrade steps`)
  const out: string[] = []
  // the tested tag must still name the tested commit (checkPin), checked before anything is changed
  const pinned = (plugin: string, install: string[][]): OptionalPlugin =>
    ({ name: r.name, repo: r.repo, plugin, why: '', install, pin: { tag: r.tag, commit: r.commit, checked: '' } })
  if ('skills' in u) {
    const runNpx = runners.runNpx
    if (!runNpx) throw new Error('npx not found')
    const skill = r.skill ?? r.name
    await checkPin(pinned(skill, []), runners.lsRemote, 'references/companions.json')
    await installSkill(r, skill, u.skills, runNpx, runners.runGit, runners.npxDir ?? NPX_DIR, out, checkout => {
      const where = reread()?.where
      if (home && where) recordSkillInstall(home, r.name, r, dirname(where), checkout)
    })
  } else {
    const runCli = runners.runCli
    if (!runCli) throw new Error('claude CLI not found')
    if (u.update) {
      const missing = r.state === 'missing'
      const from = MARKETPLACE_REPOS[u.marketplace]
      const refresh = ['plugin', 'marketplace', 'update', u.marketplace]
      try {
        await runSteps('claude', runCli, [refresh], out)
      } catch (e) {
        // a machine without the marketplace cannot update it: add it. One that has it and is offline fails here again.
        // Not after a time limit: the update may still run.
        if (!missing || !from || e instanceof ProgramTimeout) throw e
        out.push(`(failed: ${(e instanceof Error ? e.message : String(e)).split('\n').slice(1).join('\n').trim()})`)
        await runSteps('claude', runCli, [['plugin', 'marketplace', 'add', from]], out)
      }
      await runSteps('claude', runCli, [['plugin', missing ? 'install' : 'update', u.plugin]], out)
    } else {
      const repin = pinned(u.plugin, [['plugin', 'marketplace', 'add', `${r.repo}#${r.tag}`], ['plugin', 'install', u.plugin]])
      out.push(...await repinPlugin(repin, runCli, runners.lsRemote, runners.checkoutHead,
        { installed: r.state !== 'missing', other: r.otherScope, missing: () => reread()?.state === 'missing' }, 'references/companions.json'))
    }
  }
  const after = reread()
  return { ...upgradeResult(r, after), output: out.filter(Boolean).join('\n'), row: after ?? null }
}

/** Nothing was run: the companion has no upgrade to offer (any more). */
export class NotOffered extends Error {}

/**
 * Reads the row and upgrades it when an upgrade is offered. Call it inside the
 * install lock: a run that held the lock may have upgraded the companion.
 * A missing program is left to upgradeCompanion, which names it.
 */
export async function upgradeIfOffered(home: string, runners: UpgradeRunners, read: () => CompanionRow | undefined): Promise<UpgradeOutcome> {
  const r = read()
  if (!r) throw new NotOffered('Nothing was run: unknown companion.')
  if (!upgradeOffered(r, home, { claude: true, npx: true })) throw new NotOffered(`Nothing was run: ${notOfferedReason(r)}.\nTo update it yourself: ${r.update}`)
  return upgradeCompanion(r, runners, read, home)
}

/** What the row read after the steps says, in words. */
export function upgradeResult(r: CompanionRow, after: CompanionRow | undefined): { level: 'done' | 'warn'; message: string } {
  const installed = after?.installed ?? null
  switch (after?.state) {
    case 'current': return { level: 'done', message: `Now at ${r.tag}. Start a new Claude Code session to load it.` }
    case 'newer': return { level: 'warn', message: `Now at ${installed ?? 'an unknown version'}, newer than the tested ${r.tag}.` }
    case 'unknown': return { level: 'warn', message: `Installed ${r.repo}@${r.tag}. The installed version cannot be read, so the dashboard cannot confirm it.` }
    default: return { level: 'warn', message: `The upgrade ran, but ${r.name} is at ${installed ?? 'no version'}, not the tested ${r.tag}.` }
  }
}
