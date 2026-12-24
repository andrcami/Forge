# Forge dashboard launcher — design

Date: 2026-12-19. Branch: `dashboard-launcher`.

## Intent

Today a user starts the dashboard by typing `forge dashboard` in a terminal
and keeps that terminal open. The user wants an icon to click instead: on the
desktop or in the system's app list, on Windows, macOS and Linux, for every
Forge user.

## Goals

- One command, `forge dashboard shortcut`, puts a "Forge Dashboard" icon in
  the user's app list and on the desktop: a Start Menu and Desktop shortcut on
  Windows, an app in `~/Applications` on macOS, and an app-menu entry on Linux.
- Clicking the icon opens the dashboard in the browser. When the dashboard is
  already running, the click opens the page of that server. It never starts a
  second server.
- The icon keeps working after a Forge update, with no new command.
- The setup skill offers the shortcut once.
- `forge dashboard shortcut --remove` takes away everything that the command
  made.

## Non-goals

- No start at login, no tray icon, and no background service (the user chose
  "click to open", not "always on").
- No packaged desktop app (Electron, Tauri), installer, or code signing.
- No change to what the dashboard shows.

## Anti-goals (a failure even if it works)

- Two dashboard servers running at the same time for one user.
- Any file written outside the user's home folder, or any need for admin
  rights.
- An icon that silently does nothing. If the launcher cannot start the
  dashboard, the user must see why.
- The session token readable by other users of the machine.

## Constraints

- Forge is installed by Claude Code under
  `~/.claude/plugins/cache/forge/forge/<version>/`. The version folder changes
  at each update, and old folders can stay. The current install path is in
  `~/.claude/plugins/installed_plugins.json`, key `forge@forge`, field
  `installPath`.
- `bin/forge` is a POSIX sh script. Windows has no sh without Git Bash, so the
  launcher runs `node <install>/node_modules/tsx/dist/cli.mjs <install>/src/cli.ts dashboard`
  directly on every system.
- On macOS an app started from Finder does not get the PATH of the user's
  shell (nvm, Homebrew). The launcher must find `node` without that PATH.
- The server listens on 127.0.0.1 with a random port and a new token on each
  start (`src/dashboard/server.ts`). This stays.
- CI runs on Ubuntu. Tests must not create real OS shortcuts, start
  PowerShell, or open a browser.

## Approaches considered

- **A. Forge writes a normal shortcut on each system (chosen).** A small
  launcher script plus the usual shortcut file for each system. No installer
  and nothing to sign. Costs some code per system.
- **B. A packaged desktop app (Electron or Tauri).** The most polished, but
  100+ MB per system, a build per system, and code signing. Unsigned apps are
  blocked by macOS Gatekeeper and Windows Smart App Control. Too heavy for one
  button.
- **C. A browser bookmark at a fixed port.** The simplest, but a bookmark
  cannot start the server, so it only works when the server is always on,
  which the user did not choose.

The user picked A.

## Design

### 1. One server at a time: the running file

When the server starts, `forge dashboard` writes
`~/.claude/forge/dashboard.json`:

```json
{ "url": "http://127.0.0.1:<port>/?t=<token>", "pid": 1234, "startedAt": "<ISO time>" }
```

- File mode 0600 on POSIX. On Windows the user profile folder is private to
  the user.
- The server deletes the file when it stops, but only if the file still holds
  its own pid.
- Before `forge dashboard` starts a server, it reads the file. If the file
  exists and `GET <url origin>/api/health` with the token answers 200 within
  1 second, it opens that URL (unless `--no-open`), prints "Forge dashboard is
  already running: <url>", and exits 0. Otherwise it treats the file as stale
  and starts a new server, which overwrites the file.
- *(Added in 0.26.1.)* `/api/health` also gives the server's `version`. When
  the running server is older than this Forge, or gives no version (0.26.0 and
  older), the command stops it with `POST /api/stop` under the start lock and
  starts a new one. The header `x-forge-if-idle` makes that stop answer 409
  while a run is going; the old server is then opened, with a note. The same or
  a newer version is never replaced. Forge 0.26.0 and older do not know the
  header, so they stop even during a run.
- `--port <n>` with a port other than the running server's port starts a new
  server, as today. The running file then names the newest server. (A user who
  passes `--port` asked for that server on purpose.)
- A new endpoint, `GET /api/health`, answers `{ "ok": true }` with the token
  in the `x-forge-token` header (as every `/api` call), and 401 without it. It
  passes the existing Host check and does no scan. The caller checks both the
  status and the `{ "ok": true }` body, so a different program that took a
  stale port is not mistaken for the dashboard.
