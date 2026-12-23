# Forge explainer tab and library settings — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "How Forge works" dashboard tab that explains each step, what runs, its dependencies and the lesson library, plus a Settings Library card to sync now and switch libraries.

**Architecture:** Structure comes from `references/blueprint.json`, `skills/*/SKILL.md` frontmatter and `references/companions.json`; curated prose from a new `references/explainer.json`, tied to them by a unit test. A new `src/explainer.ts` assembles the `/api/explainer` answer; `src/library.ts` holds the library URL, validation and sync-now logic. The server keeps its store-derived objects in one holder rebuilt after a switch.

**Tech Stack:** TypeScript (Node, ESM), vitest, simple-git, plain-JS dashboard (`dashboard/app.js`, `h()` helper), CSS, inline SVG.

**Spec:** `docs/superpowers/specs/2026-12-22-forge-explainer-design.md`

## Global Constraints

- No new dependency. Dashboard stays plain JS with no build step.
- All explainer text follows `references/writing/ste.md` (short sentences, plain words).
- Switch never passes `create`, `importFrom` or `projectDir` to `initStore`; always `force: true`.
- `writeConfig` replaces only the `store` key; every other key in `config.json` survives.
- The dashboard reads the machine config only; `library.source` is `machine` or `default`.
- External links open with `target="_blank" rel="noopener"`.
- Bump `package.json` and `.claude-plugin/plugin.json` versions together (0.22.6 → 0.23.0).
- Run `npm run verify` green and `/run-evals` (references/ changes) before the PR.

## Review Focus

1. **Switch to the library already in use** (same repo, same path) — expect success with no `.bak` churn and projects still listed. Test in Task 1 (`writeConfig` same-store no-op keeps roots) and Task 5.
2. **Switch path that is an existing non-empty folder that is not a clone** — expect 400-style error with `initStore`'s message, old config untouched. Test in Task 5.
3. **GitHub remote with trailing `.git` or `/`, or uppercase host** — expect a clean `https://github.com/o/n` link. Test in Task 3.
4. **Sync now while a startup pull is still running** — expect it to wait for that pull, not run two git commands at once. Test in Task 4.
5. **`explainer.json` missing or invalid at runtime** — expect `/api/explainer` 500 naming the file, and the tab still draws the steps. Test in Task 6 (server) and handled in Task 7 (UI).

---

### Task 1: Keep other config keys when the store is written

**Files:**
- Modify: `src/setup.ts:108-124` (`writeConfig`)
- Test: `tests/setup.test.ts`

**Interfaces:**
- Produces: unchanged `initStore(o: InitOptions): Promise<StoreConfig>`; now preserves non-`store` keys of the target config file.

- [ ] **Step 1: Write failing tests** in `describe('forge store init --local')`:
  - `it('keeps dashboard.projectRoots when --force replaces the store')`: write `config.json` = `{ store: {backend:'local', path: A}, dashboard: { projectRoots: ['/x'] } }`; run `store init --local --path B --force`; expect parsed config `.dashboard` toEqual `{ projectRoots: ['/x'] }`, `.store.path` = B, and `config.json.bak` exists.
  - `it('treats the same store with other keys as unchanged')`: config with store A plus `dashboard`; run `store init --local --path A` (no `--force`); expect exit 0, no `.bak` file.
- [ ] **Step 2: Run** `npx vitest run tests/setup.test.ts` — expect both FAIL (dashboard lost; second throws "already points somewhere else").
- [ ] **Step 3: Implement.** In `writeConfig`, parse the existing file (if any) into `current`; compare `JSON.stringify(current.store)` to `JSON.stringify(store)` for the no-op check; write `{ ...current, store }`. Keep the `.bak` copy and error text as they are. `.forge.json` path follows the same rule.
- [ ] **Step 4: Run** `npx vitest run tests/setup.test.ts` — PASS.
- [ ] **Step 5: Commit** `fix: store init keeps the other config keys`.

### Task 2: `references/explainer.json` and its consistency test

