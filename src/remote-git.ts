import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { withNoCwdExe } from './child-env.js'
import { systemRoot } from './dashboard/system-root.js'

/** Long enough to sign in when git opens a window for it. */
export const REMOTE_GIT_MS = 120_000
export const CLONE_MS = 300_000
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

export class GitTimeout extends Error {}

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
 * middle of one can leave an index.lock.
 */
export const remoteGit: RemoteGit = (cwd, args, timeoutMs = args[0] === 'clone' ? CLONE_MS : REMOTE_GIT_MS) =>
  new Promise((resolve, reject) => {
    const windows = process.platform === 'win32'
    // A group of its own lets the kill reach git's helpers. It also takes git's terminal away,
    // so not when a person at a terminal may have to type a passphrase.
    const group = !windows && !process.stdin.isTTY
    const child = spawn('git', args, { cwd, windowsHide: true, detached: group, stdio: ['ignore', 'pipe', 'pipe'], env: gitEnv() })
    let stdout = '', stderr = '', timedOut = false
    let last: NodeJS.Timeout | undefined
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

    let settled = false
    const finish = (code: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(limit)
      clearTimeout(last)
      child.stdout.destroy()
      child.stderr.destroy()
      if (timedOut) {
        reject(new GitTimeout(`git ${args[0]} did not finish in ${Math.round(timeoutMs / 1000)} s and was stopped. Check the network, and that git can sign in to the remote without asking.`))
      } else if (code === 0) resolve(stdout)
      else reject(new Error(stderr.trim() || stdout.trim() || `git ${args[0]} failed (exit ${code})`))
    }
    child.on('error', e => {
      if (settled) return
      settled = true
      clearTimeout(limit)
      clearTimeout(last)
      reject(new Error(`could not run git: ${e.message}`))
    })
    child.on('close', finish)
    child.on('exit', code => { setTimeout(() => finish(code), OUTPUT_MS) })
  })
