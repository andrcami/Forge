---
origin: adopted
---

# Architecture — Forge

**Date:** 2026-12-23
**Scope:** `docs/forge/scope.md`
**Size class:** product

## Discriminating answers

As built: no candidate comparison.

## Chosen stack

- **Language and runtime:** TypeScript, ES modules, run with `tsx`; Node 22 in
  CI. [repo] `package.json`, `tsconfig.json`, `.github/workflows/ci.yml`
- **CLI:** `forge`, a shell entry that calls `src/cli.ts`. [repo] `bin/forge`,
  `src/cli.ts`
- **Plugin:** a Claude Code plugin with skills and hooks. [repo]
  `.claude-plugin/plugin.json`, `skills/*/SKILL.md`, `hooks/hooks.json`
- **Libraries:** `gray-matter` (frontmatter), `simple-git` (git lesson store).
  [repo] `package.json`, `src/frontmatter.ts`, `src/store/git.ts`
- **Dashboard:** Node `http` server on 127.0.0.1 with plain HTML, CSS and JS;
  no framework, no build step. [repo] `src/dashboard/server.ts`, `dashboard/`
- **Storage:** files only. Lessons are markdown with frontmatter in a local
  folder or a git repo; project state is `docs/forge/state.json`. No database.
  [repo] `src/store/local.ts`, `src/store/git.ts`, `src/state.ts`
- **Tests:** vitest (node environment). [repo] `vitest.config.ts`, `tests/`
- **Evals:** local sample projects run in Claude Code; a receipt is committed and
  checked in CI. [repo] `evals/src/run.ts`, `evals/receipt.json`,
  `.github/workflows/ci.yml`

## Rejected candidates

None: this is an as-built record.

## Module boundaries

- **Skills** — the phase and ongoing procedures, as prose the model follows.
  [repo] `skills/`
- **References** — data and prose the skills and CLI read: blueprint,
  templates, scorers, stacks, explainer text, companions. [repo] `references/`
- **CLI core** — flow, gate, approve, score, adopt, projects, setup, review
  markers. [repo] `src/cli.ts`, `src/blueprint.ts`, `src/state.ts`,
  `src/adopt.ts`, `src/review.ts`, `src/scorers.ts`, `src/judge.ts`,
  `src/setup.ts`, `src/projects.ts`
- **Lesson store** — read, write, retire, merge lessons; local or git backend
  behind one interface. [repo] `src/store/`, `src/lesson.ts`, `src/library.ts`
- **Dashboard server** — local HTTP API and file serving. [repo]
  `src/dashboard/`
- **Dashboard UI** — the page: floor, lessons, companions, explainer,
  settings, help tabs. [repo] `dashboard/`
- **Hooks** — session start, update and companion checks, lesson checkpoint.
  [repo] `hooks/`
- **Evals** — sample projects and the runner; not loaded by shipped code.
  [repo] `evals/`, `plugin-evals/`, `tests/layering.test.ts`

Contracts: skills call the CLI by command; the CLI reads `references/`; the
dashboard UI calls the server's `/api/*` routes with a session token; the
server reads projects and the store through the CLI core and store modules.
[repo] `src/dashboard/server.ts`, `dashboard/app.js`

## Diagram

```mermaid
flowchart LR
  Skills -->|run forge commands| CLI[CLI core]
  Hooks -->|run| CLI
  CLI -->|read| Refs[References]
  CLI -->|read / write lessons| Store[Lesson store]
  CLI -->|start| Server[Dashboard server]
  UI[Dashboard UI] -->|/api/* + token| Server
  Server -->|projects, state| CLI
  Server -->|lessons| Store
  Server -->|explainer text| Refs
  Evals -->|run skills in sample projects| Skills
```

## Data model sketch

- **Lesson** — id, scope (portable or project), status (observed, confirmed,
  retired), tags (`skill:*`, `stack:*`), evidence (project, ref, date),
  retired reason, body. [repo] `src/lesson.ts`, `src/store/types.ts`
- **Project state** — phase, origin, size class, `hasUI`, approvals per stage,
  escalation. [repo] `src/state.ts`
- **Blueprint** — stages, their order, requirements, gates and outputs.
  [repo] `references/blueprint.json`, `src/blueprint.ts`
- **Registered projects** — the folders the dashboard lists. [repo]
  `src/projects.ts`

## Binding decisions

- **D1** — The phase order and gates are data in `references/blueprint.json`;
  code reads them through `src/blueprint.ts` and does not hard-code them.
  [repo] `src/blueprint.ts`, `tests/blueprint.test.ts`
- **D2** — Approvals in `state.json` are written only by `forge approve`.
  [repo] `src/blueprint.ts:409`
- **D3** — The dashboard server binds to 127.0.0.1, checks the `Host` header,
  and every `/api` request carries the session token in `x-forge-token`.
  [repo] `src/dashboard/server.ts:545`, `:550`, `:580`
- **D4** — Retiring a lesson keeps its file, with status `retired` and a
  reason; it is not deleted. [repo] `src/store/local.ts:70`
- **D5** — Shipped code does not load `evals/` at run time. [repo]
  `tests/layering.test.ts`
- **D6** — The version in `package.json` and `package-lock.json` matches
  `.claude-plugin/plugin.json`. [repo] `tests/version-sync.test.ts`
- **D7** — The explainer's text lives in `references/explainer.json`; its
  structure comes from the blueprint, skills and companions, and a test fails
  when they drift. [repo] `references/explainer.json`, `tests/explainer.test.ts`
- **D8** — Dashboard colours are CSS variables in `:root`; no colour literal
  outside it. [repo] `dashboard/style.css:2`
- **D9** — A PR is not opened or pushed without the user's yes. [repo]
  `skills/adopt/SKILL.md:174`

## The one invariant

Never lose lessons in the library. Never push to production servers without
asking the user. [you]

## Known risks

- Three tests fail on Windows: `tests/cli.test.ts` (spawn of `bin/forge`),
  `tests/setup.test.ts` (×2: `gh` repo create, path separator). CI runs on
  Ubuntu only, so Windows breakage is not caught there. [repo]
- The dashboard has no browser tests; UI changes are checked by hand. [repo]
  no Playwright config found
- `npm run verify`, `npm run eval:receipt` and the plugin manifest validation
  were not run by adopt (refused by the check gate); CI runs them. [repo]
  `.github/workflows/ci.yml`
- No other risks named. [you]
