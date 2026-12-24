# Status

**Updated:** 2026-12-24

## Current state

- Forge 0.26.0: four core flows ship (new project phases, adopt, review and
  harvest, lessons and dashboard). See `docs/forge/scope.md`.
- The repo is adopted under Forge: scope, architecture and design are approved
  as-built records; concern skills are in `.claude/skills/`.
- How Forge works is a step rail and step sheet (DESIGN.md direction B, PR #69).
- The dashboard fits a 390px screen on every tab (PR #70). Optional plugins
  (context-mode) are in the README, `/forge:setup`, `forge optional` and the
  Companions tab (PR #71).
- The vitest suite passes on Windows (0.25.2). context-mode installs from the
  pinned tag `v2.2.24` (commit `d1c6a98`), checked before and after the
  marketplace step (PR #74, 0.25.3). On Windows no program Forge starts by
  bare name comes from the current folder (`src/child-env.ts`, PR #75, 0.25.4).
- Library lesson `adopt-say-asbuilt-changes-no-code` now starts with a
  command verb (rewritten in place with `forge lessons merge`).
- The Optional plugins card has its own browser spec (`e2e/ux/optional.spec.ts`),
  and a real `forge optional install context-mode` was run against a temp
  HOME in four cases, all as designed (PR #77).
- CI on Ubuntu: `npm run verify`, `npm run eval:receipt`, plugin manifest
  validation, skill checks.

## In flight

- `companion-upgrade` (0.26.0) — Upgrade/Install button on each companion on
  the Companions tab, and `forge companions upgrade <name>`. Target is the
  tested tag only. Plugins re-pin their marketplace to the tested tag; superpowers
  updates through its marketplace; a skill is installed from a checkout of its
  tested commit by `skills@1.9.0`. Real run by hand against a temp HOME, on
  Windows (2026-12-24):
  - `taste-skill`: installed at v2.5.1 (`claude plugin marketplace add
    leonxlnx/taste-skill#v2.5.1`, `claude plugin install`), `forge companions`
    showed BEHIND. `forge companions upgrade taste-skill` ran marketplace
    remove (also uninstalled the plugin), marketplace add `#v2.6.0`, plugin
    install, then printed `Now at v2.6.0. Start a new Claude Code session to
    load it.`, exit 0.
  - `archify`: printed the git clone (`--no-checkout --filter=blob:none`),
    `checkout --detach 50e924b...`, `rev-parse HEAD` (= tested commit), then
    `npx skills@1.9.0 add ./checkout/archify --skill archify -g -a claude-code
    -y` (Found 6 skills, installed to `~\.claude\skills\archify`), then `Now at
    v3.4.0. Start a new Claude Code session to load it.`, exit 0. The whole run
    took 19 s, so the 120 s npx timeout is not close. The `checkout\archify`
    folder was gone afterwards.
  - The server and the CLI refuse an upgrade that the card does not offer
    (`upgradeOffered`). Open review findings are under Next.
- `fix-gh-cwd-lookup` (0.25.6) — on Windows a program started by bare name (`git`,
  `gh.exe`, `claude`) runs from the current folder before PATH unless
  `NoDefaultCurrentDirectoryInExePath` is set on the Node process itself: libuv
  reads it from the parent, so the flag in a child env does nothing (except for
  a child that looks up programs itself, such as cmd.exe under `shell: true`).
  Claude Code sets the flag in its own shell, which hid this. #75 added
  `guardExeLookup()` (`src/child-env.ts`) at the CLI entry; this branch also
  calls it in the evals runner and `pin-check`, sets the flag on `process.env`
  in both spawning hooks, and corrects the child-env comment. `where.exe` ignores
  the flag and listed a `claude.exe` in the current folder first: `systemDeps` in
  `src/claude-bin.ts` now runs its lookups from System32 (admin-only), with
  `where.exe` named by full path. Tests plant `gh.exe` and `git.exe` (CLI,
  lesson-checkpoint hook) and `claude.exe` (claude-bin) and fail without each
  fix; the update-check hook, evals runner and `pin-check` have tests that the
  flag is set before anything spawns. A new `windows` CI job runs them. The `clinic-booking` motion pattern also accepts
  `restraint first|leads|lens` as well as `Emil`.
- `optional-about-text` (0.25.5) — the `about` text in
  `references/optional-plugins.json` now says Install checks the tag with
  `git ls-remote` first, and that an old unpinned marketplace makes Install
  stop at the checkout check, with the remove hint. Text only.

## Next

Open follow-ups, in priority order.

1. **`clinic-booking` patterns can pass for the wrong reason** (review 3875851):
   `restraint first` also matches a rejected direction, and `another clinic`
   matches prose with no guard. Anchor the motion check to the lead lens and
   narrow the guard to `another clinic's (rows|data|records)` in the next PR
   that runs the full set.
2. **Companion upgrade: open review SUGGESTs** (review 62dac12, line numbers of
   541795a):
   - A plugin whose re-pin fails after `marketplace remove` stays removed, and
     the error does not say so. Install on the reloaded page restores it.
   - Install for superpowers fails on a machine without the
     `claude-plugins-official` marketplace: the first step is
     `marketplace update`.
   - On Windows a timeout stops only the first process of `npx`
     (`src/companion-upgrade.ts:197`).
   - `installOptional` names `optional-plugins.json` when a companion's tag
     moves between the two pin checks (`src/companion-upgrade.ts:325`).
   - A CLI upgrade and a dashboard upgrade of one skill at the same moment share
     one checkout folder; the lock covers the dashboard only.
   - Tests to add: a skill upgrade through the API and the CLI (`runGit` and
     `npxDir` are not injectable there), the real `gitRunner`, the `npxRunner`
     timeout, the lock after a failed run, Install refused with 409 while an
     upgrade runs (server), and axe on the failed row.
   - "Installed" and "Install failed" of an optional plugin are not announced to
     screen readers; the upgrade results are.
   - Card details: the output `pre` takes no keyboard focus, "Upgrade failed"
     also shows for Install, the stacked result is bold under 700px, and the
     Help list and glossary use old state words.
3. **Optional plugins card shows one primary button per Install row**, against
   "one ember accent per card" (`DESIGN.md`). It predates the companion upgrade.
4. **`a second optimise while one runs is 409` can fail under load**
   (`tests/dashboard-server.test.ts`): it waits on a 20 ms sleep. It failed once
   on 2026-12-24. Use a gate promise, as the companion lock test does.

## Drift

- None found against D1–D9.
- `DESIGN.md` listed four tabs; the code has six. Fixed in the as-built
  `DESIGN.md` (`dashboard/app.js:80`).