- Two starts at the same time (a double-click, or the command while the
  launcher starts): the starter creates `~/.claude/forge/dashboard.lock` with
  the `wx` flag before it binds. The process that does not get the lock waits
  up to 10 seconds for `dashboard.json` to answer `/api/health`, then opens
  that URL. A lock older than 30 seconds whose pid is not alive is stale and
  is replaced. The lock is deleted when `dashboard.json` is written. *(My
  call.)*
- All these files are under `io.home`, as the rest of the CLI, so tests use a
  temp home.

This makes the plain command also single-instance, so the launcher can always
run `forge dashboard`.

### 2. Stop button

A launcher starts the server with no terminal window, so Ctrl+C is not
available. The page gets a "Stop dashboard" button in its header:

- `POST /api/stop` with the token answers 200, then closes the server and
  deletes the running file. The page then shows "The dashboard has stopped.
  Click the Forge Dashboard icon to start it again."
- The server also stops when the user logs out (the process ends with the
  session). There is no idle timer.

### 3. The launcher script

`forge dashboard shortcut` copies `src/dashboard/launcher.mjs` to
`~/.claude/forge/launcher/launch.mjs`, and writes next to it
`~/.claude/forge/launcher/launch.json`:

```json
{ "node": "<process.execPath when the command ran>", "fallbackRoot": "<the Forge root that ran the command>" }
```

When the user clicks the icon, `launch.mjs`:

1. Finds the Forge root: `installPath` of `forge@forge` in
   `~/.claude/plugins/installed_plugins.json` when that folder exists, else
   `fallbackRoot` (this covers a Forge run from a git checkout).
2. If `<root>/node_modules/tsx/dist/cli.mjs` is missing (for example a new
   version folder after an update), it warns and then installs *(decided by
   the user)*:
   - It writes "Forge is installing its dependencies in <root>. The dashboard
     opens when this is done; this can take a minute." to
     `~/.claude/forge/dashboard.log` and opens the log, so the user sees why
     nothing opens yet.
   - It runs `npm ci` in `<root>` (it uses the lockfile and changes nothing
     outside `<root>`). npm is found as `<dir of node>/node_modules/npm/bin/npm-cli.js`
     run with the same node, else `npm` on PATH. npm output goes to the log.
   - A lock `~/.claude/forge/install.lock` (created with `wx`, the same stale
     rule as `dashboard.lock`) stops a second click from starting a second
     install; that click waits for the lock to go, up to the install limit.
   - Limit: 5 minutes. If npm fails, times out, or is not found, the log says
     so, gives the command to run by hand (`npm install` in `<root>`, or run
     Forge setup), and is opened again. The dashboard does not start.
   - After a good install it goes on to step 3. The 15-second wait in step 4
     starts only after the install.
3. Starts `node <root>/node_modules/tsx/dist/cli.mjs <root>/src/cli.ts dashboard`
   as a detached child with no window (`detached: true`, `windowsHide: true`,
   stdio to the log file), and exits. The single-instance check in section 1
   does the rest.
4. It waits up to 15 seconds for `dashboard.json` to answer `/api/health`
   (section 1), then exits. The child opens the browser. *(My call.)*
5. If it cannot find a root or `src/cli.ts`, or the child exits, or
   the 15 seconds pass with no healthy server, it writes the reason to
   `~/.claude/forge/dashboard.log` and opens that log file with the system's
   default app (`start`, `open`, `xdg-open`). This is the "never silently
   nothing" rule.

`launch.mjs` uses only Node built-ins, so it does not depend on the Forge
version it starts.

### 4. Finding node

The shortcut calls node by absolute path: `node` from `launch.json`, which is
`process.execPath` of the `forge` process that made the shortcut.

- If that file no longer exists when the user clicks (node was upgraded or
  moved), the shortcut falls back:
  - macOS and Linux: the shortcut runs `/bin/sh` with a tiny wrapper that
    tries the recorded node, then `"$SHELL" -lc 'exec node "$0"' launch.mjs`,
    so the user's login PATH finds node.
  - Windows: the `.lnk` runs a `launch.cmd` wrapper that tries the recorded
    node, then `node` on PATH (Windows GUI apps get the user PATH).
- If no node is found, the wrapper writes the reason to
  `~/.claude/forge/dashboard.log` and opens it.

### 5. Per-system shortcut files

All paths are in the user's home. Each file is named "Forge Dashboard".

