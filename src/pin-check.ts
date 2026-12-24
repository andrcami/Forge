/**
 * Reports eval plugin pins that are behind upstream, so a new release of a skill
 * Forge works with (Archify, the design skills) is tested on purpose instead of
 * discovered by a user.
 *
 *   tsx src/pin-check.ts [--root .] [--move [--move-summary <file>]]
 *
 * Reads every `harness.plugins` pin in evals/projects/<sample>/expect.json and
 * compares it with upstream: the newest release tag for `track: "tags"`, the
 * default branch's head otherwise. Prints a Markdown report and exits 1 when a
 * pin is behind, 2 when upstream could not be read. Projects always use the
 * version the user installed; only the evals are pinned.
 *
 * --move also rewrites every pin that is behind to upstream's commit: `ref` in
 * each sample's expect.json, `tag` and `commit` in references/companions.json,
 * and the patch version in .claude-plugin/plugin.json, package.json and
 * package-lock.json (installed copies check against companions.json). It runs no evals: the PR that carries the move
 * still needs the samples run and evals/receipt.json committed.
 */
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { withNoCwdExe } from './child-env.js'
import type { PluginPin } from '../evals/src/check.js'

export interface PinUse { pin: PluginPin; samples: string[] }

export interface PinStatus {
  name: string
  repo: string
  track: 'tags' | 'branch'
  pinned: string
  /** the commit upstream points at, or null when it could not be read */
  latest: string | null
  /** the release tag `latest` is, for `track: "tags"` */
  tag?: string
  samples: string[]
  behind: boolean
  error?: string
}

/** `git ls-remote [flags] <repo> [patterns]` output: one `<sha>\t<ref>` per line. */
export type LsRemote = (repo: string, flags: string[], patterns?: string[]) => string

// Windows: never run a git.exe from the current folder (lesson windows-spawn-no-cwd-exe-lookup)
const GIT_OPTS = { encoding: 'utf8' as const, timeout: 60_000, cwd: tmpdir(), windowsHide: true, env: withNoCwdExe() }

const lsRemoteArgs = (repo: string, flags: string[], patterns: string[]) =>
  ['ls-remote', ...flags, `https://github.com/${repo}.git`, ...patterns]

export const gitLsRemote: LsRemote = (repo, flags, patterns = []) =>
  execFileSync('git', lsRemoteArgs(repo, flags, patterns), GIT_OPTS)

/** The same as LsRemote, without blocking the event loop (for the dashboard server). */
export type LsRemoteAsync = (repo: string, flags: string[], patterns?: string[]) => Promise<string>

const execFileAsync = promisify(execFile)

export const gitLsRemoteAsync: LsRemoteAsync = async (repo, flags, patterns = []) =>
  (await execFileAsync('git', lsRemoteArgs(repo, flags, patterns), GIT_OPTS)).stdout

/** Every pin the samples use, one entry per repo and commit, with the samples that use it. */
export async function collectPins(root: string): Promise<PinUse[]> {
  const projects = join(root, 'evals', 'projects')
  const uses = new Map<string, PinUse>()
  for (const d of (await readdir(projects, { withFileTypes: true })).filter(d => d.isDirectory()).map(d => d.name).sort()) {
    let exp: { harness?: { plugins?: PluginPin[] } }
    try { exp = JSON.parse(await readFile(join(projects, d, 'expect.json'), 'utf8')) } catch { continue }
    for (const pin of exp.harness?.plugins ?? []) {
      const key = `${pin.repo}@${pin.ref}`
      const use = uses.get(key) ?? { pin, samples: [] }
      use.samples.push(d)
      uses.set(key, use)
    }
  }
  return [...uses.values()]
}

const RELEASE = /^v?\d+(\.\d+)*$/

/** The newest release tag and its commit: the peeled `^{}` line for an annotated tag. */
export function newestTag(lsRemoteTags: string): { tag: string; sha: string } | null {
  const shas = new Map<string, string>()
  const order: string[] = []
  for (const line of lsRemoteTags.split('\n')) {
    const [sha, ref] = line.trim().split(/\s+/)
    if (!sha || !ref?.startsWith('refs/tags/')) continue
    const peeled = ref.endsWith('^{}')
    const tag = ref.slice('refs/tags/'.length).replace(/\^\{\}$/, '')
    if (!RELEASE.test(tag)) continue
    if (!shas.has(tag)) order.push(tag)
    if (peeled || !shas.has(tag)) shas.set(tag, sha)
  }
  const parts = (t: string) => t.replace(/^v/, '').split('.').map(Number)
  order.sort((a, b) => {
    const x = parts(a), y = parts(b)
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0)
    return 0
  })
  return order.length ? { tag: order[0], sha: shas.get(order[0])! } : null
}

