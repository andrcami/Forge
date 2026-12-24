import { join } from 'node:path'
import { simpleGit, type SimpleGit } from 'simple-git'
import { LocalStore } from './local.js'
import type { LessonStore, MergeCheck, MergeResult, WriteResult } from './types.js'
import type { Lesson } from '../lesson.js'
import { GitTimeout, remoteGit, type RemoteGit } from '../remote-git.js'
import { withLibraryLock } from './lock.js'
import { checkoutRemoteBranch, pullLibrary, pushHead } from './remote.js'

/**
 * Wraps LocalStore with git sync: pull before a read so the library is current,
 * commit and push after a write so other machines see it. Push failures are
 * surfaced, never swallowed — a silently unpushed lesson is a lesson lost.
 */
export class GitStore implements LessonStore {
  private readonly git: SimpleGit
  private readonly local: LocalStore

  constructor(
    private readonly repoDir: string,
    private readonly subdir: string,
    private readonly remote?: string,
    /** Runs what talks to the remote, with a time limit; tests pass their own */
    private readonly remoteRun: RemoteGit = remoteGit,
  ) {
    this.git = simpleGit(repoDir)
    this.local = new LocalStore(join(repoDir, subdir))
  }

  private async pull(): Promise<void> {
    if (!this.remote) return
    try {
      await pullLibrary(this.repoDir, this.remoteRun)
    } catch (e) {
      // a remote that does not answer will not answer the fetch either
      if (!(e instanceof GitTimeout) && await checkoutRemoteBranch(this.repoDir, this.remoteRun)) return
      throw new Error(
        `could not pull the lesson library — resolve this before writing, or the ` +
        `next push will conflict: ${(e as Error).message}`,
      )
    }
  }

  /**
   * Stages and commits ONLY the lesson subdirectory. Staging the whole worktree
   * (`add '.'`) sweeps in whatever else happens to be lying in the clone — a
   * scratch script at the repo root was committed into a lesson commit exactly
   * this way. The commit is likewise pathspec-scoped, so anything a human had
   * already staged in this repo is left alone rather than shipped under a
   * `lessons:` message.
   */
  private async commit(message: string): Promise<void> {
    await this.git.add(this.subdir)
    const status = await this.git.status()
    const staged = status.staged.filter(p => p.startsWith(`${this.subdir}/`))
    if (staged.length > 0) await this.git.commit(message, [this.subdir])
    // Also with nothing to commit: an earlier write may have committed and then failed to push.
    if (this.remote && (staged.length > 0 || status.ahead > 0)) await this.push()
  }

  private async push(): Promise<void> {
    try {
      await pushHead(this.repoDir, this.remoteRun)
    } catch (e) {
      throw new Error(
        `the change is committed in ${this.repoDir}, but not pushed: ${(e as Error).message} ` +
        'The next write pushes it too, and so does Sync now on the dashboard.',
      )
    }
  }

  /** One change: pull, `work`, commit, push, with no other Forge process in the clone. */
  private change<T>(work: () => Promise<T>, message: (result: T) => string): Promise<T> {
    return withLibraryLock(this.repoDir, async () => {
      await this.pull()
      const result = await work()
      await this.commit(message(result))
      return result
    })
  }

  private async fresh<T>(read: () => Promise<T>): Promise<T> {
    if (!this.remote) return read()
    return withLibraryLock(this.repoDir, async () => { await this.pull(); return read() })
  }

  list(tags?: string[]): Promise<Lesson[]> {
    return this.fresh(() => this.local.list(tags))
  }

  read(id: string): Promise<Lesson | null> {
    return this.fresh(() => this.local.read(id))
  }

  write(lesson: Lesson): Promise<WriteResult> {
    return this.change(() => this.local.write(lesson),
      ({ after }) => `lessons: ${after.status === 'confirmed' ? 'confirm' : 'add'} ${after.id}`)
  }

  async retire(id: string, reason: string): Promise<void> {
    await this.change(async () => {
      const existing = await this.local.read(id)
      await this.local.retire(id, reason)
      return existing?.id ?? id
    }, stored => `lessons: retire ${stored}\n\n${reason}`)
  }

  retag(from: string, to: string): Promise<string[]> {
    return this.change(() => this.local.retag(from, to), changed => `lessons: retag ${from} → ${to}\n\n${changed.join('\n')}`)
  }

  merge(into: Lesson, from: string[], check?: MergeCheck): Promise<MergeResult> {
    return this.change(() => this.local.merge(into, from, check), result => {
      const others = result.removed.length ? ` (merged ${result.removed.join(', ')})` : ''
      return `lessons: merge into ${result.lesson.id}${others}`
    })
  }
}
