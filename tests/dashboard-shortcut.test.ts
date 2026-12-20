import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, copyFile, mkdtemp, mkdir, rm, writeFile, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  writeShortcut, removeShortcut, desktopEntryQuote, UnsupportedPlatform, type ShortcutEnv,
} from '../src/dashboard/shortcut.js'

let tmp: string, home: string, root: string

const LAUNCHER_SRC = '// fake launcher\nconsole.log("hi")\n'
const NODE = '/opt/node dir/bin/node'

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'forge-shortcut-'))
  home = join(tmp, "Jo O'Brien")
  root = join(tmp, 'forge root')
  await mkdir(home, { recursive: true })
  await touch(join(root, 'src', 'dashboard', 'launcher.mjs'), LAUNCHER_SRC)
  await touch(join(root, 'assets', 'icons', 'forge.png'), 'PNG')
  await touch(join(root, 'assets', 'icons', 'forge.ico'), 'ICO')
  await touch(join(root, 'assets', 'icons', 'forge.icns'), 'ICNS')
})

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

async function touch(path: string, text = '') {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}

const launcherDir = () => join(home, '.claude', 'forge', 'launcher')
const winDesktop = () => join(home, 'OneDrive', 'Desktop')
const linuxDesktop = () => join(home, 'Desktop')
const appData = () => join(home, 'AppData', 'Roaming')
const startMenuLnk = () => join(appData(), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Forge Dashboard.lnk')
const desktopLnk = () => join(winDesktop(), 'Forge Dashboard.lnk')
const appDir = () => join(home, 'Applications', 'Forge Dashboard.app')
const appEntry = () => join(home, '.local', 'share', 'applications', 'forge-dashboard.desktop')
const desktopEntry = () => join(linuxDesktop(), 'forge-dashboard.desktop')

type Call = { cmd: string; args: string[] }

function makeEnv(platform: NodeJS.Platform, over: { gio?: 'ok' | 'fail' | 'throw' } = {}) {
  const calls: Call[] = []
  const e: ShortcutEnv = {
    platform,
    home,
    forgeRoot: root,
    nodePath: NODE,
    env: { APPDATA: appData(), SystemRoot: 'C:\\Windows' },
    run: async (cmd, args) => {
      calls.push({ cmd, args })
      if (cmd === PS && args.join(' ').includes("GetFolderPath('Desktop')")) return { code: 0, stdout: `${winDesktop()}\r\n` }
      if (cmd === 'xdg-user-dir') return { code: 0, stdout: `${linuxDesktop()}\n` }
      if (cmd === 'gio') {
        if (over.gio === 'throw') throw new Error('spawn gio ENOENT')
        return { code: over.gio === 'fail' ? 1 : 0, stdout: '' }
      }
      return { code: 0, stdout: '' }
    },
  }
  return { e, calls }
}

const PS = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const lnkScripts = (calls: Call[]) =>
  calls.filter(c => c.cmd === PS && c.args.join(' ').includes('WScript.Shell'))
const psQuote = (p: string) => `'${p.replace(/'/g, "''")}'`
const isExecutable = async (p: string) => ((await stat(p)).mode & 0o111) !== 0

async function snapshot(paths: string[]) {
  const out: Record<string, string | null> = {}
  for (const p of paths) out[p] = existsSync(p) && (await stat(p)).isFile() ? await readFile(p, 'utf8') : null
  return out
}

describe.each(['win32', 'darwin', 'linux'] as const)('writeShortcut common files (%s)', platform => {
  it('copies launcher.mjs byte for byte and writes launch.json', async () => {
    const { e } = makeEnv(platform)
    const written = await writeShortcut(e, { desktop: true })
    const mjs = join(launcherDir(), 'launch.mjs')
    const json = join(launcherDir(), 'launch.json')
    expect(written).toContain(mjs)
    expect(written).toContain(json)
    expect(await readFile(mjs, 'utf8')).toBe(LAUNCHER_SRC)
    expect(JSON.parse(await readFile(json, 'utf8'))).toEqual({ node: NODE, fallbackRoot: root })
  })

  it('is idempotent: a second write gives the same file list and content', async () => {
    const { e } = makeEnv(platform)
    if (platform === 'linux') await mkdir(linuxDesktop(), { recursive: true })
    const first = await writeShortcut(e, { desktop: true })
    const before = await snapshot(first)
    const second = await writeShortcut(e, { desktop: true })
    expect(second).toEqual(first)
    expect(await snapshot(second)).toEqual(before)
  })

  it('removeShortcut leaves none of the files, no launcher folder, keeps dashboard.json, and is [] the second time', async () => {
    const { e } = makeEnv(platform)
    if (platform === 'linux') await mkdir(linuxDesktop(), { recursive: true })
    const running = join(home, '.claude', 'forge', 'dashboard.json')
    await touch(running, '{"url":"http://127.0.0.1:1/?t=x","pid":1,"startedAt":"x"}')
    const written = await writeShortcut(e, { desktop: true })
    // The stub run does not run PowerShell, so stand in for the .lnk files it would make.
    if (platform === 'win32') { await touch(startMenuLnk(), 'lnk'); await touch(desktopLnk(), 'lnk') }
    for (const p of written) expect(existsSync(p), p).toBe(true)

    const removed = await removeShortcut(e)
    expect(removed.length).toBeGreaterThan(0)
    for (const p of written) expect(existsSync(p), p).toBe(false)
    expect(existsSync(launcherDir())).toBe(false)
    expect(existsSync(running)).toBe(true)
    expect(await removeShortcut(e)).toEqual([])
  })
})

describe('writeShortcut on win32', () => {
  it('writes launch.cmd and forge.ico and makes both .lnk files with one PowerShell call', async () => {
    const { e, calls } = makeEnv('win32')
    const written = await writeShortcut(e, { desktop: true })
    const cmdPath = join(launcherDir(), 'launch.cmd')
    const ico = join(launcherDir(), 'forge.ico')
    expect(written).toEqual(expect.arrayContaining([cmdPath, ico, startMenuLnk(), desktopLnk()]))
    expect(await readFile(ico, 'utf8')).toBe('ICO')

    const scripts = lnkScripts(calls)
    expect(scripts).toHaveLength(1)
    const { args } = scripts[0]
    expect(args).toEqual(expect.arrayContaining(['-NoProfile', '-NonInteractive', '-Command']))
    const script = args[args.length - 1]
    expect(script).toContain(psQuote(startMenuLnk()))
    expect(script).toContain(psQuote(desktopLnk()))
    expect(script).toContain('WindowStyle = 7')
    expect(scripts[0].cmd).toBe(PS)
    expect(calls.every(c => c.cmd !== 'powershell')).toBe(true)
    expect(script).toContain(`$link.WorkingDirectory = ${psQuote(launcherDir())}`)
    expect(script).toContain(`TargetPath = ${psQuote(cmdPath)}`)
    expect(script).toContain(`IconLocation = ${psQuote(ico)}`)
    expect(script).not.toContain("O'B") // every apostrophe doubled
    expect(script).toContain("O''Brien")
  })

  it('launch.cmd quotes the recorded node, falls back to node on PATH, else logs and opens the log', async () => {
    const { e } = makeEnv('win32')
    await writeShortcut(e, { desktop: true })
    const text = await readFile(join(launcherDir(), 'launch.cmd'), 'utf8')
    expect(text).toMatch(/^@echo off\r\nsetlocal DisableDelayedExpansion\r\nchcp 65001 >nul\r\n/)
    expect(text).toContain(`"${NODE}" "%~dp0launch.mjs" --launch`)
    expect(text).toMatch(/where node/)
    expect(text).toContain('node "%~dp0launch.mjs" --launch')
    expect(text).toContain('>>"%~dp0..\\dashboard.log"')
    expect(text).toContain('start "" "%~dp0..\\dashboard.log"')
    expect(text).toContain('\r\n')
  })

  it('launch.cmd doubles % in the recorded node path, so cmd.exe does not read it as a variable', async () => {
    const { e } = makeEnv('win32')
    e.nodePath = 'C:\\Tools 100%\\%NODE%\\node.exe'
    await writeShortcut(e, { desktop: false })
    const text = await readFile(join(launcherDir(), 'launch.cmd'), 'utf8')
    expect(text).toContain('if not exist "C:\\Tools 100%%\\%%NODE%%\\node.exe" goto pathnode')
    expect(text).toContain('"C:\\Tools 100%%\\%%NODE%%\\node.exe" "%~dp0launch.mjs" --launch')
    expect(text).not.toContain('Tools 100%\\')
  })

  it('launch.cmd embeds no home-derived path, so a non-ASCII home survives the OEM code page', async () => {
    home = join(tmp, 'José Ñandú')
    await mkdir(home, { recursive: true })
    const { e } = makeEnv('win32')
    await writeShortcut(e, { desktop: true })
    const text = await readFile(join(launcherDir(), 'launch.cmd'), 'utf8')
    expect(text).not.toContain(home)
    expect(text).not.toMatch(/[^\x00-\x7f]/)
  })

  describe.runIf(process.platform === 'win32')('real cmd.exe run, home named José', () => {
    // Copies the real launcher into a fake root that has no src/cli.ts, so a run
    // that reaches launch.mjs logs "src/cli.ts is missing" and exits 1.
    async function setUp(nodePath: string) {
      home = join(tmp, "José O'Brien")
      await mkdir(home, { recursive: true })
      await copyFile(fileURLToPath(new URL('../src/dashboard/launcher.mjs', import.meta.url)),
        join(root, 'src', 'dashboard', 'launcher.mjs'))
      const { e } = makeEnv('win32')
      e.nodePath = nodePath
      await writeShortcut(e, { desktop: false })
      return join(launcherDir(), 'launch.cmd')
    }
    const runCmd = (cmdFile: string, env: Record<string, string | undefined>) =>
      spawnSync('cmd.exe', ['/d', '/s', '/c', `""${cmdFile}""`], {
        env: { ...env, HOME: home, USERPROFILE: home, FORGE_LAUNCHER_NO_OPEN: '1' },
        encoding: 'utf8', timeout: 30_000, windowsVerbatimArguments: true,
      })
    const log = () => readFile(join(home, '.claude', 'forge', 'dashboard.log'), 'utf8')

    it('runs the recorded node on launch.mjs, which logs its failure', async () => {
      const r = runCmd(await setUp(process.execPath), process.env)
      expect(r.status, r.stdout + r.stderr).toBe(1)
      expect(await log()).toMatch(/src[\\/]cli\.ts is missing/)
    })

    it('with no node at all, writes the reason to the log', async () => {
      const sys32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
      const r = runCmd(await setUp(join(tmp, 'no node', 'node.exe')), { ...process.env, PATH: sys32, Path: undefined })
      expect(r.status, r.stdout + r.stderr).toBe(1)
      expect(await log()).toMatch(/could not start the dashboard: the node recorded in launch.json is missing/)
    })
  })

  // An empty, relative or UNC %SystemRoot% must not decide which powershell.exe runs.
  it.each(['', 'Windows', '\\\\evil\\share'])('runs powershell.exe from C:\\Windows when SystemRoot is %j', async value => {
    const { e, calls } = makeEnv('win32')
    e.env.SystemRoot = value
    await writeShortcut(e, { desktop: false })
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every(c => c.cmd === PS)).toBe(true)
  })

  it('desktop: false makes only the Start Menu .lnk', async () => {
    const { e, calls } = makeEnv('win32')
    const written = await writeShortcut(e, { desktop: false })
    expect(written).toContain(startMenuLnk())
    expect(written).not.toContain(desktopLnk())
    const script = lnkScripts(calls)[0].args.at(-1)!
    expect(script).toContain(psQuote(startMenuLnk()))
    expect(script).not.toContain(psQuote(desktopLnk()))
    expect(calls.some(c => c.args.join(' ').includes("GetFolderPath('Desktop')"))).toBe(false)
  })

  it('a failing PowerShell fails the write', async () => {
    const { e } = makeEnv('win32')
    const run = e.run
    e.run = async (cmd, args) => args.join(' ').includes('WScript.Shell') ? { code: 1, stdout: 'boom' } : run(cmd, args)
    await expect(writeShortcut(e, { desktop: true })).rejects.toThrow(/PowerShell/)
  })
})

