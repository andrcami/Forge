import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { guardExeLookup, NO_CWD_EXE, withNoCwdExe } from '../src/child-env.js'
import { main } from '../src/cli.js'

describe('child-env', () => {
  it('withNoCwdExe copies the env and turns the lookup off', () => {
    const base = { PATH: '/bin' }
    const env = withNoCwdExe(base)
    expect(env).toEqual({ PATH: '/bin', [NO_CWD_EXE]: '1' })
    expect(base).toEqual({ PATH: '/bin' })
  })

  it('guardExeLookup sets it in place, so a child that inherits the env gets it', () => {
    const env: NodeJS.ProcessEnv = { ...process.env }
    delete env[NO_CWD_EXE]
    guardExeLookup(env)
    const seen = execFileSync(process.execPath, ['-e', `process.stdout.write(String(process.env.${NO_CWD_EXE}))`], { env, encoding: 'utf8' })
    expect(seen).toBe('1')
  })

  it('the CLI turns the lookup off before it runs any command', async () => {
    const saved = process.env[NO_CWD_EXE]
    delete process.env[NO_CWD_EXE]
    try {
      const home = mkdtempSync(join(tmpdir(), 'child-env-'))
      await main(['--help'], { home, cwd: home, out: () => {}, err: () => {} })
      expect(process.env[NO_CWD_EXE]).toBe('1')
    } finally {
      if (saved === undefined) delete process.env[NO_CWD_EXE]; else process.env[NO_CWD_EXE] = saved
    }
  })

  it('the dashboard launcher turns the lookup off at its entry', () => {
    const src = readFileSync(join(import.meta.dirname, '..', 'src', 'dashboard', 'launcher.mjs'), 'utf8')
    const entry = src.slice(src.indexOf('async function main()'))
    expect(entry.indexOf(`process.env.${NO_CWD_EXE} = '1'`)).toBeGreaterThan(-1)
    expect(entry.indexOf(`process.env.${NO_CWD_EXE} = '1'`)).toBeLessThan(entry.indexOf('launch(realDeps'))
  })

  // libuv reads the flag from the process itself, so each script entry must set it before main runs
  for (const [name, rel, from] of [
    ['the evals runner', ['evals', 'src', 'run.ts'], 'function main('],
    ['pin-check', ['src', 'pin-check.ts'], 'import.meta.url === pathToFileURL'],
  ] as const) {
    it(`${name} turns the lookup off before main runs`, () => {
      const src = readFileSync(join(import.meta.dirname, '..', ...rel), 'utf8')
      const entry = src.slice(src.lastIndexOf(from))
      const at = entry.search(/^\s*guardExeLookup\(\)/m)
      expect(at).toBeGreaterThan(-1)
      expect(at).toBeLessThan(entry.search(/^\s*main\(/m))
    })
  }
})
