import { beforeEach, describe, expect, it, vi } from 'vitest'

const execFileSync = vi.hoisted(() => vi.fn((..._args: unknown[]) => ''))
vi.mock('node:child_process', async original => ({
  ...await original<typeof import('node:child_process')>(),
  execFileSync,
}))

import { systemDeps } from '../src/claude-bin.js'

// The dashboard runs with no console, so on Windows a console program it starts
// opens a visible terminal window unless windowsHide is set.
describe('claude lookups open no console window', () => {
  beforeEach(() => { execFileSync.mockClear() })

  it.each(['npmRoot', 'where'] as const)('%s sets windowsHide', lookup => {
    systemDeps[lookup]()
    expect(execFileSync).toHaveBeenCalledTimes(1)
    expect(execFileSync.mock.calls[0]!.at(-1)).toMatchObject({ windowsHide: true })
  })
})
