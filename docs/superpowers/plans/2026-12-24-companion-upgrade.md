# Companion Upgrade Button Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Upgrade (or Install) button on every companion that is not current, in the dashboard and as `forge companions upgrade <name>`, that brings the companion to the version Forge was tested with and reports the result honestly.

**Architecture:** Each companion in `references/companions.json` gets an `upgrade` field. A new module `src/companion-upgrade.ts` turns that field into fixed steps (plugin re-pin through the `claude` CLI and `installOptional`'s pin checks; superpowers through a marketplace update; skills through a pinned `npx skills add`), runs them, reads the status again and words the result. The dashboard server and the CLI call it; the Companions card draws the button.

**Tech Stack:** TypeScript (Node, tsx), vitest, plain-JS dashboard (`dashboard/app.js`), Playwright + axe.

**Spec:** `docs/superpowers/specs/2026-12-24-companion-upgrade-design.md`

## Global Constraints

- Target is the tested version only (`tag`/`commit` in `companions.json`); never a newer untested release.
- No text from a request reaches a command line; steps come from `companions.json` by name.
- Never build a shell string from data (security skill, child processes row). Plugins: `RunCli`, no shell. Skills: `spawn('npx', args)` with `shell: true` only on win32, fixed args, `withNoCwdExe()` env, `cwd: tmpdir()`, `windowsHide: true`, 120 s timeout.
- Never report success unless the re-read state is `current`. `newer` is a warning; `unknown` says the version cannot be confirmed.
- One install or upgrade at a time: share the server's `installing` lock (409 `INSTALL_RUNNING`).
- superpowers stays on `claude-plugins-official`: it updates, it does not re-pin.
- No button for `current` or `newer`. `missing` → Install. `behind` / `unknown` → Upgrade.
- Shown text in Simplified Technical English.
- D3 (127.0.0.1, Host, token on every `/api`), D6 (version in three files: minor bump to 0.26.0), D7 (explainer drift test passes).
- `references/` is digested: full eval run before merge.

## Review Focus

1. **A companion installed from a different place than the steps replace** (plugin key ≠ `upgrade.plugin`, or a skill copy outside `~/.claude/skills`): expect no button, not a second copy. → Task 2 `upgradeOffered` tests.
2. **Marketplace remove fails because it is not there** (fresh machine, or a `missing` companion): expect the step skipped and the upgrade to go on. → Task 2 test "skips a failed marketplace remove".
3. **The tag was moved upstream, or the checkout is not at the tested commit after the add:** expect a refusal before `plugin install`, with the `installOptional` message. → Task 2 test "refuses when the checkout is not at the tested commit".
4. **A second click while an upgrade runs** (or an Optional Install running): expect 409. → Task 3 server test.
5. **Steps that ran but did not reach the tested version** (superpowers on the official marketplace): expect a warning row, the button still shown, no "Now at". → Task 2 `upgradeResult` test and Task 4 e2e "still behind".

---

### Task 1: The `upgrade` data and its check

**Files:**
- Modify: `references/companions.json` (add `upgrade` to all five entries)
- Modify: `src/companions.ts` (types)
- Test: `tests/companion-check.test.ts` (in `describe('references/companions.json')`)

**Interfaces:**
- Produces, in `src/companions.ts`:
  ```ts
  export type CompanionUpgrade =
    | { marketplace: string; plugin: string; update?: true }   // plugin; update: true = marketplace update, no re-pin
    | { npx: string[] }                                         // skill
  // CompanionRow gains: kind: 'plugin' | 'skill'; skill?: string; upgrade?: CompanionUpgrade
  ```
- Values (exact):
  - superpowers: `{ "update": true, "marketplace": "claude-plugins-official", "plugin": "superpowers@claude-plugins-official" }`
  - ui-ux-pro-max: `{ "marketplace": "ui-ux-pro-max-skill", "plugin": "ui-ux-pro-max@ui-ux-pro-max-skill" }`
  - taste-skill: `{ "marketplace": "taste-skill", "plugin": "taste-skill@taste-skill" }`
  - design-motion-principles: `{ "npx": ["skills@1.9.0", "add", "kylezantos/design-motion-principles@v2.1.1", "--skill", "design-motion-principles", "-g", "-a", "claude-code", "-y"] }`
  - archify: `{ "npx": ["skills@1.9.0", "add", "tt-a1i/archify@v3.4.0", "--skill", "archify", "-g", "-a", "claude-code", "-y"] }`
- Keep every existing field, including the human `update` hint, unchanged.

- [ ] **Step 1: Write the failing test** `it('gives every companion upgrade steps that match its own repo, tag and kind')`: for each entry, `expect(c.upgrade).toBeTruthy()`; plugin entries: `expect(c.upgrade.plugin.endsWith('@' + c.upgrade.marketplace)).toBe(true)` and no `npx`; skill entries: `expect(c.upgrade.npx).toContain(`${c.repo}@${c.tag}`)`, `expect(c.upgrade.npx.slice(c.upgrade.npx.indexOf('--skill'), c.upgrade.npx.indexOf('--skill') + 2)).toEqual(['--skill', c.skill ?? c.name])`, `expect(c.upgrade.npx[0]).toMatch(/^skills@\d+\.\d+\.\d+$/)`, and includes `'-g'`, `'-y'`; every string in any upgrade field matches `/^[\w@./:#-]+$/` (no spaces or shell metacharacters).
- [ ] **Step 2: Run** `npx vitest run tests/companion-check.test.ts` — Expected: FAIL (no `upgrade`).
- [ ] **Step 3: Add the five `upgrade` values above to `references/companions.json`, and the types to `src/companions.ts`.**
- [ ] **Step 4: Run** `npx vitest run tests/companion-check.test.ts tests/explainer.test.ts tests/pin-check.test.ts` — Expected: PASS. (pin-check's `--move` rewrites `tag`; add one assertion to its move test that a skill's `upgrade.npx` `<repo>@<tag>` moves with the tag, and make `src/pin-check.ts` move it — otherwise a pin move leaves the skill args on the old tag.)
- [ ] **Step 5: Commit** `references/companions.json src/companions.ts src/pin-check.ts tests/companion-check.test.ts tests/pin-check.test.ts` — "Companions: fixed upgrade steps for each companion".

### Task 2: `src/companion-upgrade.ts` — steps, run, result

**Files:**
- Create: `src/companion-upgrade.ts`
- Test: `tests/companion-upgrade.test.ts`

**Interfaces:**
- Consumes: `CompanionRow`, `CompanionUpgrade`, `companionRows` (Task 1, `src/companions.ts`); `RunCli`, `installOptional`, `CheckoutHead`, `OptionalPlugin` (`src/optional.ts`); `LsRemoteAsync`, `gitLsRemoteAsync` (`src/pin-check.ts`); `withNoCwdExe` (`src/child-env.ts`); `binExists`, `systemDeps`, `ClaudeBinDeps` (`src/claude-bin.ts`).
- Produces:
  ```ts
  export type RunNpx = (args: string[]) => Promise<string>
  export function npxRunner(deps?: ClaudeBinDeps, spawnFn?: typeof spawn, timeoutMs?: number): RunNpx | null
  export interface UpgradeRunners { runCli: RunCli | null; runNpx: RunNpx | null; lsRemote: LsRemoteAsync; checkoutHead: CheckoutHead }
  export interface UpgradeOutcome { level: 'done' | 'warn'; message: string; output: string; row: CompanionRow | null }
  /** whether a button is offered for this row; `home` locates ~/.claude/skills */
  export function upgradeOffered(r: CompanionRow, home: string, available: { claude: boolean; npx: boolean }): boolean
  export function upgradeLabel(r: CompanionRow): 'Install' | 'Upgrade'
  export async function upgradeCompanion(r: CompanionRow, runners: UpgradeRunners, reread: () => CompanionRow | undefined): Promise<UpgradeOutcome>
  export function upgradeResult(r: CompanionRow, after: CompanionRow | undefined): { level: 'done' | 'warn'; message: string }
  ```
- Step order (exact):
  - re-pin plugin: `["plugin","marketplace","remove",<marketplace>]` (a failure is recorded as `(skipped: …)` and the run goes on), then `installOptional({ name, repo, plugin, why: '', install: [["plugin","marketplace","add",`${repo}#${tag}`], ["plugin","install",plugin]], pin: { tag, commit, checked: '' } }, runCli, lsRemote, checkoutHead)`.
  - update plugin (`update: true`): `["plugin","marketplace","update",<marketplace>]`, then `["plugin","update",<plugin>]`; no pin check.
  - skill: `runNpx(upgrade.npx)` once.
  - Missing runner → throw `Error('claude CLI not found')` / `Error('npx not found')`. A failing step throws with the output so far (as `installOptional` does).
- Result wording (exact):
  - `current` → done: `Now at ${tag}. Start a new Claude Code session to load it.`
  - `newer` → warn: `Now at ${installed}, newer than the tested ${tag}.`
  - `unknown` → warn: `Installed ${repo}@${tag}. The installed version cannot be read, so the dashboard cannot confirm it.`
  - otherwise → warn: `The upgrade ran, but ${name} is at ${installed ?? 'no version'}, not the tested ${tag}.`
- `upgradeOffered`: false for state `current`/`newer` or no `upgrade`; plugin needs `available.claude` and (unless `missing`) `r.where === upgrade.plugin`; skill needs `available.npx` and (unless `missing`) `r.where` under `join(home, '.claude', 'skills')` (compare normalised, case-insensitive on win32).

- [ ] **Step 1: Write the failing tests** (fake `runCli`/`runNpx` record calls; fake `lsRemote` returns a tag listing naming `commit`; fake `checkoutHead` returns `commit`):
  - `it('re-pins a plugin: remove, add at the tested tag, check the checkout, install')` → calls equal `[['plugin','marketplace','remove','taste-skill'],['plugin','marketplace','add','leonxlnx/taste-skill#v2.6.0'],['plugin','install','taste-skill@taste-skill']]`.
  - `it('skips a failed marketplace remove')` → remove throws "not found"; the add and install still run; output contains `(skipped:`.
  - `it('refuses when the checkout is not at the tested commit')` → `checkoutHead` returns another sha; rejects with `/not the reviewed commit/`; no `plugin install` call.
  - `it('updates superpowers through its marketplace without re-pinning')` → calls equal `[['plugin','marketplace','update','claude-plugins-official'],['plugin','update','superpowers@claude-plugins-official']]`; `lsRemote` not called.
  - `it('runs the skill args unchanged')` → `runNpx` called once with the entry's `upgrade.npx`.
  - `it('says which runner is missing')` → `runNpx: null` for a skill rejects `/npx not found/`.
  - `upgradeResult`: one `it` per state with the exact strings above; `current` is `done`, the rest `warn`.
  - `upgradeOffered`: true for behind plugin with matching `where`; false for `where: 'taste-skill@other'`; true for a behind skill under `<home>/.claude/skills`; false under `<cwd>/.claude/skills`; true for `missing`; false for `current` and `newer`; false when the runner is unavailable.
  - `npxRunner`: with a fake `spawnFn`, asserts `shell` is `true` only when `deps.platform === 'win32'`, `env.NoDefaultCurrentDirectoryInExePath === '1'`, `cwd === tmpdir()`, args passed unchanged; rejects on non-zero exit with the stderr tail.
- [ ] **Step 2: Run** `npx vitest run tests/companion-upgrade.test.ts` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement the module** with the signatures above. `npxRunner` mirrors `cliRunner` (`src/optional.ts:161`) for timeout, output capture and errors; it returns null when `npx` is not on PATH (`binExists('npx' or 'npx.cmd' on win32, deps)`).
- [ ] **Step 4: Run** `npx vitest run tests/companion-upgrade.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** — "Companions: upgrade a companion to its tested version".

### Task 3: Server route and CLI command

**Files:**
- Modify: `src/dashboard/server.ts` (deps, overview field, route), `src/cli.ts` (command, io field, usage)
- Test: `tests/dashboard-server.test.ts`, `tests/cli.test.ts`

**Interfaces:**
- Consumes: Task 2 exports.
- Produces:
  - `DashboardDeps.runNpx?: RunNpx | null` (absent → `npxRunner()` at start, like `runCli`); `CliIO.runNpx?: RunNpx | null`.
  - Overview gains `upgradeAvailable: { claude: boolean; npx: boolean }` and each companion row gains `offered: boolean` and `action: 'Install' | 'Upgrade'` (from `upgradeOffered`, `upgradeLabel`).
  - `POST /api/companions/upgrade` body `{ name }` → 200 `{ ok: true, level, message, output, row }`; 404 `unknown companion` (no entry, or no `upgrade`); 503 when the needed runner is null (`claude CLI not found; run the command yourself` / `npx not found; run the command yourself`); 409 `INSTALL_RUNNING` (shared `installing` flag with `/api/optional/install`); 502 `{ error }` when a step fails.
  - `forge companions upgrade <name>`: prints `output`, then `message`; exit 0 for `done`, 0 for `warn` (steps ran), 1 for an error or an unknown name (`unknown companion: <name>; known: …`). Usage line: `forge companions upgrade <name>`.

- [ ] **Step 1: Write the failing tests.** Server (with fake runners in deps): 404 for `nope`; 503 for a skill when `runNpx: null`; 409 while an `/api/optional/install` is held open by a fake that waits; 502 when `runCli` throws; 200 with `level: 'done'` when the fake status re-read returns `current` (use a temp HOME whose `installed_plugins.json` changes in the fake `runCli`'s install step); the overview's `upgradeAvailable` and a row's `offered`. CLI: unknown name exits 1 with the known list; a fake `runCli` run prints the message and exits 0.
- [ ] **Step 2: Run** `npx vitest run tests/dashboard-server.test.ts tests/cli.test.ts` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the route (look the entry up by name in `companions()`; nothing from the body but the name), the overview fields, and the CLI branch inside `argv[0] === 'companions'` when `argv[1] === 'upgrade'`.
- [ ] **Step 4: Run** `npm run verify` — Expected: typecheck clean, all tests pass.
- [ ] **Step 5: Commit** — "Companions: upgrade from the dashboard API and the CLI".

### Task 4: The Companions card and its browser spec

**Files:**
- Modify: `dashboard/app.js` (`renderCompanions`, a new `upgradeCompanion(name)` like `installOptional`, the Floor summary line if it says "to install or update"), `dashboard/style.css` only if a new class is needed (`:root` variables only, D8)
- Create: `e2e/ux/companions-upgrade.spec.ts`
- Modify: `.claude/skills/qa/SKILL.md` (flow map row and UI checks list name the spec)

**Interfaces:**
- Consumes: overview `upgradeAvailable`, row `offered`, row `action`; `POST /api/companions/upgrade` answer (Task 3).
- Produces: in the action column (header renamed `Update` → `Action`), `offered` → `button.btn.primary` with text `row.action` (`Upgrading...` / `Installing...` while running, disabled); not offered and state not `current`/`newer` → the `update` hint in `<code>`, as today. After a run, a result row under the companion: `p.good.small` for `done`, `p.warn.small` (or the existing warning class) for `warn`, `p.bad.small` + `Upgrade failed. Run the command yourself: <update>` for an error, then `<pre>` with the output. Results survive re-renders (module-level map, as `installs`). Then `loadOverview()` and re-render.
- Card hint text becomes: `Plugins Forge works with. "Tested" is the version Forge was checked against. Upgrade brings a companion to that version. Start a new Claude Code session after an upgrade.`

- [ ] **Step 1: Write the failing spec** `e2e/ux/companions-upgrade.spec.ts`, modelled on `e2e/ux/optional.spec.ts`: route `/api/overview` to set `upgradeAvailable: { claude: true, npx: true }` and mark the first companion `state: 'behind', offered: true, action: 'Upgrade'` until the upgrade POST is answered, then `state: 'current', offered: false` (done case) or unchanged (still-behind case) — the follow-up overview is faked too (library lesson `fake-followup-fetch-after-action`). Tests: `the Upgrade button is reached and pressed from the keyboard`; for `done` and `still behind` × both themes × 1280/900/390: the result text is visible (`Now at` / `The upgrade ran, but`), done case has no Upgrade button left in that row, no sideways overflow, axe WCAG 2.1 AA clean on the companions card.
- [ ] **Step 2: Run** `npx playwright test e2e/ux/companions-upgrade.spec.ts` — Expected: FAIL (no button).
- [ ] **Step 3: Implement the card changes.**
- [ ] **Step 4: Run** `npx playwright test e2e/ux` — Expected: all pass (layout, a11y, keyboard, motion, optional, companions-upgrade). Break the warning text contrast once to see the spec fail, then restore.
- [ ] **Step 5: Commit** — "Dashboard: Upgrade button on each companion".

### Task 5: Docs, version, real run, evals

**Files:**
- Modify: `README.md` (Companion skills paragraph: the SessionStart check still never updates; the dashboard and `forge companions upgrade <name>` do, on request, to the tested version), `docs/context/status.md`, `package.json`, `package-lock.json`, `.claude-plugin/plugin.json` (0.26.0), `references/explainer.json` only if its drift test asks.
- Test: `evals/receipt.json` (generated, never by hand)

- [ ] **Step 1: Bump to 0.26.0** with `npm version 0.26.0 --no-git-tag-version` and edit `.claude-plugin/plugin.json`; run `npx vitest run tests/version-sync.test.ts` — PASS.
- [ ] **Step 2: Update README and status.md** (In flight: this branch).
- [ ] **Step 3: Real run by hand** against a temp HOME (`HOME`/`USERPROFILE` set to an empty scratch folder): `forge companions upgrade taste-skill` after installing taste-skill at its old pin there, and `forge companions upgrade archify`; record what each printed in status.md. Expected: both end with `Now at <tag>`.
- [ ] **Step 4: Run** `npm run verify` and `npx playwright test` — all pass.
- [ ] **Step 5: Run the review panel** (`/forge:review`), fix findings, then the full eval set in Docker (own compose project), `npm run eval:receipt` → current.
- [ ] **Step 6: Commit** the docs/version, then `evals/receipt.json`.
