# Status

**Updated:** 2026-12-23

## Current state

- Forge 0.25.1: four core flows ship (new project phases, adopt, review and
  harvest, lessons and dashboard). See `docs/forge/scope.md`.
- The repo is adopted under Forge: scope, architecture and design are approved
  as-built records; concern skills are in `.claude/skills/`.
- How Forge works is a step rail and step sheet (DESIGN.md direction B, PR #69).
- The dashboard fits a 390px screen on every tab (PR #70). Optional plugins
  (context-mode) are in the README, `/forge:setup`, `forge optional` and the
  Companions tab (PR #71).
- CI on Ubuntu: `npm run verify`, `npm run eval:receipt`, plugin manifest
  validation, skill checks.

## In flight

- `eval-pattern-pin` (0.25.1) — widens the `clinic-booking` qa pattern to
  accept `clinic isolation|another clinic`, and adds the context-mode
  marketplace at the pinned tag `v2.2.24` (commit `d1c6a98`). Needs a full
  eval run.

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
7. **Optional-plugin install: open review WARNs** (origin: review 8fe78f1):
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