export function checkPin(use: PinUse, lsRemote: LsRemote = gitLsRemote): PinStatus {
  const { pin, samples } = use
  const track = pin.track ?? 'branch'
  const base = { name: pin.name, repo: pin.repo, track, pinned: pin.ref, samples }
  try {
    if (track === 'tags') {
      const newest = newestTag(lsRemote(pin.repo, ['--tags']))
      if (!newest) return { ...base, latest: null, behind: false, error: 'no release tags upstream' }
      return { ...base, latest: newest.sha, tag: newest.tag, behind: newest.sha !== pin.ref }
    }
    const head = lsRemote(pin.repo, [], ['HEAD']).trim().split(/\s+/)[0]
    if (!/^[0-9a-f]{40}$/.test(head ?? '')) return { ...base, latest: null, behind: false, error: 'could not read the default branch' }
    return { ...base, latest: head, behind: head !== pin.ref }
  } catch (e) {
    return { ...base, latest: null, behind: false, error: (e as Error).message.split('\n')[0] }
  }
}

export function report(statuses: PinStatus[]): string {
  const short = (s: string | null) => (s ? `\`${s.slice(0, 12)}\`` : '—')
  const rows = statuses.map(s => {
    const latest = s.error ? `⚠️ ${s.error}` : `${s.tag ? `${s.tag} ` : ''}${short(s.latest)}`
    const state = s.error ? 'unknown' : s.behind ? '**behind**' : 'current'
    return `| ${s.name} (\`${s.repo}\`) | ${s.track === 'tags' ? 'newest release' : 'default branch'} | ${short(s.pinned)} | ${latest} | ${state} | ${s.samples.join(', ')} |`
  })
  const behind = statuses.filter(s => s.behind)
  const lines = [
    '| Skill | Tracks | Pinned | Upstream | State | Samples |',
    '|---|---|---|---|---|---|',
    ...rows,
  ]
  if (behind.length) {
    lines.push('', 'To move a pin: set `ref` in each sample\'s `expect.json` to the upstream commit above, and its `commit` and `tag` in `references/companions.json` (what installed copies are checked against), run every sample (`npm run eval`: the move changes files the receipt covers, so earlier results no longer count), and commit the new `evals/receipt.json` in a PR. If a sample fails, the new version changed something Forge relies on: fix Forge or keep the old pin, and say which in the PR.')
  }
  lines.push('', 'Projects always use the version the user installed; only the evals are pinned.')
  return lines.join('\n')
}

/** Keeps a file's JSON layout: two-space indent and a trailing newline. */
async function rewriteJson(file: string, change: (json: any) => boolean): Promise<boolean> {
  const json = JSON.parse(await readFile(file, 'utf8'))
  if (!change(json)) return false
  await writeFile(file, JSON.stringify(json, null, 2) + '\n')
  return true
}