**Files:**
- Create: `references/explainer.json`
- Create: `src/explainer.ts` (types + loader only in this task)
- Test: `tests/explainer.test.ts`

**Interfaces:**
- Produces in `src/explainer.ts`:
  ```ts
  export type RunKind = 'forge' | 'companion' | 'external' | 'generated'
  export interface Run { kind: RunKind; name: string; why?: string }
  export interface StepText { purpose: string; expects: string[]; runs: Run[]; references: string[]; concepts: string[] }
  export interface Curated {
    steps: Record<string, StepText>          // keys = blueprint stage ids
    after: Record<'review' | 'harvest', StepText>
    concerns: Record<string, Omit<StepText, 'expects'>>   // security, qa, design-system, gitflow
    library: { loop: { id: string; text: string }[] }
    skills: Record<string, { step: string }>
    concepts: Record<string, string>
  }
  export const EXTRA_STEPS = ['adopt', 'library', 'setup', 'project-stages'] as const
  export const EXPLAINER_FILE: string        // absolute path, via import.meta.url like blueprint.ts:258
  export function readCurated(file?: string): Promise<Curated>   // throws Error naming the file on missing/invalid JSON
  ```
- [ ] **Step 1: Write failing tests** in `tests/explainer.test.ts`, loading the real files:
  - `every blueprint stage has a step entry and no extra ones` — `Object.keys(curated.steps).sort()` toEqual `Object.keys(FORGE_BLUEPRINT.stages).sort()`.
  - `every skills/ directory has a skills entry and no extra ones` — compare to `readdirSync('skills')`.
  - `every skill step is in the closed set` — each `step` ∈ stage ids ∪ `['review','harvest']` ∪ `EXTRA_STEPS`.
  - `forge and companion runs name real things` — `forge` → `skills/<name>/SKILL.md` exists; `companion` → name in `companions.json`.
  - `reference paths exist` — every `references[]` path exists relative to repo root.
  - `concept ids are defined` — every `concepts[]` id is a key of `curated.concepts`.
  - `concerns cover the generated skills` — keys toEqual `['design-system','gitflow','qa','security']` (match `references/templates/*-skill.md`).
  - `readCurated names the file when JSON is invalid` — temp file `{`, expect rejects toThrow(/explainer\.json|<tmp name>/).
- [ ] **Step 2: Run** `npx vitest run tests/explainer.test.ts` — FAIL (module missing).
- [ ] **Step 3: Implement** `src/explainer.ts` types and `readCurated`.
- [ ] **Step 4: Write `references/explainer.json`.** Read each `skills/<name>/SKILL.md` and the references it names, then write entries. Mapping: `architect`→`architecture`, `scope`/`design`/`build` → own stage, `review`, `harvest` → own, `adopt`→`adopt`, `lessons`/`store`→`library`, `setup`→`setup`, `stage`→`project-stages`. Each `runs` lists only what that SKILL.md actually invokes (e.g. architect: `archify`, `references/stacks/*`, `references/discriminators.md`; design: `ui-ux-pro-max`, `taste-skill`, `frontend-design`, `design-motion-principles`, `references/design/skills.md`; build: `superpowers` writing-plans / TDD / subagent-driven-development, generated concern skills; review: concern skills as reviewers, `security-audit`, `references/review/panel.md`). `concerns.security`: `security-audit` (external), `references/security/skills.md`, `references/templates/security-skill.md`, concepts `trust-boundary`, `cwe`. `library.loop` five items as in the spec. Concepts include at least: `size-class`, `approval-gate`, `escalation`, `discriminators`, `trust-boundary`, `cwe`, `observed`, `confirmed`, `retired`, `near-duplicate`, `portable-lesson`, `project-stage`. STE wording, one or two sentences each.
- [ ] **Step 5: Run** `npx vitest run tests/explainer.test.ts` — PASS.
- [ ] **Step 6: Commit** `feat: curated explainer text with a consistency test`.

### Task 3: Library helpers — link and switch validation

