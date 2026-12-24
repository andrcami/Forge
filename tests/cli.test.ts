import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { simpleGit } from 'simple-git'
import { main, filterLessons, browserCommand } from '../src/cli.js'
// @ts-expect-error — a plain .mjs hook, no type declarations
import { loadCompanions } from '../hooks/companion-check.mjs'
import { serializeLesson, type Lesson } from '../src/lesson.js'
import { adoptDir } from '../src/adopt.js'

let root: string, home: string, out: string[], err: string[]
let lsRemote: (repo: string, flags: string[]) => string

const io = () => ({ home, cwd: root, out: (s: string) => out.push(s), err: (s: string) => err.push(s), lsRemote })
const run = (...argv: string[]) => main(argv, io())

function lesson(over: Partial<Lesson> = {}): Lesson {
  return {
    id: 'cli-lesson', scope: 'portable', status: 'observed',
    tags: ['stack:go', 'skill:database'],
    evidence: [{ project: 'alpha', ref: 'PR #1', date: '2026-10-01' }],
    retired_reason: null, body: 'Always do the thing.', ...over,
  }
}

async function config(store: object) {
  await mkdir(join(home, '.claude', 'forge'), { recursive: true })
  await writeFile(join(home, '.claude', 'forge', 'config.json'), JSON.stringify({ store }))
}

async function lessonFile(name: string, l: Lesson) {
  await writeFile(join(root, name), serializeLesson(l))
  return name
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'forge-cli-'))
  home = join(root, 'home')
  out = []; err = []
  lsRemote = () => { throw new Error('tests do not reach the network') }
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('browserCommand', () => {
  const url = 'http://127.0.0.1:4321/?t=abc123'
  it('on Windows runs cmd.exe by absolute path under %SystemRoot%, never a bare cmd from the current folder', () => {
    expect(browserCommand(url, 'win32', { SystemRoot: 'D:\\Win' })).toEqual({ cmd: 'D:\\Win\\System32\\cmd.exe', args: ['/d', '/c', 'start', '""', url], verbatim: true })
    expect(browserCommand(url, 'win32', {}).cmd).toBe('C:\\Windows\\System32\\cmd.exe')
  })
  it('uses open on macOS and xdg-open elsewhere', () => {
    expect(browserCommand(url, 'darwin', {})).toEqual({ cmd: 'open', args: [url], verbatim: false })
    expect(browserCommand(url, 'linux', {})).toEqual({ cmd: 'xdg-open', args: [url], verbatim: false })
  })
  it('refuses any URL that is not ours', () => {
    expect(() => browserCommand('http://127.0.0.1:1/?t=x&calc', 'win32', {})).toThrow(/refusing/)
  })
})

describe('filterLessons', () => {
  const ls = [
    lesson({ id: 'a', tags: ['stack:go', 'skill:database'] }),
    lesson({ id: 'b', tags: ['arch:queues', 'skill:backend'], status: 'confirmed' }),
    lesson({ id: 'c', tags: ['platform:windows', 'skill:gitflow'], status: 'retired', retired_reason: 'r' }),
  ]
  const ids = (x: Lesson[]) => x.map(l => l.id)

  it('requires every --tag and one --any-tag, with prefix wildcards', () => {
    expect(ids(filterLessons(ls, [], ['stack:*', 'arch:*'], []))).toEqual(['a', 'b'])
    expect(ids(filterLessons(ls, ['skill:*', 'stack:go'], [], []))).toEqual(['a'])
    expect(ids(filterLessons(ls, ['skill:backend'], ['stack:*'], []))).toEqual([])
  })

  it('filters by status', () => {
    expect(ids(filterLessons(ls, [], [], ['confirmed', 'observed']))).toEqual(['a', 'b'])
  })

  it('--stack keeps that stack, stack:any, and lessons with no stack tag', () => {
    const mixed = [...ls,
      lesson({ id: 'd', tags: ['stack:python', 'skill:database'] }),
      lesson({ id: 'e', tags: ['stack:any', 'skill:database'] })]
    expect(ids(filterLessons(mixed, ['skill:database'], [], [], ['python']))).toEqual(['d', 'e'])
    expect(ids(filterLessons(mixed, ['skill:database'], [], [], ['stack:go']))).toEqual(['a', 'e'])
    expect(ids(filterLessons(mixed, [], [], [], ['rust']))).toEqual(['b', 'c', 'e'])
  })
})

