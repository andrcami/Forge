import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { withNoCwdExe } from './child-env.js'
import { systemRoot } from './dashboard/system-root.js'
import { noteGit } from './store/lock.js'

export const REMOTE_GIT_MS = 120_000
/** For the first contact with a remote (setup): a clone, or a browser sign-in with a second factor. */
export const FIRST_CONTACT_MS = 300_000
/** After the kill, how long to wait for the processes to go. */
const STOP_MS = 5_000
/** After git exits, how long to wait for the rest of its output. A helper it left running can hold the pipe open. */
const OUTPUT_MS = 500

/**
 * The environment simple-git gives git: without GIT_* and the editor, pager and
 * askpass programs. Under a git hook, an inherited GIT_DIR would else send the
 * library's pull or push to the project's repo.
 */
function gitEnv(): NodeJS.ProcessEnv {
  const env = withNoCwdExe()
  for (const name of Object.keys(env)) if (/^(git_.*|editor|visual|pager|prefix|ssh_askpass)$/i.test(name)) delete env[name]
  return env
}

/** `stopped` is false when git did not go after the kill, so it may still be writing. */
export class GitTimeout extends Error {
  constructor(message: string, readonly stopped = true) { super(message) }
}

/** Runs git in `cwd` and gives its stdout. Rejects with git's own message, or a GitTimeout. */
export type RemoteGit = (cwd: string | undefined, args: string[], timeoutMs?: number) => Promise<string>

/**
 * A git command that talks to a remote (pull, push, fetch, clone, ls-remote),
 * with a time limit. A sign-in prompt that no one sees, or a server that
 * accepts and never answers, would else keep it waiting for good.
 *
 * simple-git's own `timeout` is not used here: it stops only the process it
 * started. On Windows `git` can be a wrapper, so the real `git pull` lives on
 * and can merge later, under another git command. This ends the whole tree and
 * waits for it to go. Keep local commands (add, commit) out: a kill in the
 * middle of one can leave an index.lock. A pull also merges, after the network
 * part; a limit that ends just then can leave one too, and git then names it.
 *
 * Linux and macOS: the kill reaches git's helpers through a process group. A
 * group has no terminal, so remoteGit does not make one while a person at a
 * terminal may have to type a passphrase; there only git itself is stopped.
 * The dashboard asks nobody, so it uses backgroundGit, which always makes one.
 */
export const remoteGit: RemoteGit = (cwd, args, timeoutMs) => runRemote(cwd, args, timeoutMs, !process.stdin.isTTY)
export const backgroundGit: RemoteGit = (cwd, args, timeoutMs) => runRemote(cwd, args, timeoutMs, true)

/** Stops the git commands that run in a group of their own; one entry for each. */
const groups = new Set<() => void>()
let endGroups: (() => void) | null = null

/**
 * Ctrl+C, kill and a closed terminal reach Forge, but not a git in another process group: pass
 * them on. Node ends by itself on these signals only while nobody listens, so
 * when no one else does, the signal is sent again after this listener is gone.
 */
function track(stop: () => void): () => void {
  groups.add(stop)
  if (!endGroups) {
    const names = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
    const others = new Map(names.map(n => [n, process.listenerCount(n) > 0]))
    const stopAll = () => { for (const s of groups) s() }
    const onSignal = (name: NodeJS.Signals) => {
      stopAll()
      endGroups?.()
      if (!others.get(name as 'SIGINT') && process.listenerCount(name) === 0) process.kill(process.pid, name)
    }
    for (const n of names) process.on(n, onSignal)
    process.on('exit', stopAll)
    endGroups = () => {
      for (const n of names) process.off(n, onSignal)
      process.off('exit', stopAll)
      endGroups = null
    }
  }
  return () => {
    groups.delete(stop)
    if (groups.size === 0) endGroups?.()
  }
}

function runRemote(cwd: string | undefined, args: string[], timeoutMs = args[0] === 'clone' ? FIRST_CONTACT_MS : REMOTE_GIT_MS, ownGroup: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const windows = process.platform === 'win32'
    const group = !windows && ownGroup
    const child = spawn('git', args, { cwd, windowsHide: true, detached: group, stdio: ['ignore', 'pipe', 'pipe'], env: gitEnv() })
    noteGit(child.pid ?? null)
    let stdout = '', stderr = '', timedOut = false, exited = false
    let last: NodeJS.Timeout | undefined, output: NodeJS.Timeout | undefined
    child.stdout.setEncoding('utf8').on('data', d => { stdout += d })
    child.stderr.setEncoding('utf8').on('data', d => { stderr += d })

    const signal = (name: NodeJS.Signals) => {
      if (!child.pid) return
      try {
        if (windows) {
          spawn(join(systemRoot(), 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' })
            .on('error', () => { child.kill() })
        } else if (group) process.kill(-child.pid, name)
        else child.kill(name)
      } catch { /* already gone */ }
    }
    const limit = setTimeout(() => {
      timedOut = true
      signal('SIGTERM')
      last = setTimeout(() => { if (!windows) signal('SIGKILL'); finish(null) }, STOP_MS)
    }, timeoutMs)

    const untrack = group ? track(() => signal('SIGTERM')) : () => {}

    let settled = false
    const finish = (code: number | null) => {
      if (settled) return
      settled = true
      if (timedOut && group) signal('SIGKILL') // a helper that ignored SIGTERM
      clearTimeout(output)
      untrack()
      if (exited) noteGit(null)
      clearTimeout(limit)
      clearTimeout(last)
      child.stdout.destroy()
      child.stderr.destroy()
      if (timedOut) {
        reject(new GitTimeout(
          `git ${args[0]} did not finish in ${Math.round(timeoutMs / 1000)} s and ${exited ? 'was stopped' : 'could not be stopped, so it may still run'}. ` +
          'Check the network, and that git can sign in to the remote without asking.', exited))
      } else if (code === 0) resolve(stdout)
      else {
        // git names a conflict on stdout, and stderr then holds only the fetch
        const conflicts = stdout.split('\n').filter(l => l.startsWith('CONFLICT')).join('\n')
        reject(new Error(conflicts || stderr.trim() || stdout.trim() || `git ${args[0]} failed (exit ${code})`))
      }
    }
    child.on('error', e => {
      if (settled) return
      settled = true
      untrack()
      clearTimeout(limit)
      clearTimeout(last)
      reject(new Error(cwd !== undefined && !existsSync(cwd) ? `the folder ${cwd} does not exist` : `could not run git: ${e.message}`))
    })
    child.on('close', finish)
    child.on('exit', code => {
      exited = true
      if (!timedOut) clearTimeout(limit) // done in time, even when a helper still holds the pipe
      output = setTimeout(() => finish(code), OUTPUT_MS)
    })
  })
}
