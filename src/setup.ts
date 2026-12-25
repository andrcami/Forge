import { execFile } from 'node:child_process'
import { access, mkdir, readFile, readdir, rm, writeFile, copyFile } from 'node:fs/promises'
import { dirname, join, relative, isAbsolute, resolve } from 'node:path'
import { promisify } from 'node:util'
import { simpleGit } from 'simple-git'
import { LocalStore } from './store/local.js'
import { parseLesson } from './lesson.js'
import type { StoreConfig } from './store/types.js'
import { FIRST_CONTACT_MS, GitTimeout, REMOTE_GIT_MS, remoteGit, type RemoteGit } from './remote-git.js'
import { withLibraryLock, withLock } from './store/lock.js'
import { checkoutRemoteBranch, isBorn, pullLibrary, pushHead } from './store/remote.js'

const run = promisify(execFile)
const exists = (p: string) => access(p).then(() => true, () => false)

export interface InitOptions {
  home: string
  /** `owner/name` on GitHub, or any git URL. Omit with `local`. */
  repo?: string
  /** Where the clone lives (git), or the lesson directory (local). */
  path: string
  local?: boolean
  /** Create the GitHub repo, private, when it does not exist. Needs `gh`. */
  create?: boolean
  /** A directory of lesson files to bring into the library. */
  importFrom?: string
  /** Replace an existing, different config (the old one is kept as config.json.bak). */
  force?: boolean
  /** Write the config to this project's .forge.json instead of the machine config. */
  projectDir?: string
  /** Replaces the GitHub CLI (tests inject a fake); defaults to ghRunner */
  runGh?: RunGh
  /** Replaces the git that talks to the remote (tests); defaults to remoteGit */
  runGit?: RemoteGit
  log: (s: string) => void
}

const SLUG = /^[\w.-]+\/[\w.-]+$/

const README = `# Forge lessons

The portable lesson library for Forge. **Keep this repository private:** lessons
are real findings from working codebases.

Lessons live in \`lessons/\`, one Markdown file each. Don't edit them by hand:
Forge reads and writes them through \`bin/forge lessons …\`, which pulls first,
validates, merges a second sighting into \`confirmed\`, commits only
\`lessons/\`, and pushes.
`

/**
 * The GitHub CLI's executable. On Windows, name the .exe: execFile does not apply
 * PATHEXT the way a shell does, and a stray extension-less `gh` file earlier on
 * PATH (seen in C:\Windows\System32) would otherwise shadow the real CLI.
 */
export function ghCommand(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'gh.exe' : 'gh'
}

/** Runs the GitHub CLI: its trimmed stdout, or null when it fails or is not installed. */
export type RunGh = (args: string[]) => Promise<string | null>

export const ghRunner: RunGh = async args => {
  try { return (await run(ghCommand(), args, { timeout: REMOTE_GIT_MS, windowsHide: true })).stdout.trim() } catch { return null }
}

/** Resolves a slug to a clone URL, creating the repo (private) if asked. */
async function resolveRemote(repo: string, create: boolean, log: (s: string) => void, gh: RunGh, runGit: RemoteGit): Promise<string> {
  if (!SLUG.test(repo)) {
    try { await runGit(undefined, ['ls-remote', '--', repo], FIRST_CONTACT_MS) } catch {
      throw new Error(`cannot reach ${repo} — check the URL and your git credentials`)
    }
    return repo
  }

  const hasGh = (await gh(['--version'])) !== null
  if (!hasGh) {
    const url = `git@github.com:${repo}.git`
    try { await runGit(undefined, ['ls-remote', '--', url], FIRST_CONTACT_MS); return url } catch {
      throw new Error(create
        ? `${repo} does not exist or is unreachable, and creating it needs the GitHub CLI (gh), which is not installed. ` +
          `Create it as a private, empty repo at https://github.com/new, then run this again.`
        : `cannot reach ${url} — create it as a private, empty repo at https://github.com/new, or check your SSH key`)
    }
  }

  const view = () => gh(['repo', 'view', repo, '--json', 'url', '--jq', '.url'])
  let url = await view()
  if (url === null) {
    if (!create) throw new Error(`${repo} does not exist (or gh cannot see it) — rerun with --create to create it as a private repo`)
    const made = await gh(['repo', 'create', repo, '--private', '--description', 'Forge lesson library (private)'])
    if (made === null) throw new Error(`gh could not create ${repo} — run \`gh auth status\` and check you may create repos there`)
    log(`created ${repo} (private)`)
    url = await view()
    if (url === null) throw new Error(`created ${repo} but gh cannot read it back`)
  }
  return url.endsWith('.git') || !/^https?:/.test(url) ? url : `${url}.git`
}

