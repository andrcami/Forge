#!/usr/bin/env node
// Stands in for the judge's `claude -p` in the evals: reads the judge prompt on
// stdin and prints the JSON envelope claude prints with --output-format json.
// The grade is fixed: label "thin", with "Non-goals are decisions" unmet and every
// other rubric point met. Point names come from the rubric in the prompt, so the
// stub survives edits to the rubric.
import { stdin, stdout } from 'node:process'

const UNMET = 'non-goals are decisions'

let prompt = ''
stdin.setEncoding('utf8')
for await (const chunk of stdin) prompt += chunk

// the rubric sits between "# Rubric: <name>" and "## Labels"; the graded document comes after
const start = prompt.indexOf('# Rubric: ')
const end = prompt.indexOf('\n## Labels', start)
const rubric = start < 0 ? '' : prompt.slice(start, end < 0 ? undefined : end)
const names = [...rubric.matchAll(/^[ \t]*\d+\.[ \t]+\*\*(.+?)\*\*/gm)]
  .map(m => m[1].trim().replace(/[.:]+$/, '').trim())

const verdict = {
  label: 'thin',
  points: names.map(point => point.toLowerCase() === UNMET
    ? { point, met: false, note: 'The non-goals are disclaimers ("no scope creep", "keep it simple"); none rules out something a person might build.' }
    : { point, met: true, note: 'Stated in the document.' }),
  summary: 'The non-goals are disclaimers, not decisions; the rest of the scope is specific.',
}

stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: JSON.stringify(verdict), total_cost_usd: 0 }))
