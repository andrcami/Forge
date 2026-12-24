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
- Library lesson `adopt-say-asbuilt-changes-no-code` now starts with a
  command verb (rewritten in place with `forge lessons merge`).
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

- `optional-install-checks` — closes the two optional-plugin install WARNs
  (review 8fe78f1). A real `forge optional install context-mode` ran against
  a temp HOME: a fresh install, a second install (add skipped, checkout check
  passed), an old unpinned marketplace (Install stopped with the remove hint),
  and an install after the remove. New `e2e/ux/optional.spec.ts`: the Install
  button by keyboard, and the card after an install (done and failed) in both
  themes at 1280, 900 and 390px with axe; the install answer is faked.

## Next

Open follow-ups, in priority order.

1. **`optional-plugins.json` `about` text is incomplete** (origin: review of
   `eval-pattern-pin`, SUGGEST) — it says an unpinned marketplace that was
   already added is skipped, but not that Install then stops at the checkout
   check (`src/optional.ts`, README says it). Add one sentence. `references/`
   is digested, so do it in a PR that runs the full eval set anyway.

## Drift

- None found against D1–D9.
- `DESIGN.md` listed four tabs; the code has six. Fixed in the as-built
  `DESIGN.md` (`dashboard/app.js:80`).
