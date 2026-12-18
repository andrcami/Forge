/**
 * Frontmatter, YAML only. gray-matter evaluates a `---js` fence as JavaScript,
 * and Forge reads files it did not write (a cloned repo, a shared lesson
 * library), so every frontmatter read goes through here.
 */
import matter from 'gray-matter'

const refuse = (lang: string) => () => {
  throw new Error(`frontmatter must be YAML; "${lang}" frontmatter is not accepted`)
}

export function parseFrontmatter(raw: string): { data: Record<string, unknown>; content: string } {
  const fence = /^﻿?---([^\r\n]*)/.exec(raw)
  if (fence && fence[1].trim()) throw new Error(`frontmatter must be YAML; the opening fence "---${fence[1]}" names a language, which is not accepted`)
  const { data, content } = matter(raw, { engines: { js: refuse('js'), javascript: refuse('javascript') } })
  return { data, content }
}