describe('writeShortcut on darwin', () => {
  it('builds ~/Applications/Forge Dashboard.app with plist, wrapper and icon', async () => {
    const { e } = makeEnv('darwin')
    const written = await writeShortcut(e, { desktop: true })
    const plist = join(appDir(), 'Contents', 'Info.plist')
    const exe = join(appDir(), 'Contents', 'MacOS', 'forge-dashboard')
    const icns = join(appDir(), 'Contents', 'Resources', 'forge.icns')
    expect(written).toEqual(expect.arrayContaining([plist, exe, icns]))
    const p = await readFile(plist, 'utf8')
    expect(p).toMatch(/<key>CFBundleExecutable<\/key>\s*<string>forge-dashboard<\/string>/)
    expect(p).toMatch(/<key>CFBundleIconFile<\/key>\s*<string>forge<\/string>/)
    expect(await readFile(icns, 'utf8')).toBe('ICNS')

    const sh = await readFile(exe, 'utf8')
    expect(sh.startsWith('#!/bin/sh\n')).toBe(true)
    expect(sh).toContain(`'${NODE}'`)
    expect(sh).toContain('"$SHELL" -lc')
    expect(sh).toContain('--launch')
    expect(sh).toContain('open "$LOG"')
    // the apostrophe in the home path is closed, escaped and reopened
    expect(sh).toContain(`'\\''Brien`)
  })

  it.runIf(process.platform !== 'win32')('the wrapper is mode 755', async () => {
    const { e } = makeEnv('darwin')
    await writeShortcut(e, { desktop: true })
    expect((await stat(join(appDir(), 'Contents', 'MacOS', 'forge-dashboard'))).mode & 0o777).toBe(0o755)
  })
})

