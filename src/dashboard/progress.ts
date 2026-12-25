/**
 * The install or upgrade that runs now, or the last one, for the dashboard's
 * live output panel (GET /api/install-progress). One run at a time: the install
 * lock sees to that. Kept in memory only.
 */
import { randomUUID } from 'node:crypto'
import { stripVTControlCharacters } from 'node:util'
import type { OnOutput } from '../run-program.js'

/** The live output keeps this many characters, the newest ones. */
export const MAX_OUTPUT = 64 * 1024

export interface RunResult { level?: 'done' | 'warn'; message?: string; error?: string }
export interface RunView extends RunResult {
  id: string; kind: 'companion' | 'optional'; name: string; action: 'Install' | 'Upgrade'
  elapsedMs: number; output: string; finished: boolean
}

/** Program output as text for a page: no terminal control codes, and of a line redrawn with \r only its last state. */
export function cleanOutput(text: string): string {
  // per line and without a regex over the whole line: one long line must not hold up the server
  return stripVTControlCharacters(text).split('\n').map(line => {
    let end = line.length
    while (end > 0 && line[end - 1] === '\r') end--
    const shown = line.slice(0, end)
    return shown.slice(shown.lastIndexOf('\r') + 1)
  }).join('\n')
}

export class LiveRun {
  readonly id = randomUUID()
  private readonly startedAt = Date.now()
  private endedAt: number | null = null
  private raw = ''
  private result: RunResult = {}

  constructor(readonly kind: RunView['kind'], readonly name: string, readonly action: RunView['action']) {}

  readonly write: OnOutput = text => {
    this.raw += text
    if (this.raw.length <= MAX_OUTPUT) return
    this.raw = this.raw.slice(-MAX_OUTPUT)
    // the cut can fall inside a control code: start at the next whole line, when there is one
    const next = this.raw.indexOf('\n') + 1
    if (next < this.raw.length) this.raw = this.raw.slice(next)
  }

  /** Adds `text` on a line of its own. */
  line(text: string): void {
    this.write(`${this.raw && !this.raw.endsWith('\n') ? '\n' : ''}${text}\n`)
  }

  /** `run` with its command line and its output shown here as they come. */
  watch(prog: string, run: (args: string[], onOutput?: OnOutput) => Promise<string>): (args: string[]) => Promise<string> {
    return async args => {
      this.line(`$ ${prog} ${args.join(' ')}`)
      return run(args, this.write)
    }
  }

  end(result: RunResult): void {
    this.result = result
    this.endedAt = Date.now()
  }

  view(): RunView {
    return {
      id: this.id, kind: this.kind, name: this.name, action: this.action,
      elapsedMs: (this.endedAt ?? Date.now()) - this.startedAt,
      output: cleanOutput(this.raw).trimEnd(), finished: this.endedAt !== null, ...this.result,
    }
  }
}
