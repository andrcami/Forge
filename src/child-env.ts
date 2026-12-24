/**
 * Windows looks for a bare program name (`git`, `claude.exe`, `where.exe`) in
 * the current folder before PATH. Forge often runs in a project it did not
 * write, such as a clone being adopted, so a `git.exe` committed there would
 * run in place of the real one. NoDefaultCurrentDirectoryInExePath turns that
 * lookup off. Other platforms ignore it.
 *
 * Node (libuv) reads the flag from its own process env when it starts a program,
 * not from the env given to the child: set it with guardExeLookup at each entry
 * (main in cli.ts, the evals runner, pin-check, each hook) before any spawn.
 * withNoCwdExe only matters for a child that does its own lookup, such as
 * cmd.exe under shell: true, and keeps the flag in an env a spawn builds itself.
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
