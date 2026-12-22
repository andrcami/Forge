import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, readFile, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { simpleGit } from 'simple-git'
import { registerProject, listProjects, REGISTRY, isNetworkPath } from '../src/projects.js'

let tmp: string, home: string, roots: string

const STATE = JSON.stringify({ phase: 'scope', sizeClass: 'tool', approvals: {}, escalation: null })

async function project(name: string, state: string | null = STATE, parent = roots) {
  const dir = join(parent, name)
  await mkdir(join(dir, 'docs', 'forge'), { recursive: true })
  if (state !== null) await writeFile(join(dir, 'docs', 'forge', 'state.json'), state)
  return dir
}

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'forge-projects-'))
  home = join(tmp, 'home')
  roots = join(tmp, 'roots')
  await mkdir(roots, { recursive: true })
})
afterEach(async () => { await rm(tmp, { recursive: true, force: true }) })

describe('projects', () => {
  it('gives the last activity: the newer of the git HEAD log and the state file', async () => {
    const dir = await project('a')
    await mkdir(join(dir, '.git', 'logs'), { recursive: true })
    await writeFile(join(dir, '.git', 'logs', 'HEAD'), 'x')
    const old = new Date('2026-01-02T03:04:05Z'), recent = new Date('2026-06-07T08:09:10Z')
    await utimes(join(dir, 'docs', 'forge', 'state.json'), old, old)
    await utimes(join(dir, '.git', 'logs', 'HEAD'), recent, recent)
    let [p] = await listProjects(home, [roots])
    expect(p.lastActivity).toBe(recent.toISOString())
    await utimes(join(dir, 'docs', 'forge', 'state.json'), recent, new Date('2026-07-01T00:00:00Z'))
    ;[p] = await listProjects(home, [roots])
    expect(p.lastActivity).toBe('2026-07-01T00:00:00.000Z')
  })

  it('follows a worktree .git file to its HEAD log', async () => {
    const dir = await project('wt', null)
    const gitdir = join(tmp, 'main-repo', '.git', 'worktrees', 'wt')
    await mkdir(join(gitdir, 'logs'), { recursive: true })
    await writeFile(join(gitdir, 'logs', 'HEAD'), 'x')
    const when = new Date('2026-05-05T05:05:05Z')
    await utimes(join(gitdir, 'logs', 'HEAD'), when, when)
    await writeFile(join(dir, '.git'), `gitdir: ${gitdir}\n`)
    await writeFile(join(gitdir, 'gitdir'), `${join(dir, '.git')}\n`)
    const [p] = await listProjects(home, [roots])
    expect(p.lastActivity).toBe(when.toISOString())
  })

  it('gives checkouts of one repo the same repo id, and names each one\'s branch', async () => {
    const main = await project('app')
    const git = simpleGit(main)
    await git.init(['-b', 'main'])
    await git.raw(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-m', 'one'])
    const sha = (await git.revparse(['HEAD'])).trim()
    await git.raw(['worktree', 'add', '-b', 'feature/x', join(roots, 'app-feature')])
    await git.raw(['worktree', 'add', '--detach', join(roots, 'app-run')])
    const other = await project('other')
    await simpleGit(other).init(['-b', 'main'])

    const ps = await listProjects(home, [roots])
    const by = (n: string) => ps.find(p => p.name === n)!
    expect(by('app').repo).toMatchObject({ main: true, branch: 'main' })
    expect(by('app-feature').repo).toMatchObject({ main: false, branch: 'feature/x' })
    expect(by('app-run').repo).toMatchObject({ main: false, branch: null, detached: sha.slice(0, 7) })
    expect(by('app-feature').repo!.id).toBe(by('app').repo!.id)
    expect(by('app-run').repo!.id).toBe(by('app').repo!.id)
    expect(by('other').repo!.id).not.toBe(by('app').repo!.id)
    expect(by('other').repo).toMatchObject({ main: true, branch: 'main' })
  })

  it('has no repo for a folder that is not a git checkout', async () => {
    await project('plain')
    const [p] = await listProjects(home, [roots])
    expect(p.repo).toBeNull()
  })

  it('ignores a .git file whose gitdir does not point back to the project', async () => {
    const dir = await project('wt')
    const old = new Date('2026-01-01T00:00:00Z')
    await utimes(join(dir, 'docs', 'forge', 'state.json'), old, old)
    const gitdir = join(tmp, 'elsewhere', 'wt')
    await mkdir(join(gitdir, 'logs'), { recursive: true })
    await writeFile(join(gitdir, 'logs', 'HEAD'), 'x')
    await writeFile(join(gitdir, 'gitdir'), `${join(tmp, 'other', '.git')}\n`)
    await writeFile(join(dir, '.git'), `gitdir: ${gitdir}\n`)
    const [p] = await listProjects(home, [roots])
    expect(p.lastActivity).toBe(old.toISOString())
  })

  it('treats UNC and device paths as network paths, never to be read', () => {
    for (const p of ['\\\\evil\\share\\wt', '//evil/share/wt', '\\\\?\\UNC\\evil\\share', '\\\\.\\pipe\\x', '\\\\?\\C:\\x'])
      expect(isNetworkPath(p), p).toBe(true)
    for (const p of ['C:\\dev\\repo\\.git\\worktrees\\wt', '/home/me/repo/.git/worktrees/wt', '../repo/.git/worktrees/wt'])
      expect(isNetworkPath(p), p).toBe(false)
  })

  it('has no last activity without git history or a state file', async () => {
    await mkdir(join(roots, 'bare', '.git'), { recursive: true })
    const [p] = await listProjects(home, [roots])
    expect(p.lastActivity).toBeNull()
  })

  it('registers once', async () => {
    const dir = await project('a', STATE, tmp)
    expect(await registerProject(home, dir)).toBe(true)
    expect(await registerProject(home, dir)).toBe(false)
    const reg = JSON.parse(await readFile(join(home, ...REGISTRY), 'utf8'))
    expect(reg.projects).toHaveLength(1)
  })

  it('scans root children with docs/forge/state.json', async () => {
    await project('a')
    await mkdir(join(roots, 'b'))
    const list = await listProjects(home, [roots])
    expect(list.map(p => p.name)).toEqual(['a'])
    expect(list[0].source).toEqual(['scan'])
    expect(list[0].status).toBe('ok')
    expect(list[0].state?.phase).toBe('scope')
  })

  it('merges registry and scan', async () => {
    const dir = await project('a')
    await registerProject(home, dir)
    const list = await listProjects(home, [roots])
    expect(list).toHaveLength(1)
    expect(list[0].source).toEqual(['registry', 'scan'])
  })

  it('handles a folder name with spaces', async () => {
    await project('Paths EMR')
    const [p] = await listProjects(home, [roots])
    expect(p.name).toBe('Paths EMR')
    expect(p.id).toMatch(/^[0-9a-f]{12}$/)
  })

  it('marks missing and unreadable', async () => {
    const gone = await project('gone', STATE, tmp)
    await registerProject(home, gone)
    await rm(gone, { recursive: true })
    await project('bad', '{bad')
    await project('fine')
    const list = await listProjects(home, [roots])
    const by = Object.fromEntries(list.map(p => [p.name, p]))
    expect(by.gone.status).toBe('missing')
    expect(by.bad.status).toBe('unreadable')
    expect(by.bad.error).toBeTruthy()
    expect(by.fine.status).toBe('ok')
  })

  it('lists a folder with project lessons but no state file as no-state', async () => {
    const dir = join(roots, 'legacy')
    await mkdir(join(dir, '.claude', 'skills', 'api'), { recursive: true })
    await writeFile(join(dir, '.claude', 'skills', 'api', 'SKILL.md'),
      '# api\n\n## Lessons\n\n- Retry the webhook once on 502.\n')
    await mkdir(join(roots, 'skills-no-lessons', '.claude', 'skills', 'x'), { recursive: true })
    await writeFile(join(roots, 'skills-no-lessons', '.claude', 'skills', 'x', 'SKILL.md'), '# x\n')
    await project('fine')
    const list = await listProjects(home, [roots])
    expect(list.map(p => p.name)).toEqual(['fine', 'legacy'])
    const legacy = list.find(p => p.name === 'legacy')!
    expect(legacy.status).toBe('no-state')
    expect(legacy.state).toBeNull()
    expect(legacy.source).toEqual(['scan'])
  })

  it('marks a registered folder whose state file is gone as no-state', async () => {
    const dir = await project('a', STATE, tmp)
    await registerProject(home, dir)
    await rm(join(dir, 'docs', 'forge', 'state.json'))
    const [p] = await listProjects(home, [])
    expect(p.status).toBe('no-state')
  })

  it('lists a git repo without Forge as no-forge, after the Forge projects', async () => {
    await mkdir(join(roots, 'aaa-plain', '.git'), { recursive: true })
    await project('zzz-forge')
    const list = await listProjects(home, [roots])
    expect(list.map(p => [p.name, p.status])).toEqual([['zzz-forge', 'ok'], ['aaa-plain', 'no-forge']])
  })

  it('counts a .git file (a worktree) as a git repo', async () => {
    await mkdir(join(roots, 'wt'), { recursive: true })
    await writeFile(join(roots, 'wt', '.git'), 'gitdir: elsewhere\n')
    const list = await listProjects(home, [roots])
    expect(list.map(p => p.name)).toEqual(['wt'])
  })

  it('finds projects up to 3 levels below a root, not deeper', async () => {
    await mkdir(join(roots, 'clients', 'acme', '.git'), { recursive: true })
    await project('api', STATE, join(roots, 'work', 'team'))
    await mkdir(join(roots, 'a', 'b', 'c', 'deep', '.git'), { recursive: true })
    const list = await listProjects(home, [roots])
    expect(list.map(p => p.name).sort()).toEqual(['acme', 'api'])
  })

  it('does not look inside a git repo, node_modules or hidden folders', async () => {
    await mkdir(join(roots, 'outer', '.git'), { recursive: true })
    await project('inner', STATE, join(roots, 'outer'))
    await mkdir(join(roots, 'node_modules', 'pkg', '.git'), { recursive: true })
    await mkdir(join(roots, '.cache', 'pkg', '.git'), { recursive: true })
    const list = await listProjects(home, [roots])
    expect(list.map(p => p.name)).toEqual(['outer'])
  })

  it('lists diagrams only with an archify source', async () => {
    const dir = await project('a')
    const f = join(dir, 'docs', 'forge')
    await writeFile(join(f, 'architecture.html'), '<html>')
    await writeFile(join(f, 'architecture.archify.json'), '{}')
    await writeFile(join(f, 'index.html'), '<html>')
    const [p] = await listProjects(home, [roots])
    expect(p.diagrams).toEqual([{ name: 'architecture', file: 'docs/forge/architecture.html' }])
  })

  it('finds graph files', async () => {
    const dir = await project('a')
    await mkdir(join(dir, 'graphify-out'))
    await writeFile(join(dir, 'graphify-out', 'graph.html'), '<html>')
    const [p] = await listProjects(home, [roots])
    expect(p.graphs).toEqual([{ dir: 'graphify-out', html: 'graphify-out/graph.html', report: null }])
  })

  it('finds graphify-out anywhere in the repo, top level first, hidden folders included', async () => {
    const dir = await project('a')
    for (const d of ['graphify-out', 'lib/graphify-out', '.claude/graphify-out', 'node_modules/x/graphify-out', '.git/graphify-out']) {
      await mkdir(join(dir, ...d.split('/')), { recursive: true })
      await writeFile(join(dir, ...d.split('/'), 'graph.html'), '<html>')
    }
    await mkdir(join(dir, 'empty', 'graphify-out'), { recursive: true })
    await writeFile(join(dir, 'lib', 'graphify-out', 'GRAPH_REPORT.md'), '# r')
    const [p] = await listProjects(home, [roots])
    expect(p.graphs.map(g => g.dir)).toEqual(['graphify-out', '.claude/graphify-out', 'lib/graphify-out'])
    expect(p.graphs[2]).toEqual({ dir: 'lib/graphify-out', html: 'lib/graphify-out/graph.html', report: 'lib/graphify-out/GRAPH_REPORT.md' })
  })
})
