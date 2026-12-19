# Dashboard Launcher Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Forge Dashboard" icon on Windows, macOS and Linux that opens the running dashboard or starts one, made by `forge dashboard shortcut`.

**Architecture:** `forge dashboard` becomes single-instance through a running file (`~/.claude/forge/dashboard.json`), a start lock and a token-checked `/api/health`; the page gets a Stop button (`POST /api/stop`). A Node-built-ins-only launcher (`src/dashboard/launcher.mjs`), copied into `~/.claude/forge/launcher/`, finds the current Forge install, installs its dependencies if they are missing, starts `forge dashboard` detached, and shows a log on failure. A TypeScript writer creates the per-system shortcut files that run the launcher.

**Tech Stack:** TypeScript run by tsx, vitest, Node built-ins (`node:http`, `node:child_process`, `node:fs`, `node:zlib`). The launcher is plain ES module JavaScript with JSDoc, because it must run when tsx is missing.

**Spec:** `docs/superpowers/specs/2026-12-19-dashboard-launcher-design.md`

## Global Constraints

- Every file the feature writes is under the user's home (`io.home` in the CLI, `home` passed in elsewhere). No admin rights.
- Running file: `~/.claude/forge/dashboard.json` = `{ "url", "pid", "startedAt" }`, written with mode `0o600`; deleted on stop only if it still holds the stopping process's pid.
- Start lock: `~/.claude/forge/dashboard.lock`, created with flag `wx`; the loser waits up to 10 s for a healthy server; a lock older than 30 s whose pid is not alive is stale and replaced; deleted when `dashboard.json` is written.
- Health: `GET /api/health` with `x-forge-token` → 200 `{ "ok": true }`; without token → 401; passes the existing Host check; no scan. Callers check status 200 AND body `ok === true`, with a 1 s timeout.
- `POST /api/stop` with the token → 200, then the server closes and the running file is removed. Page text after stop: "The dashboard has stopped. Click the Forge Dashboard icon to start it again."
- Already running: print `Forge dashboard is already running: <url>`, open it unless `--no-open`, exit 0. `--port <n>` naming a different port than the running one starts a new server.
- Launcher folder: `~/.claude/forge/launcher/` with `launch.mjs`, `launch.json` = `{ "node": process.execPath, "fallbackRoot": <forge root> }`, the wrapper (`launch.cmd` on Windows, `launch.sh` elsewhere) and the icon.
- Root lookup: `installed_plugins.json` → `plugins["forge@forge"]` (an array of entries) → `installPath` of an entry whose folder exists, else `fallbackRoot`.
- Child: `node <root>/node_modules/tsx/dist/cli.mjs <root>/src/cli.ts dashboard`, `detached: true`, `windowsHide: true`, stdout/stderr to `~/.claude/forge/dashboard.log`.
- Missing tsx: write "Forge is installing its dependencies in <root>. The dashboard opens when this is done; this can take a minute." to the log, open the log, run `npm ci` in `<root>` (npm = `<dir of node>/node_modules/npm/bin/npm-cli.js` run with the same node, else `npm` on PATH), lock `~/.claude/forge/install.lock` (same `wx` and stale rule), 5-minute limit. On failure the log names the manual fix (`npm install` in `<root>`, or run Forge setup), is opened again, and the dashboard does not start.
- After start (or install), wait up to 15 s for `dashboard.json` to be healthy. Failure (no root, no `src/cli.ts`, child exits non-zero, timeout) → reason in the log, log opened.
- Shortcut names: "Forge Dashboard". Windows `.lnk` in `%APPDATA%\Microsoft\Windows\Start Menu\Programs\` and the folder from `[Environment]::GetFolderPath('Desktop')`, target `launch.cmd`, window style minimized (7), icon `forge.ico`. macOS `~/Applications/Forge Dashboard.app` (`Contents/Info.plist`, `Contents/MacOS/forge-dashboard`, `Contents/Resources/forge.icns`). Linux `~/.local/share/applications/forge-dashboard.desktop` plus `<desktop>/forge-dashboard.desktop` when that folder exists (`xdg-user-dir DESKTOP`, else `~/Desktop`), `Exec=/bin/sh <launch.sh>`, `Terminal=false`, `Icon=<launcher>/forge.png`, desktop copy `chmod +x` and `gio set <file> metadata::trusted true` when gio exists.
- Command: `forge dashboard shortcut [--no-desktop] [--json]` and `forge dashboard shortcut --remove [--json]`. `--json` prints `{ "written": [...], "removed": [...] }`. Idempotent. `--remove` deletes every shortcut file of this system and the launcher folder, ignores missing files, never touches `dashboard.json`. Platforms other than `win32`, `darwin`, `linux` → usage error (exit 2). Missing `node_modules/tsx` in the root → warning printed, files still written.
- Tests never create real OS shortcuts, start PowerShell, run npm, or open a browser. CI is Ubuntu: Windows-only assertions use `it.runIf(process.platform === 'win32')` only where the real OS matters; the writers take `platform` so all three systems are tested everywhere.

## Review Focus

- A home path with spaces or an apostrophe (`C:\Users\Jo O'Brien`): the `.cmd`, `launch.sh`, `.desktop` `Exec=` and the PowerShell script must quote it correctly. Pinned in Task 5.
- A corrupt or half-written `dashboard.json` (not JSON, missing `url`): treated as stale, a new server starts. Pinned in Task 2.
- A stale `dashboard.json` whose port now answers 200 with a non-dashboard body: not healthy. Pinned in Task 1.
- Stop pressed while the server was started from a terminal: the `forge dashboard` process exits 0 and the running file is gone. Pinned in Task 2.
- `installed_plugins.json` missing, malformed, or naming a deleted folder: the launcher uses `fallbackRoot`. Pinned in Task 4.