describe('forge lessons — local backend', () => {
  beforeEach(async () => { await config({ backend: 'local', path: join(root, 'lib') }) })

  it('adds a lesson, then promotes it on a second sighting', async () => {
    expect(await run('lessons', 'write', await lessonFile('one.md', lesson()))).toBe(0)
    expect(out.pop()).toBe('added cli-lesson as observed')

    const second = lesson({ evidence: [{ project: 'beta', ref: 'PR #9', date: '2026-10-10' }] })
    expect(await run('lessons', 'write', await lessonFile('two.md', second))).toBe(0)
    expect(out.pop()).toBe('promoted cli-lesson: observed → confirmed')

    expect(await run('lessons', 'read', 'cli-lesson', '--json')).toBe(0)
    const stored = JSON.parse(out.pop()!)
    expect(stored.status).toBe('confirmed')
    expect(stored.evidence).toHaveLength(2)
  })

  it('check lints a lesson without writing it, and needs no library', async () => {
    const wordy = lesson({ body: 'It is important that every outbound HTTP client has a timeout, because a hung consumer otherwise blocks a worker for hours.' })
    expect(await run('lessons', 'check', await lessonFile('w.md', wordy))).toBe(0)
    expect(out.pop()).toBe('cli-lesson: valid, 2 style warning(s)')
    expect(err.join('\n')).toMatch(/style: the rule \(first sentence\) has 21 words/)
    expect(err.join('\n')).toMatch(/style: the rule should start with a command verb/)
    expect(await run('lessons', 'list')).toBe(0)
    expect(out.pop() ?? '').not.toMatch(/cli-lesson/)

    err = []
    expect(await run('lessons', 'check', await lessonFile('ok.md', lesson({ body: 'Set a timeout on every outbound HTTP client.' })))).toBe(0)
    expect(out.pop()).toBe('cli-lesson: valid')
    expect(err).toEqual([])
  })

  it('write prints style warnings but still writes', async () => {
    expect(await run('lessons', 'write', await lessonFile('w.md', lesson({ body: 'The client needs a timeout.' })))).toBe(0)
    expect(err.join()).toMatch(/style: the rule should start with a command verb/)
    expect(out.pop()).toBe('added cli-lesson as observed')
  })

  it('refuses a project-scoped lesson and reports why', async () => {
    expect(await run('lessons', 'write', await lessonFile('p.md', lesson({ scope: 'project' })))).toBe(1)
    expect(err.pop()).toMatch(/refusing to store a project-scoped lesson/)
  })

  it('refuses an invalid lesson file before touching the library', async () => {
    await writeFile(join(root, 'bad.md'), '---\nid: Not Kebab\n---\nbody\n')
    expect(await run('lessons', 'write', 'bad.md')).toBe(1)
    expect(err.pop()).toMatch(/kebab-case/)
  })

  it('retires with a reason, and lists retired last', async () => {
    await run('lessons', 'write', await lessonFile('one.md', lesson()))
    await run('lessons', 'write', await lessonFile('z.md', lesson({ id: 'a-confirmed', status: 'confirmed' })))
    expect(await run('lessons', 'retire', 'cli-lesson', '--reason', 'did not hold on Postgres 17')).toBe(0)
    out = []
    expect(await run('lessons', 'list')).toBe(0)
    const listing = out.join('\n')
    expect(listing.indexOf('a-confirmed')).toBeLessThan(listing.indexOf('cli-lesson'))
    expect(listing).toMatch(/retired: did not hold on Postgres 17/)
  })

  it('reports a missing lesson and usage errors with distinct exit codes', async () => {
    expect(await run('lessons', 'read', 'nope')).toBe(1)
    expect(await run('lessons', 'retire', 'x')).toBe(2)
    expect(await run('nonsense')).toBe(2)
    expect(err.at(-1)).toMatch(/usage:/)
  })
})

describe('forge lessons — retrieval and merging', () => {
  beforeEach(async () => {
    await config({ backend: 'local', path: join(root, 'lib') })
    for (const l of [
      lesson({ id: 'http-client-timeout', tags: ['stack:any', 'skill:backend', 'domain:http'],
        body: 'Set a timeout on every outbound HTTP client. A client with no timeout blocks a worker for hours.' }),
      lesson({ id: 'outbound-request-timeouts', tags: ['stack:go', 'skill:backend'],
        evidence: [{ project: 'beta', ref: 'PR #3', date: '2026-09-01' }],
        body: 'Give each outbound HTTP request a timeout. Without a timeout, a hung upstream blocks the worker forever.' }),
      lesson({ id: 'sqlite-busy-timeout', tags: ['stack:sqlite', 'skill:database'],
        body: 'Set a busy timeout on every SQLite connection. Without one, a second writer fails at once.' }),
    ]) await run('lessons', 'write', await lessonFile(`${l.id}.md`, l))
    out = []; err = []
  })

  it('search ranks by the words a lesson holds, and honours --stack', async () => {
    expect(await run('lessons', 'search', 'outbound', 'http', 'timeout')).toBe(0)
    const text = out.pop()!
    expect(text.indexOf('http-client-timeout')).toBeLessThan(text.indexOf('sqlite-busy-timeout'))
    expect(await run('lessons', 'search', 'timeout', '--stack', 'python', '--json')).toBe(0)
    expect(JSON.parse(out.pop()!).map((l: Lesson) => l.id)).toEqual(['http-client-timeout'])
    expect(await run('lessons', 'search')).toBe(2)
  })

  it('tags counts each tag and flags near-duplicates', async () => {
    await run('lessons', 'write', await lessonFile('t.md', lesson({ id: 'typo', tags: ['stack:golang', 'skill:backends'] })))
    out = []
    expect(await run('lessons', 'tags')).toBe(0)
    expect(out[0]).toMatch(/^\s+2  skill:backend$/m)
    expect(out.slice(1)).toEqual([
      'similar tags: skill:backend and skill:backends — use one',
      'similar tags: stack:go and stack:golang — use one',
    ])
  })

  it('retag renames a tag everywhere, and validates the new one', async () => {
    expect(await run('lessons', 'retag', 'skill:backend', 'skill:server')).toBe(0)
    expect(out.pop()).toBe('retagged 2 lesson(s): http-client-timeout, outbound-request-timeouts')
    expect(await run('lessons', 'list', '--tag', 'skill:backend')).toBe(0)
    expect(out.pop()).toBe('no matching lessons')
    expect(await run('lessons', 'retag', 'skill:server', 'bogus:x')).toBe(1)
    expect(err.pop()).toMatch(/outside the known namespaces/)
    expect(await run('lessons', 'retag', 'skill:nothing', 'skill:x')).toBe(0)
    expect(out.pop()).toBe('no lesson carries skill:nothing')
  })

  it('similar pairs the two wordings of one rule and nothing else', async () => {
    expect(await run('lessons', 'similar', '--json')).toBe(0)
    expect(JSON.parse(out.pop()!).map((p: { a: string; b: string }) => [p.a, p.b])).toEqual([
      ['http-client-timeout', 'outbound-request-timeouts'],
    ])
    expect(await run('lessons', 'similar', '--min', '2')).toBe(2)
  })

  it('merge folds the duplicate in, and its old id still resolves', async () => {
    const merged = lesson({ id: 'http-client-timeout', tags: ['stack:any', 'skill:backend', 'domain:http'], evidence: [],
      body: 'Set a timeout on every outbound HTTP request. A request with no timeout blocks a worker when the peer hangs.' })
    expect(await run('lessons', 'merge', await lessonFile('m.md', merged), '--from', 'outbound-request-timeouts')).toBe(0)
    expect(out.pop()).toBe('dropped tags: stack:go')
    expect(out.pop()).toBe('merged into http-client-timeout (confirmed, 2 evidence), folding in outbound-request-timeouts')

    expect(await run('lessons', 'read', 'outbound-request-timeouts', '--json')).toBe(0)
    const l = JSON.parse(out.pop()!)
    expect(l.id).toBe('http-client-timeout')
    expect(l.tags).toEqual(['stack:any', 'skill:backend', 'domain:http'])
    expect(l.aliases).toEqual(['outbound-request-timeouts'])

    const again = lesson({ id: 'outbound-request-timeouts', evidence: [{ project: 'gamma', ref: 'PR #8', date: '2026-10-20' }] })
    expect(await run('lessons', 'write', await lessonFile('again.md', again))).toBe(0)
    expect(out.pop()).toBe('updated http-client-timeout (confirmed, 3 evidence) (outbound-request-timeouts was merged into it)')
    expect(await run('lessons', 'merge', 'm.md')).toBe(2)
  })
})

