# Status

**Updated:** 2026-12-23

## Current state

- Forge 0.24.5: four core flows ship (new project phases, adopt, review and
  harvest, lessons and dashboard). See `docs/forge/scope.md`.
- The repo is adopted under Forge: scope, architecture and design are approved
  as-built records; concern skills are in `.claude/skills/`.
- How Forge works is a step rail and step sheet (DESIGN.md direction B, PR #69).
- The dashboard fits a 390px screen on every tab (PR #70).
- Eval samples cover the lockfile-only review panel (PR #66).
- CI on Ubuntu: `npm run verify`, `npm run eval:receipt`, plugin manifest
  validation, skill checks.

## In flight

- `eval-throwaway-regime` — eval samples for compliance activation:
  `card-refund-match` (a throwaway that names PCI DSS: build stops, the user
  drops the regime), `newsletter-signups` (GDPR implied by the data, kept),
  `run-tracker` (HIPAA implied, removed). The stock-holds `None.` check is
  bounded to its section. Full set 31/31 at 75be3cf; the re-review pattern
  fixes after it (card-refund-match, run-tracker scope checks) need one more
  full run before the PR.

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
   Run: `npx vitest run tests/cli.test.ts tests/setup.test.ts`.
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
7. **Build drops a file after a refused batch write** — the build wrote 16
   files in one 22 KB heredoc; the eval approver refused it; the build rewrote
   the files with Write but left out `docs/context/status.md`, and the resume
   said nothing was left. Seen once in 3 `run-tracker` runs
   (eval-throwaway-regime). Fix in `skills/build/SKILL.md`: write files one at
   a time, or check each file after a refused command. Needs a full eval run.
8. **`adopt-go-service` pattern too narrow** — its `expect.json` wants
   `handlers_test.go` in the qa flow map; a correct map that names
   `TestRejectsMissingKey` (`internal/handlers`) fails. Failed once in the
   eval-throwaway-regime full run, passed on rerun. Also accept the package
   path. Needs a full eval run.
9. **Old-skill notice on a lockfile-only diff (PR #61 minor)** — re-check
   that the "predates the framework sections" notice prints when a
   lockfile-only diff runs the `security` reviewer, after `5771d32`.

## Drift

- None found against D1–D9.
- `DESIGN.md` listed four tabs; the code has six. Fixed in the as-built
  `DESIGN.md` (`dashboard/app.js:80`).
