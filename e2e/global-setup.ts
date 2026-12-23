import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Starts `forge dashboard` with a temporary HOME, so the run never touches the
 * user's library, projects or running dashboard. Waits for the URL it prints
 * (it carries the session token) and hands it to the specs as FORGE_DASHBOARD_URL.
 * Returns the teardown that stops the server and removes the temporary HOME.
 */
export default async function globalSetup() {
  const tmp = await mkdtemp(join(tmpdir(), 'forge-playwright-'))
  // A long HOME with no break point (no space or hyphen), as real ones often are. The footer
  // and Settings show paths under it, and such a path once made every tab scroll sideways at 390px.
  const home = join(tmp, 'AHomeFolderWithALongNameLikeManyRealOnes', 'AppDataLocalExample')
  await mkdir(home, { recursive: true })
  // one node process (tsx as a loader, not the tsx CLI, which starts a second process that a kill can orphan)
  const child = spawn(process.execPath, ['--import', 'tsx', join(ROOT, 'src', 'cli.ts'), 'dashboard', '--port', '0', '--no-open'], {
    cwd: ROOT,
    env: { ...process.env, HOME: home, USERPROFILE: home },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  const url = await new Promise<string>((resolve, reject) => {
    // on a failed start, stop the server and remove the temporary HOME before rejecting
    const fail = (message: string) => {
      clearTimeout(timer)
      child.kill()
      rm(tmp, { recursive: true, force: true, maxRetries: 5 }).finally(() => reject(new Error(message)))
    }
    const timer = setTimeout(() => fail(`the dashboard did not start in 30s:\n${log}`), 30_000)
    const read = (b: Buffer) => {
      log += b.toString()
      const m = log.match(/Forge dashboard: (http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+)/)
      if (m) { clearTimeout(timer); child.off('exit', early); resolve(m[1]) }
    }
    const early = (code: number | null) => fail(`the dashboard exited with ${code}:\n${log}`)
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    child.once('exit', early)
  })
  process.env.FORGE_DASHBOARD_URL = url

  return async () => {
    if (child.exitCode === null) {
      const exited = new Promise(r => child.once('exit', r))
      // ask the server to stop, as the page's Stop button does; kill only if it does not
      const token = new URL(url).searchParams.get('t') ?? ''
      await fetch(new URL('/api/stop', url), { method: 'POST', headers: { 'x-forge-token': token, 'content-type': 'application/json' }, body: '{}' }).catch(() => {})
      const timer = setTimeout(() => child.kill(), 5_000)
      await exited
      clearTimeout(timer)
    }
    await rm(tmp, { recursive: true, force: true, maxRetries: 5 })
  }
}
