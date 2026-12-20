/**
 * Writes and removes the "Forge Dashboard" shortcut of this system.
 *
 * Every system gets `~/.claude/forge/launcher/` with a copy of
 * `src/dashboard/launcher.mjs` as `launch.mjs`, a `launch.json`
 * (`{ node, fallbackRoot }`), a wrapper and the icon, so the shortcut never
 * points into a Forge version folder. The wrapper runs the recorded node on
 * `launch.mjs --launch`, falls back to a node on PATH (Windows) or the login
 * shell's PATH (macOS, Linux), and when no node is found writes the reason to
 * `~/.claude/forge/dashboard.log` and opens it.
 *
 * - Windows: `Forge Dashboard.lnk` in the Start Menu and on the desktop, made by
 *   one PowerShell call with `WScript.Shell`, target `launch.cmd`, minimized.
 * - macOS: `~/Applications/Forge Dashboard.app`.
 * - Linux: `~/.local/share/applications/forge-dashboard.desktop`, plus a copy
 *   on the desktop when that folder exists.
 *
 * Every outside program goes through `run`, so tests start none.
 */
import { existsSync } from 'node:fs'
import { chmod, copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, win32 } from 'node:path'
import { systemRoot } from './system-root.js'

export interface ShortcutEnv {
  platform: NodeJS.Platform
  home: string
  forgeRoot: string
  nodePath: string
  env: Record<string, string | undefined>
  run: (cmd: string, args: string[]) => Promise<{ code: number; stdout: string }>
}

export class UnsupportedPlatform extends Error {
  constructor(platform: string) {
    super(`The Forge Dashboard shortcut supports Windows, macOS and Linux, not ${platform}.`)
    this.name = 'UnsupportedPlatform'
  }
}

const NAME = 'Forge Dashboard'
const NO_NODE = 'Forge could not start the dashboard: the node recorded in launch.json is missing and no node was found on PATH. '
  + 'Install Node.js, then run Forge setup again.'

type System = 'win32' | 'darwin' | 'linux'

function system(e: ShortcutEnv): System {
  if (e.platform === 'win32' || e.platform === 'darwin' || e.platform === 'linux') return e.platform
  throw new UnsupportedPlatform(e.platform)
}

const forgeDir = (e: ShortcutEnv) => join(e.home, '.claude', 'forge')
const launcherDir = (e: ShortcutEnv) => join(forgeDir(e), 'launcher')
const logPath = (e: ShortcutEnv) => join(forgeDir(e), 'dashboard.log')

const startMenuLnk = (e: ShortcutEnv) =>
  join(e.env.APPDATA ?? join(e.home, 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${NAME}.lnk`)
const macApp = (e: ShortcutEnv) => join(e.home, 'Applications', `${NAME}.app`)
const linuxAppEntry = (e: ShortcutEnv) => join(e.home, '.local', 'share', 'applications', 'forge-dashboard.desktop')

/** A PowerShell single-quoted string: `'` doubled. */
const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`
/** A POSIX sh single-quoted string: `'` closed, escaped and reopened. */
const shQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
/** A path inside a `.cmd` file: `%` doubled so it is not expanded. */
const cmdPath = (s: string) => s.replace(/%/g, '%%')

/**
 * One `Exec=` argument per the Desktop Entry spec: double-quoted with `"`, `` ` ``,
 * `$` and `\` backslash-escaped, then the string-value escape doubles every
 * backslash again, and `%` (a field code) is doubled.
 */
export function desktopEntryQuote(arg: string): string {
  const quoted = `"${arg.replace(/["`$\\]/g, c => `\\${c}`)}"`
  return quoted.replace(/\\/g, '\\\\').replace(/%/g, '%%')
}

/** Escape for a plain Desktop Entry string value such as `Icon=`. */
const desktopString = (s: string) => s.replace(/\\/g, '\\\\')

