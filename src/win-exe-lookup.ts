/**
 * On Windows, a program started by bare name (`git`, `gh.exe`, `claude`) is looked up in the
 * current folder before PATH, unless NoDefaultCurrentDirectoryInExePath is set. Forge runs in
 * the user's projects, which may be untrusted clones with a planted git.exe or gh.exe.
 *
 * libuv reads the flag from this process's own environment, not from the env given to the
 * child, so it must be set here, once, before anything is spawned.
 */
export function blockCwdExeLookup(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): void {
  if (platform === 'win32') env.NoDefaultCurrentDirectoryInExePath = '1'
}
