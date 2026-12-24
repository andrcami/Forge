/**
 * Windows looks for a bare program name (`git`, `claude.exe`, `where.exe`) in
 * the current folder before PATH. Forge often runs in a project it did not
 * write, such as a clone being adopted, so a `git.exe` committed there would
 * run in place of the real one. Setting NoDefaultCurrentDirectoryInExePath in
 * a child's environment turns that lookup off. Other platforms ignore it.
 *
 * The CLI sets it once in process.env (see main in cli.ts), so every child it
 * starts inherits it, simple-git's included. A spawn that builds its own
 * environment passes it through withNoCwdExe.
 */
export const NO_CWD_EXE = 'NoDefaultCurrentDirectoryInExePath'

/** A copy of env with the current-folder lookup turned off. */
export function withNoCwdExe(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...env, [NO_CWD_EXE]: '1' }
}

/** Turns the lookup off in env itself (default process.env), for every child started after this. */
export function guardExeLookup(env: NodeJS.ProcessEnv = process.env): void {
  env[NO_CWD_EXE] = '1'
}
