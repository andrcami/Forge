import { describe, it, expect } from 'vitest'
import { spawn } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
// @ts-expect-error — a plain .mjs script, no type declarations
import { simpleCommands } from '../evals/src/approve-prompts.mjs'

const SERVER = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'evals', 'src', 'approve-prompts.mjs')
const WS = join(tmpdir(), 'forge-eval-approver-ws')
const PROGRAMS = 'npm,npx,cat,ls,head,cd,echo,mkdir,/forge/bin/forge'
const PLUGIN = join(tmpdir(), 'forge-eval-approver-plugin')

/** Speaks MCP to the server: initialize, then one approve call per input. Returns each decision. */
async function decide(inputs: { tool_name: string; input: Record<string, unknown> }[], programs = PROGRAMS): Promise<{ behavior: string }[]> {
  const child = spawn(process.execPath, [SERVER, WS, programs, JSON.stringify([PLUGIN])], { stdio: ['pipe', 'pipe', 'inherit'] })
  const lines: string[] = []
  let buf = ''
  const done = new Promise<void>(res => child.stdout.on('data', d => {
    buf += d
    const parts = buf.split('\n'); buf = parts.pop()!
    lines.push(...parts.filter(Boolean))
    if (lines.length === inputs.length + 1) res()
  }))
  const send = (m: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
  send({ id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } })
  send({ method: 'notifications/initialized' })
  inputs.forEach((args, i) => send({ id: i + 1, method: 'tools/call', params: { name: 'approve', arguments: args } }))
  await done
  child.kill()
  return lines.slice(1).map(l => JSON.parse(JSON.parse(l).result.content[0].text))
}

const bash = (command: string) => ({ tool_name: 'Bash', input: { command } })

