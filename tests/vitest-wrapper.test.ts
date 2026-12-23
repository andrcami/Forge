import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
// @ts-expect-error — a plain .mjs script, no type declarations
import { upperDrive } from '../scripts/vitest.mjs'

describe('scripts/vitest.mjs', () => {
  it('upper-cases a lowercase drive letter and leaves other paths alone', () => {
    expect(upperDrive('c:\\dev\\Forge')).toBe('C:\\dev\\Forge')
    expect(upperDrive('d:/x')).toBe('D:/x')
    expect(upperDrive('C:\\dev')).toBe('C:\\dev')
    expect(upperDrive('/home/u/forge')).toBe('/home/u/forge')
    expect(upperDrive('')).toBe('')
  })

  it('does not start vitest when imported', () => {
    // this test runs at all, so importing the script did not spawn a second vitest and exit
    expect(typeof upperDrive).toBe('function')
  })

  it('the test and verify scripts go through it', () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8'))
    expect(pkg.scripts.test).toBe('node scripts/vitest.mjs run')
    expect(pkg.scripts.verify).toMatch(/node scripts\/vitest\.mjs run$/)
  })
})
