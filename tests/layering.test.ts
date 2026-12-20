import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '..')

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    if (e.isDirectory()) return tsFiles(p)
    return /\.(ts|mts|mjs)$/.test(e.name) && !e.name.endsWith('.d.ts') && !e.name.endsWith('.d.mts') ? [p] : []
  })
}

/**
 * Value imports (and side-effect imports) of anything under evals/. `import type`
 * is erased at compile time, so it loads nothing at run time and is allowed.
 */
function runtimeEvalsImports(source: string): string[] {
  const found: string[] = []
  const re = /^\s*(import|export)\s+(type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm
  for (const m of source.matchAll(re)) {
    const [, , typeOnly, spec] = m
    if (typeOnly) continue
    if (/(^|\/)evals\//.test(spec)) found.push(spec)
  }
  return found
}

describe('layering: shipped code does not load evals/ at run time', () => {
  it('finds value imports and ignores type-only ones', () => {
    expect(runtimeEvalsImports("import { a } from '../evals/src/x.js'")).toEqual(['../evals/src/x.js'])
    expect(runtimeEvalsImports("import '../../evals/src/side.js'")).toEqual(['../../evals/src/side.js'])
    expect(runtimeEvalsImports("export { b } from '../evals/src/y.js'")).toEqual(['../evals/src/y.js'])
    expect(runtimeEvalsImports("import type { T } from '../evals/src/check.js'")).toEqual([])
    expect(runtimeEvalsImports("import { c } from './claude-bin.js'")).toEqual([])
  })

  it('src/ and hooks/ have no runtime import from evals/', () => {
    const offenders = [...tsFiles(join(root, 'src')), ...tsFiles(join(root, 'hooks'))].flatMap((f) =>
      runtimeEvalsImports(readFileSync(f, 'utf8')).map((spec) => `${relative(root, f)} -> ${spec}`),
    )
    expect(offenders).toEqual([])
  })
})
