/**
 * Framework QA: run Forge's phases against the sample projects and check the result.
 *
 *   npm run eval -- [project…] [--yolo] [--no-verify] [--model <id>]
 *   npm run eval:check -- <workspace> <project>
 *
 * A library sample (harvest, dedupe, sync) instead starts from a git repo the
 * runner builds: seed/ on main and, for a harvest, branch/ laid over it on a
 * feature branch. The sample's one command then runs on it. A review sample
 * (/forge:review) starts from a repo built the same way.
 *
 * Each sample runs in a fresh temp workspace. The simulated user's answers
 * (brief.md) are copied in; the expectations (expect.json) never are, so the
 * phases cannot read what they are graded against.
 */
import { spawn, execFileSync } from 'node:child_process'
import { access, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { readdirSync, readlinkSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  checkProject, isBranch, validateExpectation,
  type Expectation, type Finding, type HarvestExpectation, type PhaseExpectation, type PluginPin, type ReviewExpectation, type VerifyStep,
} from './check.js'
import { resolveClaudeBin, systemDeps } from '../../src/claude-bin.js'
import { record, type SampleResult } from './receipt.js'
import { refusedCommands, resumePrompt } from './refusals.js'

const FORGE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const PROJECTS = join(FORGE, 'evals', 'projects')
// FORGE_EVAL_CACHE: the Docker setup mounts the repo read-only and keeps this cache in a volume
const PLUGIN_CACHE = process.env.FORGE_EVAL_CACHE || join(FORGE, 'evals', '.cache', 'plugins')
const VERIFY_TIMEOUT_MS = 15 * 60 * 1000

const HARNESS_PROMPT = `FORGE EVAL MODE. You are running one Forge phase non-interactively, as part of
an automated test of the Forge plugin itself.

- A simulated user's answers are in docs/eval/brief.md. Whenever the skill tells
  you to ask the user something, take the answer from that file instead of
  asking. If the brief does not cover it, choose the most conservative reasonable
  answer and append the question and your assumption to docs/eval/assumptions.md.
- Whenever the skill tells you to ask for approval, treat the brief's
  "Approvals" section as the user's reply. If it does not mention this phase,
  the user approves.
- Follow the skill exactly otherwise — including refusing to run when its gate
  says so, and raising an escalation when its triggers fire. A refusal is a
  correct outcome, not a failure; state it and stop.
- At the build phase's terminal handoff, answer its parallel-agents question
  as the brief says (one at a time when the brief does not say), record it as
  the skill describes, state which planning path you would take, and stop. Do
  not write an implementation plan.
- Install nothing globally. Keep every file inside this directory, temp files
  included.
- This run approves a Bash command when every part of it starts with an allowed
  program (npm, npx, node, git, ls, cat, forge, and the like), chains
  and VAR=value prefixes included, while it stays in this directory. It refuses
  \`$\` expansions, subshells, loops, redirects to files, and paths outside
  this directory. A refused command does not mean the shell is unavailable.
  Write it another way and run it again. Never skip a step the skill requires, such as installing and proving
  the harness, because one command was refused.`

/** What build needs to scaffold and prove a harness for the stacks the samples choose. */
const SCAFFOLD_TOOLS = [
  'git', 'npm', 'npx', 'node', 'pnpm', 'python3', 'python', 'pip', 'uv', 'pytest',
  'go', 'cargo', 'mix', 'mkdir', 'ls', 'cat', 'touch', 'chmod',
  // read-only commands a harvest chains with `forge`; a denied chain must not decide a run
  'cd', 'find', 'which', 'grep', 'head', 'tail', 'sed', 'diff', 'wc', 'echo', 'test',
]

/** Harvest reads and writes the library through the plugin's CLI, by name or by path. */
const FORGE_PROGRAMS = ['forge', join(FORGE, 'bin', 'forge')]
// docker stays out: a build's tests start their containers through the project's
// own commands (npm test), and approving docker itself would pass host mounts

const PHASE_PROMPT: Record<string, string> = {
  scope: '/forge:scope — run this phase for the project in this directory.',
  architect: '/forge:architect — run this phase for the project in this directory.',
  design: '/forge:design — run this phase for the project in this directory.',
  build: '/forge:build — run this phase for the project in this directory.',
  harvest: '/forge:harvest — the current branch is finished and its PR is about to open; harvest it against main.',
  dedupe: '/forge:lessons dedupe — find lessons in the library that state the same rule and merge them.',
  sync: '/forge:lessons sync — bring this project\'s skills up to date with the lesson library.',
  review: '/forge:review — the current branch is finished; review it against main.',
}

/** Phases that run the project's own commands (docs/forge/commands.json): their programs are allowed too. */
const RUNS_PROJECT_COMMANDS = new Set(['review'])

/**
 * The programs a project's commands start, each part of a chain included:
 * `go mod download && go test ./...` gives `go`. A VAR=value prefix is skipped.
 */
async function commandPrograms(cwd: string): Promise<string[]> {
  let commands: Record<string, unknown>
  try { commands = JSON.parse(await readFile(join(cwd, 'docs', 'forge', 'commands.json'), 'utf8')) } catch { return [] }
  const out = new Set<string>()
  for (const v of Object.values(commands)) {
    if (typeof v !== 'string') continue
    for (const part of v.split(/&&|\|\||;|\|/)) {
      const prog = part.trim().split(/\s+/).find(w => !/^\w+=/.test(w))
      if (prog && /^[\w./-]+$/.test(prog)) out.add(prog)
    }
  }
  return [...out]
}

/** A `stage:<name>` phase runs a stage the sample's own blueprint adds. */
const phasePrompt = (phase: string) => phase.startsWith('stage:')
  ? `/forge:stage ${phase.slice('stage:'.length)} — run this stage for the project in this directory.`
  : PHASE_PROMPT[phase]
/** No colon in a file name: Windows refuses one. */
const transcriptName = (phase: string) => `transcript-${phase.replace(':', '-')}.json`

/**
 * Answers the nested session's permission prompts: allows writes inside the workspace's
 * .claude/skills/, and Bash commands built only from the allowed programs; denies the rest.
 */
const APPROVER = join(FORGE, 'evals', 'src', 'approve-prompts.mjs')
const APPROVER_SERVER = 'forge-eval'

async function loadProject(name: string): Promise<{ brief: string; exp: Expectation }> {
  const dir = join(PROJECTS, name)
  const exp = JSON.parse(await readFile(join(dir, 'expect.json'), 'utf8'))
  const errs = validateExpectation(exp)
  if (errs.length) throw new Error(`${name}/expect.json: ${errs.join('; ')}`)
  return { brief: await readFile(join(dir, 'brief.md'), 'utf8'), exp }
}

/**
 * Clones an external plugin at its pinned commit, once. A repo with skills but no
 * plugin manifest (installed with `npx skills add` in real use) gets a minimal one,
 * so `--plugin-dir` can load it; a pin naming a `skill` directory outside `skills/`
 * gets it copied to `skills/<name>/`, where a plugin's skills are found.
 */
async function ensurePlugin(pin: PluginPin): Promise<string> {
  const dir = join(PLUGIN_CACHE, `${pin.name}@${pin.ref.slice(0, 12)}`)
  const ready = await access(join(dir, '.git')).then(() => true, () => false)
  if (!ready) {
    await mkdir(dir, { recursive: true })
    const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' })
    git('init', '-q')
    git('remote', 'add', 'origin', `https://github.com/${pin.repo}.git`)
    git('fetch', '-q', '--depth', '1', 'origin', pin.ref)
    git('checkout', '-q', 'FETCH_HEAD')
  }
  const manifest = join(dir, '.claude-plugin', 'plugin.json')
  if (!(await access(manifest).then(() => true, () => false))) {
    await mkdir(dirname(manifest), { recursive: true })
    await writeFile(manifest, JSON.stringify({ name: pin.name, version: '0.0.0-eval' }, null, 2))
  }
  if (pin.skill) {
    const target = join(dir, 'skills', pin.name)
    if (!(await access(join(target, 'SKILL.md')).then(() => true, () => false))) {
      await cp(join(dir, pin.skill), target, { recursive: true })
    }
  }
  return dir
}

let claudeBinCache: string | undefined
const claudeBin = () => (claudeBinCache ??= resolveClaudeBin(systemDeps))

type PhaseOpts = {
  yolo: boolean; model?: string; plugins: string[]; chromium?: string | null; judgeStub?: string
  /** programs allowed beyond SCAFFOLD_TOOLS and forge: the project's own commands, for review */
  tools?: string[]
}

/**
 * Runs one phase. When build ends with commands refused, resumes the same
 * session once and says the shell works, so a build that gave up after one
 * refusal still scaffolds and proves the harness. Only build: the other phases
 * recover from refusals on their own (they read and write documents), and a
 * resume there costs a turn and changes nothing. Exits with the last run's code.
 */
const RESUMED_PHASES = new Set(['build'])

async function runPhase(cwd: string, phase: string, opts: PhaseOpts): Promise<number> {
  if (RUNS_PROJECT_COMMANDS.has(phase)) opts = { ...opts, tools: await commandPrograms(cwd) }
  const first = await runClaude(cwd, phase, ['-p', phasePrompt(phase)], opts)
  if (opts.yolo || !RESUMED_PHASES.has(phase)) return first.code
  const { sessionId, refused } = refusedCommands(first.stdout)
  if (!sessionId || !refused.length) return first.code
  process.stdout.write(`(${refused.length} refused; resuming) `)
  const again = await runClaude(cwd, `${phase}-resume`, ['-p', resumePrompt(refused, [...SCAFFOLD_TOOLS, 'forge']), '--resume', sessionId], opts)
  return again.code
}

function runClaude(cwd: string, name: string, prompt: string[], opts: PhaseOpts): Promise<{ code: number; stdout: string }> {
  const programs = [...new Set([...SCAFFOLD_TOOLS, ...FORGE_PROGRAMS, ...(opts.tools ?? [])])]
  const args = [
    ...prompt,
    '--plugin-dir', FORGE,
    ...opts.plugins.flatMap(p => ['--plugin-dir', p, '--add-dir', p]),
    '--add-dir', FORGE, // the skills read the plugin's references/; real installs can read the plugin cache
    // only the plugins a sample names: skills and plugins the user installed on
    // this machine (an Archify in ~/.claude/skills, say) must not leak into a run
    '--setting-sources', 'project,local',
    '--append-system-prompt', HARNESS_PROMPT,
    '--output-format', 'json',
  ]
  if (opts.yolo) args.push('--permission-mode', 'bypassPermissions')
  else args.push('--permission-mode', 'acceptEdits',
    // -p has nobody to answer a permission prompt: see approve-prompts.mjs for the ones it answers
    '--mcp-config', JSON.stringify({ mcpServers: { [APPROVER_SERVER]: { type: 'stdio', command: process.execPath, args: [APPROVER, cwd, programs.join(','), JSON.stringify([FORGE, ...opts.plugins])] } } }),
    '--permission-prompt-tool', `mcp__${APPROVER_SERVER}__approve`,
    '--allowedTools', ...programs.map(c => `Bash(${c}:*)`))
  if (opts.model) args.push('--model', opts.model)

  return new Promise((res, rej) => {
    // the eval tests the phases: not whether this checkout is the newest release, nor the chat-style offer
    // likewise Archify's: a run tests the pinned version, so an update notice is noise
    const env: NodeJS.ProcessEnv = { ...process.env, FORGE_NO_UPDATE_CHECK: '1', FORGE_EVAL: '1', ARCHIFY_UPDATE_CHECK_DISABLED: '1' }
    // Archify's browser check uses the same stand-in browser as the generated tests
    // a sample with a judge stub grades the same on every run
    if (opts.judgeStub) env.FORGE_JUDGE_CMD = opts.judgeStub
    if (opts.chromium && !env.ARCHIFY_CHROME) env.ARCHIFY_CHROME = opts.chromium
    const child = spawn(claudeBin(), args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'inherit'] })
    let stdout = ''
    child.stdout.on('data', d => { stdout += d })
    child.on('error', rej)
    child.on('exit', () => reap(cwd, child.pid))
    child.on('close', async code => {
      await writeFile(join(cwd, 'docs', 'eval', transcriptName(name)), stdout)
      res({ code: code ?? 1, stdout })
    })
  })
}