/** The files --move changed, relative to root. Pins that are not behind, or could not be read, stay. */
export async function movePins(root: string, statuses: PinStatus[]): Promise<string[]> {
  const behind = statuses.filter(s => s.behind && s.latest)
  if (!behind.length) return []
  const changed: string[] = []
  const to = new Map(behind.map(s => [`${s.repo}@${s.pinned}`, s]))
  const samples = [...new Set(behind.flatMap(s => s.samples))].sort()
  for (const d of samples) {
    const rel = join('evals', 'projects', d, 'expect.json')
    const moved = await rewriteJson(join(root, rel), exp => {
      let any = false
      for (const pin of exp.harness?.plugins ?? []) {
        const s = to.get(`${pin.repo}@${pin.ref}`)
        if (s) { pin.ref = s.latest; any = true }
      }
      return any
    })
    if (moved) changed.push(rel)
  }
  const companions = join('references', 'companions.json')
  if (await rewriteJson(join(root, companions), json => {
    let any = false
    for (const c of json.companions ?? []) {
      const s = behind.find(b => b.repo === c.repo && b.pinned === c.commit)
      if (!s) continue
      c.commit = s.latest
      if (s.tag) {
        // a skill's npx arguments name the release too: keep them on the pin
        if (Array.isArray(c.upgrade?.npx)) c.upgrade.npx = c.upgrade.npx.map((a: string) => a === `${c.repo}@${c.tag}` ? `${c.repo}@${s.tag}` : a)
        c.tag = s.tag
      }
      any = true
    }
    return any
  })) {
    changed.push(companions)
    const plugin = join('.claude-plugin', 'plugin.json')
    let version = ''
    await rewriteJson(join(root, plugin), json => {
      const v = /^(\d+)\.(\d+)\.(\d+)$/.exec(json.version ?? '')
      if (!v) return false
      version = json.version = `${v[1]}.${v[2]}.${Number(v[3]) + 1}`
      return true
    }) && changed.push(plugin)
    // package.json and its lockfile carry the same version (tests/version-sync.test.ts).
    if (version) {
      await rewriteJson(join(root, 'package.json'), json => { json.version = version; return true }) && changed.push('package.json')
      await rewriteJson(join(root, 'package-lock.json'), json => {
        json.version = version
        if (json.packages?.['']) json.packages[''].version = version
        return true
      }) && changed.push('package-lock.json')
    }
  }
  return changed
}

/** What the pin-move PR is called and says: one branch per set of target releases, so a rerun never overwrites work pushed to it. */
export function moveSummary(statuses: PinStatus[], changed: string[]) {
  const moved = statuses.filter(s => s.behind && s.latest)
  const to = (s: PinStatus) => s.tag ?? s.latest!.slice(0, 7)
  const samples = [...new Set(moved.flatMap(s => s.samples))].sort()
  const branch = `eval-pins/${moved.map(s => `${s.name}-${to(s)}`).join('_')}`.replace(/[^A-Za-z0-9._/-]/g, '-')
  return {
    branch,
    title: `Move eval pins: ${moved.map(s => `${s.name} ${to(s)}`).join(', ')}`,
    samples,
    changed,
    body: [
      'The weekly pin check moved these pins to their newest upstream release:',
      '',
      ...moved.map(s => `- **${s.name}** (\`${s.repo}\`): \`${s.pinned.slice(0, 12)}\` → ${s.tag ? `${s.tag} ` : ''}\`${s.latest!.slice(0, 12)}\` (samples: ${s.samples.join(', ')})`),
      '',
      `Files: ${changed.map(f => `\`${f}\``).join(', ')}.`,
      '',
      '**Before this merges**, run every sample and push the receipt to this branch (the `run-evals` skill does this). Moving a pin changes files the receipt covers, so the earlier results no longer count: running only the samples above leaves the others "not run against these files".',
      '',
      '```bash',
      `git fetch origin && git switch ${branch}`,
      'npm ci && npm run eval',
      'git add evals/receipt.json && git commit -m "Record the eval receipt" && git push',
      '```',
      '',
      `To check the new release first, run the samples that use it: \`npm run eval -- ${samples.join(' ')}\`. Then run all of them.`,
      '',
      'CI stays red until `evals/receipt.json` covers these files. A PR opened by the workflow does not start CI by itself; your receipt push does. If a sample fails, the new release changed something Forge relies on: fix Forge on this branch, or close the PR to keep the old pin.',
    ].join('\n'),
  }
}

async function main(argv: string[]): Promise<number> {
  const at = argv.indexOf('--root')
  const root = resolve(at >= 0 ? argv[at + 1] : '.')
  const statuses = (await collectPins(root)).map(u => checkPin(u))
  console.log(report(statuses))
  if (argv.includes('--move')) {
    const changed = await movePins(root, statuses)
    console.error(changed.length ? `moved pins in: ${changed.join(', ')}` : 'no pins to move')
    const out = argv.indexOf('--move-summary')
    if (out >= 0 && changed.length) await writeFile(resolve(argv[out + 1]), JSON.stringify(moveSummary(statuses, changed), null, 2) + '\n')
  }
  if (statuses.some(s => s.behind)) return 1
  if (statuses.some(s => s.error)) return 2
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then(code => process.exit(code), e => { console.error(e); process.exit(2) })
}
