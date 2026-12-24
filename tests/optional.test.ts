import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { request } from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkPin, cliRunner, gitCheckoutHead, commandLine, installOptional, loadOptional, optionalRows, type OptionalPlugin, type RunCli } from '../src/optional.js'
import { startDashboard } from '../src/dashboard/server.js'
import { main } from '../src/cli.js'

let tmp: string, home: string

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'forge-optional-'))
  home = join(tmp, 'home')
  await mkdir(join(home, '.claude', 'plugins'), { recursive: true })
})
afterEach(async () => { await rm(tmp, { recursive: true, force: true }) })

const installedAs = (plugins: Record<string, unknown>) =>
  writeFile(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins }))

// what GitHub answers for the pinned tag: no network in these tests
const CM_PIN = loadOptional().find(p => p.name === 'context-mode')!.pin!
const TAG_LISTING = `${CM_PIN.commit}\trefs/tags/${CM_PIN.tag}\n`

const PLUGIN: OptionalPlugin = {
  name: 'demo', repo: 'o/demo', plugin: 'demo@demo', why: 'w',
  install: [['plugin', 'marketplace', 'add', 'o/demo'], ['plugin', 'install', 'demo@demo']],
}

describe('optional plugins: the pin check', () => {
  const C = 'a'.repeat(40), OTHER = 'b'.repeat(40)
  const pinned: OptionalPlugin = { ...PLUGIN, pin: { tag: 'v1.2.3', commit: C, checked: '2026-12-24' } }
  const okRun: RunCli = async () => 'ok'
  const atPin = async () => C

  it('installs when the tag still names the recorded commit, and asks only for that tag', async () => {
    const asked: unknown[] = []
    const ran: string[][] = []
    const looked: string[] = []
    await installOptional(pinned, async a => { ran.push(a); return 'ok' }, async (...a) => { asked.push(a); return `${C}\trefs/tags/v1.2.3\n` }, async m => { looked.push(m); return C })
    expect(asked).toEqual([['o/demo', [], ['refs/tags/v1.2.3', 'refs/tags/v1.2.3^{}', 'refs/heads/v1.2.3']]])
    expect(looked).toEqual(['demo'])
    expect(ran).toHaveLength(2)
  })

  it('checks an annotated tag by the commit it points to', async () => {
    await expect(checkPin(pinned, async () => `${OTHER}\trefs/tags/v1.2.3\n${C}\trefs/tags/v1.2.3^{}\n`)).resolves.toBeUndefined()
  })

  it('refuses, and runs no step, when the tag was moved', async () => {
    const ran: string[][] = []
    await expect(installOptional(pinned, async a => { ran.push(a); return '' }, async () => `${OTHER}\trefs/tags/v1.2.3\n`))
      .rejects.toThrow(/now names b{40}, not the reviewed commit a{40}; not installing/)
    expect(ran).toEqual([])
  })

  it('refuses when the tag is gone, or when the remote cannot be asked', async () => {
    await expect(checkPin(pinned, async () => '')).rejects.toThrow(/has no tag v1\.2\.3/)
    await expect(installOptional(pinned, okRun, async () => { throw new Error('network down') }, atPin)).rejects.toThrow(/could not check o\/demo tag v1\.2\.3.*network down/)
  })

  it('refuses when a branch has the tag\'s name', async () => {
    await expect(checkPin(pinned, async () => `${C}\trefs/tags/v1.2.3\n${OTHER}\trefs/heads/v1.2.3\n`)).rejects.toThrow(/branch named v1\.2\.3/)
  })

  it('refuses before the install step when the checkout is not at the pinned commit (tag moved after the check)', async () => {
    const ran: string[][] = []
    await expect(installOptional(pinned, async a => { ran.push(a); return 'ok' }, async () => `${C}\trefs/tags/v1.2.3\n`, async () => OTHER))
      .rejects.toThrow(/checkout is at b{40}, not the reviewed commit a{40}/)
    expect(ran.map(a => a[1])).toEqual(['marketplace'])
  })

  it('refuses when the marketplace was already added from another ref, and says how to fix it', async () => {
    const ran: string[][] = []
    const run: RunCli = async a => { ran.push(a); if (a[2] === 'add') throw new Error('already added'); return 'ok' }
    await expect(installOptional(pinned, run, async () => `${C}\trefs/tags/v1.2.3\n`, async () => OTHER))
      .rejects.toThrow(/claude plugin marketplace remove demo/)
    expect(ran).toHaveLength(1)
    await expect(installOptional(pinned, run, async () => `${C}\trefs/tags/v1.2.3\n`, async () => null)).rejects.toThrow(/an unknown commit/)
  })

  it('reads the checkout from known_marketplaces.json and asks git for its HEAD', async () => {
    const home = join(tmp, 'mp-home') // under tmp: afterEach removes it even when an expect fails
    const repo = join(home, 'mp')
    await mkdir(repo, { recursive: true })
    const git = (...a: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', ...a], { encoding: 'utf8' }).trim()
    git('init', '-q'); git('commit', '-q', '--allow-empty', '-m', 'x')
    await mkdir(join(home, '.claude', 'plugins'), { recursive: true })
    await writeFile(join(home, '.claude', 'plugins', 'known_marketplaces.json'), JSON.stringify({ demo: { installLocation: repo } }))
    expect(await gitCheckoutHead(home)('demo')).toBe(git('rev-parse', 'HEAD'))
    expect(await gitCheckoutHead(home)('other')).toBeNull()
  })

  it('skips the check for a plugin with no pin', async () => {
    await expect(installOptional(PLUGIN, okRun, async () => { throw new Error('not called') })).resolves.toContain('ok')
  })
})

describe('optional plugins: the list', () => {
  it('lists context-mode with fixed claude plugin steps', () => {
    const cm = loadOptional().find(p => p.name === 'context-mode')!
    expect(cm.plugin).toBe('context-mode@context-mode')
    expect(cm.install).toEqual([
      ['plugin', 'marketplace', 'add', 'mksglu/context-mode#v2.2.24'],
      ['plugin', 'install', 'context-mode@context-mode'],
    ])
    expect(commandLine(cm)).toBe('claude plugin marketplace add mksglu/context-mode#v2.2.24 && claude plugin install context-mode@context-mode')
  })

  it('every step is a claude plugin subcommand with plain arguments', () => {
    for (const p of loadOptional()) {
      for (const step of p.install) {
        expect(step[0], p.name).toBe('plugin')
        for (const a of step) expect(a, p.name).toMatch(/^[\w@./#-]+$/)
      }
    }
  })

  it('adds every marketplace at the pinned tag it records', () => {
    for (const p of loadOptional()) {
      for (const step of p.install.filter(s => s[1] === 'marketplace' && s[2] === 'add')) {
        expect(p.pin?.tag, p.name).toMatch(/^v\d+\.\d+\.\d+$/)
        expect(p.pin?.commit, p.name).toMatch(/^[0-9a-f]{40}$/)
        expect(step[3], p.name).toBe(`${p.repo}#${p.pin!.tag}`)
      }
    }
  })

  it('is not installed when Claude Code has no record of it', () => {
    expect(optionalRows(home).find(r => r.name === 'context-mode')).toMatchObject({ state: 'not installed', installed: null })
  })

  it('is installed, with its version, when the record has it (array and object layouts)', async () => {
    await installedAs({ 'context-mode@context-mode': [{ version: '1.0.89' }] })
    expect(optionalRows(home).find(r => r.name === 'context-mode')).toMatchObject({ state: 'installed', installed: '1.0.89' })
    await installedAs({ 'context-mode@context-mode': { scope: 'user' } })
    expect(optionalRows(home).find(r => r.name === 'context-mode')).toMatchObject({ state: 'installed', installed: null })
  })
})

describe('optional plugins: installing', () => {
  it('runs the steps in order and returns their output', async () => {
    const calls: string[][] = []
    const out = await installOptional(PLUGIN, async a => { calls.push(a); return `ok ${a[1]}` })
    expect(calls).toEqual(PLUGIN.install)
    expect(out).toContain('$ claude plugin install demo@demo')
    expect(out).toContain('ok install')
  })

  it('goes on when adding the marketplace fails but installing works (already added)', async () => {
    const out = await installOptional(PLUGIN, async a => {
      if (a[1] === 'marketplace') throw new Error('marketplace already exists')
      return 'installed'
    })
    expect(out).toMatch(/skipped: marketplace already exists/)
    expect(out).toMatch(/installed/)
  })

  it('fails when the install step fails', async () => {
    await expect(installOptional(PLUGIN, async a => {
      if (a[1] === 'install') throw new Error('exited with code 1: not found')
      return ''
    })).rejects.toThrow(/not found/)
  })

  it('has no runner when no claude binary exists', () => {
    expect(cliRunner({ platform: 'linux', env: { PATH: '/nowhere' }, exists: () => false, npmRoot: () => null, where: () => [] })).toBeNull()
  })
})

describe('forge optional', () => {
  let out: string[], err: string[]
  const io = (runCli?: RunCli | null) => ({ home, cwd: tmp, out: (s: string) => out.push(s), err: (s: string) => err.push(s), runCli, lsRemote: () => TAG_LISTING, checkoutHead: async () => CM_PIN.commit })
  beforeEach(() => { out = []; err = [] })

  it('shows each plugin and how to install it', async () => {
    expect(await main(['optional'], io(null))).toBe(0)
    const text = out.join('\n')
    expect(text).toMatch(/context-mode\s+not installed/)
    expect(text).toMatch(/forge optional install context-mode/)
  })

  it('installs through the runner with the fixed steps', async () => {
    const calls: string[][] = []
    expect(await main(['optional', 'install', 'context-mode'], io(async a => { calls.push(a); return '' }))).toBe(0)
    expect(calls.map(c => c.join(' '))).toEqual(['plugin marketplace add mksglu/context-mode#v2.2.24', 'plugin install context-mode@context-mode'])
    expect(out.join('\n')).toMatch(/new Claude Code session/)
  })

  it('refuses an unknown name and a missing claude CLI', async () => {
    expect(await main(['optional', 'install', 'nope'], io(async () => ''))).toBe(1)
    expect(err.join('\n')).toMatch(/unknown optional plugin: nope/)
    err = []
    expect(await main(['optional', 'install', 'context-mode'], io(null))).toBe(1)
    expect(err.join('\n')).toMatch(/claude CLI not found.*claude plugin install context-mode@context-mode/)
  })
})

describe('dashboard: optional plugins', () => {
  let dash: Awaited<ReturnType<typeof startDashboard>> | null = null
  afterEach(async () => { await dash?.close(); dash = null })

  async function start(runCli?: RunCli | null) {
    const lib = join(tmp, 'lib')
    await mkdir(lib, { recursive: true })
    await mkdir(join(home, '.claude', 'forge'), { recursive: true })
    await writeFile(join(home, '.claude', 'forge', 'config.json'), JSON.stringify({ store: { backend: 'local', path: lib } }))
    const sync = { status: () => ({ state: 'idle' as const, at: null, error: null }), start: () => Promise.resolve() }
    dash = await startDashboard({ home, staticDir: join(tmp, 'static'), runClaude: null, sync, lsRemote: async () => TAG_LISTING, checkoutHead: async () => CM_PIN.commit, runCli })
  }

  function send(path: string, method = 'GET', body?: unknown): Promise<{ status: number; json: () => any }> {
    const headers: Record<string, string> = { host: `127.0.0.1:${dash!.port}`, 'x-forge-token': dash!.token }
    const payload = body === undefined ? undefined : JSON.stringify(body)
    if (payload) headers['content-type'] = 'application/json'
    return new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: dash!.port, path, method, headers }, res => {
        let text = ''
        res.setEncoding('utf8').on('data', d => { text += d }).on('end', () => resolve({ status: res.statusCode!, json: () => JSON.parse(text) }))
      })
      req.on('error', reject)
      req.end(payload)
    })
  }

  it('overview lists the optional plugins and whether Install works', async () => {
    await start(null)
    const o = (await send('/api/overview')).json()
    expect(o.optional.find((r: any) => r.name === 'context-mode')).toMatchObject({ state: 'not installed' })
    expect(o.installAvailable).toBe(false)
  })

  it('installs by name with the fixed steps; other body fields never reach the command', async () => {
    const calls: string[][] = []
    await start(async a => {
      calls.push(a)
      if (a[1] === 'install') await installedAs({ 'context-mode@context-mode': [{ version: '2.2.24' }] })
      return 'done'
    })
    const res = await send('/api/optional/install', 'POST', { name: 'context-mode', install: [['plugin', 'install', 'evil@evil']] })
    expect(res.status).toBe(200)
    expect(calls.map(c => c.join(' '))).toEqual(['plugin marketplace add mksglu/context-mode#v2.2.24', 'plugin install context-mode@context-mode'])
    expect(res.json().row).toMatchObject({ state: 'installed', installed: '2.2.24' })
  })

  it('refuses an unknown name, a GET, and a missing claude CLI', async () => {
    await start(null)
    expect((await send('/api/optional/install', 'POST', { name: 'evil' })).status).toBe(404)
    expect((await send('/api/optional/install', 'GET')).status).toBe(405)
    expect((await send('/api/optional/install', 'POST', { name: 'context-mode' })).status).toBe(503)
  })

  it('runs one install at a time', async () => {
    // Each runner call (one per install step) waits until the test releases it; `called` resolves on each call.
    const pending: (() => void)[] = []
    let onCall: () => void = () => {}
    const called = () => new Promise<void>(r => { onCall = r })
    await start(() => new Promise<string>(r => { pending.push(() => r('')); onCall() }))
    let step = called()
    const first = send('/api/optional/install', 'POST', { name: 'context-mode' })
    await step // the first install is inside the runner now
    expect((await send('/api/optional/install', 'POST', { name: 'context-mode' })).status).toBe(409)
    step = called()
    pending.shift()!() // marketplace add
    await step
    pending.shift()!() // install
    expect((await first).status).toBe(200)
  })

  it('answers 502 with the output when the install fails', async () => {
    await start(async a => { if (a[1] === 'install') throw new Error('exited with code 1: boom'); return '' })
    const res = await send('/api/optional/install', 'POST', { name: 'context-mode' })
    expect(res.status).toBe(502)
    expect(res.json().error).toMatch(/boom/)
  })
})
