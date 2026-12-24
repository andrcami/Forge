import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkPin, collectPins, movePins, moveSummary, newestTag, report, type LsRemote } from '../src/pin-check.js'

const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40), T = 't'.repeat(40)

describe('newestTag', () => {
  it('picks the highest release by number, peeled to its commit', () => {
    const out = [
      `${T}\trefs/tags/v3.10.0`, `${A}\trefs/tags/v3.10.0^{}`,
      `${B}\trefs/tags/v3.9.2`,
      `${C}\trefs/tags/v4.0.0-beta.1`,
      `${C}\trefs/tags/nightly`,
    ].join('\n')
    expect(newestTag(out)).toEqual({ tag: 'v3.10.0', sha: A })
  })

  it('returns null when there is no release tag', () => {
    expect(newestTag(`${A}\trefs/tags/nightly\n`)).toBeNull()
  })
})

describe('checkPin', () => {
  const tags: LsRemote = () => `${T}\trefs/tags/v2.0.0\n${B}\trefs/tags/v2.0.0^{}\n${A}\trefs/tags/v1.0.0\n`
  const head: LsRemote = (_r, _f, p) => (p?.[0] === 'HEAD' ? `${C}\tHEAD\n` : '')

  it('flags a pin behind the newest release', () => {
    const s = checkPin({ pin: { name: 'x', repo: 'o/x', ref: A, track: 'tags' }, samples: ['s'] }, tags)
    expect(s).toMatchObject({ behind: true, latest: B, tag: 'v2.0.0' })
  })

  it('passes a pin on the newest release', () => {
    expect(checkPin({ pin: { name: 'x', repo: 'o/x', ref: B, track: 'tags' }, samples: [] }, tags).behind).toBe(false)
  })

  it('compares with the default branch when the pin does not track tags', () => {
    expect(checkPin({ pin: { name: 'x', repo: 'o/x', ref: A }, samples: [] }, head)).toMatchObject({ track: 'branch', behind: true, latest: C })
  })

  it('reports an unreadable upstream instead of calling the pin current or behind', () => {
    const s = checkPin({ pin: { name: 'x', repo: 'o/x', ref: A }, samples: [] }, () => { throw new Error('network down') })
    expect(s).toMatchObject({ behind: false, latest: null, error: 'network down' })
    expect(report([s])).toMatch(/unknown/)
  })
})

describe('collectPins', () => {
  it('groups one pin used by several samples', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pin-check-'))
    const pin = { name: 'x', repo: 'o/x', ref: A }
    for (const [name, plugins] of [['one', [pin]], ['two', [pin, { ...pin, name: 'y', repo: 'o/y' }]], ['none', undefined]] as const) {
      await mkdir(join(root, 'evals', 'projects', name), { recursive: true })
      await writeFile(join(root, 'evals', 'projects', name, 'expect.json'), JSON.stringify({ harness: plugins ? { plugins } : undefined }))
    }
    const uses = await collectPins(root)
    expect(uses.map(u => [u.pin.name, u.samples])).toEqual([['x', ['one', 'two']], ['y', ['two']]])
  })
})

describe('report', () => {
  it('explains how to move a pin only when one is behind', () => {
    const base = { name: 'x', repo: 'o/x', track: 'tags' as const, pinned: A, latest: B, tag: 'v2.0.0', samples: ['s'] }
    expect(report([{ ...base, behind: true }])).toMatch(/To move a pin/)
    expect(report([{ ...base, latest: A, behind: false }])).not.toMatch(/To move a pin/)
  })
})

