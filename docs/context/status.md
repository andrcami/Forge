# Status

**Updated:** 2026-12-24

## Current state

- Forge 0.25.4: four core flows ship (new project phases, adopt, review and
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

- `fix-windows-tests` — the full vitest suite passes on Windows (1025 passed,
  twice). Causes: the 5s default timeout was too short for git-heavy tests under
  the parallel run (Windows only: 20s); `bin/forge` is a sh script that Windows
  cannot spawn (the pipe test runs node there); a path regex expected `/`; the
  fake `gh` shell script was never used on Windows, so the real GitHub CLI ran
  (gh is now passed in: `RunGh` in `src/setup.ts`, `runGh` on the CLI io; 0.25.2). The dashboard CLI tests now wait for the
  ready line, not only for `dashboard.json`: a race seen once in CI.
- `eval-pattern-pin` (0.25.3) — widens the `clinic-booking` qa pattern to
  accept `clinic isolation|another clinic`, and adds the context-mode
  marketplace at the pinned tag `v2.2.24` (commit `d1c6a98`). Install stops
  unless the tag still names that commit (`git ls-remote`, no branch of that
  name) and, after the marketplace step, Claude Code's checkout is at it; an
  old unpinned marketplace is left alone, and Install says to remove it.
  Evals 28/28.
- `spawn-no-cwd-exe` (0.25.4) — Windows: no program Forge starts by bare name
  comes from the current folder. `forge` sets `NoDefaultCurrentDirectoryInExePath`
  in `process.env` before any command (`src/child-env.ts`), the judge and
  `pin-check` pass it in their own env, and the dashboard launcher sets it at
  its entry. Checked by hand on Node 25: `execFile` never searched the current
  folder, but `shell: true` did (`cmd.exe` ran a planted `npm.exe` for
  `npm root -g` in `claude-bin.ts`); with the variable set it ran the real npm.
  `hooks/update-check.mjs` passes it to both auto-update shells, which run in
  the project folder. This also covers `ghRunner` in
  `src/setup.ts` (old follow-up: `gh.exe` found in the current folder). Evals
  28/28.

## Next

Open follow-ups, in priority order.

1. **Lesson style** — library lesson `adopt-say-asbuilt-changes-no-code` has a
   style warning: its rule starts with "Before", not a command verb.
2. **Optional-plugin install: open review WARNs** (origin: review 8fe78f1):
   - `tests/optional.test.ts` replaces the `claude` CLI with a fake runner; no
     test runs a real `claude plugin install`. Run `forge optional install
     context-mode` once by hand against a temp home folder.
   - The dashboard's Optional plugins card (`dashboard/app.js`) was not checked
     by hand in a browser: both themes at 1280, 900 and 390px, the keyboard
     path, and contrast (`design-system` review gate).
3. **`optional-plugins.json` `about` text is incomplete** (origin: review of
   `eval-pattern-pin`, SUGGEST) — it says an unpinned marketplace that was
   already added is skipped, but not that Install then stops at the checkout
   check (`src/optional.ts`, README says it). Add one sentence. `references/`
   is digested, so do it in a PR that runs the full eval set anyway.

## Drift

- None found against D1–D9.
- `DESIGN.md` listed four tabs; the code has six. Fixed in the as-built
  `DESIGN.md` (`dashboard/app.js:80`).