describe('forge lessons — git backend', () => {
  let remote: string, clone: string

  beforeEach(async () => {
    remote = join(root, 'remote.git')
    clone = join(root, 'clone')
    await simpleGit().init(['--bare', remote])
    await simpleGit().clone(remote, clone)
    const g = simpleGit(clone)
    await g.addConfig('user.email', 't@t')
    await g.addConfig('user.name', 't')
    await g.commit('init', [], { '--allow-empty': null })
    await g.push('origin', 'HEAD:refs/heads/main')
    await g.raw(['branch', '--set-upstream-to=origin/main'])
    await config({ backend: 'git', path: clone, remote, subdir: 'lessons' })
  })

  it('commits only the lesson and pushes it', async () => {
    await writeFile(join(clone, 'stray.txt'), 'not a lesson')
    expect(await run('lessons', 'write', await lessonFile('one.md', lesson()))).toBe(0)
    expect(out.pop()).toBe('added cli-lesson as observed — committed and pushed')

    const log = await simpleGit(remote).raw(['log', '--name-only', '--format=%s', 'main', '-1'])
    expect(log).toContain('lessons: add cli-lesson')
    expect(log).toContain('lessons/cli-lesson.md')
    expect(log).not.toContain('stray.txt')
  })

  it('store info reports the resolved layout and a mismatched origin', async () => {
    await config({ backend: 'git', path: clone, remote: 'git@github.com:someone/else.git', subdir: 'lessons' })
    expect(await run('store', 'info', '--json')).toBe(0)
    const info = JSON.parse(out.pop()!)
    expect(info.lessonsDir).toBe(join(clone, 'lessons'))
    expect(info.problems.join()).toMatch(/origin is .*remote\.git, but the config names git@github\.com:someone\/else\.git/)
  })
})

describe('bin/forge', () => {
  it('exists and runs the CLI', async () => {
    const script = await readFile(join(__dirname, '..', 'bin', 'forge'), 'utf8')
    expect(script).toMatch(/src\/cli\.ts/)
  })

  it('writes all of a large --json output to a pipe before it exits', async () => {
    const lib = join(root, 'big')
    await mkdir(lib, { recursive: true })
    for (let i = 0; i < 300; i++) {
      await writeFile(join(lib, `l-${i}.md`), serializeLesson(lesson({ id: `l-${i}`, body: `Do thing ${i}. ${'x'.repeat(200)}` })))
    }
    await config({ backend: 'local', path: lib })
    // bin/forge is a sh script, which Windows cannot spawn; there, run the node process it starts.
    // Windows writes to pipes synchronously, so only Linux and macOS can lose the tail at exit:
    // there, this test is the guard.
    const [cmd, args] = process.platform === 'win32'
      ? [process.execPath, ['--import', 'tsx', join(__dirname, '..', 'src', 'cli.ts')]]
      : [join(__dirname, '..', 'bin', 'forge'), []]
    const stdout = await new Promise<string>((res, rej) =>
      execFile(cmd, [...args, 'lessons', 'list', '--json'],
        { env: { ...process.env, HOME: home, USERPROFILE: home }, maxBuffer: 1 << 24 }, (e, o) => e ? rej(e) : res(o)))
    expect(stdout.length).toBeGreaterThan(65536)
    expect(JSON.parse(stdout)).toHaveLength(300)
  }, 30000)
})

describe('skills route lesson I/O through the CLI', () => {
  const skill = (n: string) => readFile(join(__dirname, '..', 'skills', n, 'SKILL.md'), 'utf8')

  it('store, harvest, and lessons name the CLI commands they need', async () => {
    expect(await skill('store')).toMatch(/bin\/forge/)
    expect(await skill('store')).toMatch(/Never edit lesson\s+files or run git/)
    expect(await skill('harvest')).toMatch(/forge lessons write/)
    expect(await skill('lessons')).toMatch(/forge lessons write/)
    expect(await skill('lessons')).toMatch(/forge lessons retire/)
    expect(await skill('lessons')).toMatch(/forge lessons similar/)
    expect(await skill('lessons')).toMatch(/forge lessons merge/)
    expect(await skill('harvest')).toMatch(/forge lessons search/)
    expect(await skill('harvest')).toMatch(/forge lessons tags/)
  })

  it('build loads lessons for the chosen stack only', async () => {
    expect(await skill('build')).toMatch(/forge lessons list --tag skill:<concern> --stack/)
  })

  it('every phase that loads lessons says how', async () => {
    for (const n of ['architect', 'design', 'build']) expect(await skill(n), n).toMatch(/forge lessons list/)
  })
})

