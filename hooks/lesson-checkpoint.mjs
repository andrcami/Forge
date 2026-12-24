#!/usr/bin/env node
// Forge lesson checkpoints. One script for four moments:
//   Stop             every N turns, holds Claude back from stopping once
//   PreToolUse       holds the first `git commit` once, and the first PR creation once
//   SessionStart     after a compaction, asks Claude to read the summary for lessons
// Each asks Claude to look for lessons worth keeping and propose them. It never
// writes a lesson: the user still approves each one. Silent when no library is
// configured, when a checkpoint is turned off, or on any error.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

// On Windows, do not look up git.exe in the current folder, which may be an untrusted clone.
// libuv reads this from this process's environment, not from a child's env, so set it here.
process.env.NoDefaultCurrentDirectoryInExePath = '1'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const DEFAULTS = { every: 5, commit: true, pr: true, compact: true }
const STALE_MS = 7 * 24 * 60 * 60 * 1000
// a held commit or PR goes through on retry; a retry this much later is a new one
const RETRY_MS = 30 * 60 * 1000

const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null } }

/** The project's .forge.json (upward from cwd, stopping at home), else the machine config — as the CLI resolves it. */
function findConfig(home, cwd) {
  for (let dir = cwd; ;) {
    const project = readJson(join(dir, '.forge.json'))
    if (project) return project
    const parent = dirname(dir)
    if (dir === home || parent === dir) break
    dir = parent
  }
  return readJson(join(home, '.claude', 'forge', 'config.json'))
}

/** The checkpoint settings, or null when there is no library or checkpoints are off. */
export function settings(config) {
  if (!config?.store) return null
  const c = config.lessonCheckpoints
  if (c === false) return null
  const s = { ...DEFAULTS, ...(c && typeof c === 'object' ? c : {}) }
  if (!Number.isInteger(s.every) || s.every < 0) s.every = DEFAULTS.every
  return s
}

export const REVIEW_DEFAULTS = { hold: 'warn' }

/** 'warn' | 'enforce' | null. Independent of the lesson library. */
export function reviewHold(config, state) {
  if (!state || state.sizeClass === 'throwaway') return null
  const r = config?.review
  if (r === false || r?.hold === false) return null
  return (r && typeof r === 'object' ? r.hold : undefined) === 'enforce' ? 'enforce' : REVIEW_DEFAULTS.hold
}

/**
 * Where this HEAD stands: { kind: 'pass' | 'none' | 'stale' | 'changes' | 'misaligned', blocks }.
 * Reads the marker file directly (<common-dir>/forge/review/<sha>.json). Returns null when
 * the repo has no Forge state, or on any error: the hook stays fail-open.
 */