describe('movePins', () => {
  async function fixture() {
    const root = await mkdtemp(join(tmpdir(), 'pin-move-'))
    const put = async (rel: string, json: unknown) => {
      await mkdir(join(root, rel, '..'), { recursive: true })
      await writeFile(join(root, rel), JSON.stringify(json, null, 2) + '\n')
    }
    await put('evals/projects/one/expect.json', { harness: { plugins: [{ name: 'x', repo: 'o/x', ref: A, track: 'tags' }, { name: 'y', repo: 'o/y', ref: C, track: 'tags' }] } })
    await put('evals/projects/two/expect.json', { harness: { plugins: [{ name: 'x', repo: 'o/x', ref: A, track: 'tags' }] } })
    await put('references/companions.json', { companions: [{ name: 'x', repo: 'o/x', tag: 'v1.0.0', commit: A, upgrade: { npx: ['skills@1.9.0', 'add', 'o/x@v1.0.0', '--skill', 'x'] } }, { name: 'y', repo: 'o/y', tag: 'v3.0.0', commit: C }] })
    await put('.claude-plugin/plugin.json', { name: 'forge', version: '0.16.9' })
    await put('package.json', { name: 'forge', version: '0.16.9' })
    await put('package-lock.json', { name: 'forge', version: '0.16.9', packages: { '': { name: 'forge', version: '0.16.9' } } })
    return root
  }
  const json = async (root: string, rel: string) => JSON.parse(await readFile(join(root, rel), 'utf8'))
  const status = { name: 'x', repo: 'o/x', track: 'tags' as const, pinned: A, latest: B, tag: 'v2.0.0', samples: ['one', 'two'], behind: true }

  it('moves a pin that is behind everywhere it is named, and bumps the patch version', async () => {
    const root = await fixture()
    const changed = await movePins(root, [status, { ...status, name: 'y', repo: 'o/y', pinned: C, latest: C, tag: 'v3.0.0', samples: ['one'], behind: false }])
    expect(changed.map(f => f.replaceAll('\\', '/'))).toEqual(['evals/projects/one/expect.json', 'evals/projects/two/expect.json', 'references/companions.json', '.claude-plugin/plugin.json', 'package.json', 'package-lock.json'])
    expect((await json(root, 'package.json')).version).toBe('0.16.10')
    const lock = await json(root, 'package-lock.json')
    expect([lock.version, lock.packages[''].version]).toEqual(['0.16.10', '0.16.10'])
    expect((await json(root, 'evals/projects/one/expect.json')).harness.plugins.map((p: { ref: string }) => p.ref)).toEqual([B, C])
    expect((await json(root, 'evals/projects/two/expect.json')).harness.plugins[0].ref).toBe(B)
    expect((await json(root, 'references/companions.json')).companions).toMatchObject([{ tag: 'v2.0.0', commit: B, upgrade: { npx: ['skills@1.9.0', 'add', 'o/x@v2.0.0', '--skill', 'x'] } }, { tag: 'v3.0.0', commit: C }])
    expect((await json(root, '.claude-plugin/plugin.json')).version).toBe('0.16.10')
  })

  it('changes nothing when no pin is behind or upstream could not be read', async () => {
    const root = await fixture()
    expect(await movePins(root, [{ ...status, behind: false, latest: A }, { ...status, behind: false, latest: null, error: 'down' }])).toEqual([])
    expect((await json(root, '.claude-plugin/plugin.json')).version).toBe('0.16.9')
    expect((await json(root, 'package.json')).version).toBe('0.16.9')
  })
})

describe('moveSummary', () => {
  it('names one branch per set of target releases and tells how to finish the move', () => {
    const s = { name: 'x', repo: 'o/x', track: 'tags' as const, pinned: A, latest: B, tag: 'v2.0.0', samples: ['two', 'one'], behind: true }
    const b = { name: 'y', repo: 'o/y', track: 'branch' as const, pinned: C, latest: T, samples: ['one'], behind: true }
    const m = moveSummary([s, b, { ...s, name: 'z', behind: false }], ['references/companions.json'])
    expect(m.branch).toBe('eval-pins/x-v2.0.0_y-ttttttt')
    expect(m.title).toBe('Move eval pins: x v2.0.0, y ttttttt')
    expect(m.samples).toEqual(['one', 'two'])
    expect(m.body).toMatch(/git switch eval-pins\/x-v2\.0\.0_y-ttttttt/)
    // a pin move changes the receipt's digest, so every sample must run again
    expect(m.body).toMatch(/npm ci && npm run eval\n/)
    expect(m.body).toMatch(/npm run eval -- one two/)
    expect(m.body).not.toMatch(/\bz\b/)
  })
})
