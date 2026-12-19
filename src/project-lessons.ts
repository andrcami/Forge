import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** One bullet under a project skill's `## Lessons` heading. Read-only. */
export interface ProjectLesson {
  skill: string
  text: string // the full bullet; continuation lines joined with '\n', leading '- ' removed
  title: string | null // leading **…** without the trailing period
  tags: string[] // from 'Tags: a, b.'
  status: string | null // from 'Status: x.' or the '(x — …)' marker
  slug: string | null // from '(x — slug)' or '(x — portable: slug)'
  portable: boolean // '(… — portable: slug)'
}

const HEADING = '## Lessons'
// Matches every "(x — slug)" and "(x — portable: slug)" marker; the last one wins.
const MARKER = /\(([^()]+?) — (portable: )?([^()]+?)\)/g

function parseBullet(skill: string, text: string): ProjectLesson {
  const titleMatch = /^\*\*(.+?)\*\*/.exec(text)
  const title = titleMatch ? titleMatch[1].replace(/\.$/, '') : null

  const tagsMatch = /Tags:\s*([^.\n]*)\./.exec(text)
  const tags = tagsMatch
    ? tagsMatch[1].split(',').map(t => t.trim()).filter(t => t.length > 0)
    : []

  const statusMatch = /Status:\s*([^.\n]+)\./.exec(text)
  let status: string | null = statusMatch ? statusMatch[1].trim() : null

  let slug: string | null = null
  let portable = false
  let marker: RegExpExecArray | null = null
  for (const m of text.matchAll(MARKER)) marker = m as RegExpExecArray
  if (marker) {
    if (status === null) status = marker[1].trim()
    portable = marker[2] !== undefined
    slug = marker[3].trim()
  }

  return { skill, text, title, tags, status, slug, portable }
}

/** Parse the `## Lessons` section of one SKILL.md. Never throws on odd content. */
export function parseLessonsSection(skill: string, markdown: string): ProjectLesson[] {
  const bullets: string[][] = []
  let inSection = false
  let current: string[] | null = null

  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trimEnd()
    if (!inSection) {
      if (line === HEADING) inSection = true
      continue
    }
    if (line.startsWith('#')) break // any heading ends the section
    if (line.startsWith('- ')) {
      current = [line.slice(2)]
      bullets.push(current)
    } else if (current && /^\s/.test(line) && line.trim() !== '') {
      current.push(line.trim())
    } else if (line.trim() === '') {
      // blank lines do not end a bullet
    } else {
      current = null
    }
  }

  return bullets.map(lines => parseBullet(skill, lines.join('\n')))
}

/** Read `<projectDir>/.claude/skills/*\/SKILL.md`, sorted by skill. Unreadable skills are skipped. */
export async function readProjectLessons(projectDir: string): Promise<ProjectLesson[]> {
  const skillsDir = join(projectDir, '.claude', 'skills')
  let entries
  try {
    entries = await readdir(skillsDir, { withFileTypes: true })
  } catch {
    return []
  }

  const names = entries.filter(e => e.isDirectory()).map(e => e.name).sort()
  const lessons: ProjectLesson[] = []
  for (const name of names) {
    let markdown: string
    try {
      markdown = await readFile(join(skillsDir, name, 'SKILL.md'), 'utf8')
    } catch {
      continue
    }
    lessons.push(...parseLessonsSection(name, markdown))
  }
  return lessons
}