function reviewState(cwd) {
  try {
    const git = (...args) => execFileSync('git', args, { cwd, timeout: 2000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const [top, common, sha] = git('rev-parse', '--show-toplevel', '--git-common-dir', 'HEAD').split(/\r?\n/)
    const state = readJson(join(top, 'docs', 'forge', 'state.json'))
    if (!state || !/^[0-9a-f]{40,64}$/i.test(sha)) return null
    return { state, top, common: resolve(cwd, common), sha: sha.toLowerCase(), git }
  } catch { return null }
}

// paths harvest writes after a review: they carry the review over to the new HEAD
export const CARRY_PATH = /^(?:docs\/context\/.+|\.claude\/skills\/[^/]+\/SKILL\.md)$/

/**
 * The newest marker on an ancestor of HEAD, when only lessons and context changed since it; else null.
 * Any git error means no carry-over (the hook then holds as stale, as before).
 */
function carriedMarker(dir, names, sha, git) {
  try {
    const markers = names.map(n => readJson(join(dir, n)))
      .filter(m => m && typeof m === 'object' && !Array.isArray(m) && typeof m.sha === 'string' &&
        /^[0-9a-f]{40,64}$/i.test(m.sha) && m.sha.toLowerCase() !== sha)
      .sort((a, b) => String(b.reviewedAt ?? '').localeCompare(String(a.reviewedAt ?? '')))
    for (const m of markers) {
      try { git('merge-base', '--is-ancestor', m.sha, sha) } catch { continue } // exit 1: not an ancestor
      const changed = git('-c', 'core.quotepath=false', 'diff', '--no-renames', '--no-ext-diff', '--name-only', m.sha, sha).split(/\r?\n/).filter(Boolean)
      return changed.every(p => CARRY_PATH.test(p)) ? m : null
    }
  } catch {}
  return null
}

function verdictStatus(marker) {
  if (marker.verdict === 'pass') return { kind: 'pass' }
  if (marker.verdict === 'changes') return { kind: 'changes', blocks: Number.isInteger(marker.blocks) ? marker.blocks : 0 }
  if (marker.verdict === 'misaligned') return { kind: 'misaligned' }
  return { kind: 'pass' } // a marker this hook does not understand never blocks
}

function reviewStatus({ common, sha, git }) {
  const dir = join(common, 'forge', 'review')
  const marker = readJson(join(dir, `${sha}.json`))
  if (marker) return verdictStatus(marker)
  let names = []
  try { names = readdirSync(dir).filter(n => n.endsWith('.json') && n !== `${sha}.json`) } catch {}
  const carried = names.length ? carriedMarker(dir, names, sha, git) : null
  if (carried) return verdictStatus(carried)
  return { kind: names.length ? 'stale' : 'none' }
}

const REVIEW = 'Look for lessons worth keeping: corrections the user made, mistakes you made and then fixed, ' +
  'tool or provider behaviour that surprised you, and rules the user stated. Apply the harvest test to each: ' +
  'durable and general? which skill owns it? portable or project? If something qualifies, propose it — lesson ' +
  'text, scope, tags (with its skill: tag), status — and ask before writing anything. On approval, write ' +
  'portable lessons with `forge lessons write` and project ones under `## Lessons` in the owning skill. ' +
  'Write the lesson text in Simplified Technical English (the harvest skill says how); chat can stay terse.'

export const messages = {
  turns: every => `Forge lesson checkpoint (automatic, every ${every === 1 ? 'turn' : `${every} turns`}). ` +
    `Before you stop, review this conversation since the last checkpoint. ${REVIEW} ` +
    'If nothing qualifies, stop without mentioning this checkpoint.',
  commit: () => 'Forge lesson checkpoint: this commit was held once, on purpose. Before committing, review the ' +
    `work it contains and the conversation that led to it. ${REVIEW} Then run the same commit again; it will ` +
    'go through. If nothing qualifies, just run it again without mentioning this checkpoint.',
  pr: () => 'Forge harvest checkpoint: this pull request was held once, on purpose. Harvest runs before the PR: ' +
    'follow the harvest skill over this branch (the four questions, pruning stale lines, portable candidates ' +
    'shown for approval). Commit any project-lesson edits to the branch. Then create the same pull request ' +
    'again; it will go through. If nothing qualifies, just create it again without mentioning this checkpoint.',
  review: status => 'Forge review checkpoint: this pull request was held once, on purpose, because ' +
    ({
      none: 'this commit has not been reviewed.',
      stale: 'the review on record is for an older commit, so this one has not been reviewed.',
      changes: `the last review asked for changes (${status.blocks} BLOCK ${status.blocks === 1 ? 'finding' : 'findings'}).`,
      misaligned: 'the last review found the work misaligned with its intent.',
    }[status.kind] ?? 'this commit has not been reviewed.') +
    ' Run /forge:review over this branch, fix what it finds, then create the same pull request again. ' +
    'The retry passes the review hold (the harvest hold may still come next when a lesson library is set).',
  reviewEnforced: status => 'Forge review checkpoint: this pull request cannot open until a passing review exists for this HEAD ' +
    `(${{ none: 'not reviewed', stale: 'only an older commit was reviewed', changes: `changes requested, ${status.blocks} BLOCK`, misaligned: 'misaligned' }[status.kind] ?? 'not reviewed'}). ` +
    'Run /forge:review, fix what it finds, and review again. To make this a one-time reminder instead, set ' +
    '"review": { "hold": "warn" } in .forge.json.',
  compact: () => 'Forge lesson checkpoint: the conversation was just compacted, so the detail of the earlier ' +
    'part is gone and only the summary above remains. Read that summary for anything not yet captured. ' +
    `${REVIEW} Do this at your next natural stopping point, not in the middle of a step. If nothing ` +
    'qualifies, carry on without mentioning this checkpoint.',
}

/** The command with quoted text and heredoc bodies blanked, so a match can only be live shell. */
function blankQuoted(cmd) {
  let out = ''
  let quote = null
  const heredocs = []
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]
    if (quote) {
      if (c === '\\' && quote === '"') { out += 'xx'; i++; continue }
      if (c === quote) { quote = null; out += c } else out += 'x'
      continue
    }
    if (c === '\\' && cmd[i + 1] === '\n') { out += '  '; i++; continue } // line continuation: whitespace
    if (c === '\\' && cmd.startsWith('\r\n', i + 1)) { out += '   '; i += 2; continue }
    if (c === '\\') { out += 'xx'; i++; continue }
    if (c === '"' || c === "'") { quote = c; out += c; continue }
    if (c === '$' && cmd.startsWith('$((', i)) { // arithmetic: its `<<` is a shift, not a heredoc
      let depth = 0, j = i
      for (; j < cmd.length; j++) {
        if (cmd[j] === '(') depth++
        else if (cmd[j] === ')' && --depth <= 0) break
      }
      out += cmd.slice(i, j + 1)
      i = j
      continue
    }
    const doc = c === '<' && /^<<(-?)\s*(?:'([^']*)'|"([^"]*)"|([\w.-]+))/.exec(cmd.slice(i))
    if (doc && cmd[i - 1] !== '<') {
      heredocs.push({ word: doc[2] ?? doc[3] ?? doc[4], strip: doc[1] === '-' })
      out += doc[0]
      i += doc[0].length - 1
      continue
    }
    out += c
    if (c === '\n') {
      while (heredocs.length) {
        const { word, strip } = heredocs.shift()
        for (;;) {
          if (i + 1 >= cmd.length) break
          const end = cmd.indexOf('\n', i + 1)
          const line = cmd.slice(i + 1, end < 0 ? cmd.length : end)
          i = end < 0 ? cmd.length : end
          if ((strip ? line.trim() : line) === word) { out += '\n'; break }
          out += 'x'.repeat(line.length) + '\n'
          if (end < 0) break
        }
      }
    }
  }
  return out
}

