# Status

**Updated:** 2026-12-23

## Current state

- Forge 0.24.4: four core flows ship (new project phases, adopt, review and
  harvest, lessons and dashboard). See `docs/forge/scope.md`.
- The repo is adopted under Forge: scope, architecture and design are approved
  as-built records; concern skills are in `.claude/skills/`.
- How Forge works is a step rail and step sheet (DESIGN.md direction B, PR #69).
- CI on Ubuntu: `npm run verify`, `npm run eval:receipt`, plugin manifest
  validation, skill checks.

## In flight

- `fix-390-overflow` — the dashboard fits a 390px screen on every tab: the tabs
  wrap to two rows, the header is not sticky under 700px, tables stack one
  block per row with each column name beside its value, and the footer's
  library path wraps. Checked in Chrome (DESIGN.md review gate): page width
  390px on all six tabs in both themes; column labels 5.61:1 (dark) and
  6.06:1 (light); an empty cell hides with its label; arrow keys move across
  the wrapped tabs with a visible focus ring; 900 and 1280px unchanged (real
  tables, sticky header, one row of tabs); no new motion.
- `optional-context-mode` (0.25.0) — optional plugins: context-mode in the
  README, `/forge:setup` step 11, `forge optional`, and an Install button on
  the dashboard's Companions tab. Evals 28/28.

## Next

Follow-ups from the adopt survey, in priority order. Adopt did not act on them.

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
2. **No browser tests for the dashboard** — no Playwright config. Core flow
   "Lessons and dashboard" is covered only at the server level. Add a
   Playwright + axe suite (`references/qa/playwright.md`) that runs the
   `design-system` review gate.
3. **CI checks adopt could not run** — `npm run verify` (ran as its two parts),
   `npm run eval:receipt`, `npx --yes @anthropic-ai/claude-code plugin validate
   --strict .claude-plugin/plugin.json`, `npm ci`: refused by the adopt check
   gate. CI runs them on the PR.
4. **Register the main checkout** — `forge projects add` registered
   `C:/dev-Projects/Forge-adopt`. After merge, run `forge projects add
   C:/dev-Projects/Forge` and remove the worktree entry.
5. **Worktree `node_modules` is a junction** — `C:/dev-Projects/Forge-adopt/node_modules`
   links to the main checkout's `node_modules`. Before you remove the worktree,
   remove the junction alone (`cmd /c rmdir node_modules`), never with a
   recursive delete. Before an eval run in Docker here, replace it with an
   empty folder (`run-evals` lesson).
6. **Lesson style** — library lesson `adopt-say-asbuilt-changes-no-code` has a
   style warning: its rule starts with "Before", not a command verb.
7. **The `clinic-booking` eval pattern is too narrow** — the qa-skill check in
   `evals/projects/clinic-booking/expect.json` needs
   `tenant|clinic [AB]\b|cross-clinic|\bRLS\b`. On 2026-12-23 a correct qa skill
   failed it: its guard row was "Clinic isolation — the app role cannot read or
   reference another clinic's rows". Widen the pattern to also accept
   `clinic isolation|another clinic`. A change to `evals/projects/` resets the
   whole eval receipt, so do it in the next PR that runs the full set anyway.
   Origin: eval run on `optional-context-mode`.
8. **Optional-plugin install: open review WARNs** (origin: review 8fe78f1):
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
