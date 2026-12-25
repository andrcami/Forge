/**
 * Runs another program with a time limit, and ends its whole process tree when
 * the limit passes. A plain `child.kill()` stops only the first process: npx
 * starts npm and the installer, claude starts git, and on Windows git itself
 * can be a wrapper. What is left would go on changing files after Forge has
 * reported a failure.
 */
import type { ChildProcess, spawn } from 'node:child_process'
import { spawn as realSpawn } from 'node:child_process'
import { join } from 'node:path'
import { systemRoot } from './dashboard/system-root.js'
import { noteGit } from './store/lock.js'

/** After the kill, how long to wait for the processes to go. */
export const STOP_MS = 5_000
/** After a program exits, how long to wait for the rest of its output. A helper it left running can hold the pipe open. */
export const OUTPUT_MS = 500

/** The time limit passed. The program was stopped, or (the message says so) may still run: do not start the next step. */
export class ProgramTimeout extends Error {}

/** Sends `name` to the child and what it started. `group`: it was started in a process group of its own (never on Windows). */
export function stopTree(child: ChildProcess, group: boolean, name: NodeJS.Signals): void {
  if (!child.pid) return
  try {
    if (process.platform === 'win32') {
      realSpawn(join(systemRoot(), 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' })
        .on('error', () => { child.kill() })
    } else if (group) process.kill(-child.pid, name)
    else child.kill(name)
  } catch { /* already gone */ }
}

/** Stops the programs that run in a group of their own; one entry for each. */
const groups = new Set<() => void>()
let endGroups: (() => void) | null = null

/**
 * Ctrl+C, kill and a closed terminal reach Forge, but not a program in another process group: pass
 * them on. Node ends by itself on these signals only while nobody listens, so
 * when no one else does, the signal is sent again after this listener is gone.
 */
export function track(stop: () => void): () => void {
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

/** Gets a program's output (stdout and stderr) piece by piece, while it runs. */
export type OnOutput = (text: string) => void

export interface RunOptions { cwd: string; env?: NodeJS.ProcessEnv; shell?: boolean; timeoutMs: number; spawnFn?: typeof spawn; onOutput?: OnOutput }

/**
 * Runs `cmd` and gives its stdout. Rejects on a non-zero exit with the end of
 * its output, and after `timeoutMs`, when the tree has gone or 5 s after the
 * kill. `label` names the program in those errors. stdin is closed, so nothing
 * can ask a question.
 */
export function runProgram(label: string, cmd: string, args: string[], o: RunOptions): Promise<string> {
  return new Promise((resolve, reject) => {
    const group = process.platform !== 'win32'
    const child = (o.spawnFn ?? realSpawn)(cmd, args, {
      cwd: o.cwd, env: o.env, shell: o.shell ?? false, detached: group, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    })
    noteGit(child.pid ?? null)
    const untrack = group ? track(() => stopTree(child, group, 'SIGTERM')) : () => {}
    let stdout = '', stderr = '', settled = false, timedOut = false, exited = false
    let last: NodeJS.Timeout | undefined, output: NodeJS.Timeout | undefined
    const finish = (f: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(limit)
      clearTimeout(last)
      clearTimeout(output)
      untrack()
      if (exited) noteGit(null)
      f()
    }
    const stopped = () => finish(() => {
      if (group) stopTree(child, group, 'SIGKILL') // a helper that ignored SIGTERM
      child.stdout?.destroy()
      child.stderr?.destroy()
      reject(new ProgramTimeout(`${label} timed out after ${Math.round(o.timeoutMs / 1000)}s${exited ? '' : ' and could not be stopped, so it may still run'}`))
    })
    const limit = setTimeout(() => {
      timedOut = true
      stopTree(child, group, 'SIGTERM')
      last = setTimeout(stopped, STOP_MS)
    }, o.timeoutMs)
    child.stdout?.setEncoding('utf8').on('data', (d: string) => { stdout += d; o.onOutput?.(d) })
    child.stderr?.setEncoding('utf8').on('data', (d: string) => { stderr += d; o.onOutput?.(d) })
    child.on('error', err => finish(() => reject(err)))
    const ended = (code: number | null) => finish(() => {
      child.stdout?.destroy()
      child.stderr?.destroy()
      if (code === 0) resolve(stdout)
      else reject(new Error(`${label} exited with code ${code}: ${(stderr || stdout).trim().slice(-500)}`))
    })
    child.on('exit', code => {
      exited = true
      if (timedOut) return stopped()
      clearTimeout(limit) // done in time, even when a helper still holds the pipe
      output = setTimeout(() => ended(code), OUTPUT_MS)
    })
    child.on('close', code => { exited = true; ended(code) })
  })
}
