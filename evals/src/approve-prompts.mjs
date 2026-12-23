#!/usr/bin/env node
/**
 * The eval's permission prompt handler: a minimal MCP stdio server with one tool,
 * passed to the nested session as `--permission-prompt-tool`.
 *
 *   node approve-prompts.mjs <workspace> <program,program,...> '<JSON array of other readable roots>'
 *
 * In `-p` nobody answers a permission prompt, so without this every prompt is a
 * refusal. It answers two kinds, as a user running the phase would:
 *
 * - Skill writes. Claude Code treats `.claude/skills/` as sensitive: even in
 *   acceptEdits mode, and even with an Edit(...) allow rule, a write there
 *   prompts. Harvest's job is to write lessons into those skills, so an Edit,
 *   MultiEdit, or Write whose target resolves inside <workspace>/.claude/skills/
 *   is allowed.
 * - Bash commands built only from allowed programs. An allow rule such as
 *   `Bash(npm:*)` does not match `npm ci && npm test`, nor
 *   `VAR=x npx playwright install`, so those prompt, and a refusal there has made
 *   phases conclude they had no shell at all. A command is allowed when every
 *   simple command in it (split on &&, ||, ;, |, & and newlines, with leading
 *   VAR=value assignments, comments and redirects to /dev/null or another fd
 *   dropped) starts with one of the programs given, and the command stays in
 *   the workspace. Denied: anything this parser does not read (any `$`
 *   expansion outside single quotes, backticks, subshells, groups, heredocs,
 *   input redirects, output redirects to a file); a part that only sets a
 *   variable; a path that is a home path, or absolute or `..`-relative outside
 *   the workspace (read-only programs may also read the other roots, the
 *   plugin's own files, and node may run a script from them); cd out of the
 *   workspace; and assignments to variables that change what runs (PATH,
 *   NODE_OPTIONS, LD_*, GIT_*, ...).
 *
 *   These are best-effort checks on argv, not a sandbox: npm, npx and node run
 *   any code they are given. They keep a run from wandering by accident; the
 *   Docker eval setup (evals/docker) is what isolates one.
 *
 * Every other prompt is denied, as it is without this handler. The handler is only
 * consulted for what would otherwise prompt; deny rules and the allowlist still
 * apply first.
 */
import { createInterface } from 'node:readline'
import { isAbsolute, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const TOOL = 'approve'
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write'])
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

function insideSkills(workspace, filePath) {
  if (typeof filePath !== 'string' || !filePath) return false
  const fold = p => (process.platform === 'win32' ? p.toLowerCase() : p)
  const rel = relative(fold(resolve(workspace, '.claude', 'skills')), fold(resolve(workspace, filePath)))
  return rel !== '' && rel !== '..' && !rel.startsWith('..\\') && !rel.startsWith('../') && !isAbsolute(rel)
}

/**
 * The simple commands in a shell command line, each as its words and its leading
 * VAR=value assignments, or null when the line uses anything this does not read:
 * any `$` expansion outside single quotes, backticks, subshells, groups, heredocs,
 * input redirects, and output redirects other than to /dev/null or an fd.
 */
export function simpleCommands(cmd) {
  if (typeof cmd !== 'string') return null
  const parts = []
  let words = [], word = '', inWord = false, quote = null
  const endWord = () => { if (inWord) words.push(word); word = ''; inWord = false }
  const endPart = () => {
    endWord()
    const assignments = []
    while (words.length && ASSIGNMENT.test(words[0])) assignments.push(words.shift())
    if (words.length || assignments.length) parts.push({ words, assignments })
    words = []
  }
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i], next = cmd[i + 1]
    if (quote === "'") { if (c === "'") quote = null; else word += c; continue }
    if (quote === '"') {
      if (c === '"') { quote = null; continue }
      if (c === '`' || c === '$') return null
      if (c === '\\' && i + 1 < cmd.length) { word += cmd[++i]; continue }
      word += c; continue
    }
    if (c === "'" || c === '"') { quote = c; inWord = true; continue }
    if (c === '\\') {
      if (next === '\n') { i++; continue }
      if (i + 1 < cmd.length) { word += cmd[++i]; inWord = true }
      continue
    }
    if ('`(){}<$'.includes(c)) return null
    if (c === '#' && !inWord) { while (i + 1 < cmd.length && cmd[i + 1] !== '\n') i++; continue }
    if (c === ' ' || c === '\t') { endWord(); continue }
    if (c === '\n' || c === ';') { endPart(); continue }
    if (c === '&' || c === '|') { if (next === c) i++; endPart(); continue }
    if (c === '>') {
      // an fd number right before it (2>) belongs to the redirect, not the command
      if (inWord && /^\d+$/.test(word)) { word = ''; inWord = false } else endWord()
      if (next === '>') i++
      while (cmd[i + 1] === ' ' || cmd[i + 1] === '\t') i++
      if (cmd[i + 1] === '&') {
        let j = i + 2
        while (/\d/.test(cmd[j] ?? '')) j++
        // `>&1` duplicates an fd; `>&1x` or `>&file` writes a file
        if (j === i + 2 || (j < cmd.length && !' \t\n;&|'.includes(cmd[j]))) return null
        i = j - 1
        continue
      }
      let target = '', j = i + 1
      while (j < cmd.length && !' \t\n;&|'.includes(cmd[j])) target += cmd[j++]
      if (target !== '/dev/null') return null
      i = j - 1
      continue
    }
    word += c; inWord = true
  }
  if (quote) return null
  endPart()
  return parts
}

