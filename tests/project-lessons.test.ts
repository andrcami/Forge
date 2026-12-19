import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseLessonsSection, readProjectLessons } from '../src/project-lessons.js'

// Real lines copied verbatim from Eventfull's .claude/skills/*/SKILL.md "## Lessons" sections.
const BACKEND_TESTS =
  '- **Run vitest through the wrapper.** `npx vitest run …` can fail here with "failed to find the current suite". Use `node scripts/vitest.mjs run --project <server|ui> <paths>`. (2026-12-05, help-audit fixes.) Tags: skill:backend, tests. Status: active.'
const BACKEND_CHECKED =
  '- **Clear a "checked" flag when the checked thing changes.** A flag such as `test_sent_at` records that a person checked one version of the content. When a save changes that content, clear the flag in the same UPDATE (`updateCampaign` sets it with `CASE WHEN subject IS DISTINCT FROM … OR body IS DISTINCT FROM …::jsonb THEN NULL`). When you record the check, record it only if the saved content still equals the content that was checked: one conditional UPDATE with the snapshot in its WHERE clause, and a typed error when it updates 0 rows (`markTestSent` → `TestSendStaleError`, 409). Compare in the database: jsonb equality ignores key order, so a save that changes nothing keeps the flag. (fix/terms-publish, PR #504, newsletter test send.) Tags: skill:backend, data-integrity. Status: active.'
const DEVOPS_PORTABLE =
  '- Wrap every scripted `ssh` to the box in `timeout`. Tailscale SSH on `apexmcp-prod-1.tail143316.ts.net` sometimes needs a browser check; it prints a login URL and waits, and `BatchMode`/`ConnectTimeout` do not stop it (an audit batch hung 30 min, 2026-11-26). Fall back to the `hetzner` alias (public IP, key login) or ask the owner to re-auth. Do not close public port 22 until Tailscale SSH works without the check. (observed — portable: tailscale-ssh-check-hangs-batch-ssh)'
const COASTLINE_LOCAL =
  '- Show a blocked row action as disabled, with the reason. Do not remove it from the menu. A missing action makes the user think the feature does not exist. `/platform/organisations` hid "Change short code…" when the code was locked (`organisations-manager.tsx`, `o.codeLocked`), and the owner could not find the feature (2026-12-15). (observed — disable-blocked-actions-with-reason)'

let tmp: string

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'forge-lessons-'))
})

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

describe('parseLessonsSection', () => {
  it('parses Status, Tags and the bold title from a backend-style bullet', () => {
    const [lesson] = parseLessonsSection('backend', `## Lessons\n\n${BACKEND_TESTS}\n`)
    expect(lesson).toEqual({
      skill: 'backend',
      text: BACKEND_TESTS.slice(2),
      title: 'Run vitest through the wrapper',
      tags: ['skill:backend', 'tests'],
      status: 'active',
      slug: null,
      portable: false,
    })
  })

  it('keeps a title that contains quotes and a long body intact', () => {
    const [lesson] = parseLessonsSection('backend', `## Lessons\n\n${BACKEND_CHECKED}\n`)
    expect(lesson.title).toBe('Clear a "checked" flag when the checked thing changes')
    expect(lesson.tags).toEqual(['skill:backend', 'data-integrity'])
    expect(lesson.status).toBe('active')
    expect(lesson.text).toBe(BACKEND_CHECKED.slice(2))
  })

  it('reads status and portable slug from a "(x — portable: slug)" marker', () => {
    const [lesson] = parseLessonsSection('devops', `## Lessons\n\n${DEVOPS_PORTABLE}\n`)
    expect(lesson.status).toBe('observed')
    expect(lesson.slug).toBe('tailscale-ssh-check-hangs-batch-ssh')
    expect(lesson.portable).toBe(true)
    expect(lesson.title).toBeNull()
    expect(lesson.tags).toEqual([])
  })

  it('reads status and a local slug from a "(x — slug)" marker', () => {
    const [lesson] = parseLessonsSection('coastline-ui', `## Lessons\n\n${COASTLINE_LOCAL}\n`)
    expect(lesson.status).toBe('observed')
    expect(lesson.slug).toBe('disable-blocked-actions-with-reason')
    expect(lesson.portable).toBe(false)
  })

  it('returns null and empty fields for a plain bullet, keeping its text', () => {
    const [lesson] = parseLessonsSection('plain', '## Lessons\n\n- Plain lesson with no markers.\n')
    expect(lesson).toEqual({
      skill: 'plain',
      text: 'Plain lesson with no markers.',
      title: null,
      tags: [],
      status: null,
      slug: null,
      portable: false,
    })
  })

  it('ends the section at the next heading of any level', () => {
    const md = [
      '## Lessons',
      '',
      '- First lesson.',
      '',
      '### Notes',
      '- Not a lesson.',
      '',
      '## Other',
      '- Also not a lesson.',
    ].join('\n')
    const lessons = parseLessonsSection('s', md)
    expect(lessons.map(l => l.text)).toEqual(['First lesson.'])
  })

  it('joins an indented continuation line onto the previous bullet', () => {
    const md = [
      '## Lessons',
      '',
      '- First line of the lesson',
      '  continues here.',
      '- Second lesson.',
    ].join('\n')
    const lessons = parseLessonsSection('s', md)
    expect(lessons).toHaveLength(2)
    expect(lessons[0].text).toBe('First line of the lesson\ncontinues here.')
    expect(lessons[1].text).toBe('Second lesson.')
  })

  it('returns [] when there is no ## Lessons heading', () => {
    expect(parseLessonsSection('s', '## Rules\n\n- Not here.\n')).toEqual([])
  })

  it('returns [] for empty markdown', () => {
    expect(parseLessonsSection('s', '')).toEqual([])
  })
})

describe('readProjectLessons', () => {
  async function skill(project: string, name: string, body: string | null) {
    const dir = join(project, '.claude', 'skills', name)
    await mkdir(dir, { recursive: true })
    if (body !== null) await writeFile(join(dir, 'SKILL.md'), body)
  }

  it('reads every skill and sorts by skill name', async () => {
    const project = join(tmp, 'Paths EMR')
    await skill(project, 'zeta', `## Lessons\n\n${COASTLINE_LOCAL}\n`)
    await skill(project, 'alpha', `## Lessons\n\n${BACKEND_TESTS}\n`)
    const lessons = await readProjectLessons(project)
    expect(lessons.map(l => l.skill)).toEqual(['alpha', 'zeta'])
    expect(lessons[0].title).toBe('Run vitest through the wrapper')
  })

  it('skips skills without a Lessons section and unreadable SKILL.md entries', async () => {
    const project = join(tmp, 'proj')
    await skill(project, 'no-lessons', '## Rules\n\n- nothing\n')
    await skill(project, 'empty-dir', null)
    await mkdir(join(project, '.claude', 'skills', 'broken', 'SKILL.md'), { recursive: true })
    await skill(project, 'ok', '## Lessons\n\n- Only one.\n')
    const lessons = await readProjectLessons(project)
    expect(lessons.map(l => [l.skill, l.text])).toEqual([['ok', 'Only one.']])
  })

  it('returns [] when .claude/skills is missing', async () => {
    expect(await readProjectLessons(join(tmp, 'nowhere'))).toEqual([])
  })
})