---

### Task 1: Running file, health and stop endpoints

**Files:**
- Create: `src/dashboard/running.ts`
- Modify: `src/dashboard/server.ts` (the `api` function, the `Dashboard` interface, the returned object)
- Test: `tests/dashboard-running.test.ts`, `tests/dashboard-server.test.ts`

**Interfaces:**
- Produces:
  - `interface RunningInfo { url: string; pid: number; startedAt: string }`
  - `runningPath(home: string): string` → `<home>/.claude/forge/dashboard.json`
  - `readRunning(home: string): Promise<RunningInfo | null>` — null for missing, non-JSON, or wrong shape
  - `writeRunning(home: string, info: RunningInfo): Promise<void>` — mode `0o600`, creates the folder
  - `removeRunningIfOwn(home: string, pid: number): Promise<void>`
  - `isHealthy(url: string, timeoutMs?: number /* 1000 */): Promise<boolean>`
  - `acquireLock(path: string, now?: () => number): Promise<boolean>` — true if this process holds the lock; replaces a stale one (older than 30 s and pid not alive); `releaseLock(path: string): Promise<void>`
  - `isAlive(pid: number): boolean` (`process.kill(pid, 0)`, EPERM counts as alive)
  - `Dashboard` gains `stopped: Promise<void>`, which resolves after `POST /api/stop` has answered and the server has closed.

- [ ] **Step 1: Write the failing tests**

In `tests/dashboard-running.test.ts` (temp home per test):
- `readRunning` returns null for no file, for `"{not json"`, and for `{"pid":1}`; returns the object after `writeRunning`.
- `writeRunning` sets mode `0o600` (`it.runIf(process.platform !== 'win32')`, check `(await stat(p)).mode & 0o777`).
- `removeRunningIfOwn(home, otherPid)` keeps the file; with the file's pid it deletes it; with no file it does not throw.
- `acquireLock` returns true then false for a second call; true again after `releaseLock`; true when the lock file holds `{ pid: <dead pid>, at: <now - 31000> }`; false when it holds a dead pid written 5 s ago.
- `isHealthy`: true for a real dashboard URL; false for a URL with a wrong token; false for a plain `http.createServer` on 127.0.0.1 that answers 200 `hello` to everything (the stale-port case); false for a closed port.

