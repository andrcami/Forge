import { describe, it, expect } from 'vitest'
import { systemRoot } from '../src/dashboard/system-root.js'
import { systemRoot as launcherSystemRoot, windowsTool, npmCommand } from '../src/dashboard/launcher.mjs'
import { browserCommand } from '../src/cli.js'

// %SystemRoot% names the folder of cmd.exe, explorer.exe, taskkill.exe and
// powershell.exe. Only an absolute drive path is safe to join onto: an empty
// or relative value gives a path searched from the current folder, and a UNC
// value runs a program from another machine.
const BAD = [
  ['unset', undefined],
  ['empty', ''],
  ['blank', '   '],
  ['relative', 'Windows'],
  ['dot-relative', '.\\Windows'],
  ['drive-relative (no slash)', 'C:Windows'],
  ['UNC', '\\\\evil\\share'],
  ['UNC with forward slashes', '//evil/share'],
  ['device path', '\\\\?\\C:\\Windows'],
  ['root-relative', '\\Windows'],
] as const

const GOOD = [
  ['C:\\Windows', 'C:\\Windows'],
  ['D:\\Win', 'D:\\Win'],
  ['d:/win', 'd:/win'],
  ['C:\\Windows\\', 'C:\\Windows\\'],
] as const

describe.each([
  ['src/dashboard/system-root.ts', systemRoot],
  ['launcher.mjs (its own copy: it may import nothing from Forge)', launcherSystemRoot],
])('systemRoot in %s', (_name, fn) => {
  it.each(BAD)('falls back to C:\\Windows when SystemRoot is %s', (_label, value) => {
    expect(fn({ SystemRoot: value })).toBe('C:\\Windows')
  })

  it.each(GOOD)('keeps an absolute drive path: %s', (value, expected) => {
    expect(fn({ SystemRoot: value })).toBe(expected)
  })
})

describe('every Windows tool path uses the checked root', () => {
  it.each(BAD)('SystemRoot %s gives absolute C:\\Windows paths', async (_label, value) => {
    const env = { SystemRoot: value }
    expect(windowsTool('explorer.exe', env)).toBe('C:\\Windows\\explorer.exe')
    expect(windowsTool('System32\\taskkill.exe', env)).toBe('C:\\Windows\\System32\\taskkill.exe')
    expect(npmCommand('C:\\node\\node.exe', () => false, 'win32', env).cmd).toBe('C:\\Windows\\System32\\cmd.exe')
    expect(browserCommand('http://127.0.0.1:1/?t=ab', 'win32', env).cmd).toBe('C:\\Windows\\System32\\cmd.exe')
  })

})
