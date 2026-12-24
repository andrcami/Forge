import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Runs `onMissing` at the moment a read of the lock finds no file.
const hook = vi.hoisted(() => ({ onMissing: null as null | (() => void) }))
vi.mock('node:fs/promises', async original => {
  const fs = await original<typeof import('node:fs/promises')>()
  const readFile = async (...args: Parameters<typeof fs.readFile>) => {
    try { return await fs.readFile(...args) } catch (e) { hook.onMissing?.(); throw e }
  }
  return { ...fs, readFile }
})
const { acquireLock } = await import('../src/file-lock.js')

let dir: string, path: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'forge-file-lock-')); path = join(dir, 'x.lock') })
afterEach(async () => { hook.onMissing = null; await rm(dir, { recursive: true, force: true }) })

describe('acquireLock', () => {
  it('leaves alone a lock that another process takes while it looks at a released one', async () => {
    writeFileSync(path, JSON.stringify({ pid: 2 ** 22 + 12345, at: 0 })) // stale, so the claim step runs
    const other = JSON.stringify({ pid: process.pid, at: Date.now() })
    hook.onMissing = () => { hook.onMissing = null; writeFileSync(path, other) }
    // the first look finds the stale lock; it is released before the second look
    let looks = 0
    const now = () => { if (++looks === 2) unlinkSync(path); return Date.now() }
    expect(await acquireLock(path, now)).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe(other)
  })
})
