# Status

**Updated:** 2026-12-24

## Current state

- Forge 0.25.7: four core flows ship (new project phases, adopt, review and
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
- Eval samples cover the lockfile-only review panel (PR #66).
- CI on Ubuntu: `npm run verify`, `npm run eval:receipt`, plugin manifest
  validation, skill checks.

## In flight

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
- `eval-throwaway-regime` — eval samples for compliance activation:
  `card-refund-match` (a throwaway that names PCI DSS: build stops, the user
  drops the regime), `newsletter-signups` (GDPR implied by the data, kept),
  `run-tracker` (HIPAA implied, removed). The stock-holds `None.` check is
  bounded to its section. Four checks in `harvest-lessons`,
  `adopt-go-service` and `clinic-booking` now accept every correct wording and
  match only in the place that proves the rule. PR #79 (0.25.7).

## Next

Open follow-ups, in priority order.

1. **Build drops a file after a refused batch write** — the build wrote 16
   files in one 22 KB heredoc; the eval approver refused it; the build rewrote
   the files with Write but left out `docs/context/status.md`, and the resume
   said nothing was left. Seen once in 3 `run-tracker` runs
   (eval-throwaway-regime). Fix in `skills/build/SKILL.md`: write files one at
   a time, or check each file after a refused command. Needs a full eval run.
2. **Old-skill notice on a lockfile-only diff (PR #61 minor)** — re-check
   that the "predates the framework sections" notice prints when a
   lockfile-only diff runs the `security` reviewer, after `5771d32`.

## Drift

- None found against D1–D9.
- `DESIGN.md` listed four tabs; the code has six. Fixed in the as-built
  `DESIGN.md` (`dashboard/app.js:80`).
