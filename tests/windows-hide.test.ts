import { beforeEach, describe, expect, it, vi } from 'vitest'

const execFileSync = vi.hoisted(() => vi.fn((..._args: unknown[]) => ''))
const execFile = vi.hoisted(() => vi.fn((...args: unknown[]) => {
  (args.at(-1) as (e: null, r: { stdout: string; stderr: string }) => void)(null, { stdout: 'ok', stderr: '' })
}))
vi.mock('node:child_process', async original => ({
  ...await original<typeof import('node:child_process')>(),
  execFileSync,
  execFile,
}))

import { systemDeps } from '../src/claude-bin.js'
import { ghRunner } from '../src/setup.js'

// The dashboard runs with no console, so on Windows a console program it starts
// opens a visible terminal window unless windowsHide is set.
describe('lookups open no console window', () => {
  beforeEach(() => { execFileSync.mockClear() })

  it.each(['npmRoot', 'where'] as const)('%s sets windowsHide', lookup => {
    systemDeps[lookup]()
    expect(execFileSync).toHaveBeenCalledTimes(1)
    expect(execFileSync.mock.calls[0]!.at(-1)).toMatchObject({ windowsHide: true })
  })

  it('ghRunner sets windowsHide', async () => {
    expect(await ghRunner(['--version'])).toBe('ok')
    expect(execFile).toHaveBeenCalledTimes(1)
    expect(execFile.mock.calls[0]!.at(-2)).toMatchObject({ windowsHide: true })
  })
})
