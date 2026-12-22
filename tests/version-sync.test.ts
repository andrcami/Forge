import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(__dirname, '..')
const version = (file: string) => JSON.parse(readFileSync(join(root, file), 'utf8')).version

describe('version', () => {
  const plugin = version('.claude-plugin/plugin.json')

  it('package.json matches the plugin manifest', () => {
    expect(version('package.json')).toBe(plugin)
  })

  it('package-lock.json matches the plugin manifest', () => {
    const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'))
    expect(lock.version).toBe(plugin)
    expect(lock.packages[''].version).toBe(plugin)
  })
})