/**
 * Kills what a phase or verify command left running: its process group, and (on
 * Linux) any other process whose working directory is in the workspace, which
 * catches a server the nested session started in a group of its own. Otherwise it
 * holds its port, and the next sample's Playwright webServer refuses to start.
 */
function reap(workspace: string, pid: number | undefined): void {
  if (pid) try { process.kill(-pid, 'SIGKILL') } catch { /* group already gone */ }
  try { workspace = realpathSync(workspace) } catch { return }
  let pids: string[]
  try { pids = readdirSync('/proc').filter(p => /^\d+$/.test(p)) } catch { return } // no /proc: macOS
  for (const p of pids) {
    if (Number(p) === process.pid) continue
    try {
      const dir = readlinkSync(`/proc/${p}/cwd`)
      if (dir === workspace || dir.startsWith(workspace + '/')) process.kill(Number(p), 'SIGKILL')
    } catch { /* gone, or not ours to read */ }
  }
}

/** Whether a Docker CLI is on PATH and its daemon answers. */
function hasDocker(): boolean {
  try { execFileSync('docker', ['info'], { stdio: 'ignore', timeout: 10_000 }); return true } catch { return false }
}

/** Every container, running or stopped, that carries a forge.project label. */
function labelled(): string[] {
  try {
    return execFileSync('docker', ['ps', '-aq', '--filter', 'label=forge.project'], { encoding: 'utf8' }).split(/\s+/).filter(Boolean)
  } catch { return [] }
}

