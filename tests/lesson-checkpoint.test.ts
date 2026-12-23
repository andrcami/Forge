import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, readFile, copyFile } from 'node:fs/promises'
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
// @ts-expect-error — a plain .mjs hook, no type declarations
import { gitAction, reviewHold, REVIEW_DEFAULTS } from '../hooks/lesson-checkpoint.mjs'

const hook = join(__dirname, '..', 'hooks', 'lesson-checkpoint.mjs')
let root: string, home: string

const fire = (input: Record<string, unknown>) => new Promise<string>((res, rej) => {
  const child = execFile('node', [hook], { env: { ...process.env, HOME: home } },
    (e, stdout) => e ? rej(e) : res(stdout))
  child.stdin!.end(JSON.stringify({ session_id: 's1', cwd: root, ...input }))
})
const stop = (input: Record<string, unknown> = {}) =>
  fire({ hook_event_name: 'Stop', stop_hook_active: false, ...input })
const bash = (command: string) =>
  fire({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } })
const reason = (out: string) => JSON.parse(out).hookSpecificOutput
/** A copy of the env without NoDefaultCurrentDirectoryInExePath, in any case: a vitest worker can hold it upper-cased. */
const withoutFlag = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([k]) => k.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath'))

async function configure(checkpoints?: unknown) {
  await mkdir(join(home, '.claude/forge'), { recursive: true })
  await writeFile(join(home, '.claude/forge/config.json'), JSON.stringify({
    store: { backend: 'local', path: '/x' },
    ...(checkpoints === undefined ? {} : { lessonCheckpoints: checkpoints }),
  }))
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'forge-checkpoint-'))
  home = join(root, 'home')
  await mkdir(home, { recursive: true })
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('lesson checkpoint — turns', () => {
  it('is silent when no library is configured', async () => {
    for (let i = 0; i < 6; i++) expect(await stop()).toBe('')
    expect(await bash('git commit -m x')).toBe('')
    expect(await fire({ hook_event_name: 'SessionStart', source: 'compact' })).toBe('')
  })

  it('asks for lessons every fifth turn by default, and only proposes', async () => {
    await configure()
    for (let i = 0; i < 4; i++) expect(await stop()).toBe('')
    const said = JSON.parse(await stop())
    expect(said.decision).toBe('block')
    expect(said.reason).toMatch(/every 5 turns/)
    expect(said.reason).toMatch(/ask before writing anything/)
    expect(said.reason).toMatch(/If nothing qualifies, stop without mentioning/)
    expect(await stop()).toBe('')
  })

  it('never blocks a stop it already caused', async () => {
    await configure({ every: 1 })
    expect(await stop({ stop_hook_active: true })).toBe('')
    expect(await stop()).toMatch(/every turn\)/)
  })

  it('counts each session separately', async () => {
    await configure({ every: 2 })
    expect(await stop({ session_id: 'a' })).toBe('')
    expect(await stop({ session_id: 'b' })).toBe('')
    expect(await stop({ session_id: 'a' })).toMatch(/"block"/)
  })

  it('can be turned off: every: 0 for turns, false for everything', async () => {
    await configure({ every: 0 })
    for (let i = 0; i < 6; i++) expect(await stop()).toBe('')
    expect(await bash('git commit -m x')).not.toBe('')
    await configure(false)
    expect(await bash('git commit -m y')).toBe('')
  })

  it('honours a project .forge.json', async () => {
    const project = join(home, 'clinic')
    await mkdir(project, { recursive: true })
    await writeFile(join(project, '.forge.json'), JSON.stringify({
      store: { backend: 'git', path: '~/work-clone', remote: 'x' }, lessonCheckpoints: { every: 1 },
    }))
    expect(await stop({ cwd: project })).toMatch(/every turn\)/)
  })
})

