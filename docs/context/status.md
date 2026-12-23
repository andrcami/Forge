# Status

**Updated:** 2026-12-23

## Current state

- Forge 0.24.5: four core flows ship (new project phases, adopt, review and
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
   Run: `npx vitest run tests/cli.test.ts tests/setup.test.ts`.
2. **Lesson style** — library lesson `adopt-say-asbuilt-changes-no-code` has a
   style warning: its rule starts with "Before", not a command verb.

## Drift

- None found against D1–D9.
- `DESIGN.md` listed four tabs; the code has six. Fixed in the as-built
  `DESIGN.md` (`dashboard/app.js:80`).
