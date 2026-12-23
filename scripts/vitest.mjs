#!/usr/bin/env node
// Starts vitest from a working directory whose drive letter is uppercase.
//
// On Windows a Git Bash `/c/...` path, or a VS Code terminal that opens in
// `c:\...`, gives a lowercase drive letter. Vite resolves files under the real
// path (`C:\...`), so vitest loads its own module twice, once per spelling,
// and every test file fails before its tests start ("Vitest failed to find
// the runner"). vitest reads the working directory before it loads its
// config, so no config setting fixes this: the directory has to be right when
// vitest starts. Library lesson: vitest-drive-letter-case-loads-twice.
//
// Off Windows, or with the letter already uppercase, this only starts vitest.
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** `c:\x` → `C:\x`; any other path unchanged. */
export function upperDrive(path) {
  return /^[a-z]:/.test(path) ? path[0].toUpperCase() + path.slice(1) : path
}

const root = upperDrive(join(dirname(fileURLToPath(import.meta.url)), '..'))
const cwd = process.platform === 'win32' ? upperDrive(process.cwd()) : process.cwd()
// The vitest package exports do not include vitest.mjs, so build the path; require.resolve would refuse it.
const bin = join(root, 'node_modules', 'vitest', 'vitest.mjs')

if (process.argv[1] && upperDrive(fileURLToPath(import.meta.url)) === upperDrive(process.argv[1])) {
  const child = spawn(process.execPath, [bin, ...process.argv.slice(2)], { cwd, stdio: 'inherit' })
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig))
  child.on('error', err => { console.error(`could not start vitest: ${err.message}`); process.exit(1) })
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
}