describe('lesson checkpoint — commits and pull requests', () => {
  it('holds a commit once, then lets the retry through', async () => {
    await configure()
    const held = reason(await bash('git add -A && git commit -m "x"'))
    expect(held.permissionDecision).toBe('deny')
    expect(held.permissionDecisionReason).toMatch(/held once, on purpose/)
    expect(held.permissionDecisionReason).toMatch(/run the same commit again/)
    expect(await bash('git add -A && git commit -m "x"')).toBe('')
    // the next commit is a new one
    expect(await bash('git commit -m "y"')).toMatch(/deny/)
  })

  it('holds PR creation once, by gh or by the GitHub tool, and lets the harvest commit through', async () => {
    await configure()
    expect(reason(await bash('gh pr create --fill')).permissionDecisionReason).toMatch(/follow the harvest skill/)
    expect(await bash('git commit -m "lessons"')).toBe('')
    expect(await bash('gh pr create --fill')).toBe('')
    const mcp = await fire({ hook_event_name: 'PreToolUse', tool_name: 'mcp__github__create_pull_request', tool_input: {} })
    expect(reason(mcp).permissionDecision).toBe('deny')
  })

  it('a commit or PR checkpoint restarts the turn count', async () => {
    await configure({ every: 2 })
    expect(await stop()).toBe('')
    await bash('git commit -m x')
    expect(await stop()).toBe('')
    expect(await stop()).toMatch(/"block"/)
  })

  it('each can be turned off', async () => {
    await configure({ commit: false, pr: false })
    expect(await bash('git commit -m x')).toBe('')
    expect(await bash('gh pr create')).toBe('')
  })

  it('recognises commits and PRs, and nothing else', () => {
    expect(gitAction('Bash', { command: 'git commit -m x' })).toBe('commit')
    expect(gitAction('Bash', { command: 'cd a && git -C repo commit -am x' })).toBe('commit')
    expect(gitAction('Bash', { command: 'git -c user.name=x commit' })).toBe('commit')
    expect(gitAction('Bash', { command: 'gh pr create --title t' })).toBe('pr')
    expect(gitAction('mcp__github__create_pull_request', {})).toBe('pr')
    for (const command of ['git status', 'git log --grep commit', 'git commit-tree abc', 'npm test', 'gh pr view'])
      expect(gitAction('Bash', { command })).toBeNull()
    expect(gitAction('Edit', { command: 'git commit' })).toBeNull()
  })

  it('matches a pull request only where a command starts', () => {
    for (const command of ['gh pr create --fill', 'cd x && gh pr create --fill', 'a; gh pr create', 'a | gh pr create',
      'a || gh pr create', 'echo hi\ngh pr create', 'x=$(gh pr create)', 'GH_TOKEN=abc gh pr create', '  gh pr create'])
      expect(gitAction('Bash', { command }), command).toBe('pr')
    for (const command of ['grep -n "gh pr create" file', "echo 'gh pr create'", 'echo "a && gh pr create"',
      "cat <<'EOF'\nrun gh pr create\nEOF", 'cat <<EOF\n$(true)\ngh pr create\nEOF', 'cat <<-EOF\n\tgh pr create\n\tEOF'])
      expect(gitAction('Bash', { command }), command).toBeNull()
    // arithmetic shift is not a heredoc: a later real command still matches
    expect(gitAction('Bash', { command: 'echo $((1<<2))\ngh pr create' })).toBe('pr')
    expect(gitAction('Bash', { command: 'echo $(( (1<<2) + 1 )) && gh pr create' })).toBe('pr')
    // a command after the heredoc is live again
    expect(gitAction('Bash', { command: "cat <<'EOF'\ntext\nEOF\ngh pr create" })).toBe('pr')
  })

  it.each([
    ['a line continuation', 'git push && \\\ngh pr create --fill'],
    ['a CRLF line continuation', 'git push && \\\r\ngh pr create --fill'],
    ['a subshell', '(gh pr create)'],
    ['a group', '{ gh pr create; }'],
    ['env with its own assignments', 'env A=1 B=2 gh pr create'],
    ['time', 'time gh pr create'],
    ['time -p', 'time -p gh pr create'],
    ['command', 'command gh pr create'],
    ['negation', '! gh pr create'],
    ['a background job before it', 'a & gh pr create'],
    ['stacked prefixes', 'cd x && ( env A=1 command gh pr create )'],
  ])('matches a pull request after %s', (_, command) => {
    expect(gitAction('Bash', { command })).toBe('pr')
  })

  it('still ignores the new start forms inside quotes and heredocs', () => {
    for (const command of ['echo "(gh pr create)"', "echo '{ gh pr create; }'", 'echo "env A=1 gh pr create"',
      "cat <<'EOF'\ntime gh pr create\nEOF", 'cat <<EOF\n! gh pr create\nEOF', 'echo "a \\\ngh pr create"',
      'echo a\\ gh pr create', 'envgh pr create', 'timegh pr create'])
      expect(gitAction('Bash', { command }), command).toBeNull()
  })
})

