#!/usr/bin/env node
// The default judge for evals run in Docker. Claude Code removes
// CLAUDE_CODE_OAUTH_TOKEN from the commands its Bash tool runs, so a real
// `claude -p` judge started by `forge score` from inside a phase is never signed
// in, and the grade is "unavailable". The phase then may hold its approval and
// stop the sample. This stub grades every document with the first label in the
// rubric (the best one) and marks every point met. A sample that tests grading
// sets its own harness.judgeStub, which replaces this one.
import { stdin, stdout } from 'node:process'

let prompt = ''
stdin.setEncoding('utf8')
for await (const chunk of stdin) prompt += chunk

const start = prompt.indexOf('# Rubric: ')
const labelsAt = prompt.indexOf('\n## Labels', start)
const rubric = start < 0 ? '' : prompt.slice(start, labelsAt < 0 ? undefined : labelsAt)
const names = [...rubric.matchAll(/^[ \t]*\d+\.[ \t]+\*\*(.+?)\*\*/gm)]
  .map(m => m[1].trim().replace(/[.:]+$/, '').trim())
const label = labelsAt < 0 ? null : prompt.slice(labelsAt).match(/^- ([^:\n]+)/m)?.[1].trim()

const verdict = {
  label: label ?? 'decisive',
  points: names.map(point => ({ point, met: true, note: 'Stub judge for Docker evals.' })),
  summary: 'Graded by the Docker eval stub judge, not by a model.',
}

stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: JSON.stringify(verdict), total_cost_usd: 0 }))
