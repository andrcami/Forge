import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { simpleGit } from 'simple-git'
import type { RemoteGit } from '../remote-git.js'

/**
 * How Forge moves the library's commits to and from its remote. The rule for
 * all of it: a commit that is only here is never dropped, and is never called
 * pushed when it is not.
 */

/**
 * Pulls with a merge, whatever pull.rebase and pull.ff say: with neither set,
 * git refuses to pull once both sides have commits, which is the normal state
 * after a push that failed. A merge that conflicts is undone, so the clone stays
 * usable and both sides keep their commits.
 */
export async function pullLibrary(repoDir: string, runGit: RemoteGit): Promise<void> {
  const mergeHead = join(repoDir, '.git', 'MERGE_HEAD')
  const before = existsSync(mergeHead)
  try {
    await runGit(repoDir, ['pull', '--no-rebase', '--ff', '--no-edit'])
  } catch (e) {
    if (!before && existsSync(mergeHead)) await simpleGit(repoDir).raw(['merge', '--abort']).catch(() => {})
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
  const branch = upstream.split('/').slice(1).join('/')
  await runGit(repoDir, branch ? ['push', 'origin', `HEAD:refs/heads/${branch}`] : ['push'])
}

/**
 * Checks out the remote's branch in a clone that has none of its own, when the
 * remote has exactly one. A fresh clone can land with no commits and no branch
 * tracking a remote ref — e.g. the bare remote's HEAD symref points at a branch
 * (named per whichever machine's init.defaultBranch initialized it) that was
 * never pushed — and then `git pull` has no upstream to resolve.
 *
 * `checkout -B` resets the branch, so this refuses (false) when HEAD has a
 * commit that the remote does not have: that can be a lesson not yet pushed.
 */
export async function checkoutRemoteBranch(repoDir: string, runGit: RemoteGit): Promise<boolean> {
  const git = simpleGit(repoDir)
  try {
    await runGit(repoDir, ['fetch', 'origin'])
    const names = (await git.branch(['-r'])).all.filter(b => b !== 'origin/HEAD')
    if (names.length !== 1) return false
    const born = await git.raw(['rev-parse', '--verify', 'HEAD']).then(() => true, () => false)
    if (born && (await git.raw(['rev-list', '-n', '1', 'HEAD', '--not', '--remotes=origin'])).trim() !== '') return false
    const name = names[0]!.replace(/^origin\//, '')
    await git.checkout(['-B', name, '--track', `origin/${name}`])
    return true
  } catch {
    return false
  }
}