describe('forge companions', () => {
  // tested tags come from companions.json, so moving a pin does not break these tests
  const tested = (name: string): string => loadCompanions().find((c: { name: string }) => c.name === name).tag
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const sp = esc(tested('superpowers')), ar = esc(tested('archify')), ts = esc(tested('taste-skill'))

  it('shows each companion against the version Forge was tested with', async () => {
    lsRemote = () => { throw new Error('offline') }
    await mkdir(join(home, '.claude/plugins'), { recursive: true })
    await writeFile(join(home, '.claude/plugins/installed_plugins.json'),
      JSON.stringify({ plugins: { 'superpowers@m': [{ version: '6.0.0' }] } }))
    expect(await run('companions', '--offline')).toBe(0)
    const text = out.join('\n')
    expect(text).toMatch(new RegExp(`superpowers\\s+6\\.0\\.0\\s+tested ${sp}\\s+BEHIND`))
    expect(text).toMatch(new RegExp(`archify\\s+-\\s+tested ${ar}\\s+not installed`))
    expect(text).toMatch(/update superpowers: \/plugin/)
    out = []
    expect(await run('companions', '--json', '--offline')).toBe(0)
    expect(JSON.parse(out.join('')).find((r: { name: string }) => r.name === 'superpowers').state).toBe('behind')
  })

  it('shows upstream\'s newest release, and says when Forge was not tested with it', async () => {
    const pinned = Object.fromEntries(loadCompanions().map((c: { repo: string; tag: string; commit: string }) => [c.repo, c]))
    const asked: string[] = []
    lsRemote = (repo: string) => {
      asked.push(repo)
      const c = pinned[repo]
      if (repo === 'obra/superpowers') return `${c.commit}\trefs/tags/${c.tag}\n${'a'.repeat(40)}\trefs/tags/v99.0.0\n`
      if (repo === 'tt-a1i/archify') throw new Error('network down')
      return `${c.commit}\trefs/tags/${c.tag}\n`
    }
    expect(await run('companions')).toBe(0)
    const text = out.join('\n')
    expect(asked.length).toBe(Object.keys(pinned).length)
    expect(text).toMatch(new RegExp(`superpowers\\s+-\\s+tested ${sp}\\s+latest v99\\.0\\.0\\s+not installed`))
    expect(text).toMatch(new RegExp(`superpowers v99\\.0\\.0 is out; Forge is tested with ${sp}`))
    expect(text).toMatch(new RegExp(`taste-skill\\s+-\\s+tested ${ts}\\s+latest ${ts}`))
    expect(text).not.toMatch(new RegExp(`taste-skill ${ts} is out`))
    expect(text).toMatch(new RegExp(`archify\\s+-\\s+tested ${ar}\\s+latest \\?`))
    expect(text).toMatch(/Could not read upstream for archify \(network down\)/)
    out = []
    expect(await run('companions', '--json')).toBe(0)
    const rows = JSON.parse(out.join(''))
    expect(rows.find((r: { name: string }) => r.name === 'superpowers')).toMatchObject({ latest: 'v99.0.0', latestTested: false })
    expect(rows.find((r: { name: string }) => r.name === 'taste-skill')).toMatchObject({ latestTested: true })
  })

  it('--offline does not look upstream', async () => {
    lsRemote = () => { throw new Error('should not be called') }
    expect(await run('companions', '--offline')).toBe(0)
    expect(out.join('\n')).not.toMatch(/latest|upstream/)
  })
})

describe('forge projects', () => {
  it('add then list --json shows the project; remove drops it', async () => {
    const proj = join(root, 'My Proj')
    await mkdir(join(proj, 'docs', 'forge'), { recursive: true })
    await writeFile(join(proj, 'docs', 'forge', 'state.json'),
      JSON.stringify({ phase: 'scope', sizeClass: 'tool', approvals: {}, escalation: null }))
    expect(await run('projects', 'add', proj)).toBe(0)
    expect(await run('projects', 'list', '--json')).toBe(0)
    const listed = JSON.parse(out[out.length - 1])
    expect(listed.map((p: { name: string }) => p.name)).toEqual(['My Proj'])
    expect(listed[0].source).toEqual(['registry'])
    expect(await run('projects', 'remove', proj)).toBe(0)
    out.length = 0
    expect(await run('projects', 'list', '--json')).toBe(0)
    expect(JSON.parse(out[0])).toEqual([])
  })

  it('add does not register an eval run\'s throwaway project (FORGE_EVAL)', async () => {
    const proj = join(root, 'eval-proj')
    await mkdir(proj, { recursive: true })
    process.env.FORGE_EVAL = '1'
    try { expect(await run('projects', 'add', proj)).toBe(0) } finally { delete process.env.FORGE_EVAL }
    expect(out.join('\n')).toMatch(/not registered.*eval run/)
    out.length = 0
    expect(await run('projects', 'list', '--json')).toBe(0)
    expect(JSON.parse(out[0])).toEqual([])
  })

  it('roots add, list and remove edit dashboard.projectRoots and keep the store', async () => {
    const file = join(home, '.claude', 'forge', 'config.json')
    await mkdir(join(home, '.claude', 'forge'), { recursive: true })
    await writeFile(file, JSON.stringify({ store: { backend: 'local', path: '~/lessons' }, extra: 1 }))
    const dir = join(root, 'code')
    expect(await run('projects', 'roots', 'add', dir)).toBe(0)
    expect(await run('projects', 'roots', 'add', dir)).toBe(0)
    let saved = JSON.parse(await readFile(file, 'utf8'))
    expect(saved.dashboard.projectRoots).toEqual([dir])
    expect(saved.store).toEqual({ backend: 'local', path: '~/lessons' })
    expect(saved.extra).toBe(1)
    out.length = 0
    expect(await run('projects', 'roots', 'list')).toBe(0)
    expect(out).toEqual([dir])
    expect(await run('projects', 'roots', 'remove', dir)).toBe(0)
    saved = JSON.parse(await readFile(file, 'utf8'))
    expect(saved.dashboard.projectRoots).toEqual([])
  })

  it.runIf(process.platform === 'win32')('roots add expands ~ written with a backslash, as cmd and PowerShell pass it', async () => {
    expect(await run('projects', 'roots', 'add', '~\\code')).toBe(0)
    const saved = JSON.parse(await readFile(join(home, '.claude', 'forge', 'config.json'), 'utf8'))
    expect(saved.dashboard.projectRoots).toEqual([join(home, 'code')])
  })

  it('usage lists the roots commands', async () => {
    out.length = 0
    await run('help')
    expect(out.join('\n') + err.join('\n')).toContain('forge projects roots add|remove <dir>')
  })

  it('roots add with no config file writes one the store can still load', async () => {
    const dir = join(root, 'code')
    expect(await run('projects', 'roots', 'add', dir)).toBe(0)
    const saved = JSON.parse(await readFile(join(home, '.claude', 'forge', 'config.json'), 'utf8'))
    expect(saved.store.backend).toBe('local')
    expect(saved.dashboard.projectRoots).toEqual([dir])
  })
})