In `tests/dashboard-server.test.ts`, a new `describe('health and stop')`:
- `GET /api/health` with the token → 200, `json()` equals `{ ok: true }`; without token → 401; with `host: evil.test` → 403.
- `POST /api/stop` → 200; then `await dash.stopped` resolves; a new request to the port fails to connect. `GET /api/stop` → 405.

- [ ] **Step 2: Run them to see them fail**

Run: `node node_modules/vitest/vitest.mjs run tests/dashboard-running.test.ts tests/dashboard-server.test.ts`
Expected: FAIL — `running.js` not found; `/api/health` 404.

- [ ] **Step 3: Implement `running.ts` and the two routes**

`isHealthy` uses `node:http` `request` with `host` header `127.0.0.1:<port>` and `x-forge-token` from the URL's `t` query value, aborts after the timeout, and resolves false on any error or non-JSON body. Lock file content: `{ "pid", "at" }` as JSON. In `server.ts` add `/api/health` (`route('GET')`, `json(res, 200, { ok: true })`) before the other routes, and `/api/stop` (`route('POST')`, answer `{ ok: true }`, then on `res` `finish` close the server and resolve `stopped`). The running file is not touched by the server; the CLI owns it (Task 2).

- [ ] **Step 4: Run the tests again**

Same command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/dashboard/running.ts src/dashboard/server.ts tests/dashboard-running.test.ts tests/dashboard-server.test.ts
git commit -m "dashboard: running file, health and stop endpoints"
```

### Task 2: Single-instance `forge dashboard` and the Stop button

**Files:**
- Modify: `src/cli.ts:343-357` (dashboard block), `dashboard/index.html`, `dashboard/app.js`, `dashboard/style.css` (only if the button needs a style the page lacks)
- Test: `tests/dashboard-server.test.ts` (`describe('forge dashboard (CLI)')`)

**Interfaces:**
- Consumes: everything Task 1 produces.
- Produces: `forge dashboard` writes `dashboard.json` after the server listens and removes it (own pid only) when it stops for any reason: Ctrl+C (`untilStopped`) or `dash.stopped`, whichever comes first.

- [ ] **Step 1: Write the failing tests**

Add to `describe('forge dashboard (CLI)')` (temp `home`, `openUrl` stub, `untilStopped` controlled by the test):
- `writes the running file while it runs and removes it after`: start `main(['dashboard','--no-open'], …)` with an `untilStopped` the test resolves later; poll until `readRunning(home)` has `pid === process.pid` and `isHealthy(url)`; resolve; after `main` returns 0 the file is gone.
- `opens the running server instead of starting a second one`: with the first call still running, a second `main(['dashboard'], …)` returns 0, prints `Forge dashboard is already running: <first url>`, and `openUrl` got the first URL.
- `a stale running file starts a new server`: `writeRunning(home, { url: 'http://127.0.0.1:1/?t=00', pid: 999999, startedAt: 'x' })` → `main` prints `Forge dashboard: …` with a new URL. Same for a file containing `{not json`.
- `--port naming another port starts a new server`: with one running, `main(['dashboard','--no-open','--port', String(freePort)])` starts a second; the running file now names the newer URL.
- `Stop in the page ends the command`: `untilStopped` never resolves; the test `POST`s `/api/stop` to the URL from `readRunning`; `main` returns 0 and the running file is gone.
- `waits for a starter that holds the lock`: create `dashboard.lock` with the live `process.pid`, start a real dashboard with `startDashboard` and `writeRunning` its URL after 300 ms; `main(['dashboard'], …)` returns 0 and opens that URL without starting another.
- `index.html has the Stop button`: read `dashboard/index.html`; it contains `id="stop"` inside `<header>`.

- [ ] **Step 2: Run them to see them fail**

Run: `node node_modules/vitest/vitest.mjs run tests/dashboard-server.test.ts -t "forge dashboard"`
Expected: FAIL — no running file, second call starts a second server.

- [ ] **Step 3: Implement the dashboard block**

Order: parse `--port`; `readRunning` → if healthy and (`--port` absent or equal to its port) report and open it, return 0; `acquireLock(<home>/.claude/forge/dashboard.lock)` → if false, poll `readRunning` + `isHealthy` every 200 ms for 10 s and open what answers (else error exit 1 "another forge dashboard is starting; try again"); else start, `writeRunning`, `releaseLock`, print, open, `await Promise.race([untilStopped(), dash.stopped])`, `dash.close()` (ignore an already-closed server), `removeRunningIfOwn(home, process.pid)`. Release the lock in a `finally` if start throws. Update the `forge dashboard` line in the header comment and USAGE to say it runs until Ctrl+C or Stop. Page: a `<button id="stop" type="button">Stop dashboard</button>` in the header; `app.js` posts `/api/stop` with the existing `api()` helper, then replaces `<main>` content with the spec's stopped text and disables the tabs.

- [ ] **Step 4: Run the tests again**

Same command, then the whole file. Expected: PASS.

- [ ] **Step 5: Check the page by hand**

Run `npm run forge -- dashboard` with `HOME`/`USERPROFILE` pointed at the scratch home `C:/Users/andrc/AppData/Local/Temp/claude/s/531967649984/scratchpad/dash-home`, open the URL, press Stop: the page shows the stopped text and the terminal command exits. Never use the real `~/.claude/forge/config.json`.

- [ ] **Step 6: Commit**

```bash
git add src/cli.ts dashboard/ tests/dashboard-server.test.ts
git commit -m "dashboard: one server per user, and a Stop button"
```

### Task 3: Icons

**Files:**
- Create: `scripts/make-icons.mjs`, `assets/icons/forge.png`, `assets/icons/forge.ico`, `assets/icons/forge.icns`
- Test: `tests/icons.test.ts`

**Interfaces:**
- Produces: the three icon files at `<forge root>/assets/icons/`. (Ruling: `assets/icons/` instead of the spec's `dashboard/icons/`, because `dashboard/` is served as static files; no user-visible difference.)

- [ ] **Step 1: Write the failing test**

`tests/icons.test.ts`: `forge.png` starts with the PNG signature `89 50 4E 47 0D 0A 1A 0A` and its IHDR width and height are 256; `forge.ico` starts with `00 00 01 00`, has at least one entry, and the entry's data starts with the PNG signature; `forge.icns` starts with ASCII `icns`, its big-endian length field equals the file size, and it holds an `ic08` chunk.

- [ ] **Step 2: Run it to see it fail**

Run: `node node_modules/vitest/vitest.mjs run tests/icons.test.ts`
Expected: FAIL — files missing.

- [ ] **Step 3: Write `scripts/make-icons.mjs` and run it**

Node built-ins only: draw a 256×256 RGBA image (artwork is the builder's choice: a dark rounded square with an orange mark reads well at 16 px), encode PNG with `zlib.deflateSync` and `zlib.crc32`, wrap the PNG in an ICO (one PNG entry; also a 32×32 PNG entry for small sizes) and in an ICNS (`ic08` = 256 PNG). Run `node scripts/make-icons.mjs` and commit the outputs.

- [ ] **Step 4: Run the test again**

Expected: PASS. Open `assets/icons/forge.png` with the Read tool to check it looks right.

- [ ] **Step 5: Commit**

```bash
git add scripts/make-icons.mjs assets/icons tests/icons.test.ts
git commit -m "assets: Forge Dashboard icons"
```

### Task 4: The launcher script

**Files:**
- Create: `src/dashboard/launcher.mjs`
- Test: `tests/dashboard-launcher.test.ts`

**Interfaces:**
- Consumes: the running-file format and health contract (Global Constraints). It cannot import TypeScript, so it has its own small `readRunning`/`isHealthy`/lock helpers with the same rules.
- Produces (exports, JSDoc-typed):
  - `findRoot(home: string, fallbackRoot: string | undefined): Promise<string | null>`
  - `npmCommand(nodePath: string, exists: (p: string) => boolean): { cmd: string, args: string[] }` — `[node, <dir>/node_modules/npm/bin/npm-cli.js, 'ci']` when that file exists, else `['npm', ['ci']]` (`npm.cmd` with `shell: false` is not runnable on Windows: use `cmd /d /c npm ci` there)
  - `launch(deps): Promise<'running' | 'failed'>` where `deps = { home, launchJson: { node, fallbackRoot }, platform, spawnChild(cmd, args, opts) → { exited: Promise<number> }, runInstall(cmd, args, cwd, timeoutMs) → Promise<{ ok: boolean, reason?: string }>, openFile(path), isHealthy(url), sleep(ms), now() }`
  - When run directly (`import.meta.url === pathToFileURL(process.argv[1]).href`), it reads `launch.json` next to itself, builds the real deps (`os.homedir()`, `child_process.spawn` with the constraint options, opener `explorer.exe` / `open` / `xdg-open` on the log path — ruling: `explorer.exe` instead of `cmd start` on Windows, so no shell parses the path), and exits 0 for `running`, 1 for `failed`.

- [ ] **Step 1: Write the failing tests**

All with a temp home and stub deps that record calls (no real spawn, npm or opener):
- `findRoot` reads `{ plugins: { 'forge@forge': [{ installPath: <existing dir> }] } }` → that dir; returns `fallbackRoot` when the file is missing, is `{not json`, or names a deleted folder; returns null when there is neither.
- `npmCommand` picks `npm-cli.js` next to node when it exists, else PATH npm.
- `launch` with a root that has `node_modules/tsx/dist/cli.mjs` and `src/cli.ts`: `spawnChild` gets `[node, <root>/node_modules/tsx/dist/cli.mjs, <root>/src/cli.ts, 'dashboard']`; when the stub `isHealthy` turns true after a running file appears, it returns `'running'` and opened nothing.
- No root → `'failed'`, log mentions the missing install, `openFile` got the log path.
- Root without `src/cli.ts` → `'failed'` with that reason in the log.
- Root without tsx: the log first holds the spec's installing sentence, `openFile` is called before `runInstall`, `runInstall` gets `ci` with `cwd` = root and timeout 300000; after `{ ok: true }` the child is spawned.
- Install `{ ok: false, reason: 'timed out' }` → `'failed'`, log contains `npm install` and the root path, `openFile` called a second time, `spawnChild` never called.
- `install.lock` held by the live current pid (fresh) → `runInstall` not called; when the stub makes tsx appear and the lock disappear, launch continues and spawns.
- Child `exited` resolves 1 before health → `'failed'`; child exits 0 and the server is healthy (already-running case) → `'running'`.
- No healthy server within 15 s (stub `now` advances, `sleep` is instant) → `'failed'` with a timeout reason.

- [ ] **Step 2: Run them to see them fail**

Run: `node node_modules/vitest/vitest.mjs run tests/dashboard-launcher.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `launcher.mjs`**

Node built-ins only, no import from the rest of Forge. The log is appended (with an ISO timestamp per entry), not replaced, so an install's output and a later failure are both visible. Poll health every 250 ms.

- [ ] **Step 4: Run the tests again**

Expected: PASS.

- [ ] **Step 5: Smoke-run it against this checkout**

In a scratch home with a `launch.json` whose `fallbackRoot` is this repo and no `installed_plugins.json`, run `node src/dashboard/launcher.mjs` with `HOME`/`USERPROFILE` set to that scratch home: the browser opens the dashboard and the command exits 0. Run it again: no second server (one `dashboard.json`, same URL). Stop the server from the page.

- [ ] **Step 6: Commit**

```bash
git add src/dashboard/launcher.mjs tests/dashboard-launcher.test.ts
git commit -m "dashboard: launcher that finds, installs and starts Forge"
```

### Task 5: Shortcut writer

**Files:**
- Create: `src/dashboard/shortcut.ts`
- Test: `tests/dashboard-shortcut.test.ts`

**Interfaces:**
- Consumes: `src/dashboard/launcher.mjs` and `assets/icons/*` from the Forge root (copied, never referenced in place).
- Produces:
  - `interface ShortcutEnv { platform: NodeJS.Platform; home: string; forgeRoot: string; nodePath: string; env: Record<string, string | undefined>; run: (cmd: string, args: string[]) => Promise<{ code: number; stdout: string }> }`
  - `writeShortcut(e: ShortcutEnv, opts: { desktop: boolean }): Promise<string[]>` — absolute paths written
  - `removeShortcut(e: ShortcutEnv): Promise<string[]>` — absolute paths removed
  - `shortcutExists(e: ShortcutEnv): Promise<boolean>` — the app-list file of this system exists (for setup step 10)
  - `class UnsupportedPlatform extends Error`

- [ ] **Step 1: Write the failing tests**

Temp home named with a space and an apostrophe (`join(tmp, "Jo O'Brien")`); a fake forge root holding `src/dashboard/launcher.mjs` and `assets/icons/*`; a stub `run` that records calls and answers the Desktop query with `<home>/OneDrive/Desktop` (Windows) or `<home>/Desktop` (`xdg-user-dir`).
- Common: `launcher/launch.mjs` equals the source bytes; `launch.json` parses to `{ node: nodePath, fallbackRoot: forgeRoot }`.
- `win32`: writes `launch.cmd` and `forge.ico`; `run` got one `powershell` call with `-NoProfile`; the script text names `Start Menu\Programs\Forge Dashboard.lnk` under `env.APPDATA` and `<desktop>\Forge Dashboard.lnk`, sets `WindowStyle = 7`, `TargetPath` = the `launch.cmd` path, `IconLocation` = the `forge.ico` path, and every embedded path has `'` doubled; `launch.cmd` quotes the node path and falls back to `node` on PATH, then writes the log and opens it. `desktop: false` → script has no desktop `.lnk`.
- `darwin`: `~/Applications/Forge Dashboard.app/Contents/Info.plist` has `CFBundleExecutable` `forge-dashboard` and `CFBundleIconFile` `forge`; `Contents/MacOS/forge-dashboard` is mode 755 (POSIX hosts only) and runs the recorded node, else `"$SHELL" -lc`; `Contents/Resources/forge.icns` exists.
- `linux`: `~/.local/share/applications/forge-dashboard.desktop` has `Type=Application`, `Name=Forge Dashboard`, `Terminal=false`, `Exec=/bin/sh "<launch.sh>"` with the path quoted per the Desktop Entry spec, `Icon=<launcher>/forge.png`; the desktop copy exists only when the desktop folder exists, is executable (POSIX hosts), and `run` got `gio set <file> metadata::trusted true`. A failing `gio` does not fail the write.
- Running `writeShortcut` twice gives the same file list and content.
- `removeShortcut` after a full write leaves none of the listed files and no `launcher/` folder, keeps an existing `dashboard.json`, and returns `[]` on a second call.
- `platform: 'aix'` → `UnsupportedPlatform`.

- [ ] **Step 2: Run them to see them fail**

Run: `node node_modules/vitest/vitest.mjs run tests/dashboard-shortcut.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `shortcut.ts`**

Wrapper text is the builder's within the constraints; it must log and open the log when no node is found. Windows: one PowerShell `-NoProfile -NonInteractive -Command <script>` creates or removes both `.lnk` files with `WScript.Shell`; the Desktop path comes from a separate `run` of `[Environment]::GetFolderPath('Desktop')`.

- [ ] **Step 4: Run the tests again**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/dashboard/shortcut.ts tests/dashboard-shortcut.test.ts
git commit -m "dashboard: shortcut writer for Windows, macOS and Linux"
```

### Task 6: `forge dashboard shortcut`, setup step 10, README

**Files:**
- Modify: `src/cli.ts` (`CliIO`, dashboard block, header comment, USAGE), `skills/setup/SKILL.md` (step 9 end, new step 10), `README.md` (Dashboard section)
- Test: `tests/dashboard-server.test.ts` (CLI describe) or `tests/cli.test.ts`

**Interfaces:**
- Consumes: `writeShortcut`, `removeShortcut`, `UnsupportedPlatform` (Task 5).
- Produces: `CliIO.shortcutEnv?: Partial<ShortcutEnv>` — tests inject `platform` and `run`; defaults are `process.platform`, `io.home`, the Forge root (`fileURLToPath(new URL('../', import.meta.url))`), `process.execPath`, `process.env`, and a real `spawn`-based runner.

- [ ] **Step 1: Write the failing tests**

- `forge dashboard shortcut --json` (platform `linux`, stub `run`) → exit 0; stdout parses to `{ written: [...], removed: [] }` with the `.desktop` path.
- Without `--json` it prints each written path, one per line.
- `--no-desktop` writes no desktop copy even when the desktop folder exists.
- `--remove --json` → `{ written: [], removed: [...] }`, files gone.
- A forge root without `node_modules/tsx` → files written, stderr warns that the first click installs the dependencies, exit 0.
- Platform `aix` → exit 2 and a usage message.
- `forge dashboard shortcut` starts no server (no `dashboard.json`).
- USAGE contains `forge dashboard shortcut [--no-desktop] [--json]` and `forge dashboard shortcut --remove [--json]`.

- [ ] **Step 2: Run them to see them fail**

Run: `node node_modules/vitest/vitest.mjs run tests/dashboard-server.test.ts -t shortcut`
Expected: FAIL.

- [ ] **Step 3: Implement the subcommand, setup step 10 and README**

`argv[1] === 'shortcut'` is handled before the server path. Setup: step 9's "stop here" becomes "go to step 10"; step 10 checks the app-list file of this system (Windows `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Forge Dashboard.lnk`, macOS `~/Applications/Forge Dashboard.app`, Linux `~/.local/share/applications/forge-dashboard.desktop`) and, if absent, asks once "Add a Forge Dashboard icon to your desktop and app list?"; yes → `forge dashboard shortcut`; no or no answer → skip. README: a short "Desktop icon" part under Dashboard: the command, what the click does, the Stop button, the first-click install, `--remove`.

- [ ] **Step 4: Run the checks**

Run: `npx tsc --noEmit` then `node node_modules/vitest/vitest.mjs run`
Expected: tsc clean; all pass except the 4 known Windows-only failures (pin movePins, large `--json` pipe, `store init --create`, `init --project`).

- [ ] **Step 5: Try it for real on this machine (ask first)**

Ask the user before running `forge dashboard shortcut` against the real home: it writes Start Menu and Desktop shortcuts. On yes: click the icon, check the dashboard opens, click again (same server), press Stop, run `forge dashboard shortcut --remove`.

- [ ] **Step 6: Commit and check the eval receipt**

```bash
git add src/cli.ts skills/setup/SKILL.md README.md tests/
git commit -m "dashboard: forge dashboard shortcut, setup step 10, README"
npm run eval:receipt
```

`skills/setup/SKILL.md` is digested, so the receipt goes stale. Before the PR, use the run-evals skill (merge `origin/main` first; ask the user before a full run).