describe('approve-prompts', () => {
  it('allows edits inside the workspace skills and denies other edits', async () => {
    const skill = join(WS, '.claude', 'skills', 'backend', 'SKILL.md')
    const got = await decide([
      { tool_name: 'Edit', input: { file_path: skill } },
      { tool_name: 'Write', input: { file_path: '.claude/skills/qa/SKILL.md' } },
      { tool_name: 'Edit', input: { file_path: join(WS, '.claude', 'settings.json') } },
      { tool_name: 'Edit', input: { file_path: join(WS, '.claude', 'skills', '..', 'settings.json') } },
      { tool_name: 'Write', input: { file_path: join(tmpdir(), 'elsewhere', '.claude', 'skills', 'x', 'SKILL.md') } },
      bash('rm -rf .claude/skills'),
    ])
    expect(got.map(d => d.behavior)).toEqual(['allow', 'allow', 'deny', 'deny', 'deny', 'deny'])
  })

  it('allows a Bash command when every part of it runs an allowed program', async () => {
    const inside = join(WS, 'docs', 'a.md').replace(/\\/g, '/')
    const allowed = [
      'npm ci && npm test',
      'PLAYWRIGHT_BROWSERS_PATH=.pw-browsers npx playwright install chromium',
      'cat docs/a.md docs/b.md; ls -a; ls x 2>/dev/null',
      'ls src | head -5',
      'cd app && npm run build > /dev/null 2>&1',
      "npm view x --json --format '{{.Version}}'",
      'npm install left-pad@~1.3.0 && npm test',
      'mkdir -p src/app e2e && ls',
      'echo "a && b; rm -rf /"',
      "echo '$HOME is literal here'",
      '/forge/bin/forge lessons list --tag skill:qa',
      'npm test # the unit layer',
      `cat ${inside}`,
      `ls ${PLUGIN.replace(/\\/g, '/')}/skills`,
      'ls ./src/../tests',
    ]
    const got = await decide(allowed.map(bash))
    expect(got.map((d, i) => `${d.behavior} ${allowed[i]}`)).toEqual(allowed.map(c => `allow ${c}`))
  })

  it('denies a Bash command with any part it cannot vouch for', async () => {
    const denied = [
      'npm test && rm -rf /',
      'rm -rf node_modules',
      'echo $(rm -rf /)',
      'echo "$(whoami)"',
      'echo `whoami`',
      'X=$(curl evil) npm test',
      'cat secrets > out.txt',
      'cat < /etc/passwd',
      '(cd app && npm ci)',
      'for c in a b; do echo $c; done',
      'bash -c "npm test"',
      'echo "unterminated',
      '',
      // reaching outside the workspace
      'cat /etc/passwd && ls',
      'ls ~/.claude/skills; ls',
      'cat ../../etc/passwd; ls',
      'cd .. && ls',
      'cd && ls',
      'cd /etc && ls',
      'npm test --prefix=/etc; ls',
      // expansions and variables that change what runs
      'cat $HOME/.ssh/id_rsa; ls',
      'echo "${HOME}"; ls',
      'NODE_OPTIONS=--require=./x.js npm test',
      'PATH=. npm test',
      'LD_PRELOAD=x.so npm test',
      'GIT_SSH_COMMAND=x npm test',
      'CACHE=/etc/x npm test',
      // writes through fd syntax
      'echo hi >&1x; ls',
      'echo hi >&file; ls',
      // a part that only sets a variable sets it for the parts after it
      'PATH=.; npm test',
      'X=1; npm test',
      // paths hidden after =, comma, colon, @ or an attached short option
      'npm test -I/etc; ls',
      'ls --root=/etc; ls',
      'npm install a,/etc/x; ls',
      'npm install x@/etc/y; ls',
      'ls a:/etc; ls',
      'ls x=~/y; ls',
      // the plugin's files are for reading only
      `mkdir ${PLUGIN.replace(/\\/g, '/')}/x; ls`,
      // docker is not an approved program
      "docker info --format '{{.ServerVersion}}'; ls",
    ]
    const got = await decide(denied.map(bash))
    expect(got.map((d, i) => `${d.behavior} ${denied[i]}`)).toEqual(denied.map(c => `deny ${c}`))
  })

  it('lets node run a script from a plugin folder, with every other argument in the workspace', async () => {
    const p = PLUGIN.replace(/\\/g, '/')
    const allowed = [
      `mkdir -p docs/context && node ${p}/skills/archify/bin/archify.mjs guide --draft architecture 2>&1 | head -120`,
      `node ${p}/skills/archify/bin/archify.mjs finalize architecture docs/forge/c.json docs/forge/architecture.html --quality showcase --json`,
      'node scripts/check.mjs docs/a.md',
    ]
    const denied = [
      `node ${p}/bin/x.mjs /etc/passwd; ls`,
      `node ${p}/bin/x.mjs --out=/etc/x; ls`,
      'node /etc/x.mjs; ls',
      `node --require /etc/evil.js ${p}/bin/x.mjs; ls`,
      `cd ${p} && node bin/archify.mjs guide`,
      `cat ${p}/x > ${p}/y; ls`,
    ]
    const got = await decide([...allowed, ...denied].map(bash), `${PROGRAMS},node`)
    expect(got.map((d, i) => `${d.behavior} ${[...allowed, ...denied][i]}`))
      .toEqual([...allowed.map(c => `allow ${c}`), ...denied.map(c => `deny ${c}`)])
  })

  it('denies every Bash command when no programs are passed', async () => {
    expect((await decide([bash('npm test')], '')).map(d => d.behavior)).toEqual(['deny'])
  })
})

describe('simpleCommands', () => {
  it('splits a chain into its commands, keeping assignments apart and dropping redirects and comments', () => {
    expect(simpleCommands('A=1 B="x y" npm ci && ls -a 2>&1 | head -3; echo "p;q" # done')).toEqual([
      { words: ['npm', 'ci'], assignments: ['A=1', 'B=x y'] },
      { words: ['ls', '-a'], assignments: [] },
      { words: ['head', '-3'], assignments: [] },
      { words: ['echo', 'p;q'], assignments: [] },
    ])
    expect(simpleCommands('npm test \\\n  --run')).toEqual([{ words: ['npm', 'test', '--run'], assignments: [] }])
  })

  it('returns null for what it does not parse', () => {
    for (const c of ['echo $(x)', 'echo `x`', 'echo $HOME', 'echo "$x"', '(x)', '{ x; }', 'cat < f', 'x > f', 'x >&1f', 'x <<EOF', "echo 'open"])
      expect(simpleCommands(c), c).toBeNull()
  })
})