/** Variables that change what a command loads or runs; an assignment to one is never approved. */
const RISKY_VARS = /^(PATH|HOME|IFS|ENV|BASH_ENV|BASHOPTS|SHELLOPTS|PS4|PROMPT_COMMAND|NODE_OPTIONS|NODE_PATH|PYTHONPATH|PYTHONSTARTUP|LD_\w*|DYLD_\w*|GIT_\w*|npm_config_\w*|NPM_CONFIG_\w*)$/

/** Programs that only read: the only ones approved with paths in the other roots (the plugin's own files). */
const READ_ONLY = new Set(['cat', 'ls', 'head', 'tail', 'grep', 'diff', 'wc', 'which', 'test', 'echo'])

const under = (root, p) => { const rel = relative(root, p); return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)) }

/**
 * The places a word could name: the word itself, each piece after `=`, `,`, `:`
 * or `@` (`--out=/x`, `a,/x`, `src:/x`), and the rest of an attached short
 * option (`-I/x`).
 */
function candidates(word) {
  const out = [word, ...word.split(/[=,:@]/).slice(1)]
  if (/^-[A-Za-z]./.test(word)) out.push(word.slice(2))
  return out.filter(Boolean)
}

/**
 * Whether a word names a place outside the roots: a home path, an absolute path
 * outside them, or a path whose `..` climbs out of them. A best-effort check on
 * argv, not a sandbox: npm, npx and node run any code they are given, and the
 * Docker eval setup is what isolates a run.
 */
function outside(word, workspace, roots) {
  // the shell expands ~ at the start of a word and after = or : (assignments, PATH-like lists)
  if (/(^|[=:])~/.test(word)) return true
  for (const piece of candidates(word)) {
    const abs = piece.startsWith('/') || /^[A-Za-z]:[\\/]/.test(piece)
    if (!abs && !/(^|[\\/])\.\.([\\/]|$)/.test(piece)) continue
    if (piece === '/dev/null') continue
    const p = resolve(workspace, piece)
    if (!roots.some(r => under(r, p))) return true
  }
  return false
}

/** Why a command is not approved, or null when every part of it is. */
export function refusal(command, { workspace, programs, roots = [] }) {
  const parts = simpleCommands(command)
  if (!parts?.length) return 'it uses shell syntax this handler does not read'
  const own = [resolve(workspace)]
  const readable = [...own, ...roots.filter(Boolean).map(r => resolve(r))]
  for (const { words, assignments } of parts) {
    const [program, ...args] = words
    // `PATH=x; npm test` sets PATH for the commands after it
    if (!program) return 'it sets a variable for the commands after it'
    if (!programs.has(program)) return `${program} is not an allowed program`
    for (const a of assignments) {
      const name = a.slice(0, a.indexOf('='))
      if (RISKY_VARS.test(name)) return `it sets ${name}`
      if (outside(a.slice(a.indexOf('=') + 1), workspace, own)) return `${name} points outside the workspace`
    }
    // relative paths below are read from the workspace, which is only sound while cd stays inside it
    if (program === 'cd' && (!args[0] || !under(own[0], resolve(workspace, args[0]))))
      return 'it changes to a directory outside the workspace'
    // node may run a script from a plugin's own files (Archify's CLI, for one):
    // the script is the first word that is not an option. Every other word,
    // its arguments included, stays in the workspace.
    const script = program === 'node' ? args.findIndex(w => !w.startsWith('-')) : -1
    const bad = args.find((w, i) => outside(w, workspace, READ_ONLY.has(program) || i === script ? readable : own))
    if (bad) return `${bad} is outside the workspace`
  }
  return null
}

export function decide(workspace, programs, { tool_name: tool, input } = {}, roots = []) {
  if (workspace && EDIT_TOOLS.has(tool) && insideSkills(workspace, input?.file_path))
    return { behavior: 'allow', updatedInput: input }
  if (tool === 'Bash' && programs.size && workspace) {
    const why = refusal(input?.command, { workspace, programs, roots })
    if (!why) return { behavior: 'allow', updatedInput: input }
    return { behavior: 'deny', message: `Forge eval: refused because ${why}. Commands are approved when every part starts with one of these programs, inside the workspace: ${[...programs].join(', ')}. The shell still works: run the step another way, or skip only what needs this command.` }
  }
  return { behavior: 'deny', message: `Forge eval: nobody can approve this ${tool ?? 'call'} here. Only writes inside the workspace's .claude/skills/, and Bash commands whose every part runs one of these programs, are approved: ${[...programs].join(', ')}. The shell still works: split the command into single commands that each start with one of them.` }
}

function serve(workspace, programs, roots) {
  const send = msg => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
  createInterface({ input: process.stdin }).on('line', line => {
    let req
    try { req = JSON.parse(line) } catch { return }
    const { id, method, params } = req
    if (id === undefined) return // notifications need no reply
    if (method === 'initialize') return send({ id, result: {
      protocolVersion: params?.protocolVersion ?? '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'forge-eval', version: '1.0.0' },
    } })
    if (method === 'tools/list') return send({ id, result: { tools: [{
      name: TOOL,
      description: 'Answers permission prompts for the Forge eval session.',
      inputSchema: {
        type: 'object',
        properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } },
        required: ['tool_name', 'input'],
      },
    }] } })
    if (method === 'tools/call' && params?.name === TOOL)
      return send({ id, result: { content: [{ type: 'text', text: JSON.stringify(decide(workspace, programs, params.arguments, roots)) }] } })
    if (method === 'ping') return send({ id, result: {} })
    send({ id, error: { code: -32601, message: `unsupported: ${method}` } })
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  serve(process.argv[2], new Set((process.argv[3] ?? '').split(',').filter(Boolean)), JSON.parse(process.argv[4] ?? '[]'))