describe('forge review', () => {
  const git = () => simpleGit(root)
  const sha7 = async () => (await git().revparse(['HEAD'])).trim().slice(0, 7)
  async function initRepo() {
    await git().init()
    await git().addConfig('user.email', 't@example.com')
    await git().addConfig('user.name', 't')
    await git().addConfig('commit.gpgsign', 'false')
    await writeFile(join(root, 'a.txt'), 'a')
    await git().add('a.txt')
    await git().commit('first')
  }
  const finding = (over: object = {}) => ({ severity: 'WARN', where: 'a.txt:1', what: 'x', rule: 'r', ...over })
  async function findingsFile(list: unknown = [finding()]) {
    await writeFile(join(root, 'f.json'), JSON.stringify(list))
    return join(root, 'f.json')
  }
  const markArgs = (file: string, over: Record<string, string> = {}) => {
    const f: Record<string, string> = { '--verdict': 'changes', '--intent': 'aligned', '--source': 'issue #1', '--base': 'abc', '--panel': 'backend,qa', '--findings': file, ...over }
    return ['review', 'mark', ...Object.entries(f).flatMap(([k, v]) => v === '' ? [] : [k, v])]
  }
  beforeEach(initRepo)

  it('status says not reviewed, with exit 0', async () => {
    expect(await run('review', 'status')).toBe(0)
    expect(out.join('\n')).toBe('not reviewed')
  })

  it('status says pass, changes requested, and misaligned at the reviewed HEAD', async () => {
    expect(await run(...markArgs(await findingsFile([]), { '--verdict': 'pass' }))).toBe(0)
    out.length = 0
    expect(await run('review', 'status')).toBe(0)
    expect(out.join('\n')).toBe(`reviewed: pass at ${await sha7()}`)

    await writeFile(join(root, 'b.txt'), 'b'); await git().add('b.txt'); await git().commit('second')
    expect(await run(...markArgs(await findingsFile([finding({ severity: 'BLOCK' })])))).toBe(0)
    out.length = 0
    await run('review', 'status')
    expect(out.join('\n')).toBe(`reviewed: changes requested at ${await sha7()} (1 blocking)`)

    await writeFile(join(root, 'c.txt'), 'c'); await git().add('c.txt'); await git().commit('third')
    expect(await run('review', 'mark', '--verdict', 'misaligned', '--intent', 'misaligned', '--source', 'none', '--base', 'abc')).toBe(0)
    out.length = 0
    await run('review', 'status')
    expect(out.join('\n')).toBe(`reviewed: misaligned at ${await sha7()}`)
  })

  it('status says stale when HEAD moved past the review, and --json prints the status', async () => {
    await run(...markArgs(await findingsFile()))
    const reviewed = await sha7()
    await writeFile(join(root, 'b.txt'), 'b'); await git().add('b.txt'); await git().commit('second')
    out.length = 0
    expect(await run('review', 'status')).toBe(0)
    expect(out.join('\n')).toBe(`stale: last review at ${reviewed}, HEAD is ${await sha7()}`)
    out.length = 0
    await run('review', 'status', '--json')
    const j = JSON.parse(out.join('\n'))
    expect(j.marker).toBeNull()
    expect(j.latest.verdict).toBe('changes')
    expect(j.carried).toBe(false)
  })

  it('status carries a review over when only lessons and context changed since', async () => {
    expect(await run(...markArgs(await findingsFile([]), { '--verdict': 'pass' }))).toBe(0)
    const reviewed = await sha7()
    await mkdir(join(root, 'docs/context'), { recursive: true })
    await mkdir(join(root, '.claude/skills/backend'), { recursive: true })
    await writeFile(join(root, 'docs/context/status.md'), 's')
    await writeFile(join(root, '.claude/skills/backend/SKILL.md'), 'k')
    await git().add(['docs/context/status.md', '.claude/skills/backend/SKILL.md']); await git().commit('harvest')
    out.length = 0
    expect(await run('review', 'status')).toBe(0)
    expect(out.join('\n')).toBe(`reviewed: pass at ${reviewed} (only lessons and context changed since)`)
    out.length = 0
    await run('review', 'status', '--json')
    expect(JSON.parse(out.join('\n'))).toMatchObject({ carried: true, marker: { verdict: 'pass' } })

    await writeFile(join(root, 'b.txt'), 'b'); await git().add('b.txt'); await git().commit('code')
    out.length = 0
    await run('review', 'status')
    expect(out.join('\n')).toBe(`stale: last review at ${reviewed}, HEAD is ${await sha7()}`)
  })

  it('mark counts blocks and warns, defaults outcome to open, takes repeated --test and a --report, and prints the path', async () => {
    await writeFile(join(root, 'rep.md'), '# report')
    const file = await findingsFile([finding({ severity: 'BLOCK' }), finding()])
    expect(await run(...markArgs(file), '--test', 'unit=passed', '--test', 'e2e=not run', '--report', join(root, 'rep.md'))).toBe(0)
    const path = out.join('\n').trim()
    expect(path.endsWith('.json')).toBe(true)
    const m = JSON.parse(await readFile(path, 'utf8'))
    expect(m).toMatchObject({ blocks: 1, warns: 1, panel: ['backend', 'qa'], tests: { unit: 'passed', e2e: 'not run' }, intentSource: 'issue #1', base: 'abc' })
    expect(m.findings.every((f: { outcome: string }) => f.outcome === 'open')).toBe(true)
    expect(await readFile(path.replace(/\.json$/, '.md'), 'utf8')).toBe('# report')
  })

  it('mark names the bad or missing flag in a usage error', async () => {
    const file = await findingsFile()
    for (const [over, flag] of [
      [{ '--verdict': '' }, '--verdict'], [{ '--verdict': 'maybe' }, '--verdict'],
      [{ '--intent': '' }, '--intent'], [{ '--intent': 'meh' }, '--intent'],
      [{ '--source': '' }, '--source'], [{ '--base': '' }, '--base'],
    ] as [Record<string, string>, string][]) {
      err.length = 0
      expect(await run(...markArgs(file, over))).toBe(2)
      expect(err.join('\n')).toContain(flag)
    }
    err.length = 0
    expect(await run(...markArgs(file), '--test', 'unit=flaky')).toBe(2)
    expect(err.join('\n')).toContain('--test')
    await writeFile(join(root, 'obj.json'), '{"a":1}')
    err.length = 0
    expect(await run(...markArgs(join(root, 'obj.json')))).toBe(2)
    expect(err.join('\n')).toContain('--findings')
  })

  it('findings lists each marker, and --unharvested drops it after done', async () => {
    await run(...markArgs(await findingsFile([finding({ lessonId: 'les-1' })])))
    const s = await sha7()
    out.length = 0
    expect(await run('review', 'findings', '--unharvested')).toBe(0)
    const text = out.join('\n')
    expect(text).toContain(s)
    expect(text).toContain('WARN')
    expect(text).toContain('a.txt:1')
    expect(text).toContain('open')
    expect(text).toContain('lesson id: les-1')

    const full = (await git().revparse(['HEAD'])).trim()
    out.length = 0
    expect(await run('review', 'done', full)).toBe(0)
    expect(out.join('\n')).toBe(`1 review of ${s} marked harvested`)
    out.length = 0
    await run('review', 'findings', '--unharvested')
    expect(out.join('\n')).toBe('no findings')
    out.length = 0
    await run('review', 'findings', '--json')
    expect(JSON.parse(out.join('\n'))[0].harvested).not.toBeNull()
  })

  it('done needs a sha, and an unknown review command is a usage error', async () => {
    expect(await run('review', 'done')).toBe(2)
    err.length = 0
    expect(await run('review', 'done', await sha7())).toBe(2)
    expect(err.join('\n')).toContain('done')
    expect(await run('review', 'bogus')).toBe(2)
  })
})

