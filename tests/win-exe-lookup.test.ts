import { describe, it, expect, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { blockCwdExeLookup } from '../src/win-exe-lookup.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const FLAG = 'NoDefaultCurrentDirectoryInExePath'
/** A copy of the env without NoDefaultCurrentDirectoryInExePath, in any case: a vitest worker can hold it upper-cased. */
const withoutFlag = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([k]) => k.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath'))
const saved = process.env[FLAG]
afterEach(() => {
  if (saved === undefined) delete process.env[FLAG]
  else process.env[FLAG] = saved
})

describe('blockCwdExeLookup', () => {
  it('sets the flag on the process itself on Windows, and leaves other platforms alone', () => {
    const env: NodeJS.ProcessEnv = {}
    blockCwdExeLookup('win32', env)
    expect(env[FLAG]).toBe('1')
    const other: NodeJS.ProcessEnv = {}
    blockCwdExeLookup('linux', other)
    expect(other).toEqual({})
  })

  // libuv reads the flag from the parent process, not from the env given to the child.
  // A gh.exe planted in the current folder (a copy of node: it answers --version with v<n>)
  // runs without the flag on the process, and does not run with it.
  it.runIf(process.platform === 'win32')('a program planted in the current folder does not run', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'forge-exe-lookup-'))
    const cwd = process.cwd()
    const version = () => {
      try { return execFileSync('gh.exe', ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) } catch { return 'not found' }
    }
    try {
      await copyFile(process.execPath, join(dir, 'gh.exe'))
      process.chdir(dir)
      delete process.env[FLAG]
      expect(version(), 'without the flag the planted program runs').toMatch(/^v\d+\./)
      expect(execFileSync('gh.exe', ['--version'], { env: { ...process.env, [FLAG]: '1' }, encoding: 'utf8' }),
        'the flag in the child env alone does not help').toMatch(/^v\d+\./)
      blockCwdExeLookup()
      expect(version()).not.toMatch(/^v\d+\./)
    } finally {
      process.chdir(cwd)
      await rm(dir, { recursive: true, force: true, maxRetries: 5 })
    }
  })

  // The real entry point: from a folder with a planted git.exe, `forge store init` must reach
  // the library with the real git (the planted one cannot run `ls-remote`).
  it.runIf(process.platform === 'win32')('forge, started from a folder with a planted git.exe, runs the real git', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'forge-exe-lookup-'))
    try {
      const remote = join(dir, 'lib.git')
      execFileSync('git', ['init', '-q', '--bare', '--initial-branch=main', remote])
      const work = join(dir, 'project')
      await mkdir(work)
      await copyFile(process.execPath, join(work, 'git.exe'))
      const home = join(dir, 'home')
      await mkdir(home)
      await writeFile(join(home, '.gitconfig'), '[user]\n\tname = test\n\temail = test@test\n')
      const env = withoutFlag({ ...process.env, HOME: home, USERPROFILE: home })
      const out = execFileSync(process.execPath,
        ['--import', import.meta.resolve('tsx'), join(ROOT, 'src', 'cli.ts'), 'store', 'init', '--repo', remote, '--path', join(dir, 'clone')],
        { cwd: work, env, encoding: 'utf8' })
      expect(out).toMatch(/initialised the library/)
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 5 })
    }
  })
})