/** Windows PowerShell by absolute path: a bare name would be searched in the current folder first. */
const powershell = (e: ShortcutEnv) => win32.join(systemRoot(e.env), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

async function tryRun(e: ShortcutEnv, cmd: string, args: string[]) {
  try { return await e.run(cmd, args) } catch { return null }
}

async function windowsDesktop(e: ShortcutEnv): Promise<string> {
  const r = await tryRun(e, powershell(e), ['-NoProfile', '-NonInteractive', '-Command', "[Environment]::GetFolderPath('Desktop')"])
  const dir = r?.code === 0 ? r.stdout.trim() : ''
  return dir || join(e.home, 'Desktop')
}

async function linuxDesktop(e: ShortcutEnv): Promise<string> {
  const r = await tryRun(e, 'xdg-user-dir', ['DESKTOP'])
  const dir = r?.code === 0 ? r.stdout.trim() : ''
  // xdg-user-dir answers $HOME when no desktop folder is configured.
  return dir && dir !== e.home ? dir : join(e.home, 'Desktop')
}

/** The shortcut files of this system, with or without the desktop one. */
async function shortcutFiles(e: ShortcutEnv, sys: System, desktop: boolean): Promise<string[]> {
  if (sys === 'win32') return desktop ? [startMenuLnk(e), join(await windowsDesktop(e), `${NAME}.lnk`)] : [startMenuLnk(e)]
  if (sys === 'darwin') return [macApp(e)]
  if (!desktop) return [linuxAppEntry(e)]
  const dir = await linuxDesktop(e)
  return existsSync(dir) ? [linuxAppEntry(e), join(dir, 'forge-dashboard.desktop')] : [linuxAppEntry(e)]
}

/**
 * cmd.exe reads a batch file in the console code page, not UTF-8, so a home
 * path such as `C:\Users\José` would be garbled if embedded. The launcher-folder
 * paths come from `%~dp0` (the folder of this file, which cmd gets right), and
 * `chcp 65001` runs before the one embedded path, the recorded node.
 */
function launchCmd(e: ShortcutEnv): string {
  const node = cmdPath(e.nodePath)
  const mjs = '"%~dp0launch.mjs"'
  const log = '"%~dp0..\\dashboard.log"'
  return [
    '@echo off',
    'setlocal DisableDelayedExpansion',
    'chcp 65001 >nul',
    'rem Forge Dashboard launcher, written by "forge dashboard shortcut".',
    `if not exist "${node}" goto pathnode`,
    `"${node}" ${mjs} --launch`,
    'exit /b %errorlevel%',
    ':pathnode',
    'where node >nul 2>nul',
    'if errorlevel 1 goto nonode',
    `node ${mjs} --launch`,
    'exit /b %errorlevel%',
    ':nonode',
    `>>${log} echo %date% %time% ${NO_NODE}`,
    `if not "%FORGE_LAUNCHER_NO_OPEN%"=="1" start "" ${log}`,
    'exit /b 1',
    '',
  ].join('\r\n')
}

/**
 * The macOS and Linux wrapper. When the recorded node is gone it asks the
 * user's login shell where node is and runs that node itself, so the only exit
 * 0 or 1 comes from launch.mjs (which logs its own failures); every other way
 * of ending is logged here. The question to the shell parses in sh, bash, zsh,
 * fish, csh and tcsh: `command -v node`, or `which node` for csh and tcsh,
 * which have no `command`. csh and tcsh take `-l` only as their sole flag, so
 * they get `-c`; that still reads ~/.cshrc or ~/.tcshrc, where they set PATH.
 */
function launchSh(e: ShortcutEnv, sys: 'darwin' | 'linux'): string {
  const opener = sys === 'darwin' ? 'open "$LOG"' : 'xdg-open "$LOG" >/dev/null 2>&1 &'
  // One message for both causes: the exit status can not tell them apart (dash's
  // `command -v` gives 127 for "not found", the same as a missing shell).
  const noNode = 'Forge could not start the dashboard: the node recorded in launch.json is missing, '
    + 'and the login shell $SHELL found no node (it exited with status $status). '
    + 'Install Node.js, or check that this shell starts, then run Forge setup again.'
  return [
    '#!/bin/sh',
    '# Forge Dashboard launcher, written by "forge dashboard shortcut".',
    `NODE=${shQuote(e.nodePath)}`,
    `LAUNCH=${shQuote(join(launcherDir(e), 'launch.mjs'))}`,
    `LOG=${shQuote(logPath(e))}`,
    'if [ -x "$NODE" ]; then exec "$NODE" "$LAUNCH" --launch; fi',
    '# The recorded node is gone: ask the login shell where node is.',
    ': "${SHELL:=/bin/sh}"',
    'case "$SHELL" in',
    `  */csh|*/tcsh) FOUND=$("$SHELL" -c 'which node' </dev/null 2>/dev/null) ;;`,
    `  *) FOUND=$("$SHELL" -lc 'command -v node' </dev/null 2>/dev/null) ;;`,
    'esac',
    'status=$?',
    '# A login shell can print a greeting first: the path is the last line.',
    `FOUND=$(printf '%s\\n' "$FOUND" | tail -n 1)`,
    'case "$FOUND" in',
    '  /*) if [ -x "$FOUND" ]; then',
    '    # npm sits next to node, and launch.mjs runs it when Forge is not installed yet.',
    '    PATH=$(dirname "$FOUND"):$PATH; export PATH',
    '    exec "$FOUND" "$LAUNCH" --launch',
    '  fi ;;',
    'esac',
    '# The log can hold the dashboard token: only this user may read it.',
    'umask 077',
    'mkdir -p "$(dirname "$LOG")"',
    `printf '%s %s\\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${noNode}" >> "$LOG"`,
    'chmod 600 "$LOG" 2>/dev/null',
    'if [ "$FORGE_LAUNCHER_NO_OPEN" != "1" ]; then',
    `  ${opener}`,
    'fi',
    'exit 1',
    '',
  ].join('\n')
}

function infoPlist(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>${NAME}</string>
  <key>CFBundleDisplayName</key>
  <string>${NAME}</string>
  <key>CFBundleIdentifier</key>
  <string>dev.forge.dashboard</string>
  <key>CFBundleExecutable</key>
  <string>forge-dashboard</string>
  <key>CFBundleIconFile</key>
  <string>forge</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSUIElement</key>
  <true/>
</dict>
</plist>
`
}

function desktopEntry(e: ShortcutEnv): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${NAME}`,
    'Comment=Start the Forge Dashboard',
    `Exec=/bin/sh ${desktopEntryQuote(join(launcherDir(e), 'launch.sh'))}`,
    `Icon=${desktopString(join(launcherDir(e), 'forge.png'))}`,
    'Terminal=false',
    'Categories=Development;',
    '',
  ].join('\n')
}