describe('forge adopt', () => {
  const git = () => simpleGit(root)
  beforeEach(async () => {
    await git().init()
    await git().addConfig('user.email', 't@example.com')
    await git().addConfig('user.name', 't')
    await git().addConfig('commit.gpgsign', 'false')
    await writeFile(join(root, 'a.txt'), 'a')
    await git().add('a.txt')
    await git().commit('first')
  })
  // items files live in .git so they do not dirty the work tree
  async function items(list: unknown = [{ id: 'docs', title: 'Documents' }, { id: 'skills', title: 'Skills' }, { id: 'claude-md', title: 'CLAUDE.md' }], name = 'items.json') {
    const p = join(root, '.git', name)
    await writeFile(p, typeof list === 'string' ? list : JSON.stringify(list))
    return p
  }
  const text = () => out.join('\n')

  it('status says not started', async () => {
    expect(await run('adopt', 'status')).toBe(0)
    expect(text()).toBe('adopt: not started')
  })

  it('status says surveyed and names the survey path', async () => {
    const dir = await adoptDir(root)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'survey.md'), 's')
    expect(await run('adopt', 'status')).toBe(0)
    expect(text()).toBe(`adopt: surveyed (survey at ${join(dir, 'survey.md')})`)
  })

  it('status says documents approved, no plan yet', async () => {
    const dir = await adoptDir(root)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'survey.md'), 's')
    await mkdir(join(root, 'docs', 'forge'), { recursive: true })
    await writeFile(join(root, 'docs', 'forge', 'state.json'), JSON.stringify({
      phase: 'scope', sizeClass: 'throwaway', hasUI: false, origin: 'adopted', escalation: null, approvals: { scope: '2026-12-21' },
    }))
    expect(await run('adopt', 'status')).toBe(0)
    expect(text()).toBe('adopt: documents approved, no plan yet')
  })

  it('status says planned, then building, then done', async () => {
    expect(await run('adopt', 'plan', await items())).toBe(0)
    out.length = 0
    expect(await run('adopt', 'status')).toBe(0)
    expect(text()).toBe('adopt: planned, 3 items, next docs')
    expect(await run('adopt', 'done', 'docs')).toBe(0)
    out.length = 0
    expect(await run('adopt', 'status')).toBe(0)
    expect(text()).toBe('adopt: building, 1 of 3 done, next skills — Skills')
    await run('adopt', 'skip', 'skills')
    await run('adopt', 'done', 'claude-md')
    out.length = 0
    expect(await run('adopt', 'status')).toBe(0)
    expect(text()).toBe('adopt: done, 3 items')
  })

  it('status --json carries stage, next and counts', async () => {
    await run('adopt', 'plan', await items())
    await run('adopt', 'done', 'docs')
    await run('adopt', 'skip', 'skills')
    out.length = 0
    expect(await run('adopt', 'status', '--json')).toBe(0)
    const j = JSON.parse(text())
    expect(j.stage).toBe('building')
    expect(j.next.id).toBe('claude-md')
    expect(j.counts).toEqual({ done: 1, skipped: 1, pending: 1, total: 3 })
  })

  it('status reports a problem and still exits 0', async () => {
    const dir = await adoptDir(root)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'progress.md'), '- [oops] a — b\n')
    expect(await run('adopt', 'status')).toBe(0)
    expect(text()).toMatch(/^adopt: problem — .*line 1/)
  })

  it('plan with a bad id exits 2 and names id', async () => {
    expect(await run('adopt', 'plan', await items([{ id: 'Bad Id', title: 'x' }]))).toBe(2)
    expect(err.join('\n')).toContain('id')
  })

  it('plan refuses malformed items, duplicate ids and a missing file', async () => {
    expect(await run('adopt', 'plan', await items('not json'))).toBe(2)
    expect(await run('adopt', 'plan', await items({ id: 'a', title: 'b' }))).toBe(2)
    expect(await run('adopt', 'plan', await items([{ id: 'a' }]))).toBe(2)
    expect(await run('adopt', 'plan', await items([{ id: 'a', title: 'x' }, { id: 'a', title: 'y' }]))).toBe(2)
    expect(await run('adopt', 'plan', join(root, '.git', 'nope.json'))).toBe(2)
    expect(await run('adopt', 'plan')).toBe(2)
  })

  it('plan twice exits 2 the second time and passes with --replace', async () => {
    const p = await items()
    expect(await run('adopt', 'plan', p)).toBe(0)
    expect(await run('adopt', 'plan', p)).toBe(2)
    expect(await run('adopt', 'plan', p, '--replace')).toBe(0)
  })

  it('done and skip need a plan and a known id', async () => {
    expect(await run('adopt', 'done', 'docs')).toBe(2)
    expect(err.join('\n')).toContain('forge adopt plan')
    await run('adopt', 'plan', await items())
    err.length = 0
    expect(await run('adopt', 'done', 'nope')).toBe(2)
    expect(err.join('\n')).toContain('nope')
    expect(await run('adopt', 'skip', 'nope')).toBe(2)
    expect(await run('adopt', 'done')).toBe(2)
  })

  it('count --json has count, excluded, threshold and over', async () => {
    await writeFile(join(root, 'main.go'), 'package main')
    await git().add('main.go')
    expect(await run('adopt', 'count', '--json')).toBe(0)
    const j = JSON.parse(text())
    expect(Object.keys(j).sort()).toEqual(['count', 'excluded', 'over', 'threshold'])
    expect(j).toMatchObject({ count: 1, excluded: 0, threshold: 1500, over: false })
  })

  async function twoGoFiles() {
    for (const f of ['main.go', 'b.go']) { await writeFile(join(root, f), 'package x'); await git().add(f) }
  }

  it('count reads adopt.graphThreshold from an adopt-only .forge.json', async () => {
    await twoGoFiles()
    await writeFile(join(root, '.forge.json'), JSON.stringify({ adopt: { graphThreshold: 1 } }))
    expect(await run('adopt', 'count', '--json')).toBe(0)
    expect(JSON.parse(text())).toMatchObject({ count: 2, threshold: 1, over: true })
    expect(err).toEqual([])
    out.length = 0
    expect(await run('adopt', 'count')).toBe(0)
    expect(text()).toMatch(/2 source files .*threshold 1: over/)
  })

  it('count reads adopt.graphThreshold beside a store', async () => {
    await twoGoFiles()
    await writeFile(join(root, '.forge.json'), JSON.stringify({ store: { backend: 'local', path: join(root, 'lessons') }, adopt: { graphThreshold: 1 } }))
    expect(await run('adopt', 'count', '--json')).toBe(0)
    expect(JSON.parse(text())).toMatchObject({ threshold: 1, over: true })
  })

  it('count warns on stderr about a .forge.json that does not parse, and uses the default', async () => {
    await twoGoFiles()
    await writeFile(join(root, '.forge.json'), '{ nope')
    expect(await run('adopt', 'count', '--json')).toBe(0)
    expect(JSON.parse(text())).toMatchObject({ threshold: 1500, over: false })
    expect(err.join('\n')).toContain('.forge.json')
  })

  it('status --json names the survey, or null', async () => {
    await run('adopt', 'status', '--json')
    expect(JSON.parse(text()).survey).toBeNull()
    out.length = 0
    const dir = await adoptDir(root)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'survey.md'), 's')
    await run('adopt', 'status', '--json')
    expect(JSON.parse(text()).survey).toBe(join(dir, 'survey.md'))
  })

  it('check-command refuses a deploy and allows a test', async () => {
    expect(await run('adopt', 'check-command', 'make deploy')).toBe(1)
    expect(text()).toMatch(/^unsafe: .*deploy/)
    out.length = 0
    expect(await run('adopt', 'check-command', 'go test ./...')).toBe(0)
    expect(text()).toBe('safe')
    expect(await run('adopt', 'check-command')).toBe(2)
  })

  const runStdin = (input: string, ...argv: string[]) =>
    main(['adopt', 'check-command', ...argv], { ...io(), stdin: async () => input })

  it.each(['go test ./...', 'make deploy', 'npx tsc --noEmit', 'npx --no-install tsc --noEmit', 'go test $(echo x)', 'npm test && git push'])(
    'check-command --stdin classifies %s like the argument form', async cmd => {
      const argvCode = await run('adopt', 'check-command', cmd)
      const argvOut = text()
      out.length = 0
      expect(await runStdin(`${cmd}\n`, '--stdin')).toBe(argvCode)
      expect(text()).toBe(argvOut)
    })

  it('check-command --stdin trims one trailing newline only', async () => {
    expect(await runStdin('go test ./...\r\n', '--stdin')).toBe(0)
    expect(await runStdin('go test ./...\n\n', '--stdin')).toBe(1)
    expect(text()).toContain('newline')
  })

  it('check-command --stdin refuses empty input, a NUL, and an argument too (exit 2)', async () => {
    expect(await runStdin('', '--stdin')).toBe(2)
    expect(await runStdin('\n', '--stdin')).toBe(2)
    expect(await runStdin('go test\0 ./...', '--stdin')).toBe(2)
    expect(err.join('\n')).toContain('NUL')
    expect(await runStdin('go test ./...', '--stdin', 'go test ./...')).toBe(2)
  })

  it('check-command --stdin from a real pipe refuses $(…) and backticks without running them', async () => {
    const cli = join(__dirname, '..', 'src', 'cli.ts')
    const tsx = join(__dirname, '..', 'node_modules', 'tsx', 'dist', 'cli.mjs')
    const pipe = (input: string) => new Promise<{ code: number | null; stdout: string }>((res, rej) => {
      // no shell: the command reaches forge as bytes on stdin
      const child = spawn(process.execPath, [tsx, cli, 'adopt', 'check-command', '--stdin'], { cwd: root, shell: false })
      let stdout = ''
      child.stdout.on('data', d => { stdout += d })
      child.on('error', rej)
      child.on('close', code => res({ code, stdout }))
      child.stdin.end(input)
    })
    const a = await pipe('go test $(touch pwned-a) ./...\n')
    expect(a.code).toBe(1)
    expect(a.stdout).toMatch(/^unsafe: .*\$\(/)
    const b = await pipe('go test `touch pwned-b` ./...\n')
    expect(b.code).toBe(1)
    expect(b.stdout).toMatch(/^unsafe: .*`/)
    expect(existsSync(join(root, 'pwned-a'))).toBe(false)
    expect(existsSync(join(root, 'pwned-b'))).toBe(false)
    const c = await pipe('go test ./...\n')
    expect(c.code).toBe(0)
    expect(c.stdout.trim()).toBe('safe')
  }, 30000)

  it('an unknown adopt command is a usage error', async () => {
    expect(await run('adopt', 'bogus')).toBe(2)
    expect(await run('adopt')).toBe(2)
  })
})

describe('forge adopt outside a git repository', () => {
  it('status reports the problem and exits 0, in text and in --json', async () => {
    // root is a fresh temp folder, not a git repository
    expect(await run('adopt', 'status')).toBe(0)
    expect(out.join('\n')).toBe('adopt: problem — not a git repository')
    out.length = 0
    expect(await run('adopt', 'status', '--json')).toBe(0)
    expect(JSON.parse(out.join('\n'))).toMatchObject({ stage: 'none', next: null, problem: 'not a git repository', survey: null })
  })

  it('status reports any other git error by its own message, and exits 0', async () => {
    // a folder that does not exist: simple-git refuses it with a message that is not "not a git repository"
    const gone = join(root, 'no-such-folder')
    const code = await main(['adopt', 'status'], { ...io(), cwd: gone })
    expect(code).toBe(0)
    const line = out.join('\n')
    expect(line).toMatch(/^adopt: problem — \S/)
    expect(line).not.toBe('adopt: problem — not a git repository')
    out.length = 0
    expect(await main(['adopt', 'status', '--json'], { ...io(), cwd: gone })).toBe(0)
    const j = JSON.parse(out.join('\n'))
    expect(j.problem).toBe(line.replace('adopt: problem — ', ''))
    expect(j).toMatchObject({ stage: 'none', next: null, survey: null })
  })
})

describe('forge companions upgrade', () => {
  const entries = (): any[] => loadCompanions()
  const taste = () => entries().find(c => c.name === 'taste-skill')
  const withRunners = (over: object) => ({ ...io(), ...over })

  it('refuses an unknown name and lists the known ones', async () => {
    expect(await main(['companions', 'upgrade', 'nope'], withRunners({ runCli: async () => '', runNpx: async () => '' }))).toBe(1)
    expect(err.join('\n')).toMatch(/unknown companion: nope; known: superpowers, .*taste-skill/)
    err = []
    expect(await main(['companions', 'upgrade'], withRunners({}))).toBe(1)
    expect(err.join('\n')).toMatch(/unknown companion: \(none\); known: /)
  })

  it('says when the needed program is missing', async () => {
    expect(await main(['companions', 'upgrade', 'taste-skill'], withRunners({ runCli: null }))).toBe(1)
    expect(err.join('\n')).toMatch(/claude CLI not found/)
  })

  const installTaste = async (version: string, id = 'taste-skill@taste-skill') => {
    await mkdir(join(home, '.claude/plugins'), { recursive: true })
    await writeFile(join(home, '.claude/plugins/installed_plugins.json'), JSON.stringify({ plugins: { [id]: [{ version }] } }))
  }
  const refused = async (version: string, id?: string) => {
    const calls: string[][] = []
    await installTaste(version, id)
    expect(await main(['companions', 'upgrade', 'taste-skill'], withRunners({ runCli: async (a: string[]) => { calls.push(a); return '' } }))).toBe(1)
    expect(calls).toEqual([])
    expect(out).toEqual([])
    return err.join('\n')
  }

  it('runs nothing when already at the tested version, and names the update command', async () => {
    const text = await refused(taste().tag.replace(/^v/, ''))
    expect(text).toContain(`Nothing was run: taste-skill is already at the tested ${taste().tag}.`)
    expect(text).toContain(`To update it yourself: ${taste().update}`)
  })

  it('runs nothing when newer than tested', async () => {
    expect(await refused('99.0.0')).toContain(`Nothing was run: taste-skill 99.0.0 is newer than the tested ${taste().tag}.`)
  })

  it('runs nothing when installed from another source', async () => {
    expect(await refused('0.0.1', 'taste-skill@other')).toContain('Nothing was run: taste-skill is installed from another source (taste-skill@other).')
  })

  it('runs the steps, prints their output, then the result', async () => {
    const t = taste()
    const calls: string[][] = []
    lsRemote = () => `${t.commit}\trefs/tags/${t.tag}\n`
    const runCli = async (a: string[]) => {
      calls.push(a)
      if (a[1] === 'install') {
        await mkdir(join(home, '.claude/plugins'), { recursive: true })
        await writeFile(join(home, '.claude/plugins/installed_plugins.json'),
          JSON.stringify({ plugins: { 'taste-skill@taste-skill': [{ version: t.tag.replace(/^v/, '') }] } }))
      }
      return 'ok'
    }
    expect(await main(['companions', 'upgrade', 'taste-skill'], withRunners({ runCli, checkoutHead: async () => t.commit }))).toBe(0)
    expect(calls.length).toBe(3)
    const text = out.join('\n')
    expect(text).toContain('$ claude plugin install taste-skill@taste-skill')
    expect(text).toMatch(/Now at .*\. Start a new Claude Code session to load it\.$/)
    expect(text.indexOf('$ claude plugin')).toBeLessThan(text.indexOf('Now at'))
  })

  it('exits 1 with the output when a step fails', async () => {
    const t = taste()
    lsRemote = () => `${t.commit}\trefs/tags/${t.tag}\n`
    const runCli = async (a: string[]) => { if (a[1] === 'install') throw new Error('boom'); return '' }
    expect(await main(['companions', 'upgrade', 'taste-skill'], withRunners({ runCli, checkoutHead: async () => t.commit }))).toBe(1)
    expect(err.join('\n')).toMatch(/boom/)
  })
})