async function importLessons(from: string, lessonsDir: string): Promise<number> {
  const store = new LocalStore(lessonsDir)
  let n = 0
  for (const name of (await readdir(from)).filter(f => f.endsWith('.md'))) {
    const lesson = parseLesson(await readFile(join(from, name), 'utf8'))
    if (lesson.scope !== 'portable') continue
    await store.write(lesson)
    n++
  }
  return n
}

/** A path inside home as `~/…`, so a committed .forge.json works on every machine. */
function portable(path: string, home: string): string {
  const rel = relative(home, path)
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? `~/${rel}` : path
}

async function writeConfig(home: string, store: StoreConfig, force: boolean, log: (s: string) => void, projectDir?: string): Promise<string> {
  const file = projectDir ? join(projectDir, '.forge.json') : join(home, '.claude', 'forge', 'config.json')
  if (projectDir) store = { ...store, path: portable(store.path, home) }
  let others: Record<string, unknown> = {}
  if (await exists(file)) {
    const current = await readFile(file, 'utf8')
    others = JSON.parse(current)
    // Same store means unchanged, whatever other keys (dashboard settings) sit beside it.
    if (JSON.stringify(others.store) === JSON.stringify(store)) return file
    if (!force) {
      throw new Error(`${file} already points somewhere else:\n${current.trim()}\nRerun with --force to replace it (the old one is kept as config.json.bak).`)
    }
    await copyFile(file, `${file}.bak`)
    log(`previous config kept at ${file}.bak`)
  }
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify({ ...others, store }, null, 2) + '\n')
  return file
}

/**
 * Sets up the lesson library on this machine: resolves (or creates) the repo,
 * clones it, seeds an empty one, optionally imports existing lessons, and
 * writes ~/.claude/forge/config.json.
 */
export async function initStore(o: InitOptions): Promise<StoreConfig> {
  if (o.local) {
    const store: StoreConfig = { backend: 'local', path: o.path }
    if (o.importFrom) o.log(`imported ${await importLessons(o.importFrom, o.path)} lessons`)
    o.log(`config written: ${await writeConfig(o.home, store, !!o.force, o.log, o.projectDir)}`)
    return store
  }
  if (!o.repo) throw new Error('store init needs --repo <owner/name|git-url>, or --local')

  const runGit = o.runGit ?? remoteGit
  const remote = await resolveRemote(o.repo, !!o.create, o.log, o.runGh ?? ghRunner, runGit)

  // Beside the folder, not in it: until the clone is whole there is no safe place inside.
  const found = await withLock(`${resolve(o.path)}.forge-lock`, () => ensureClone(o, remote, runGit))
  await withLibraryLock(o.path, () => prepareClone(o, found, runGit))

  const store: StoreConfig = { backend: 'git', path: o.path, remote, subdir: 'lessons' }
  o.log(`config written: ${await writeConfig(o.home, store, !!o.force, o.log, o.projectDir)}`)
  return store
}