| System | Files written | Runs |
|---|---|---|
| Windows | `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Forge Dashboard.lnk` and `<Desktop>\Forge Dashboard.lnk`; `~/.claude/forge/launcher/launch.cmd` | `launch.cmd`, window style minimized, icon `forge.ico`. A minimized window shows in the taskbar for the few seconds that the launcher waits, then closes. *(My call: accepted, no VBScript or hidden-window helper.)* |
| macOS | `~/Applications/Forge Dashboard.app` (`Contents/Info.plist`, `Contents/MacOS/forge-dashboard` sh wrapper, `Contents/Resources/forge.icns`) | the wrapper |
| Linux | `~/.local/share/applications/forge-dashboard.desktop`; also `~/Desktop/forge-dashboard.desktop` when `~/Desktop` exists (`xdg-user-dir DESKTOP` when available) | `Exec=/bin/sh <wrapper>`, `Terminal=false`, `Icon=<path to forge.png>` |

- Windows `.lnk` files are made with PowerShell and the `WScript.Shell` COM
  object. The desktop folder comes from `[Environment]::GetFolderPath('Desktop')`,
  so OneDrive-redirected desktops work.
- On Linux the desktop copy is marked executable (`chmod +x`), and
  `gio set <file> metadata::trusted true` runs when `gio` exists. Without
  that, GNOME shows the file as untrusted; the app-menu entry still works.
- Icons ship in the repo under `dashboard/icons/` (`forge.png` 256×256,
  `forge.ico`, `forge.icns`). The command copies the icon into
  `~/.claude/forge/launcher/` so the shortcut does not point into a version
  folder.

### 6. The command

```
forge dashboard shortcut [--no-desktop] [--json]
forge dashboard shortcut --remove [--json]
```

- It prints each file it wrote or removed. `--json` prints
  `{ "written": [...], "removed": [...] }`.
- Running it again overwrites the same files (it is idempotent).
- `--no-desktop` writes only the app-list entry.
- `--remove` deletes every file in the table above for this system, whether
  or not `--no-desktop` was used, and ignores files that are not there. It
  deletes only those files and the
  `~/.claude/forge/launcher/` folder. It never deletes `dashboard.json` of a
  running server.
- It refuses on a platform other than `win32`, `darwin`, or `linux` with a
  usage error.
- If the Forge root has no `node_modules/tsx`, it still writes the shortcut
  and prints a warning that the first click will install the dependencies.
  *(My call.)*

### 7. Setup skill

`skills/setup/SKILL.md` gets a step 10 after the projects folder step: if no
shortcut exists (`forge dashboard shortcut --json` is not needed; check the
file of this system), ask once: "Add a Forge Dashboard icon to your desktop
and app list?" Yes runs `forge dashboard shortcut`; no or no answer skips.
Step 9's "stop here" paths move to step 10.

### 8. Tests

- The shortcut writer takes `{ platform, home, run }`. Tests call it for
  `win32`, `darwin`, and `linux` against a temp home and check each file's
  content. `run` is a stub, so no PowerShell, `gio`, or `chmod` of system
  folders runs. The Windows test checks the PowerShell script text that it
  would run.
- `--remove` after a write leaves none of those files.
- Running file: a real server on port 0 in a temp home. A second
  `forge dashboard` call opens the first URL and starts no new server. A file
  with a dead pid or a wrong token starts a new server. `POST /api/stop`
  removes the file. `/api/health` without the token is 401.
- `launch.mjs`: the root lookup reads a fake `installed_plugins.json`; a
  missing root writes the log and calls the stubbed opener. A root without
  `node_modules/tsx` writes the warning, opens the log, and calls the stubbed
  installer with `ci` in that root; a failed install logs the manual command
  and does not start the dashboard; a held `install.lock` starts no second
  install. Tests never run real npm.
- README: a short section under the dashboard docs.

## Decided by the user

- Click to open, not always on.
- For every Forge user, on Windows, macOS and Linux.
- Approach A, the shortcut command.
- Missing dependencies on a click: warn, then install them automatically.

## My calls (correct me)

- The single-instance check goes in `forge dashboard` itself, not only in the
  launcher.
- The running file holds the token, protected by file permissions, the same
  trust as `~/.claude/forge/config.json`.
- A Stop button in the page, and no idle timer.
- Failures write `~/.claude/forge/dashboard.log` and open it.
- The command name `forge dashboard shortcut`.
- Shortcut on the desktop and in the app list by default.
- The warning is the log file opened before `npm ci` runs; the install uses
  `npm ci`, a 5-minute limit, and its own lock.
- `forge dashboard shortcut` warns, but does not refuse, when the
  dependencies are missing.
- Two clicks at once: a lock file; the second click waits, then opens the
  first server.
- Health check sends the token header and checks the reply body.
- Launcher waits 15 seconds for the server, then logs and opens the log.
- Windows: a minimized window shows in the taskbar for a few seconds.
- `--remove` deletes every shortcut file of this system and ignores missing
  ones.

## Left to the builder

- The icon artwork.
- The exact PowerShell, plist and `.desktop` text, within the table above.
- Where the Stop button sits in the header and its style, using the existing
  page styles.
