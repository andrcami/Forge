import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isAlive } from '../src/file-lock.js'
import { runProgram } from '../src/run-program.js'

let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'forge-run-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 5 }) })
const node = (code: string, timeoutMs = 20_000) => runProgram('demo', process.execPath, ['-e', code], { cwd: dir, timeoutMs })

describe('runProgram', () => {
  it('gives stdout, and names the program and the end of its output on an error', async () => {
    expect(await node('console.log("hi")')).toBe('hi\n')
    await expect(node('console.error("bad news"); process.exit(3)')).rejects.toThrow('demo exited with code 3: bad news')
  })

  it('rejects when the program does not exist', async () => {
    await expect(runProgram('demo', join(dir, 'nope'), [], { cwd: dir, timeoutMs: 5000 })).rejects.toThrow(/ENOENT/)
  })

  it('ends with the program, also when a helper it left running holds the output open', async () => {
    const pidFile = join(dir, 'pid')
    const from = Date.now()
    try {
      expect(await node(`const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit', windowsHide: true, detached: true }); require('fs').writeFileSync('pid', String(c.pid)); console.log('done'); c.unref(); process.exit(0)`, 15_000)).toContain('done')
      expect(Date.now() - from).toBeLessThan(12_000)
    } finally { try { process.kill(Number(readFileSync(pidFile, 'utf8'))) } catch { /* gone */ } }
  }, 25_000)

  it('hands over stdout and stderr while the program runs, and still resolves with stdout', async () => {
    const seen: string[] = []
    let first!: () => void
    const arrived = new Promise<void>(r => { first = r })
    // the program ends only after the file exists, which this test writes once it has seen the first output
    const run = runProgram('demo', process.execPath, ['-e', `console.error('warming up'); const t = setInterval(() => { if (require('fs').existsSync('go')) { clearInterval(t); console.log('done') } }, 20)`],
      { cwd: dir, timeoutMs: 15_000, onOutput: t => { seen.push(t); first() } })
    await arrived
    expect(seen.join('')).toContain('warming up')
    writeFileSync(join(dir, 'go'), '')
    expect(await run).toBe('done\n')
    expect(seen.join('')).toContain('done')
  }, 20_000)

  it('at the time limit ends the programs that its program started too', async () => {
    const pidFile = join(dir, 'pid')
    // the grandchild is the one a plain kill leaves running; on Windows node would end it with its parent, unless detached
    const run = node(`const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true, detached: process.platform === 'win32' }); require('fs').writeFileSync('pid', String(c.pid)); setInterval(() => {}, 1000)`, 5000)
    await expect(run).rejects.toThrow(/^demo timed out after 5s$/)
    expect(existsSync(pidFile)).toBe(true)
    const pid = Number(readFileSync(pidFile, 'utf8'))
    await expect.poll(() => isAlive(pid), { timeout: 5000 }).toBe(false)
  }, 20_000)
})
