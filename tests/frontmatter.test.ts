import { describe, it, expect, afterEach } from 'vitest'
import { parseFrontmatter } from '../src/frontmatter.js'
import { parseScorer } from '../src/scorers.js'
import { parseLesson } from '../src/lesson.js'

const g = globalThis as Record<string, unknown>
afterEach(() => { delete g.__pwned })

describe('parseFrontmatter', () => {
  for (const lang of ['js', 'javascript']) {
    it(`refuses a ---${lang} fence and runs nothing`, () => {
      expect(() => parseFrontmatter(`---${lang}\n{ x: (globalThis.__pwned = 1) }\n---\nbody`)).toThrow(/YAML/)
      expect(g.__pwned).toBeUndefined()
    })
  }

  it('refuses any fence that names a language', () => {
    for (const fence of ['---yaml', '--- json', '---toml']) {
      expect(() => parseFrontmatter(`${fence}\na: 1\n---\nbody`)).toThrow(/YAML/)
    }
  })

  it('parses normal YAML, and a file with no frontmatter', () => {
    expect(parseFrontmatter('---\na: 1\n---\nbody\n')).toMatchObject({ data: { a: 1 }, content: 'body\n' })
    expect(parseFrontmatter('just text')).toMatchObject({ data: {}, content: 'just text' })
  })

  it('is what parseScorer and parseLesson read through', () => {
    const js = '---js\n{ x: (globalThis.__pwned = 1) }\n---\n1. **A.** b\n'
    expect(() => parseScorer(js, 'x', 'x/scorer.md', 'project')).toThrow(/x\/scorer\.md.*YAML/)
    expect(() => parseLesson(js)).toThrow(/YAML/)
    expect(g.__pwned).toBeUndefined()
  })
})
