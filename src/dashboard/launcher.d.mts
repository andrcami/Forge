// Types for launcher.mjs, which stays plain JavaScript so the desktop launcher
// runs with node alone. Keep in step with the JSDoc there.

export interface LaunchDeps {
  home: string
  launchJson: { node?: string; fallbackRoot?: string }
  platform: string
  spawnChild(cmd: string, args: string[], opts: { cwd: string; detached: boolean; windowsHide: boolean; logPath: string }): { exited: Promise<number> }
  runInstall(cmd: string, args: string[], cwd: string, timeoutMs: number): Promise<{ ok: boolean; reason?: string }>
  openFile(path: string): void
  isHealthy(url: string): Promise<boolean>
  sleep(ms: number): Promise<void>
  now(): number
}

export function findRoot(home: string, fallbackRoot: string | undefined): Promise<string | null>
export function npmCommand(nodePath: string, exists: (p: string) => boolean, platform?: string, env?: Record<string, string | undefined>): { cmd: string; args: string[] }
export function systemRoot(env?: Record<string, string | undefined>): string
export function healthProof(token: string): string
export function windowsTool(rel: string, env?: Record<string, string | undefined>): string
export function isHealthy(url: string, timeoutMs?: number): Promise<boolean>
export function launch(deps: LaunchDeps): Promise<'running' | 'failed'>
export const LOG_MAX_BYTES: number
export function openLog(logPath: string, maxBytes?: number): number
export function runInstall(
  cmd: string, args: string[], cwd: string, timeoutMs: number,
  opts: { logPath: string; platform?: string; spawnFn?: (...args: any[]) => any; stopLimitMs?: number },
): Promise<{ ok: boolean; reason?: string }>
