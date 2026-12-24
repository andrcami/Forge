import { mkdir, mkdtemp, rm, writeFile, readFile, realpath } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { simpleGit } from 'simple-git'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { allMarkers, headSha, LOCKFILE_NOT_REVIEWED, OLD_SECURITY_SKILL_NOTICE, markHarvested, readMarker, reviewDir, reviewStatus, unharvested, writeMarker, type ReviewFinding } from '../src/review.js'

let dir: string
const dirs: string[] = []

async function repo(): Promise<string> {
  const d = await realpath(await mkdtemp(join(tmpdir(), 'forge-review-')))
  dirs.push(d)
  const g = simpleGit(d)
  await g.init()
  await g.addConfig('user.email', 't@example.com')
  await g.addConfig('user.name', 't')
  await g.addConfig('commit.gpgsign', 'false')
  await writeFile(join(d, 'a.txt'), 'a')
  await g.add('.')
  await g.commit('first')
  return d
}

async function commit(d: string, name: string) {
  await writeFile(join(d, name), name)
  const g = simpleGit(d)
  await g.add('.')
  await g.commit(name)
}

const finding = (over: Partial<ReviewFinding> = {}): ReviewFinding =>
  ({ severity: 'WARN', where: 'a.txt:1', what: 'x', rule: 'r', outcome: 'open', ...over })

const base = (over: Record<string, unknown> = {}) => ({
  base: 'abc', verdict: 'changes' as const, intent: 'aligned' as const, intentSource: 'none',
  blocks: 0, warns: 1, panel: ['backend'], tests: { unit: 'passed' as const }, findings: [finding()], ...over,
})

beforeEach(async () => { dir = await repo() })
afterEach(async () => { while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true }) })