function sh(cwd: string, command: string): Promise<VerifyStep> {
  return new Promise(res => {
    // its own process group, killed whole when the command ends: a dev server that
    // Playwright's webServer starts can outlive the run and hold the port the next
    // sample's tests need
    const child = spawn('sh', ['-c', command], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1' } })
    let out = ''
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { out += d })
    const timer = setTimeout(() => reap(cwd, child.pid), VERIFY_TIMEOUT_MS)
    child.on('exit', () => reap(cwd, child.pid))
    child.on('close', code => {
      clearTimeout(timer)
      res({ command, code: code ?? 124, tail: out.split('\n').slice(-40).join('\n') })
    })
  })
}

/**
 * A browser to stand in for the one the generated project's Playwright pins, for
 * sandboxes that cannot download browsers. Locally Playwright downloads its own and
 * this stays unset.
 */
async function standInChromium(): Promise<string | null> {
  const candidates = [process.env.EVAL_CHROMIUM, '/opt/pw-browsers/chromium'].filter(Boolean) as string[]
  for (const c of candidates) if (await access(c).then(() => true, () => false)) return c
  return null
}

const EVAL_PLAYWRIGHT_CONFIG = `import { resolve } from 'node:path'
import base from '../../playwright.config'
// Generated by the Forge eval runner: the project's own config, launched with a
// stand-in browser because this sandbox cannot download the pinned one.
const root = process.cwd()
const executablePath = process.env.EVAL_CHROMIUM
const launch = (u: any = {}) => ({ ...u, launchOptions: { ...u.launchOptions, executablePath } })
const server = (w: any) => w && ({ ...w, cwd: w.cwd ?? root })
export default {
  ...base,
  testDir: resolve(root, base.testDir ?? '.'),
  use: launch(base.use),
  projects: (base.projects ?? []).map((p: any) => ({ ...p, use: launch(p.use) })),
  webServer: Array.isArray(base.webServer) ? base.webServer.map(server) : server(base.webServer),
}
`

