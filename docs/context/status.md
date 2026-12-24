# Status

**Updated:** 2026-12-24

## Current state

- Forge 0.25.5: four core flows ship (new project phases, adopt, review and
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
- CI on Ubuntu: `npm run verify`, `npm run eval:receipt`, plugin manifest
  validation, skill checks.

## In flight

- `optional-about-text` (0.25.5) — the `about` text in
  `references/optional-plugins.json` now says Install checks the tag with
  `git ls-remote` first, and that an old unpinned marketplace makes Install
  stop at the checkout check, with the remove hint. Text only.

## Next

None open.

## Drift

- None found against D1–D9.
- `DESIGN.md` listed four tabs; the code has six. Fixed in the as-built
  `DESIGN.md` (`dashboard/app.js:80`).