**Files:**
- Create: `src/library.ts`
- Test: `tests/library.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export function libraryUrl(store: StoreConfig): string | null
  export type SwitchRequest = { backend: 'git'; repo: string; path: string } | { backend: 'local'; path: string }
  export function parseSwitch(body: unknown, home: string): SwitchRequest   // throws Error(message) on bad input; path resolved absolute, ~ expanded
  export function defaultLibraryPath(home: string, repo?: string): string   // git: ~/.claude/forge/lessons-<name>; local: ~/.claude/forge/lessons
  ```
- [ ] **Step 1: Write failing tests:**
  - `libraryUrl`: `git@github.com:o/n.git` → `https://github.com/o/n`; `https://github.com/o/n.git` → same; `https://GitHub.com/o/n/` → same; `https://gitlab.com/g/p.git` → `https://gitlab.com/g/p.git`; `ssh://git@host/x.git` → null; local backend → null; git without remote → null.
  - `parseSwitch`: accepts `{backend:'git', repo:'o/n', path:'~/lib'}` → path `join(home,'lib')`; accepts `git@github.com:o/n.git` and `https://…`; rejects repo `-u evil`, `ext::sh -c x`, `file::/x`, `''`; rejects relative path `lib`; rejects unknown backend; rejects non-object body.
  - `defaultLibraryPath(home, 'o/my-lib')` → `join(home,'.claude','forge','lessons-my-lib')`; with `git@github.com:o/my-lib.git` same; no repo → `join(home,'.claude','forge','lessons')`.
