import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { simpleGit } from 'simple-git'
import type { RemoteGit } from '../remote-git.js'

/**
 * How Forge moves the library's commits to and from its remote. The rule for
 * all of it: a commit that is only here is never dropped, and is never called
 * pushed when it is not.
 */

/** Whether a merge is going on in the clone. Asks git, because `.git` can be a file that names another folder. */
async function merging(repoDir: string): Promise<boolean> {
  const path = await simpleGit(repoDir).raw(['rev-parse', '--git-path', 'MERGE_HEAD']).then(s => s.trim(), () => '')
  return path !== '' && existsSync(resolve(repoDir, path))
}

/**
 * Pulls with a merge, whatever pull.rebase and pull.ff say: with neither set,
 * git refuses to pull once both sides have commits, which is the normal state
 * after a push that failed. A merge that conflicts is undone, so the clone stays
 * usable and both sides keep their commits.
 */
export async function pullLibrary(repoDir: string, runGit: RemoteGit): Promise<void> {
  const before = await merging(repoDir)
  try {
    await runGit(repoDir, ['pull', '--no-rebase', '--ff', '--no-edit'])
  } catch (e) {
    if (!before && await merging(repoDir)) await simpleGit(repoDir).raw(['merge', '--abort']).catch(() => {})
    throw e
  }
}

/**
 * Pushes HEAD to the branch it tracks. A bare `git push` relies on push.default
 * and a local branch name that matches its upstream — neither holds when the
 * clone's default branch (e.g. "master", per the user's init.defaultBranch)
 * differs from the remote's branch (e.g. "main"), which git then refuses as
 * ambiguous. Naming the upstream's branch sidesteps that. The bare push is only
 * for a branch that tracks nothing: after a refused push it could "succeed" by
 * making a new branch on the remote.
 */
export async function pushHead(repoDir: string, runGit: RemoteGit): Promise<void> {
  const upstream = await simpleGit(repoDir)
    .raw(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])
    .then(s => s.trim(), () => '')
  if (upstream && !upstream.startsWith('origin/')) {
    // it tracks a branch of this same clone, so a bare push would go nowhere and report success
    throw new Error(`the branch checked out in ${repoDir} tracks ${upstream}, not a branch of origin — check out the library's main branch there.`)
  }
  const branch = upstream.slice('origin/'.length)
  await runGit(repoDir, branch ? ['push', 'origin', `HEAD:refs/heads/${branch}`] : ['push'])
}

/** Whether HEAD names a commit; it does not in a clone whose branch was never made. */
export const isBorn = (repoDir: string): Promise<boolean> =>
  simpleGit(repoDir).raw(['rev-parse', '--verify', 'HEAD']).then(() => true, () => false)

/**
 * Checks out the remote's branch in a clone that has none of its own, when the
 * remote has exactly one. A fresh clone can land with no commits and no branch
 * tracking a remote ref — e.g. the bare remote's HEAD symref points at a branch
 * (named per whichever machine's init.defaultBranch initialized it) that was
 * never pushed — and then `git pull` has no upstream to resolve.
 *
 * `checkout -B` resets a local branch of that name, so this refuses (false) when
 * HEAD or any local branch has a commit that the remote does not have: that can
 * be a lesson not yet pushed. It also refuses in the middle of a merge.
 */
export async function checkoutRemoteBranch(repoDir: string, runGit: RemoteGit): Promise<boolean> {
  const git = simpleGit(repoDir)
  try {
    await runGit(repoDir, ['fetch', 'origin'])
    const names = (await git.branch(['-r'])).all.filter(b => b !== 'origin/HEAD')
    if (names.length !== 1) return false
    const head = await isBorn(repoDir) ? ['HEAD'] : []
    if ((await git.raw(['rev-list', '-n', '1', ...head, '--branches', '--not', '--remotes=origin'])).trim() !== '') return false
    if (await merging(repoDir)) return false
    const name = names[0]!.replace(/^origin\//, '')
    await git.checkout(['-B', name, '--track', `origin/${name}`])
    return true
  } catch {
    return false
  }
}