describe('review marker', () => {
  it('round-trips a written marker', async () => {
    const sha = await headSha(dir)
    const path = await writeMarker(dir, base(), '# report')
    expect(path.endsWith(`${sha}.json`)).toBe(true)
    const m = await readMarker(dir)
    expect(m).toMatchObject({ sha, verdict: 'changes', warns: 1, harvested: null })
    expect(m!.reviewedAt).toMatch(/^\d{4}-\d\d-\d\dT/)
    expect(await readFile(path.replace(/\.json$/, '.md'), 'utf8')).toBe('# report')
    expect(await readMarker(dir, sha)).toEqual(m)
  })

  describe('old-skill notice', () => {
    const skill = async (body: string) => {
      await mkdir(join(dir, '.claude', 'skills', 'security'), { recursive: true })
      await writeFile(join(dir, '.claude', 'skills', 'security', 'SKILL.md'), body)
    }
    const written = async (panel: string[], report = 'Intent: aligned\nPanel:  security\nBLOCK 0') => {
      const path = await writeMarker(dir, base({ panel }), report)
      return readFile(path.replace(/\.json$/, '.md'), 'utf8')
    }

    it('adds the notice after Panel: when the security skill has no Frameworks section', async () => {
      await skill('# Security standard\n\n## Trust boundaries\n')
      const md = await written(['qa', 'security'])
      expect(md).toBe(`Intent: aligned\nPanel:  security\n${OLD_SECURITY_SKILL_NOTICE}\nBLOCK 0`)
    })

    it('puts the notice first when the report has no Panel: line', async () => {
      await skill('# Security standard\n')
      expect(await written(['security'], '# report')).toBe(`${OLD_SECURITY_SKILL_NOTICE}\n\n# report`)
    })

    it('leaves the report alone when the skill has a Frameworks section', async () => {
      await skill('# Security standard\n\n## Frameworks\n\n- OWASP Top 10\n')
      expect(await written(['security'])).toBe('Intent: aligned\nPanel:  security\nBLOCK 0')
    })

    it('leaves the report alone when security is not on the panel, or there is no security skill', async () => {
      expect(await written(['security'])).toBe('Intent: aligned\nPanel:  security\nBLOCK 0')
      await skill('# Security standard\n')
      expect(await written(['backend', 'qa'])).toBe('Intent: aligned\nPanel:  security\nBLOCK 0')
    })

    describe('when no reviewer ran', () => {
      const REPORT = 'Intent: aligned\nPanel:  none\nBLOCK 0'
      /** An old skill at the base, then a commit for each file name; the report as saved. */
      const reviewed = async (files: string[], over: Record<string, unknown> = {}, body = '# Security standard\n') => {
        await skill(body)
        await commit(dir, 'base')
        const from = await headSha(dir)
        for (const f of files) { await mkdir(dirname(join(dir, f)), { recursive: true }); await commit(dir, f) }
        const path = await writeMarker(dir, base({ panel: [], base: from, ...over }), REPORT)
        return readFile(path.replace(/\.json$/, '.md'), 'utf8')
      }

      it('says so for a change to lockfiles only, also in a subfolder', async () => {
        expect(await reviewed(['go.sum', 'web/package-lock.json']))
          .toBe(`Intent: aligned\nPanel:  none\n${LOCKFILE_NOT_REVIEWED} ${OLD_SECURITY_SKILL_NOTICE}\nBLOCK 0`)
      })

      it.each<[string, string[], Record<string, unknown>, string?]>([
        ['another file changed too', ['go.sum', 'README.md'], {}],
        ['only docs changed', ['README.md'], {}],
        ['nothing changed', [], {}],
        ['the review stopped as misaligned', ['go.sum'], { verdict: 'misaligned', intent: 'misaligned' }],
        ['another reviewer ran', ['go.sum'], { panel: ['qa'] }],
        ['the base is not a commit', ['go.sum'], { base: 'nope' }],
        ['the base looks like an option', ['go.sum'], { base: '--output=x' }],
        ['the skill has a Frameworks section', ['go.sum'], {}, '# Security standard\n\n## Frameworks\n'],
      ])('leaves the report alone when %s', async (_name, files, over, body) => {
        expect(await reviewed(files, over, body)).toBe(REPORT)
        // what `--output=x` would write if git took the base for an option
        expect(existsSync(join(dir, 'x...HEAD'))).toBe(false)
      })

      it('counts files outside the current folder, whatever the git config says', async () => {
        await reviewed(['README.md', 'web/go.sum'])
        await simpleGit(dir).addConfig('diff.relative', 'true')
        const from = (await simpleGit(dir).revparse(['HEAD~2'])).trim()
        const path = await writeMarker(join(dir, 'web'), base({ panel: [], base: from }), REPORT)
        expect(await readFile(path.replace(/\.json$/, '.md'), 'utf8')).toBe(REPORT)
      })
    })

    it('does not add the notice twice', async () => {
      await skill('# Security standard\n')
      const report = `Panel:  security\n${OLD_SECURITY_SKILL_NOTICE}\n`
      expect(await written(['security'], report)).toBe(report)
    })
  })

  it('keeps the marker outside the work tree, under the git common dir', async () => {
    const d = await reviewDir(dir)
    expect(d).toBe(resolve(dir, '.git', 'forge', 'review'))
  })

  it('a new commit makes marker null but keeps latest', async () => {
    await writeMarker(dir, base())
    const old = await headSha(dir)
    await commit(dir, 'b.txt')
    const s = await reviewStatus(dir)
    expect(s.sha).not.toBe(old)
    expect(s.marker).toBeNull()
    expect(s.latest?.sha).toBe(old)
  })

  it('reports no marker and no latest on a fresh repo', async () => {
    expect(await readMarker(dir)).toBeNull()
    expect(await reviewStatus(dir)).toMatchObject({ marker: null, latest: null })
    expect(await unharvested(dir)).toEqual([])
  })

  it('rejects pass with blocks', async () => {
    const f = finding({ severity: 'BLOCK' })
    await expect(writeMarker(dir, base({ verdict: 'pass', blocks: 1, warns: 0, findings: [f] }))).rejects.toThrow(/pass/)
  })

  it('rejects counts that disagree with findings', async () => {
    await expect(writeMarker(dir, base({ warns: 2 }))).rejects.toThrow(/warns/)
    await expect(writeMarker(dir, base({ blocks: 1 }))).rejects.toThrow(/blocks/)
    await expect(writeMarker(dir, base({ blocks: -1, warns: 1 }))).rejects.toThrow(/blocks/)
  })

  it('rejects unknown verdict or intent, and misaligned intent without a misaligned verdict', async () => {
    await expect(writeMarker(dir, base({ verdict: 'nope' }))).rejects.toThrow(/verdict/)
    await expect(writeMarker(dir, base({ intent: 'nope' }))).rejects.toThrow(/intent/)
    await expect(writeMarker(dir, base({ intent: 'misaligned' }))).rejects.toThrow(/misaligned/)
  })

  it('rejects a finding with an unknown severity or outcome', async () => {
    await expect(writeMarker(dir, base({ verdict: 'pass', warns: 0, findings: [finding({ severity: 'block' as never })] }))).rejects.toThrow(/severity/)
    await expect(writeMarker(dir, base({ findings: [finding({ outcome: 'maybe' as never })] }))).rejects.toThrow(/outcome/)
  })

  it('accepts a misaligned stop with no findings and no panel', async () => {
    await writeMarker(dir, base({ verdict: 'misaligned', intent: 'misaligned', blocks: 0, warns: 0, panel: [], findings: [] }))
    expect((await readMarker(dir))!.verdict).toBe('misaligned')
  })

  it('markHarvested sets harvested and unharvested stops listing it', async () => {
    await writeMarker(dir, base())
    const sha = await headSha(dir)
    expect((await unharvested(dir)).map(m => m.sha)).toEqual([sha])
    expect(await markHarvested(dir, sha, '2026-01-01T00:00:00Z')).toBe(1)
    expect((await readMarker(dir))!.harvested).toBe('2026-01-01T00:00:00Z')
    expect(await unharvested(dir)).toEqual([])
    expect(await markHarvested(dir, sha, '2026-01-02T00:00:00Z')).toBe(0)
    expect(await markHarvested(dir, '../../x', 'x')).toBe(0)
  })

  it('skips a marker file that does not parse', async () => {
    await writeMarker(dir, base())
    await writeFile(join(await reviewDir(dir), `${'0'.repeat(40)}.json`), '{ not json')
    const st = await reviewStatus(dir)
    expect(st.marker).not.toBeNull()
    expect((await unharvested(dir)).map(m => m.sha)).toEqual([await headSha(dir)])
  })

  it('skips a file that parses but is not a marker object', async () => {
    await writeMarker(dir, base())
    const d = await reviewDir(dir)
    await writeFile(join(d, `${'1'.repeat(40)}.json`), '[1, 2]')
    await writeFile(join(d, `${'2'.repeat(40)}.json`), '{"verdict":"pass"}')
    await writeFile(join(d, `${'3'.repeat(40)}.json`), `{"sha":"${'3'.repeat(40)}"}`)
    await writeFile(join(d, `${'4'.repeat(40)}.json`), 'null')
    expect((await allMarkers(dir)).map(m => m.sha)).toEqual([await headSha(dir)])
    expect((await reviewStatus(dir)).marker).not.toBeNull()
  })

  describe('carry-over after harvest', () => {
    const touch = async (d: string, ...paths: string[]) => {
      for (const p of paths) { await mkdir(join(d, dirname(p)), { recursive: true }); await writeFile(join(d, p), p + Math.random()) }
      const g = simpleGit(d)
      await g.add('.')
      await g.commit('next')
    }

    it('carries the marker over when only docs/context and skill lessons changed', async () => {
      await writeMarker(dir, base({ verdict: 'pass', warns: 0, findings: [] }))
      const reviewed = await headSha(dir)
      await touch(dir, 'docs/context/status.md', '.claude/skills/backend/SKILL.md')
      await touch(dir, 'docs/context/lessons/x.md')
      const s = await reviewStatus(dir)
      expect(s.carried).toBe(true)
      expect(s.marker).toMatchObject({ sha: reviewed, verdict: 'pass' })
    })

    it('does not carry over when any other path changed', async () => {
      await writeMarker(dir, base())
      for (const p of ['src/a.ts', '.claude/skills/backend/references/r.md', 'docs/forge/state.json', 'docs/contextual.md']) {
        await touch(dir, 'docs/context/status.md', p)
        const s = await reviewStatus(dir)
        expect(s, p).toMatchObject({ carried: false, marker: null })
      }
    })

    it('does not carry over when a code file is renamed into docs/context/', async () => {
      await mkdir(join(dir, 'internal'), { recursive: true })
      await writeFile(join(dir, 'internal/x.go'), 'package x\n'.repeat(20))
      await simpleGit(dir).add('.'); await simpleGit(dir).commit('code')
      await writeMarker(dir, base())
      await mkdir(join(dir, 'docs/context'), { recursive: true })
      await simpleGit(dir).raw(['mv', 'internal/x.go', 'docs/context/x.go'])
      await simpleGit(dir).commit('move')
      expect(await reviewStatus(dir)).toMatchObject({ carried: false, marker: null })
    })

    it('does not carry over from a marker whose sha is not an ancestor of HEAD', async () => {
      const g = simpleGit(dir)
      const start = await headSha(dir)
      await g.checkoutLocalBranch('side')
      await touch(dir, 'b.txt')
      await writeMarker(dir, base())
      await g.raw(['checkout', '-q', '-'])
      await g.raw(['reset', '-q', '--hard', start])
      await touch(dir, 'docs/context/status.md')
      expect(await reviewStatus(dir)).toMatchObject({ carried: false, marker: null })
    })

    it('uses the newest marker on an ancestor, and keeps its verdict', async () => {
      await writeMarker(dir, base({ verdict: 'pass', warns: 0, findings: [] }))
      await touch(dir, 'b.txt')
      await writeMarker(dir, base({ verdict: 'changes', blocks: 1, warns: 0, findings: [finding({ severity: 'BLOCK' })] }))
      await touch(dir, 'docs/context/status.md')
      const s = await reviewStatus(dir)
      expect(s).toMatchObject({ carried: true, marker: { verdict: 'changes', blocks: 1 } })
    })
  })

  it('keys the file by the lower-case sha', async () => {
    await writeMarker(dir, base())
    const sha = await headSha(dir)
    expect((await readMarker(dir, sha.toUpperCase()))!.sha).toBe(sha)
    expect(await markHarvested(dir, sha.toUpperCase(), '2026-01-01T00:00:00Z')).toBe(1)
    expect((await readMarker(dir))!.harvested).toBe('2026-01-01T00:00:00Z')
  })

  it('uses the same folder from a linked worktree', async () => {
    const wt = join(dir, '..', `${dir.split(/[\\/]/).pop()}-wt`)
    dirs.push(wt)
    await simpleGit(dir).raw(['worktree', 'add', '-b', 'side', wt])
    const wtReal = await realpath(wt)
    expect(await reviewDir(wtReal)).toBe(await reviewDir(dir))
    await writeMarker(wtReal, base())
    expect((await readMarker(wtReal))!.sha).toBe(await headSha(dir))
  })
})
