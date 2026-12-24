import { isAbsolute, join, resolve } from 'node:path'
import { simpleGit } from 'simple-git'
import type { StoreConfig } from './store/types.js'
import { backgroundGit, type RemoteGit } from './remote-git.js'
import { withLibraryLock } from './store/lock.js'
import { pushHead } from './store/remote.js'

/** A browsable web link for the library's remote, or null when there is none to show. */
export function libraryUrl(store: StoreConfig): string | null {
  if (store.backend !== 'git' || !store.remote) return null
  const remote = store.remote.trim()
  const scp = /^git@([\w.-]+):(.+?)(?:\.git)?\/?$/.exec(remote)
  if (scp && scp[1]!.toLowerCase() === 'github.com') return `https://github.com/${scp[2]}`
  if (/^https:\/\//i.test(remote)) {
    let u: URL
    try { u = new URL(remote) } catch { return null }
    if (u.hostname === 'github.com') return `https://github.com${u.pathname.replace(/\/+$/, '').replace(/\.git$/, '')}`
    return u.origin + u.pathname
  }
  return null
}

export type SwitchRequest = { backend: 'git'; repo: string; path: string } | { backend: 'local'; path: string }

const REPO_FORMS = [/^[\w.-]+\/[\w.-]+$/, /^https:\/\//, /^ssh:\/\//, /^[\w.-]+@\w[\w.-]*:/]

/** Checks a library switch request from the dashboard; throws a short, plain Error on bad input. */
export function parseSwitch(body: unknown, home: string): SwitchRequest {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('send { "backend": "git" | "local", "path": "<folder>" }')
  }
  const { backend, repo, path } = body as Record<string, unknown>
  if (backend !== 'git' && backend !== 'local') throw new Error('backend must be "git" or "local"')
  if (typeof path !== 'string' || !path.trim()) throw new Error('give a folder for the library, such as ~/lessons')
  const given = path.trim().replace(/^~(?=$|[\\/])/, home)
  if (!isAbsolute(given)) throw new Error(`give a full path, such as C:/dev-Projects or ~/code: ${given}`)
  const folder = resolve(given)
  if (backend === 'local') return { backend, path: folder }
  const url = typeof repo === 'string' ? repo.trim() : ''
  // this value reaches `git clone`: refuse options and transport helpers before anything else
  if (!url || url.startsWith('-') || url.includes('::') || !REPO_FORMS.some(f => f.test(url))) {
    throw new Error('give the repo as owner/name, a https:// address, or git@host:owner/name')
  }
  // a name or token in the address would be saved in config.json and shown on the dashboard
  if (/^https:\/\/[^/?#]*@/i.test(url)) {
    throw new Error('leave the name and token out of the https:// address and let git\'s credential helper sign in')
  }
  return { backend, repo: url, path: folder }
}

/** Where a library lives by default: one folder per repo, or the shared local one. */
export function defaultLibraryPath(home: string, repo?: string): string {
  const base = join(home, '.claude', 'forge')
  const name = repo?.trim().replace(/\/+$/, '').replace(/\.git$/, '').split(/[/:]/).pop()
  return join(base, name ? `lessons-${name}` : 'lessons')
}

/** Pushes the library clone when it holds commits the remote lacks; true when it pushed. */
export async function pushIfAhead(path: string, runGit: RemoteGit = backgroundGit): Promise<boolean> {
  return withLibraryLock(path, async () => {
    const { ahead } = await simpleGit(path).status()
    if (ahead <= 0) return false
    await pushHead(path, runGit)
    return true
  })
}
