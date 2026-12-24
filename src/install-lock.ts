/**
 * One install or upgrade of a plugin or companion at a time on this machine:
 * the CLI and the dashboard change the same marketplaces, plugin record and
 * checkout folder. A second one is refused at once; it does not wait, because
 * the state it was asked to change is about to be another one.
 */
import { join } from 'node:path'
import { withLock } from './store/lock.js'

export const INSTALL_RUNNING = 'another install or upgrade is still running — try again when it is done'

export class InstallRunning extends Error {
  constructor() { super(INSTALL_RUNNING) }
}

export function withInstallLock<T>(home: string, work: () => Promise<T>): Promise<T> {
  return withLock(join(home, '.claude', 'forge', 'plugin-install.lock'), work, { refuse: () => new InstallRunning(), waiting: 'an earlier install or upgrade was stopped; waiting for its lock to expire (up to 30 s)…' })
}
