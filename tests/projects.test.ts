import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerProject, listProjects, REGISTRY } from '../src/projects.js'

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
