# Status

**Updated:** 2026-12-23

## Current state

- Forge 0.25.2: four core flows ship (new project phases, adopt, review and
  harvest, lessons and dashboard). See `docs/forge/scope.md`.
- The repo is adopted under Forge: scope, architecture and design are approved
  as-built records; concern skills are in `.claude/skills/`.
- How Forge works is a step rail and step sheet (DESIGN.md direction B, PR #69).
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

## Next

Open follow-ups, in priority order.

1. **Lesson style** — library lesson `adopt-say-asbuilt-changes-no-code` has a
   style warning: its rule starts with "Before", not a command verb.
2. **The `clinic-booking` eval pattern is too narrow** — the qa-skill check in
   `evals/projects/clinic-booking/expect.json` needs
   `tenant|clinic [AB]\b|cross-clinic|\bRLS\b`. On 2026-12-23 a correct qa skill
   failed it: its guard row was "Clinic isolation — the app role cannot read or
   reference another clinic's rows". Widen the pattern to also accept
   `clinic isolation|another clinic`. A change to `evals/projects/` resets the
   whole eval receipt, so do it in the next PR that runs the full set anyway.
   Origin: eval run on `optional-context-mode`.
3. **Optional-plugin install: open review WARNs** (origin: review 8fe78f1):
   - `tests/optional.test.ts` replaces the `claude` CLI with a fake runner; no
     test runs a real `claude plugin install`. Run `forge optional install
     context-mode` once by hand against a temp home folder.
   - The dashboard's Optional plugins card (`dashboard/app.js`) was not checked
     by hand in a browser: both themes at 1280, 900 and 390px, the keyboard
     path, and contrast (`design-system` review gate).
4. **`gh.exe` is found in the current folder first on Windows** (origin: review
   6447388, SUGGEST, predates it) — `ghRunner` in `src/setup.ts` starts `gh.exe` by
   bare name without `NoDefaultCurrentDirectoryInExePath=1` (library lesson
   `windows-spawn-no-cwd-exe-lookup`). Pass it in the env of `run()`. CWE-427,
   CVSS 4.8 (estimated).

## Drift

- None found against D1–D9.
- `DESIGN.md` listed four tabs; the code has six. Fixed in the as-built
  `DESIGN.md` (`dashboard/app.js:80`).
