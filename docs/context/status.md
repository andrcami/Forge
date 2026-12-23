# Status

**Updated:** 2026-12-23

## Current state

- Forge 0.25.1: four core flows ship (new project phases, adopt, review and
  harvest, lessons and dashboard). See `docs/forge/scope.md`.
- The repo is adopted under Forge: scope, architecture and design are approved
  as-built records; concern skills are in `.claude/skills/`.
- How Forge works is a step rail and step sheet (DESIGN.md direction B, PR #69).
- CI on Ubuntu: `npm run verify`, `npm run eval:receipt`, plugin manifest
  validation, skill checks.

## In flight

- `dashboard-e2e` — a Playwright + axe suite runs the `design-system` review gate
  in a real browser (`npm run e2e`, CI job `e2e`): no tab scrolls sideways at
  1280, 900 or 390px in either theme; axe finds no WCAG 2.1 AA violation on any
  tab at 1280 and 390px in either theme; keyboard on the tabs, the rail and the
  folds; reduced motion. The dashboard runs against a temporary HOME with a
  long path. Locally it uses the installed Chrome; CI installs Chromium.
- `optional-context-mode` (0.25.0) — optional plugins: context-mode in the
  README, `/forge:setup` step 11, `forge optional`, and an Install button on
  the dashboard's Companions tab. Evals 28/28.
- `spawn-no-cwd-exe` (0.25.3) — Windows: no program Forge starts by bare name
  comes from the current folder. `forge` sets `NoDefaultCurrentDirectoryInExePath`
  in `process.env` before any command (`src/child-env.ts`), the judge and
  `pin-check` pass it in their own env, and the dashboard launcher sets it at
  its entry. Checked by hand on Node 25: `execFile` never searched the current
  folder, but `shell: true` did (`cmd.exe` ran a planted `npm.exe` for
  `npm root -g` in `claude-bin.ts`); with the variable set it ran the real npm.
  `hooks/update-check.mjs` passes it to both auto-update shells, which run in
  the project folder. The hook change needs a full eval run.

## Next

Open follow-ups, in priority order.

1. **Windows test failures** — 3 tests fail on Windows, and a 4th is flaky
   there; all pass in CI (Ubuntu):
   - `tests/setup.test.ts` "clones an empty repo, seeds it, pushes, writes the
     config, and the library works" — flaky: 5000ms timeout, then `EBUSY` on
     rmdir of the temp clone.
   - `tests/cli.test.ts` "writes all of a large --json output to a pipe before
     it exits" — `spawn ...\bin\forge ENOENT` (a shell script cannot be spawned
     directly on Windows).
   - `tests/setup.test.ts` "creates a missing repo as private with --create" —
     the `gh` stub path.
   - `tests/setup.test.ts` "init --project writes a portable .forge.json" —
     the path regex expects `/`.
   - `tests/dashboard-server.test.ts` "one run at a time: a second optimise
     while one runs is 409" — flaky in the full suite only (explainer-ux,
     2026-12-23); passes alone.
   Run: `npm test -- tests/cli.test.ts tests/setup.test.ts` (plain `npx vitest`
   from a Git Bash `/c/...` path fails every file; PR #67).
2. **Lesson style** — library lesson `adopt-say-asbuilt-changes-no-code` has a
   style warning: its rule starts with "Before", not a command verb.
3. **The `clinic-booking` eval pattern is too narrow** — the qa-skill check in
   `evals/projects/clinic-booking/expect.json` needs
   `tenant|clinic [AB]\b|cross-clinic|\bRLS\b`. On 2026-12-23 a correct qa skill
   failed it: its guard row was "Clinic isolation — the app role cannot read or
   reference another clinic's rows". Widen the pattern to also accept
   `clinic isolation|another clinic`. A change to `evals/projects/` resets the
   whole eval receipt, so do it in the next PR that runs the full set anyway.
   Origin: eval run on `optional-context-mode`.
4. **Optional-plugin install: open review WARNs** (origin: review 8fe78f1):
   - `tests/optional.test.ts` replaces the `claude` CLI with a fake runner; no
     test runs a real `claude plugin install`. Run `forge optional install
     context-mode` once by hand against a temp home folder.
   - The dashboard's Optional plugins card (`dashboard/app.js`) was not checked
     by hand in a browser: both themes at 1280, 900 and 390px, the keyboard
     path, and contrast (`design-system` review gate).

## Drift

- None found against D1–D9.
- `DESIGN.md` listed four tabs; the code has six. Fixed in the as-built
  `DESIGN.md` (`dashboard/app.js:80`).