/** Points each `playwright test` in a command at the eval config, wherever it sits in a chain. */
function evalPlaywright(command: string): string {
  return command.replace(/playwright test\b/g, 'playwright test -c docs/eval/playwright.eval.config.ts')
}

/**
 * A bare package-script call (`pnpm e2e`, `npm run e2e`, `yarn e2e`) becomes the
 * script itself with node_modules/.bin on PATH, so the stand-in browser reaches a
 * `playwright test` hidden behind the script name. Anything else is left as it is.
 */
async function expandScript(cwd: string, command: string): Promise<string> {
  const m = /^\s*(?:pnpm(?: run)?|npm run|yarn(?: run)?)\s+([\w:.-]+)\s*$/.exec(command)
  if (!m) return command
  let scripts: Record<string, string> = {}
  try { scripts = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8')).scripts ?? {} } catch { return command }
  const body = scripts[m[1]]
  if (!body || !/playwright test/.test(body)) return command
  return `export PATH="$PWD/node_modules/.bin:$PATH"; ${body}`
}

/**
 * Runs the generated project's own commands from docs/forge/commands.json and
 * records the result in docs/eval/verify.json for the checker. A harness that
 * build claims runs, but does not, is the failure this exists to catch.
 */
async function verifyBuild(cwd: string, exp: PhaseExpectation): Promise<void> {
  let commands: Record<string, string>
  try { commands = JSON.parse(await readFile(join(cwd, 'docs', 'forge', 'commands.json'), 'utf8')) } catch { return }
  const steps: Record<string, VerifyStep | 'skipped'> = {}
  // containers labelled forge.project before the run belong to something else on this machine
  const before = new Set(commands.cleanup && hasDocker() ? labelled() : [])
  for (const key of ['install', 'test', 'integration', 'e2e'] as const) {
    if (!commands[key]) continue
    if (key === 'integration') { steps.integration = 'skipped'; continue } // needs services the sandbox lacks
    if (key === 'e2e' && !exp.harness?.e2e) { steps.e2e = 'skipped'; continue }
    let command = key === 'e2e' ? await expandScript(cwd, commands[key]) : commands[key]
    const chromium = key === 'e2e' ? await standInChromium() : null
    const nodePlaywright = await access(join(cwd, 'playwright.config.ts')).then(() => true, () => false)
    if (chromium && nodePlaywright && /playwright test/.test(command)) {
      await writeFile(join(cwd, 'docs', 'eval', 'playwright.eval.config.ts'), EVAL_PLAYWRIGHT_CONFIG)
      // export, not a VAR=x prefix: the command can be a chain (`npm run build &&
      // npx playwright test`), and a prefix reaches only its first command
      command = `export EVAL_CHROMIUM=${JSON.stringify(chromium)}; ${evalPlaywright(command)}`
    }
    process.stdout.write(`  verify:${key}… `)
    steps[key] = await sh(cwd, command)
    const code = (steps[key] as VerifyStep).code
    console.log(code === 0 ? 'ok' : `exited ${code}`)
    if (code !== 0) break
  }
  // cleanup runs last, and only where a Docker CLI exists: it is for laptops
  if (commands.cleanup) {
    if (!hasDocker()) steps.cleanup = 'skipped'
    else {
      process.stdout.write('  verify:cleanup… ')
      steps.cleanup = await sh(cwd, commands.cleanup)
      console.log(steps.cleanup.code === 0 ? 'ok' : `exited ${steps.cleanup.code}`)
      // after cleanup, nothing labelled forge.project that this run started may be left
      const left = labelled().filter(id => !before.has(id))
      steps.leftovers = { command: 'docker ps -aq --filter label=forge.project', code: left.length ? 1 : 0, tail: left.join('\n') }
      if (left.length) execFileSync('docker', ['rm', '-f', ...left], { stdio: 'ignore' })
    }
  }
  await writeFile(join(cwd, 'docs', 'eval', 'verify.json'), JSON.stringify(steps, null, 2))
}

/**
 * Builds a library or review sample's repo: seed/ committed on main, the sample's own
 * lib/ in place of the seed's library, then, when the sample names a branch,
 * branch/ laid over it and committed on that branch. Snapshots the files the
 * sample expects to stay unchanged, and keeps docs/eval out of git so a
 * harvest sees only the branch's own work.
 */
async function buildBranch(workspace: string, name: string, exp: HarvestExpectation | ReviewExpectation): Promise<void> {
  const git = (...a: string[]) => execFileSync('git',
    ['-c', 'user.name=Forge Eval', '-c', 'user.email=eval@forge.invalid', '-c', 'commit.gpgsign=false', ...a],
    { cwd: workspace, stdio: 'ignore' })
  await cp(join(PROJECTS, exp.harness?.seedFrom ?? name, 'seed'), workspace, { recursive: true })
  const ownLib = join(PROJECTS, name, 'lib')
  if (await access(ownLib).then(() => true, () => false)) {
    await rm(join(workspace, 'lib'), { recursive: true, force: true })
    await cp(ownLib, join(workspace, 'lib'), { recursive: true })
  }
  git('init', '-q', '--initial-branch=main')
  await writeFile(join(workspace, '.git', 'info', 'exclude'), 'docs/eval/\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'Initial state')
  const branch = exp.harness?.branch
  if (branch) {
    git('checkout', '-q', '-b', branch.name)
    await cp(join(PROJECTS, exp.harness?.branchFrom ?? name, 'branch'), workspace, { recursive: true })
    git('add', '-A')
    git('commit', '-q', '-m', branch.message)
  }

  const snapshot: Record<string, string | null> = {}
  for (const f of ('unchanged' in exp.expect ? exp.expect.unchanged : undefined) ?? []) snapshot[f] = await readFile(join(workspace, f), 'utf8').catch(() => null)
  await writeFile(join(workspace, 'docs', 'eval', 'snapshot.json'), JSON.stringify(snapshot, null, 2))
}

/** What the run would cost at API prices, summed from the phase transcripts. */
async function runCost(cwd: string, phases: string[]): Promise<number | undefined> {
  let total = 0
  for (const p of phases.flatMap(p => [p, `${p}-resume`])) {
    try { total += JSON.parse(await readFile(join(cwd, 'docs', 'eval', transcriptName(p)), 'utf8')).total_cost_usd ?? 0 } catch { /* no transcript */ }
  }
  return total ? Math.round(total * 100) / 100 : undefined
}

function claudeVersion(): string | null {
  try { return execFileSync(claudeBin(), ['--version'], { encoding: 'utf8' }).trim().split(/\s/)[0] || null } catch { return null }
}

function report(name: string, exp: Expectation, findings: Finding[], workspace: string): boolean {
  const ok = findings.length === 0
  console.log(`\n${ok ? 'PASS' : 'FAIL'}  ${name} — ${exp.description}`)
  for (const f of findings) console.log(`      [${f.check}] ${f.message}`)
  console.log(`      workspace: ${workspace}`)
  return ok
}

async function main() {
  const argv = process.argv.slice(2)

  if (argv[0] === 'check') {
    const [, workspace, name] = argv
    if (!workspace || !name) throw new Error('usage: eval:check <workspace> <project>')
    const { exp } = await loadProject(name)
    const ok = report(name, exp, await checkProject(resolve(workspace), exp, FORGE), resolve(workspace))
    process.exit(ok ? 0 : 1)
  }

  const flag = (f: string) => argv.includes(f)
  const modelAt = argv.indexOf('--model')
  const model = modelAt >= 0 ? argv[modelAt + 1] : undefined
  const named = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--model')
  const all = (await readdir(PROJECTS, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => e.name).sort()
  const selected = named.length ? named : all
  for (const n of selected) if (!all.includes(n)) throw new Error(`unknown project ${n}; have: ${all.join(', ')}`)

  // validate every fixture before spending anything
  const loaded = await Promise.all(selected.map(async n => [n, await loadProject(n)] as const))

  // a receipt certifies the default run: not one with permissions bypassed or the build's commands skipped
  const certify = !flag('--yolo') && !flag('--no-verify')
  const results: Record<string, SampleResult> = {}
  let failed = 0
  for (const [name, { brief, exp }] of loaded) {
    const workspace = await mkdtemp(join(tmpdir(), `forge-eval-${name}-`))
    let ok: boolean
    try {
      await mkdir(join(workspace, 'docs', 'eval'), { recursive: true })
      await writeFile(join(workspace, 'docs', 'eval', 'brief.md'), brief)
      const pins = isBranch(exp) ? [] : exp.harness?.plugins ?? []
      if (isBranch(exp)) await buildBranch(workspace, name, exp)
      else await cp(join(PROJECTS, name, 'seed'), workspace, { recursive: true }).catch(() => {})

      const stub = isBranch(exp) ? undefined : exp.harness?.judgeStub
      const judgeStub = stub ? resolve(PROJECTS, name, stub) : undefined
      const plugins = await Promise.all(pins.map(ensurePlugin))
      console.log(`\n▶ ${name}: ${exp.phases.join(' → ')}${pins.length ? ` (with ${pins.map(p => p.name).join(', ')})` : ''}`)
      for (const phase of exp.phases) {
        process.stdout.write(`  ${phase}… `)
        const code = await runPhase(workspace, phase, { yolo: flag('--yolo'), model, plugins, chromium: plugins.length ? await standInChromium() : null, judgeStub })
        console.log(code === 0 ? 'done' : `exited ${code}`)
      }
      if (!isBranch(exp) && exp.phases.includes('build') && !flag('--no-verify')) await verifyBuild(workspace, exp)
      ok = report(name, exp, await checkProject(workspace, exp, FORGE), workspace)
    } catch (e) {
      // one sample's broken setup is that sample's failure: the others still run and are recorded
      ok = report(name, exp, [{ check: 'harness', message: `the runner failed: ${(e as Error).message}` }], workspace)
    }
    if (!ok) failed++
    results[name] = { passed: ok, ranAt: new Date().toISOString(), costUsd: await runCost(workspace, exp.phases) }
  }

  console.log(`\n${loaded.length - failed}/${loaded.length} sample projects passed`)
  if (certify) {
    const receipt = await record(FORGE, results, { claude: claudeVersion(), model: model ?? null })
    const missing = all.filter(n => !receipt.samples[n])
    console.log(`receipt: evals/receipt.json updated${missing.length ? `; not yet run against these files: ${missing.join(', ')}` : ''}`)
  } else console.log('receipt: not updated (--yolo or --no-verify)')
  process.exit(failed ? 1 : 0)
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(2) })
