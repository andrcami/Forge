# Status

**Updated:** 2026-12-24

## Current state

- Forge 0.26.0: four core flows ship (new project phases, adopt, review and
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

- `companion-upgrade` (0.26.0) — Upgrade/Install button on each companion on
  the Companions tab, and `forge companions upgrade <name>`. Target is the
  tested tag only. Plugins re-pin their marketplace to the tested tag; superpowers
  updates through its marketplace; a skill is installed from a checkout of its
  tested commit by `skills@1.9.0`. Real run by hand against a temp HOME, on
  Windows (2026-12-24):
  - `taste-skill`: installed at v2.5.1 (`claude plugin marketplace add
    leonxlnx/taste-skill#v2.5.1`, `claude plugin install`), `forge companions`
    showed BEHIND. `forge companions upgrade taste-skill` ran marketplace
    remove (also uninstalled the plugin), marketplace add `#v2.6.0`, plugin
    install, then printed `Now at v2.6.0. Start a new Claude Code session to
    load it.`, exit 0.
  - `archify`: printed the git clone (`--no-checkout --filter=blob:none`),
    `checkout --detach 50e924b...`, `rev-parse HEAD` (= tested commit), then
    `npx skills@1.9.0 add ./checkout/archify --skill archify -g -a claude-code
    -y` (Found 6 skills, installed to `~\.claude\skills\archify`), then `Now at
    v3.4.0. Start a new Claude Code session to load it.`, exit 0. The whole run
    took 19 s, so the 120 s npx timeout is not close. The `checkout\archify`
    folder was gone afterwards.
  - Still to do: review panel, full eval run, receipt.

## Next

None open.

## Drift

- None found against D1–D9.
- `DESIGN.md` listed four tabs; the code has six. Fixed in the as-built
  `DESIGN.md` (`dashboard/app.js:80`).