describe('writeShortcut on linux', () => {
  it('writes the app-list entry pointing at launch.sh and forge.png', async () => {
    const { e } = makeEnv('linux')
    const written = await writeShortcut(e, { desktop: true })
    const sh = join(launcherDir(), 'launch.sh')
    const png = join(launcherDir(), 'forge.png')
    expect(written).toEqual(expect.arrayContaining([appEntry(), sh, png]))
    const text = await readFile(appEntry(), 'utf8')
    expect(text).toMatch(/^\[Desktop Entry\]$/m)
    expect(text).toMatch(/^Type=Application$/m)
    expect(text).toMatch(/^Name=Forge Dashboard$/m)
    expect(text).toMatch(/^Terminal=false$/m)
    expect(text).toContain(`\nIcon=${png.replace(/\\/g, '\\\\')}\n`)
    const wrapper = await readFile(sh, 'utf8')
    expect(wrapper).toContain(`'${NODE}'`)
    expect(wrapper).toContain('"$SHELL" -lc')
    expect(wrapper).toContain('xdg-open "$LOG"')
  })

  it('Exec= quotes the wrapper path per the Desktop Entry spec (a literal check, not desktopEntryQuote again)', async () => {
    home = join(tmp, 'Jo O`B$x 100%')
    await mkdir(home, { recursive: true })
    const { e } = makeEnv('linux')
    await writeShortcut(e, { desktop: false })
    const exec = (await readFile(appEntry(), 'utf8')).split('\n').find(l => l.startsWith('Exec='))!
    // Inside the quotes ` and $ get a backslash; the string value then doubles every backslash; % doubles.
    const S = process.platform === 'win32' ? '\\\\\\\\' : '/' // a Windows separator, escaped twice: four backslashes
    expect(exec.startsWith('Exec=/bin/sh "')).toBe(true)
    expect(exec.endsWith(`${S}Jo O\\\\\`B\\\\$x 100%%${S}.claude${S}forge${S}launcher${S}launch.sh"`)).toBe(true)
  })

  it('no desktop folder: no desktop copy and no gio', async () => {
    const { e, calls } = makeEnv('linux')
    const written = await writeShortcut(e, { desktop: true })
    expect(written).not.toContain(desktopEntry())
    expect(existsSync(desktopEntry())).toBe(false)
    expect(calls.some(c => c.cmd === 'gio')).toBe(false)
  })

  it('desktop folder present: writes the copy and marks it trusted with gio', async () => {
    await mkdir(linuxDesktop(), { recursive: true })
    const { e, calls } = makeEnv('linux')
    const written = await writeShortcut(e, { desktop: true })
    expect(written).toContain(desktopEntry())
    expect(await readFile(desktopEntry(), 'utf8')).toBe(await readFile(appEntry(), 'utf8'))
    expect(calls).toContainEqual({ cmd: 'gio', args: ['set', desktopEntry(), 'metadata::trusted', 'true'] })
  })

  it.runIf(process.platform !== 'win32')('the desktop copy and launch.sh are executable', async () => {
    await mkdir(linuxDesktop(), { recursive: true })
    const { e } = makeEnv('linux')
    await writeShortcut(e, { desktop: true })
    expect(await isExecutable(desktopEntry())).toBe(true)
    expect(await isExecutable(join(launcherDir(), 'launch.sh'))).toBe(true)
  })

  it('desktop: false skips the desktop copy even when the folder exists', async () => {
    await mkdir(linuxDesktop(), { recursive: true })
    const { e } = makeEnv('linux')
    const written = await writeShortcut(e, { desktop: false })
    expect(written).not.toContain(desktopEntry())
    expect(existsSync(desktopEntry())).toBe(false)
  })

  it.each(['fail', 'throw'] as const)('a gio that %ss does not fail the write', async gio => {
    await mkdir(linuxDesktop(), { recursive: true })
    const { e } = makeEnv('linux', { gio })
    expect(await writeShortcut(e, { desktop: true })).toContain(desktopEntry())
  })

  it('falls back to ~/Desktop when xdg-user-dir is missing', async () => {
    await mkdir(linuxDesktop(), { recursive: true })
    const { e } = makeEnv('linux')
    const run = e.run
    e.run = async (cmd, args) => { if (cmd === 'xdg-user-dir') throw new Error('ENOENT'); return run(cmd, args) }
    expect(await writeShortcut(e, { desktop: true })).toContain(desktopEntry())
  })
})

