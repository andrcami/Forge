/**
 * Upgrading one companion to the release Forge was tested with: the fixed
 * steps in references/companions.json, shared by the CLI and the dashboard's
 * Upgrade button.
 *
 * A plugin is re-pinned: its marketplace is removed and added again at the
 * tested tag, the pin and the checkout are checked (installOptional), then the
 * plugin is installed. A plugin marked `update` (one from a shared marketplace)
 * is updated through its marketplace instead. A skill runs its npx arguments.
 * Nothing a caller sends ends up on a command line: every argument comes from
 * the reference file.
 */
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { binExists, systemDeps, type ClaudeBinDeps } from './claude-bin.js'
import { withNoCwdExe } from './child-env.js'
import type { CompanionRow } from './companions.js'
import { installOptional, type CheckoutHead, type RunCli } from './optional.js'
import type { LsRemoteAsync } from './pin-check.js'

/** Runs `npx` with these arguments and resolves with its output; rejects on a non-zero exit. */
export type RunNpx = (args: string[]) => Promise<string>

/**
 * The real `npx` runner, or null when npx is not on PATH. Two minutes a run.
 * npx is npx.cmd on Windows, which needs a shell; the arguments are the fixed
 * ones from the reference file, never caller data.
 */
export function npxRunner(deps: ClaudeBinDeps = systemDeps, spawnFn: typeof spawn = spawn, timeoutMs = 120_000): RunNpx | null {
  const win = deps.platform === 'win32'
  if (!binExists(win ? 'npx.cmd' : 'npx', deps)) return null
  return args => new Promise<string>((resolvePromise, reject) => {
    const child = spawnFn('npx', args, { shell: win, cwd: tmpdir(), env: withNoCwdExe(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let stdout = '', stderr = '', settled = false
    const finish = (f: () => void) => { if (!settled) { settled = true; clearTimeout(timer); f() } }
    const timer = setTimeout(() => { child.kill(); finish(() => reject(new Error(`npx timed out after ${Math.round(timeoutMs / 1000)}s`))) }, timeoutMs)
    child.stdout?.setEncoding('utf8').on('data', (d: string) => { stdout += d })
    child.stderr?.setEncoding('utf8').on('data', (d: string) => { stderr += d })
    child.on('error', err => finish(() => reject(err)))
    child.on('close', code => finish(() => code === 0
      ? resolvePromise(stdout)
      : reject(new Error(`exited with code ${code}: ${(stderr || stdout).trim().slice(-500)}`))))
  })
}

export interface UpgradeRunners { runCli: RunCli | null; runNpx: RunNpx | null; lsRemote: LsRemoteAsync; checkoutHead: CheckoutHead }
export interface UpgradeOutcome { level: 'done' | 'warn'; message: string; output: string; row: CompanionRow | null }

const norm = (p: string) => { const n = resolve(p); return process.platform === 'win32' ? n.toLowerCase() : n }

/** Whether a button is offered for this row; `home` locates ~/.claude/skills. */
export function upgradeOffered(r: CompanionRow, home: string, available: { claude: boolean; npx: boolean }): boolean {
  const u = r.upgrade
  if (!u || r.state === 'current' || r.state === 'newer') return false
  const missing = r.state === 'missing'
  if ('npx' in u) {
    if (!available.npx) return false
    // only a copy in the user's own skills folder: the steps install there, not into a project
    return missing || (!!r.where && norm(r.where).startsWith(norm(join(home, '.claude', 'skills')) + sep))
  }
  if (!available.claude) return false
  return missing || r.where === u.plugin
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
      throw new Error([...out, line, (e instanceof Error ? e.message : String(e)).trim()].filter(Boolean).join('\n'))
    }
  }
}

/** Runs the companion's fixed steps, then reads its row again and says where it ended up. */
export async function upgradeCompanion(r: CompanionRow, runners: UpgradeRunners, reread: () => CompanionRow | undefined): Promise<UpgradeOutcome> {
  const u = r.upgrade
  if (!u) throw new Error(`${r.name} has no upgrade steps`)
  const out: string[] = []
  if ('npx' in u) {
    if (!runners.runNpx) throw new Error('npx not found')
    await runSteps('npx', runners.runNpx, [u.npx], out)
  } else {
    const runCli = runners.runCli
    if (!runCli) throw new Error('claude CLI not found')
    if (u.update) {
      await runSteps('claude', runCli, [['plugin', 'marketplace', 'update', u.marketplace], ['plugin', 'update', u.plugin]], out)
    } else {
      const remove = ['plugin', 'marketplace', 'remove', u.marketplace]
      const line = `$ claude ${remove.join(' ')}`
      try {
        out.push(line, (await runCli(remove)).trim())
      } catch (e) {
        // not added yet, or added under another name: the add below decides
        out.push(line, `(skipped: ${(e instanceof Error ? e.message : String(e)).trim()})`)
      }
      try {
        out.push(await installOptional({
          name: r.name, repo: r.repo, plugin: u.plugin, why: '',
          install: [['plugin', 'marketplace', 'add', `${r.repo}#${r.tag}`], ['plugin', 'install', u.plugin]],
          pin: { tag: r.tag, commit: r.commit, checked: '' },
        }, runCli, runners.lsRemote, runners.checkoutHead))
      } catch (e) {
        throw new Error([...out, (e instanceof Error ? e.message : String(e)).trim()].filter(Boolean).join('\n'))
      }
    }
  }
  const after = reread()
  return { ...upgradeResult(r, after), output: out.filter(Boolean).join('\n'), row: after ?? null }
}

/** What the row read after the steps says, in words. */
export function upgradeResult(r: CompanionRow, after: CompanionRow | undefined): { level: 'done' | 'warn'; message: string } {
  const installed = after?.installed ?? null
  switch (after?.state) {
    case 'current': return { level: 'done', message: `Now at ${r.tag}. Start a new Claude Code session to load it.` }
    case 'newer': return { level: 'warn', message: `Now at ${installed}, newer than the tested ${r.tag}.` }
    case 'unknown': return { level: 'warn', message: `Installed ${r.repo}@${r.tag}. The installed version cannot be read, so the dashboard cannot confirm it.` }
    default: return { level: 'warn', message: `The upgrade ran, but ${r.name} is at ${installed ?? 'no version'}, not the tested ${r.tag}.` }
  }
}