// a command starts after a separator (`;` `&` `|` newline), an opening `(` `$(` `{`, or `!`;
// `VAR=x`, `env`, `time [-p]`, `command` and further `(` `{` `!` may come before it
const PR_START = /(?:^|[;&|\n({!])\s*(?:(?:[A-Za-z_]\w*=\S*|env|time(?:\s+-p)?|command)\s+|[({!]\s*)*gh\s+pr\s+create\b/

/** What a PreToolUse call is: 'commit', 'pr', or null. */
export function gitAction(toolName, toolInput) {
  if (/^mcp__.+__create_pull_request$/.test(toolName ?? '')) return 'pr'
  if (toolName !== 'Bash') return null
  const cmd = String(toolInput?.command ?? '')
  if (PR_START.test(blankQuoted(cmd))) return 'pr'
  // `git commit`, also with options before the subcommand (`git -C dir commit`)
  if (/\bgit(\s+-[\w-]+(\s+(?!commit\b)[^\s-]\S*)?)*\s+commit(?![-\w])/.test(cmd)) return 'commit'
  return null
}

const deny = reason => JSON.stringify({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
})

/** Decide for one hook event. Returns the hook's stdout ('' to stay silent). */
export function checkpoint(input, { home = homedir(), now = Date.now() } = {}) {
  if (!input.session_id) return ''
  // runs before every shell command: leave the rest untouched, and fast
  if (input.hook_event_name === 'PreToolUse' && !gitAction(input.tool_name, input.tool_input)) return ''
  const cwd = input.cwd || process.cwd()
  const config = findConfig(home, cwd)
  const s = settings(config)
  const dir = join(home, '.claude', 'forge', 'sessions')
  const file = join(dir, `${String(input.session_id).replace(/[^\w-]/g, '_')}.json`)
  // the review hold has its own settings: it works with no library configured
  let review = null
  if (input.hook_event_name === 'PreToolUse' && gitAction(input.tool_name, input.tool_input) === 'pr') {
    const r = reviewState(cwd)
    const hold = r && reviewHold(config, r.state)
    const status = hold ? reviewStatus(r) : null
    review = { hold, status: status && status.kind !== 'pass' ? status : null }
  }
  if (!s && !review) return ''
  if (!s && !review.status) {
    // nothing to hold and no library: touch no session storage, but drop a stale review hold
    const old = readJson(file)
    if (old?.held?.review) { delete old.held.review; writeFileSync(file, JSON.stringify(old) + '\n') }
    return ''
  }

  mkdirSync(dir, { recursive: true })
  const state = { turns: 0, held: {}, ...readJson(file) }
  const save = () => writeFileSync(file, JSON.stringify(state) + '\n')

  // counters of sessions that ended long ago
  for (const name of readdirSync(dir)) {
    const f = join(dir, name)
    try { if (now - statSync(f).mtimeMs > STALE_MS) unlinkSync(f) } catch {}
  }

  switch (input.hook_event_name) {
    case 'Stop': {
      if (input.stop_hook_active || s.every <= 0) return ''
      state.turns += 1
      const due = state.turns >= s.every
      if (due) state.turns = 0
      save()
      return due ? JSON.stringify({ decision: 'block', reason: messages.turns(s.every) }) : ''
    }
    case 'PreToolUse': {
      const action = gitAction(input.tool_name, input.tool_input)
      if (!action) return ''
      let reviewRetried = false
      if (action === 'pr') {
        const { hold, status } = review
        if (!status && state.held.review) { delete state.held.review; reviewRetried = true } // a review hold from an earlier PR must not excuse this one
        if (status) {
          if (hold === 'enforce') return deny(messages.reviewEnforced(status))
          const asked = state.held.review
          if (!asked || now - asked >= RETRY_MS) {
            state.held.review = now
            save()
            return deny(messages.review(status))
          }
          reviewRetried = true
        }
      }
      if (!s || !s[action]) {
        if (reviewRetried) { delete state.held.review; save() }
        return ''
      }
      const held = state.held[action]
      if (held && now - held < RETRY_MS) {
        delete state.held[action]
        delete state.held.review
        save()
        return ''
      }
      state.held[action] = now
      // the harvest may commit lesson edits; that commit should not be held again
      if (action === 'pr') state.held.commit = now
      state.turns = 0
      save()
      return deny(messages[action]())
    }
    case 'SessionStart': {
      if (input.source !== 'compact' || !s.compact) return ''
      state.turns = 0
      save()
      return messages.compact()
    }
  }
  return ''
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let raw = ''
  process.stdin.on('data', d => { raw += d })
  process.stdin.on('end', () => {
    try {
      const out = checkpoint(JSON.parse(raw || '{}'), { home: process.env.HOME || homedir() })
      if (out) process.stdout.write(out)
    } catch {}
    process.exit(0)
  })
}