describe.each(['darwin', 'linux'] as const)('the sh wrapper (%s)', platform => {
  const wrapperPath = () => platform === 'darwin' ? join(appDir(), 'Contents', 'MacOS', 'forge-dashboard') : join(launcherDir(), 'launch.sh')
  const wrapper = async () => { await writeShortcut(makeEnv(platform).e, { desktop: false }); return readFile(wrapperPath(), 'utf8') }

  it('sets umask 077 before its first write to the log, so the log is never readable by others', async () => {
    const sh = await wrapper()
    const umask = sh.indexOf('umask 077')
    expect(umask).toBeGreaterThan(-1)
    expect(umask).toBeLessThan(sh.indexOf('>> "$LOG"'))
    expect(umask).toBeLessThan(sh.indexOf('mkdir -p'))
  })

  it('asks the login shell only where node is, in words sh, bash, zsh, fish, csh and tcsh all parse', async () => {
    const sh = await wrapper()
    const asks = sh.split('\n').filter(l => l.includes('FOUND=$("$SHELL"'))
    expect(asks).toEqual([
      `  */csh|*/tcsh) FOUND=$("$SHELL" -c 'which node' </dev/null 2>/dev/null) ;;`,
      `  *) FOUND=$("$SHELL" -lc 'command -v node' </dev/null 2>/dev/null) ;;`,
    ])
    // The login shell never runs launch.mjs: its exit status can not be taken for the launcher's.
    expect(sh.match(/exec .*--launch/g)).toEqual(['exec "$NODE" "$LAUNCH" --launch', 'exec "$FOUND" "$LAUNCH" --launch'])
  })

  it('logs why no node was found, with the shell and its status, and opens the log', async () => {
    const sh = await wrapper()
    expect(sh).toContain('the login shell $SHELL found no node (it exited with status $status)')
    expect(sh).toContain('FORGE_LAUNCHER_NO_OPEN')
  })

  describe.runIf(process.platform !== 'win32')('real sh run', () => {
    const NO_NODE_SH = /node recorded in launch\.json is missing, and the login shell .* found no node/
    const logFile = () => join(home, '.claude', 'forge', 'dashboard.log')
    const ran = () => join(tmp, 'ran')
    /** A fake node that records its arguments and PATH, then exits with `code`. */
    async function fakeNode(code = 0) {
      const bin = join(tmp, 'node bin')
      await mkdir(bin, { recursive: true })
      const q = (p: string) => `'${p.replace(/'/g, `'\\''`)}'`
      await writeFile(join(bin, 'node'), `#!/bin/sh\nprintf '%s ' "$@" > ${q(ran())}\nprintf '%s' "$PATH" > ${q(ran() + '.path')}\nexit ${code}\n`)
      await chmod(join(bin, 'node'), 0o755)
      return bin
    }
    /** Runs the wrapper with $SHELL set to a script named `name` with `body`; the recorded node is missing. */
    async function runWith(body: string, { extraPath, name = 'fake shell' }: { extraPath?: string; name?: string } = {}) {
      const sh = await wrapper()
      const fakeShell = join(tmp, name)
      await writeFile(fakeShell, `#!/bin/sh\n${body}\n`)
      await chmod(fakeShell, 0o755)
      await writeFile(join(tmp, 'w.sh'), sh)
      return spawnSync('/bin/sh', [join(tmp, 'w.sh')], {
        env: { PATH: `${extraPath ? `${extraPath}:` : ''}/usr/bin:/bin`, HOME: home, SHELL: fakeShell, FORGE_LAUNCHER_NO_OPEN: '1' },
        encoding: 'utf8',
      })
    }
    /** A POSIX fake login shell: runs the -lc or -c script it is given. */
    const posixShell = 'shift; exec /bin/sh -c "$1"'

    it('a shell that fails (exit 2) is logged with its status, not silent', async () => {
      const r = await runWith('exit 2')
      expect(r.status).toBe(1)
      expect(await readFile(logFile(), 'utf8')).toMatch(/login shell .*fake shell found no node \(it exited with status 2\)/)
      expect((await stat(logFile())).mode & 0o777).toBe(0o600)
    })

    it('a shell that exits 1, as csh does on a script it can not parse, is logged, not silent', async () => {
      const r = await runWith('exit 1')
      expect(r.status).toBe(1)
      expect(await readFile(logFile(), 'utf8')).toMatch(NO_NODE_SH)
    })

    it('a shell with no node on its PATH logs the no-node reason', async () => {
      const r = await runWith(posixShell)
      expect(r.status).toBe(1)
      expect(await readFile(logFile(), 'utf8')).toMatch(NO_NODE_SH)
    })

    it('an answer that is not an absolute path to a program is not run', async () => {
      const r = await runWith("echo 'node: aliased to nvm exec node'")
      expect(r.status).toBe(1)
      expect(await readFile(logFile(), 'utf8')).toMatch(NO_NODE_SH)
    })

    it('a POSIX login shell finds node; the wrapper runs it on launch.mjs with its folder first on PATH', async () => {
      const bin = await fakeNode()
      const r = await runWith(posixShell, { extraPath: bin })
      expect(r.status, r.stderr).toBe(0)
      expect(await readFile(ran(), 'utf8')).toBe(`${join(launcherDir(), 'launch.mjs')} --launch `)
      expect((await readFile(ran() + '.path', 'utf8')).split(':')[0]).toBe(bin)
      expect(existsSync(logFile())).toBe(false)
    })

    it('a greeting printed by the login shell before the path is skipped', async () => {
      const bin = await fakeNode()
      const r = await runWith(`echo 'Welcome back'; ${posixShell}`, { extraPath: bin })
      expect(r.status, r.stderr).toBe(0)
      expect(existsSync(ran())).toBe(true)
    })

    it('the launcher\'s own exit 1 is passed on without a second log line', async () => {
      const bin = await fakeNode(1)
      const r = await runWith(posixShell, { extraPath: bin })
      expect(r.status).toBe(1)
      expect(existsSync(ran())).toBe(true)
      expect(existsSync(logFile())).toBe(false)
    })

    it('a shell named csh or tcsh is asked "which node" with -c, not -lc', async () => {
      for (const name of ['csh', 'tcsh']) {
        const args = join(tmp, `${name}.args`)
        const r = await runWith(`printf '%s|' "$@" > '${args.replace(/'/g, `'\\''`)}'; exit 1`, { name })
        expect(r.status).toBe(1)
        expect(await readFile(args, 'utf8')).toBe('-c|which node|')
      }
    })

    const tcsh = spawnSync('sh', ['-c', 'command -v tcsh'], { encoding: 'utf8' }).stdout.trim()
    it.runIf(tcsh !== '')('a real tcsh login shell finds node and the wrapper runs it', async () => {
      const bin = await fakeNode()
      const r = await runWith(`exec '${tcsh}' "$@"`, { extraPath: bin, name: 'tcsh' })
      expect(r.status, r.stderr).toBe(0)
      expect(await readFile(ran(), 'utf8')).toBe(`${join(launcherDir(), 'launch.mjs')} --launch `)
    })

    it.runIf(tcsh !== '')('a real tcsh with no node logs the no-node reason', async () => {
      const r = await runWith(`exec '${tcsh}' "$@"`, { name: 'tcsh' })
      expect(r.status).toBe(1)
      expect(await readFile(logFile(), 'utf8')).toMatch(NO_NODE_SH)
    })

    it.runIf(spawnSync('fish', ['--version']).status === 0)('fish as the login shell finds node and the wrapper runs it', async () => {
      const bin = await fakeNode()
      const fish = spawnSync('sh', ['-c', 'command -v fish'], { encoding: 'utf8' }).stdout.trim()
      const r = await runWith(`exec '${fish}' "$@"`, { extraPath: bin })
      expect(r.status, r.stderr).toBe(0)
      expect(await readFile(ran(), 'utf8')).toBe(`${join(launcherDir(), 'launch.mjs')} --launch `)
    })
  })
})

describe('desktopEntryQuote', () => {
  it('quotes per the Desktop Entry spec: escapes " ` $ \\ inside quotes, then the string-value backslash, and doubles %', () => {
    expect(desktopEntryQuote("/home/Jo O'Brien/launch.sh")).toBe(`"/home/Jo O'Brien/launch.sh"`)
    expect(desktopEntryQuote('/a"b`c$d')).toBe('"/a\\\\"b\\\\`c\\\\$d"')
    expect(desktopEntryQuote('/a\\b')).toBe('"/a\\\\\\\\b"')
    expect(desktopEntryQuote('/100%/x')).toBe('"/100%%/x"')
  })
})

describe('unsupported platforms', () => {
  it('throws UnsupportedPlatform for aix on write and remove', async () => {
    const { e } = makeEnv('aix')
    await expect(writeShortcut(e, { desktop: true })).rejects.toBeInstanceOf(UnsupportedPlatform)
    await expect(removeShortcut(e)).rejects.toBeInstanceOf(UnsupportedPlatform)
    expect(existsSync(launcherDir())).toBe(false)
  })
})
