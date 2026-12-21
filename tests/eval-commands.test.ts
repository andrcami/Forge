import { describe, it, expect } from 'vitest'
import { commandPrograms } from '../evals/src/commands.js'

describe('commandPrograms', () => {
  it('takes the first word of each command', () => {
    expect(commandPrograms({ install: 'go mod download', test: 'go test ./...' })).toEqual(['go'])
  })

  it('splits chains on &&, ||, ;, and |', () => {
    expect(commandPrograms({ test: 'make build && pytest -q || cargo test; mix test | tee out.txt' }))
      .toEqual(['make', 'pytest', 'cargo', 'mix', 'tee'])
  })

  it('skips VAR=value prefixes', () => {
    expect(commandPrograms({ test: 'CI=1 GOFLAGS=-count=1 go test ./... && NODE_ENV=test npx vitest run' }))
      .toEqual(['go', 'npx'])
  })

  it('leaves out non-string values, empty parts, and words that are not plain program names', () => {
    expect(commandPrograms({ test: '$(which go) test', e2e: 42, lint: '', fmt: './scripts/fmt.sh && ' })).toEqual(['./scripts/fmt.sh'])
  })
})