/** Clones the library into `o.path`, or checks the clone that is there. True when there was one. */
async function ensureClone(o: InitOptions, remote: string, runGit: RemoteGit): Promise<boolean> {
  const found = await exists(join(o.path, '.git'))
  if (found) {
    const origin = (await simpleGit(o.path).getRemotes(true)).find(r => r.name === 'origin')?.refs.fetch
    if (origin !== remote) throw new Error(`${o.path} is already a clone of ${origin ?? 'nothing'}, not ${remote}`)
    o.log(`using existing clone at ${o.path}`)
  } else {
    if (await exists(o.path) && (await readdir(o.path)).length > 0) {
      throw new Error(`${o.path} exists and is not empty — choose another --path`)
    }
    await mkdir(dirname(o.path), { recursive: true })
    try {
      await runGit(undefined, ['clone', '--', remote, o.path])
    } catch (e) {
      // git was stopped before it could clean up. A half clone must not pass for a clone on a retry: its
      // missing files would be committed as deleted. Only git's own folder goes; other files may be the user's.
      if (e instanceof GitTimeout && e.stopped) {
        await rm(join(o.path, '.git'), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
      }
      throw e
    }
    o.log(`cloned ${remote} → ${o.path}`)
  }
  return found
}

/** Brings a clone up to date, seeds an empty library, imports lessons, and pushes. Runs under the library lock. */
async function prepareClone(o: InitOptions, found: boolean, runGit: RemoteGit): Promise<void> {
  const git = simpleGit(o.path)
  // no commits anywhere: a freshly created repo (git exits silently non-zero on an unborn HEAD)
  let empty = (await git.raw(['rev-list', '-n', '1', '--all'])).trim() === ''
  // An earlier run can have committed here and then failed to push, so the remote can still be empty.
  const remoteEmpty = found ? (await runGit(o.path, ['ls-remote', '--heads', 'origin'])).trim() === '' : empty
  if (!remoteEmpty && !(await isBorn(o.path))) {
    // cloned while the remote was empty, or stopped early, or the remote's HEAD names a branch it lacks
    if (!(await checkoutRemoteBranch(o.path, runGit))) {
      throw new Error(`could not check out the library in ${o.path} — ` + (empty
        ? 'delete that folder and run this again'
        : 'it may hold lessons that are not pushed, so do not delete it. Check out its main branch, then run this again'))
    }
    empty = false
  } else if (empty) await git.raw(['checkout', '-q', '-B', 'main'])
  else {
    // A clone that was stopped before it wrote its files looks like one whose lessons were all deleted.
    const missing = (await git.raw(['diff', '--name-only', '--diff-filter=D', 'HEAD'])).split('\n').filter(Boolean)
    if (missing.length) {
      throw new Error(`${o.path} lacks ${missing.length} file(s) that its last commit has, such as ${missing[0]}. ` +
        'It may be a clone that was stopped. To bring back those files only, run this in that folder, then run setup again:\n' +
        '  git diff --name-only --diff-filter=D HEAD | git restore --staged --worktree --pathspec-from-file=-')
    }
    if (!remoteEmpty) await pullLibrary(o.path, runGit)
  }

  const lessonsDir = join(o.path, 'lessons')
  const toCommit: string[] = []
  if (!(await exists(lessonsDir))) {
    await mkdir(lessonsDir, { recursive: true })
    await writeFile(join(lessonsDir, '.gitkeep'), '')
    toCommit.push('lessons')
  }
  if (empty && !(await exists(join(o.path, 'README.md')))) {
    await writeFile(join(o.path, 'README.md'), README)
    toCommit.push('README.md')
  }
  let imported = 0
  if (o.importFrom) {
    imported = await importLessons(o.importFrom, lessonsDir)
    if (imported) toCommit.push('lessons')
  }
  let committed = false
  if (toCommit.length) {
    await git.add([...new Set(toCommit)])
    if ((await git.status()).staged.length) {
      await git.commit(imported ? `lessons: import ${imported} lessons` : 'lessons: initialise the library')
      committed = true
    }
  }
  // Before the config is written: a library that is not pushed must not look ready.
  if (committed || remoteEmpty || (await git.status()).ahead > 0) {
    try {
      if (remoteEmpty) {
        await runGit(o.path, ['push', 'origin', 'HEAD:refs/heads/main'])
        await git.raw(['branch', '--set-upstream-to=origin/main']).catch(() => {})
      } else await pushHead(o.path, runGit)
    } catch (e) {
      throw new Error(`the library is committed in ${o.path}, but not pushed: ${(e as Error).message} Run this again to push it.`)
    }
    o.log(!committed ? 'pushed the commits that an earlier run left'
      : imported ? `imported ${imported} lessons, committed and pushed` : 'initialised the library, committed and pushed')
  }
}