describe('review hold on a pull request', () => {
  let repo: string
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
  const head = () => git('rev-parse', 'HEAD')
  const pr = (command = 'gh pr create --fill', env: Record<string, string> = {}) => new Promise<string>((res, rej) => {
    const child = execFile(process.execPath, [hook], { env: { ...process.env, HOME: home, ...env } },
      (e, stdout) => e ? rej(e) : res(stdout))
    child.stdin!.end(JSON.stringify({ session_id: 's1', cwd: repo, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }))
  })
  const why = async (command?: string) => reason(await pr(command)).permissionDecisionReason as string
  const state = (extra: object = {}) => mkdir(join(repo, 'docs/forge'), { recursive: true })
    .then(() => writeFile(join(repo, 'docs/forge/state.json'), JSON.stringify({ sizeClass: 'standard', ...extra })))
  const mark = async (sha: string, verdict: string, blocks = 0, reviewedAt = new Date().toISOString()) => {
    const dir = join(repo, '.git/forge/review')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, `${sha}.json`), JSON.stringify({ sha, verdict, blocks, reviewedAt }))
  }
  const project = (cfg: unknown) => writeFile(join(repo, '.forge.json'), JSON.stringify(cfg))
  let n = 0
  /** Commits a change to each path (default: one source file). */
  const commit = (...paths: string[]) => {
    for (const p of paths.length ? paths : ['src.txt']) {
      mkdirSync(dirname(join(repo, p)), { recursive: true })
      writeFileSync(join(repo, p), String(++n))
      git('add', '--', p)
    }
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'next')
  }

  beforeEach(async () => {
    repo = join(root, 'repo')
    await mkdir(repo, { recursive: true })
    git('init', '-q')
    commit()
  })

  it('computes the hold from config and state', () => {
    expect(REVIEW_DEFAULTS).toEqual({ hold: 'warn' })
    expect(reviewHold(null, { sizeClass: 'standard' })).toBe('warn')
    expect(reviewHold({}, null)).toBeNull()
    expect(reviewHold({}, { sizeClass: 'throwaway' })).toBeNull()
    expect(reviewHold({ review: false }, {})).toBeNull()
    expect(reviewHold({ review: { hold: false } }, {})).toBeNull()
    expect(reviewHold({ review: { hold: 'enforce' } }, {})).toBe('enforce')
    expect(reviewHold({ review: { hold: 'bogus' } }, {})).toBe('warn')
  })

  it('does not hold a repo with no state.json', async () => {
    await configure()
    expect(await why()).toMatch(/follow the harvest skill/)
  })

  it('does not hold a throwaway', async () => {
    await configure(); await state({ sizeClass: 'throwaway' })
    expect(await why()).toMatch(/follow the harvest skill/)
  })

  it('with no library, warn holds once for review, then lets the PR through', async () => {
    await state()
    const first = await why()
    expect(first).toMatch(/not been reviewed/)
    expect(first).toMatch(/\/forge:review/)
    expect(first).toMatch(/retry passes the review hold \(the harvest hold may still come next/)
    expect(await pr()).toBe('')
  })

  it('warn, no marker: review hold, then the harvest hold, then through', async () => {
    await configure(); await state()
    expect(await why()).toMatch(/not been reviewed/)
    expect(await why()).toMatch(/follow the harvest skill/)
    expect(await pr()).toBe('')
  })

  it('warn, a pass marker for HEAD: harvest hold only', async () => {
    await configure(); await state(); await mark(head(), 'pass')
    expect(await why()).toMatch(/follow the harvest skill/)
    expect(await pr()).toBe('')
  })

  it('warn, a pass marker for an older sha: held as stale', async () => {
    await configure(); await state(); await mark(head(), 'pass')
    commit()
    expect(await why()).toMatch(/older commit/)
  })

  it('carries a review over when only lessons and context changed since (the harvest commit)', async () => {
    await configure(); await state(); await mark(head(), 'pass')
    commit('docs/context/status.md', '.claude/skills/backend/SKILL.md')
    expect(await why()).toMatch(/follow the harvest skill/) // no review hold, only the harvest hold
    expect(await pr()).toBe('')
  })

  it('carries the verdict too: a carried changes marker still holds', async () => {
    await state(); await mark(head(), 'changes', 2)
    commit('docs/context/status.md')
    expect(await why()).toMatch(/2 BLOCK findings/)
  })

  it('does not carry a review over when any other path changed', async () => {
    await state(); await mark(head(), 'pass')
    commit('docs/context/status.md', '.claude/skills/backend/references/x.md')
    expect(await why()).toMatch(/older commit/)
  })

  it('does not carry a review over when a code file is renamed into docs/context/', async () => {
    await state()
    mkdirSync(join(repo, 'internal'), { recursive: true })
    writeFileSync(join(repo, 'internal/x.go'), 'package x\n'.repeat(20))
    git('add', '--', 'internal/x.go')
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'code')
    await mark(head(), 'pass')
    mkdirSync(join(repo, 'docs/context'), { recursive: true })
    git('mv', 'internal/x.go', 'docs/context/x.go')
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'move')
    expect(await why()).toMatch(/older commit/)
  })

  it('does not carry a review over from a sha that is not an ancestor of HEAD', async () => {
    await state()
    const start = head()
    git('checkout', '-q', '-b', 'side')
    commit('src.txt')
    await mark(head(), 'pass')
    git('checkout', '-q', '-')
    git('reset', '-q', '--hard', start)
    commit('docs/context/status.md')
    expect(await why()).toMatch(/older commit/)
  })

  it('carries over from the newest marker on an ancestor, not an older one', async () => {
    await state(); await mark(head(), 'pass', 0, '2026-01-01T00:00:00Z')
    commit('src.txt'); await mark(head(), 'changes', 1, '2026-01-02T00:00:00Z')
    commit('docs/context/status.md')
    expect(await why()).toMatch(/1 BLOCK finding\b/)
  })

  it('warn names changes requested with the BLOCK count, and misaligned', async () => {
    await state(); await mark(head(), 'changes', 3)
    expect(await why()).toMatch(/3 BLOCK findings/)
    await rm(join(home, '.claude/forge/sessions'), { recursive: true, force: true })
    await mark(head(), 'misaligned')
    expect(await why()).toMatch(/misaligned/)
  })

  it('enforce, a changes marker: denied every time, even after RETRY_MS', async () => {
    await project({ review: { hold: 'enforce' } }); await state(); await mark(head(), 'changes', 1)
    for (let i = 0; i < 3; i++) {
      const out = await why()
      expect(out).toMatch(/cannot open/)
      expect(out).toMatch(/"hold": "warn"/)
    }
    await mkdir(join(home, '.claude/forge/sessions'), { recursive: true })
    await writeFile(join(home, '.claude/forge/sessions/s1.json'),
      JSON.stringify({ turns: 0, held: { review: Date.now() - 31 * 60 * 1000 } }))
    expect(await why()).toMatch(/cannot open/)
  })

  it('enforce, then a pass marker: harvest hold, then through', async () => {
    await project({ store: { backend: 'local', path: '/x' }, review: { hold: 'enforce' } }); await state()
    expect(await why()).toMatch(/cannot open/)
    await mark(head(), 'pass')
    expect(await why()).toMatch(/follow the harvest skill/)
    expect(await pr()).toBe('')
  })

  it('enforce does not hold a grep for the command', async () => {
    await project({ review: { hold: 'enforce' } }); await state()
    expect(await pr('grep -n "gh pr create" file')).toBe('')
  })

  it('review: false keeps today behaviour', async () => {
    await project({ store: { backend: 'local', path: '/x' }, review: false }); await state()
    expect(await why()).toMatch(/follow the harvest skill/)
  })

  it('a pass marker clears an earlier review hold, so a later unreviewed PR is held again', async () => {
    await project({ review: { hold: 'warn' } }); await state()
    expect(await why()).toMatch(/not been reviewed/)       // held.review set
    await mark(head(), 'pass')
    expect(await pr()).toBe('')                            // reviewed: through, hold cleared
    commit()
    expect(await why()).toMatch(/older commit/)            // a new, unreviewed PR is held again
  })

  it('with no library and no state.json, touches no session storage', async () => {
    expect(await pr()).toBe('')
    expect(existsSync(join(home, '.claude/forge/sessions'))).toBe(false)
  })

  // libuv reads the flag from the hook's own process, not from the env given to git (see
  // tests/win-exe-lookup.test.ts), so the hook sets it on process.env before it spawns.
  it('sets NoDefaultCurrentDirectoryInExePath on its own process before it runs git', async () => {
    const src = await readFile(hook, 'utf8')
    const set = src.indexOf("process.env.NoDefaultCurrentDirectoryInExePath = '1'")
    expect(set).toBeGreaterThan(-1)
    expect(src.match(/execFileSync\(/g)).toHaveLength(1)
    expect(set).toBeLessThan(src.indexOf("execFileSync('git'"))
  })

  it('fails open when git is not on PATH', async () => {
    await project({ review: { hold: 'enforce' } }); await state()
    expect(await pr('gh pr create', { PATH: join(root, 'nowhere') })).toBe('')
  })

  // A git.exe planted in the repo (a copy of node) would make the hook fail open, with no hold.
  // The flag is removed from the hook's env, as in a terminal outside Claude Code.
  it.runIf(process.platform === 'win32')('runs the real git, not a git.exe planted in the repo', async () => {
    await project({ review: { hold: 'enforce' } }); await state()
    await copyFile(process.execPath, join(repo, 'git.exe'))
    const out = await new Promise<string>((res, rej) => {
      const env = withoutFlag({ ...process.env, HOME: home })
      const child = execFile(process.execPath, [hook], { cwd: repo, env }, (e, stdout) => e ? rej(e) : res(stdout))
      child.stdin!.end(JSON.stringify({ session_id: 's1', cwd: repo, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'gh pr create --fill' } }))
    })
    expect(reason(out).permissionDecision).toBe('deny')
  })
})

