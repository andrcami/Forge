import { describe, it, expect } from 'vitest'
import { join } from 'node:path'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { simpleGit } from 'simple-git'
import { libraryUrl, parseSwitch, defaultLibraryPath, pushIfAhead } from '../src/library.js'

const home = join(process.cwd(), 'fakehome')

describe('libraryUrl', () => {
  const git = (remote?: string) => ({ backend: 'git' as const, path: '/x', remote })
  it('turns remotes into browsable links', () => {
    expect(libraryUrl(git('git@github.com:o/n.git'))).toBe('https://github.com/o/n')
    expect(libraryUrl(git('https://github.com/o/n.git'))).toBe('https://github.com/o/n')
    expect(libraryUrl(git('https://GitHub.com/o/n/'))).toBe('https://github.com/o/n')
    expect(libraryUrl(git('https://gitlab.com/g/p.git'))).toBe('https://gitlab.com/g/p.git')
    expect(libraryUrl(git('https://user:token@github.com/o/n.git'))).toBe('https://github.com/o/n')
    expect(libraryUrl(git('https://u:t@gitlab.com/g/p.git'))).toBe('https://gitlab.com/g/p.git')
  })
  it('gives null when there is nothing to link', () => {
    expect(libraryUrl(git('ssh://git@host/x.git'))).toBeNull()
    expect(libraryUrl({ backend: 'local', path: '/x' })).toBeNull()
    expect(libraryUrl(git())).toBeNull()
  })
})

describe('parseSwitch', () => {
  it('accepts git repos and expands ~', () => {
    expect(parseSwitch({ backend: 'git', repo: 'o/n', path: '~/lib' }, home)).toEqual({ backend: 'git', repo: 'o/n', path: join(home, 'lib') })
    expect(parseSwitch({ backend: 'git', repo: 'git@github.com:o/n.git', path: '~/lib' }, home).backend).toBe('git')
    expect(parseSwitch({ backend: 'git', repo: 'https://github.com/o/n', path: '~/lib' }, home).backend).toBe('git')
  })
  it('accepts a local folder', () => {
    expect(parseSwitch({ backend: 'local', path: '~/lib' }, home)).toEqual({ backend: 'local', path: join(home, 'lib') })
  })
  it('rejects option-like and transport repos', () => {
    for (const repo of ['-u evil', '  -u evil', 'https://x::y', 'a@-oProxyCommand:x', 'ext::sh -c x', 'file::/x', '']) {
      expect(() => parseSwitch({ backend: 'git', repo, path: '~/lib' }, home)).toThrow()
    }
  })
  it('rejects an https repo carrying credentials and points to the credential helper', () => {
    for (const repo of ['https://user:token@github.com/o/n', 'https://user@github.com/o/n.git']) {
      expect(() => parseSwitch({ backend: 'git', repo, path: '~/lib' }, home)).toThrow(/credential helper/)
    }
  })
  it('keeps the ssh forms that name a user', () => {
    expect(parseSwitch({ backend: 'git', repo: 'ssh://git@github.com/o/n.git', path: '~/lib' }, home)).toMatchObject({ repo: 'ssh://git@github.com/o/n.git' })
    expect(parseSwitch({ backend: 'git', repo: 'git@github.com:o/n.git', path: '~/lib' }, home).backend).toBe('git')
  })
  it('rejects bad paths, backends and bodies', () => {
    expect(() => parseSwitch({ backend: 'local', path: 'lib' }, home)).toThrow(/full path/)
    expect(() => parseSwitch({ backend: 'local', path: '~user/lib' }, home)).toThrow(/full path/)
    expect(() => parseSwitch({ backend: 'ftp', path: '~/lib' }, home)).toThrow()
    expect(() => parseSwitch(null, home)).toThrow()
    expect(() => parseSwitch([], home)).toThrow()
    expect(() => parseSwitch('x', home)).toThrow()
  })
})

describe('defaultLibraryPath', () => {
  it('names the folder after the repo', () => {
    expect(defaultLibraryPath(home, 'o/my-lib')).toBe(join(home, '.claude', 'forge', 'lessons-my-lib'))
    expect(defaultLibraryPath(home, 'git@github.com:o/my-lib.git')).toBe(join(home, '.claude', 'forge', 'lessons-my-lib'))
    expect(defaultLibraryPath(home)).toBe(join(home, '.claude', 'forge', 'lessons'))
  })
})

describe('pushIfAhead', () => {
  it('pushes local commits once, then has nothing to push', async () => {
    const root = await mkdtemp(join(tmpdir(), 'forge-push-'))
    try {
      const remote = join(root, 'remote.git')
      const work = join(root, 'work')
      await simpleGit().init(['--bare', remote])
      await simpleGit().clone(remote, work)
      const w = simpleGit(work)
      await w.addConfig('user.email', 'test@test')
      await w.addConfig('user.name', 'test')
      await w.raw(['checkout', '-B', 'main'])
      await w.commit('init', [], { '--allow-empty': null })
      await w.push('origin', 'HEAD:refs/heads/main')
      await w.raw(['branch', '--set-upstream-to=origin/main'])
      expect(await pushIfAhead(work)).toBe(false)
      await writeFile(join(work, 'a.md'), 'a')
      await w.add('a.md')
      await w.commit('local lesson')
      expect(await pushIfAhead(work)).toBe(true)
      expect((await simpleGit(remote).raw(['log', '--format=%s', 'main'])).split('\n')).toContain('local lesson')
      expect(await pushIfAhead(work)).toBe(false)
    } finally { await rm(root, { recursive: true, force: true }) }
  })
})
