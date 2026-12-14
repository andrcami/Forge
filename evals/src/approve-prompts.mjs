#!/usr/bin/env node
/**
 * The eval's permission prompt handler: a minimal MCP stdio server with one tool,
 * passed to the nested session as `--permission-prompt-tool`.
 *
 *   node approve-prompts.mjs <workspace> <program,program,...>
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
 *   dropped) starts with one of the programs given. Anything it cannot read that
 *   way is denied: command substitution, subshells, groups, heredocs, input
 *   redirects, and output redirects to a file.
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
 * The simple commands in a shell command line, each as its words with leading
 * assignments dropped, or null when the line uses anything this does not read.
 */
export function simpleCommands(cmd) {
  if (typeof cmd !== 'string') return null
  const parts = []
  let words = [], word = '', inWord = false, quote = null
  const endWord = () => { if (inWord) words.push(word); word = ''; inWord = false }
  const endPart = () => {
    endWord()
    while (words.length && ASSIGNMENT.test(words[0])) words.shift()
    if (words.length) parts.push(words)
    words = []
  }
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i], next = cmd[i + 1]
    if (quote === "'") { if (c === "'") quote = null; else word += c; continue }
    if (quote === '"') {
      if (c === '"') { quote = null; continue }
      if (c === '`' || (c === '$' && next === '(')) return null
      if (c === '\\' && i + 1 < cmd.length) { word += cmd[++i]; continue }
      word += c; continue
    }
    if (c === "'" || c === '"') { quote = c; inWord = true; continue }
    if (c === '\\') {
      if (next === '\n') { i++; continue }
      if (i + 1 < cmd.length) { word += cmd[++i]; inWord = true }
      continue
    }
    if ('`(){}<'.includes(c) || (c === '$' && next === '(')) return null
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
        if (j === i + 2) return null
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

export function decide(workspace, programs, { tool_name: tool, input } = {}) {
  if (workspace && EDIT_TOOLS.has(tool) && insideSkills(workspace, input?.file_path))
    return { behavior: 'allow', updatedInput: input }
  if (tool === 'Bash' && programs.size) {
    const parts = simpleCommands(input?.command)
    if (parts?.length && parts.every(words => programs.has(words[0])))
      return { behavior: 'allow', updatedInput: input }
  }
  return { behavior: 'deny', message: `Forge eval: nobody can approve this ${tool ?? 'call'} here. Only writes inside the workspace's .claude/skills/, and Bash commands whose every part runs one of these programs, are approved: ${[...programs].join(', ')}. The shell still works: split the command into single commands that each start with one of them.` }
}

function serve(workspace, programs) {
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
      return send({ id, result: { content: [{ type: 'text', text: JSON.stringify(decide(workspace, programs, params.arguments)) }] } })
    if (method === 'ping') return send({ id, result: {} })
    send({ id, error: { code: -32601, message: `unsupported: ${method}` } })
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  serve(process.argv[2], new Set((process.argv[3] ?? '').split(',').filter(Boolean)))