describe('lesson checkpoint — compaction', () => {
  it('after a compaction, asks Claude to read the summary for lessons', async () => {
    await configure()
    const said = await fire({ hook_event_name: 'SessionStart', source: 'compact' })
    expect(said).toMatch(/just compacted/)
    expect(said).toMatch(/next natural stopping point/)
    expect(await fire({ hook_event_name: 'SessionStart', source: 'startup' })).toBe('')
  })

  it('can be turned off', async () => {
    await configure({ compact: false })
    expect(await fire({ hook_event_name: 'SessionStart', source: 'compact' })).toBe('')
  })
})

describe('hook registration', () => {
  it('registers the checkpoint for Stop, commits and PRs, and compaction', async () => {
    const { hooks } = JSON.parse(await readFile(join(__dirname, '..', 'hooks', 'hooks.json'), 'utf8'))
    for (const event of ['Stop', 'PreToolUse']) expect(JSON.stringify(hooks[event])).toMatch(/lesson-checkpoint\.mjs/)
    const compact = hooks.SessionStart.find((h: { matcher?: string }) => h.matcher === 'compact')
    expect(JSON.stringify(compact)).toMatch(/lesson-checkpoint\.mjs/)
    const re = new RegExp(hooks.PreToolUse[0].matcher)
    expect(['Bash', 'mcp__github__create_pull_request'].every(t => re.test(t))).toBe(true)
    expect(['BashOutput', 'Edit', 'mcp__github__create_issue'].some(t => re.test(t))).toBe(false)
  })
})