- [ ] **Step 2: Run** `npx vitest run tests/library.test.ts` — FAIL.
- [ ] **Step 3: Implement.** Repo accepted if it matches `^[\w.-]+\/[\w.-]+$`, `^https:\/\/`, `^ssh:\/\/` or `^[\w.-]+@[\w.-]+:`; anything starting with `-` or containing `::` rejected first.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat: library link and switch validation`.

### Task 4: Sync now (pull, then push when ahead)

**Files:**
- Modify: `src/library.ts`
- Modify: `src/dashboard/server.ts` (route `POST /api/library/sync`)
- Test: `tests/library.test.ts`, `tests/dashboard-server.test.ts`

**Interfaces:**
- Produces: `export async function pushIfAhead(path: string): Promise<boolean>` — true when it pushed; uses `simpleGit(path).status()` `ahead > 0` then `push()`.
- Route answers `Sync` (`{ state, at, error }`) from `createSync`, plus `pushed: boolean`.
- [ ] **Step 1: Write failing tests:**
  - library: bare remote + clone with one local unpushed commit → `pushIfAhead` returns true and remote has the commit; called again → false.
  - server: `POST /api/library/sync` with `fakeSync` → 200, `state: 'done'` or the fake's state; while `/api/apply` is in progress (existing test helper that holds apply) → 409; a pull already in flight (fake start returning a held promise) → route waits for it, start called once (Review Focus 4).
  - server, local backend → 200 `{ state: 'done', pushed: false }`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** route: `await syncing`; refuse if `applying`; run `startSync()`, await it, then when backend is git with a remote call `pushIfAhead(store.path)` (catch → put message in `error`, `state: 'failed'`). Add a `pushIfAhead` dep to `DashboardDeps` for tests (default the real one).
- [ ] **Step 4: Run** `npx vitest run tests/library.test.ts tests/dashboard-server.test.ts` — PASS.
- [ ] **Step 5: Commit** `feat: dashboard sync-now endpoint`.

### Task 5: Switch library endpoint and store holder

**Files:**
- Modify: `src/dashboard/server.ts:121-175` and routes
- Test: `tests/dashboard-server.test.ts`

**Interfaces:**
- Consumes: `parseSwitch`, `libraryUrl` (Task 3); `initStore` (Task 1).
- Produces:
  - `DashboardDeps.initStore?: typeof initStore` (tests inject).
  - Internal `useStore(store: StoreConfig)` that (re)sets `config.store`, `sync` (`deps.sync` only on first call; else `createSync(store)`), `pushes`; all existing reads of `sync`/`pushes`/`config.store` go through the holder.
  - `POST /api/library/switch` → 200 `{ library: { backend, path, remote, url, source } }`; 400 bad input / `initStore` error; 409 while Optimise running, Apply running, or a switch running.
  - `GET /api/overview` `store` gains `url`.
- [ ] **Step 1: Write failing tests:**
  - bad bodies (relative path, `-x` repo, `ext::`) → 400 with message.
  - injected `initStore` resolving `{backend:'local', path:P}` and writing that config → 200, then `GET /api/overview` shows `store.path` P; `proposals` cleared (a previous proposal id now 404 on apply).
  - injected `initStore` rejecting `Error('x exists and is not empty')` → 400 with that message; overview still shows old store (Review Focus 2).
  - switch while Optimise run in progress → 409; two concurrent switches → second 409.
  - real `initStore` (no injection), local backend, config with `dashboard.projectRoots` → after switch `GET /api/settings` still lists the roots (Review Focus 1).
  - `initStore` called with `force: true` and without `create`/`importFrom`/`projectDir` (spy).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** holder + route: parse → refuse if busy → `await syncing` → `initStore({ home, ...req, local: req.backend==='local', force: true, log: () => {} })` → `config = await loadConfig(home)` keeps dashboard roots → `useStore(config.store)` → `proposals.clear()` → `startSync()` → answer.
- [ ] **Step 4: Run** `npx vitest run tests/dashboard-server.test.ts` — PASS.
- [ ] **Step 5: Commit** `feat: switch the lesson library from the dashboard`.

### Task 6: `/api/explainer`

**Files:**
- Modify: `src/explainer.ts` (add assembler)
- Modify: `src/dashboard/server.ts` (route)
- Test: `tests/explainer.test.ts`, `tests/dashboard-server.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface ExplainerStage { id: string; command: string; outputs: string[]; approval: boolean;
    requires: { stage: string; when?: Condition }[]; skip: Skip[]; gates: { id: string; prompt: string; when?: Condition }[] }
  export interface Explainer {
    stages: ExplainerStage[]                 // in order(FORGE_BLUEPRINT)
    curated: Curated
    skills: { name: string; description: string; step: string }[]   // from skills/*/SKILL.md frontmatter via parseFrontmatter
    companions: { name: string; repo: string; kind: string; tag: string }[]
  }
  export function buildExplainer(root?: string): Promise<Explainer>   // root = Forge repo dir, default from import.meta.url
  ```
  - Route `GET /api/explainer` → `{ ...explainer, library: { backend, path, remote, url, source, sync } }`; `readCurated` error → 500 `{ error }` containing `explainer.json`.
- [ ] **Step 1: Write failing tests:** `buildExplainer()` stages ids toEqual `['scope','architecture','design','build']`; `build.requires` contains `{ stage:'design', when:{ hasUI:true } }`; `skills` length = `skills/` dir count and each has non-empty description; companions include `superpowers` with tag. Server: route returns 200 with `library.url` field; with `deps.explainerRoot` pointing at a temp dir lacking `explainer.json` → 500 and message contains `explainer.json` (Review Focus 5).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement**; add `DashboardDeps.explainerRoot?: string`.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat: explainer API`.

### Task 7: "How Forge works" tab

**Files:**
- Modify: `dashboard/index.html` (tab button + panel between Companions and Settings)
- Modify: `dashboard/app.js` (`TABS`, `showTab`, new `renderExplainer()` section)
- Modify: `dashboard/style.css`
- Test: `tests/dashboard-server.test.ts` (static: index.html has `tab-btn-explainer`, `tab-explainer`; app.js contains `renderExplainer`)

