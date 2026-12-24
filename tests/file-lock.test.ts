import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Deletes of `fail.rm` are refused.
const fail = vi.hoisted(() => ({ rm: '' }))
// Runs `onMissing` at the moment a read of the lock finds no file.
const hook = vi.hoisted(() => ({ onMissing: null as null | (() => void) }))
vi.mock('node:fs/promises', async original => {
  const fs = await original<typeof import('node:fs/promises')>()
  const readFile = async (...args: Parameters<typeof fs.readFile>) => {
    try { return await fs.readFile(...args) } catch (e) { hook.onMissing?.(); throw e }
  }
  const rm = async (...args: Parameters<typeof fs.rm>) => {
    if (args[0] === fail.rm) throw Object.assign(new Error('refused'), { code: 'EPERM' })
    return fs.rm(...args)
  }
  return { ...fs, readFile, rm }
})
const { acquireLock, noteChild, releaseLock } = await import('../src/file-lock.js')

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

  const put = (held: object) => writeFileSync(path, JSON.stringify(held))
  const dead = 2 ** 22 + 12345, minute = 60_000

  it('does not judge a pid of another machine or container, but does not wait for ever', async () => {
    put({ pid: dead, at: Date.now() - 5 * minute, id: 'x', host: 'other/linux' })
    expect(await acquireLock(path)).toBe(false)
    put({ pid: dead, at: Date.now() - 16 * minute, id: 'x', host: 'other/linux' })
    expect(await acquireLock(path)).toBe(true)
  })

  it('release leaves a lock alone that another process took over', async () => {
    expect(await acquireLock(path)).toBe(true)
    put({ pid: process.pid, at: Date.now(), id: 'theirs', host: 'other/linux' })
    await releaseLock(path)
    expect(JSON.parse(readFileSync(path, 'utf8')).id).toBe('theirs')
  })

  it('hands the lock to a program that could not be stopped, while that runs', async () => {
    expect(await acquireLock(path)).toBe(true)
    noteChild(path, process.pid) // stands in for a git that is still alive
    await releaseLock(path)
    expect(await acquireLock(path)).toBe(false)
    expect(await acquireLock(path, () => Date.now() + 16 * minute)).toBe(true) // but not for ever
  })

  it('has the lock even when its claim file cannot be deleted', async () => {
    put({ pid: dead, at: 0 })
    fail.rm = `${path}.steal`
    try { expect(await acquireLock(path)).toBe(true) } finally { fail.rm = '' }
  })

  it('a stealer that slept while its claim was taken over deletes nothing', async () => {
    put({ pid: dead, at: 0 })
    let looks = 0
    // at the second look, another process holds the claim
    const now = () => { if (++looks === 3) writeFileSync(`${path}.steal`, 'another'); return Date.now() }
    expect(await acquireLock(path, now)).toBe(false)
    expect(JSON.parse(readFileSync(path, 'utf8')).pid).toBe(dead)
    expect(readFileSync(`${path}.steal`, 'utf8')).toBe('another')
  })
})