/**
 * Writes the launcher folder and this system's shortcut files. Running it
 * again overwrites the same files. Returns the absolute paths written.
 */
export async function writeShortcut(e: ShortcutEnv, opts: { desktop: boolean }): Promise<string[]> {
  const sys = system(e)
  const dir = launcherDir(e)
  const icons = join(e.forgeRoot, 'assets', 'icons')
  const written: string[] = []
  await mkdir(dir, { recursive: true })

  const mjs = join(dir, 'launch.mjs')
  await copyFile(join(e.forgeRoot, 'src', 'dashboard', 'launcher.mjs'), mjs)
  const json = join(dir, 'launch.json')
  await writeFile(json, `${JSON.stringify({ node: e.nodePath, fallbackRoot: e.forgeRoot }, null, 2)}\n`)
  written.push(mjs, json)

  if (sys === 'win32') {
    const cmd = join(dir, 'launch.cmd')
    const ico = join(dir, 'forge.ico')
    await writeFile(cmd, launchCmd(e))
    await copyFile(join(icons, 'forge.ico'), ico)
    written.push(cmd, ico)
    const links = await shortcutFiles(e, sys, opts.desktop)
    const script = [
      "$ErrorActionPreference = 'Stop'",
      '$shell = New-Object -ComObject WScript.Shell',
      `foreach ($path in @(${links.map(psQuote).join(', ')})) {`,
      '  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $path) | Out-Null',
      '  $link = $shell.CreateShortcut($path)',
      `  $link.TargetPath = ${psQuote(cmd)}`,
      `  $link.WorkingDirectory = ${psQuote(dir)}`,
      `  $link.IconLocation = ${psQuote(ico)}`,
      '  $link.WindowStyle = 7',
      `  $link.Description = ${psQuote(`Start the ${NAME}`)}`,
      '  $link.Save()',
      '}',
    ].join('\n')
    const r = await e.run(powershell(e), ['-NoProfile', '-NonInteractive', '-Command', script])
    if (r.code !== 0) throw new Error(`PowerShell could not create the ${NAME} shortcuts (exit ${r.code}): ${r.stdout.trim()}`)
    written.push(...links)
    return written
  }

  const sh = join(dir, 'launch.sh')
  await writeFile(sh, launchSh(e, sys))
  await chmod(sh, 0o755)
  written.push(sh)

  if (sys === 'darwin') {
    const icns = join(dir, 'forge.icns')
    await copyFile(join(icons, 'forge.icns'), icns)
    written.push(icns)
    const contents = join(macApp(e), 'Contents')
    await mkdir(join(contents, 'MacOS'), { recursive: true })
    await mkdir(join(contents, 'Resources'), { recursive: true })
    const plist = join(contents, 'Info.plist')
    const exe = join(contents, 'MacOS', 'forge-dashboard')
    const res = join(contents, 'Resources', 'forge.icns')
    await writeFile(plist, infoPlist())
    await writeFile(exe, launchSh(e, sys))
    await chmod(exe, 0o755)
    await copyFile(join(icons, 'forge.icns'), res)
    written.push(plist, exe, res)
    return written
  }

  const png = join(dir, 'forge.png')
  await copyFile(join(icons, 'forge.png'), png)
  written.push(png)
  const entry = desktopEntry(e)
  const [appEntry, deskEntry] = await shortcutFiles(e, sys, opts.desktop)
  await mkdir(dirname(appEntry), { recursive: true })
  await writeFile(appEntry, entry)
  written.push(appEntry)
  if (deskEntry) {
    await writeFile(deskEntry, entry)
    await chmod(deskEntry, 0o755)
    // GNOME shows an untrusted launcher until this is set; without gio the app-menu entry still works.
    await tryRun(e, 'gio', ['set', deskEntry, 'metadata::trusted', 'true'])
    written.push(deskEntry)
  }
  return written
}

/**
 * Removes every shortcut file of this system, desktop included, and the
 * launcher folder. Missing files are ignored; `dashboard.json` is never
 * touched. Returns the absolute paths that were there and are now gone.
 */
export async function removeShortcut(e: ShortcutEnv): Promise<string[]> {
  const sys = system(e)
  const removed: string[] = []
  for (const p of [...await shortcutFiles(e, sys, true), launcherDir(e)]) {
    if (!existsSync(p)) continue
    await rm(p, { recursive: true, force: true })
    removed.push(p)
  }
  return removed
}