**Interfaces:**
- Consumes: `GET /api/explainer` (Task 6).
- [ ] **Step 1: Write failing static test**, run, FAIL.
- [ ] **Step 2: Add tab** `data-tab="explainer"`, label "How Forge works"; `TABS = ['floor','lessons','companions','explainer','settings','help']`; cache the explainer answer per page load like `loadLatest`.
- [ ] **Step 3: Render sections** in order, per spec "UI":
  1. Steps flow: `<ol class="flow">` of `<button aria-expanded aria-controls>` boxes from `stages`; gate badge when `approval`; class `skippable` (dashed) when `skip.length`; conditional requires drawn as dashed SVG arrow labelled from `when` ("only with UI"); second lane `implement → /forge:review → /forge:harvest → PR` from `curated.after`; `/forge:adopt` side entry pointing at build.
  2. Detail panel (one open; first open by default): Purpose, What you do, What runs (chips coloured by `kind`; companion chips show tag), References and frameworks (`<code>` paths), Produces, Depends on, Skipped when, Concepts (anchor links to glossary).
  3. Concern skill cards from `curated.concerns`.
  4. Library: SVG loop of `library.loop`; card with backend, path, link (`target=_blank rel=noopener`) when `url`, last sync, button "Change in Settings" → `showTab('settings')`.
  5. All skills table grouped by `step`, each row links to its panel/section; companions table with repo links and tag.
  6. Concepts `<dl id="concepts">` with `id="concept-<id>"` per term.
  On fetch error: show the error in a card and still draw the flow if `stages` came back (it won't on 500 — then show the error only, with a Retry button).
- [ ] **Step 4: Style** in `style.css`: flow grid, arrows, chips (one colour per kind, legible in the existing theme), loop diagram, responsive stack under 800px.
- [ ] **Step 5: Run** `npm run verify` — PASS. Launch `forge dashboard`, open the tab, check keyboard (Tab/Enter/arrows on tabs), each step panel, library link. Screenshot for the PR.
- [ ] **Step 6: Commit** `feat: How Forge works tab`.

### Task 8: Settings Library card

**Files:**
- Modify: `dashboard/app.js` (`renderSettings`)
- Modify: `dashboard/style.css`

**Interfaces:**
- Consumes: `GET /api/explainer` `library` (or `/api/overview` `store` + `sync`), `POST /api/library/sync` (Task 4), `POST /api/library/switch` (Task 5).
- [ ] **Step 1: Card above Project folders:** backend, path, link, source; static note "A project with its own .forge.json keeps its own library."; **Sync now** → shows "Syncing…", then result + time, or git's error in `.warn`.
- [ ] **Step 2: Change library… form:** radio Git repo / This machine only; repo input (`owner/name` or URL); folder input prefilled as `~/.claude/forge/lessons-<name>` (updates as repo is typed) or `~/.claude/forge/lessons`; "Continue" shows confirm text exactly: `Clone <repo> into <folder> and use it for all projects without a .forge.json. The old config is kept as config.json.bak.` (local: `Use <folder> as the library for all projects without a .forge.json. The old config is kept as config.json.bak.`) with Confirm / Cancel; Confirm → "Cloning…", buttons disabled; success → reload overview, lessons, projects, re-render current tab, message names the old library folder ("The old library stays at <path>."); error → message in `.warn`, form kept.
- [ ] **Step 3: Run** `npm run verify`; manual: switch to a temp local library and back, confirm Project folders unchanged, Floor still lists projects.
- [ ] **Step 4: Commit** `feat: Library card in Settings`.

### Task 9: Help, version, evals

**Files:**
- Modify: `dashboard/app.js` (Help: one line linking to the new tab; glossary "Phase" entry points there)
- Modify: `package.json`, `.claude-plugin/plugin.json` (0.23.0)
- [ ] **Step 1:** Help "How to" gains "How Forge works — open the How Forge works tab." and "Change library — Settings → Lesson library."
- [ ] **Step 2:** bump both versions to 0.23.0; `npx vitest run tests/version-sync.test.ts` PASS.
- [ ] **Step 3:** `npm run verify` PASS; run `/run-evals` and commit the receipt.
- [ ] **Step 4: Commit** `chore: 0.23.0 — explainer tab and library settings`.
