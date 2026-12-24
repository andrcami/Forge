# Status

**Updated:** 2026-12-23

## Current state

- Forge 0.25.3: four core flows ship (new project phases, adopt, review and
  harvest, lessons and dashboard). See `docs/forge/scope.md`.
- The repo is adopted under Forge: scope, architecture and design are approved
  as-built records; concern skills are in `.claude/skills/`.
- How Forge works is a step rail and step sheet (DESIGN.md direction B, PR #69).
- CI on Ubuntu: `npm run verify`, `npm run eval:receipt`, plugin manifest
  validation, skill checks.

## In flight

- `fix-gh-cwd-lookup` (0.25.3) — on Windows a program started by bare name (`git`,
  `gh.exe`, `claude`) ran from the current folder before PATH whenever
  `NoDefaultCurrentDirectoryInExePath` was not set on the Forge process itself.
  libuv reads the flag from the parent process, so the earlier fix (the flag in
  the child env, hooks/lesson-checkpoint.mjs) did nothing; Claude Code sets the
  flag in its own shell, which hid this. Now `blockCwdExeLookup()`
  (`src/win-exe-lookup.ts`) runs at the CLI entry, and both spawning hooks set
  it on `process.env`, as do the evals runner and `pin-check`. `where.exe` ignores
  the flag and listed a `claude.exe` in the current folder first: `systemDeps` in
  `src/claude-bin.ts` now runs its lookups from the temp folder (the judge had
  its own guarded copy, now removed). Tests plant `gh.exe`, `git.exe` and
  `claude.exe` and fail without each fix; a new `windows` CI job runs them.
  Two `clinic-booking` eval patterns now also accept the rule in other words:
  the qa guard (`clinic isolation|another clinic`) and the motion lens
  (`restraint first|leads|lens` as well as `Emil`).

## Next

Open follow-ups, in priority order.

1. **Lesson style** — library lesson `adopt-say-asbuilt-changes-no-code` has a
   style warning: its rule starts with "Before", not a command verb.
2. **`clinic-booking` patterns can pass for the wrong reason** (review 3875851):
   `restraint first` also matches a rejected direction, and `another clinic`
   matches prose with no guard. Anchor the motion check to the lead lens and
   narrow the guard to `another clinic's (rows|data|records)` in the next PR
   that runs the full set.
3. **Optional-plugin install: open review WARNs** (origin: review 8fe78f1):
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
