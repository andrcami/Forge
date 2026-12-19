# Forge Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `forge dashboard` starts a local web page showing lesson stats, companion status, every Forge project (phase, diagrams, graph, project lessons), and an Optimise → Apply flow that merges near-duplicate library lessons with Claude's help.

**Architecture:** A `node:http` server on 127.0.0.1 (`src/dashboard/server.ts`) serves static files from `dashboard/` and a token-guarded JSON API. Data comes from small pure modules (`src/projects.ts`, `src/project-lessons.ts`, `src/dashboard/data.ts`, `src/dashboard/optimise.ts`) that reuse the store, similarity, lesson validation and companion code. Optimise shells out to the Claude Code CLI with no tools; Apply goes through the store's `merge`.

**Tech Stack:** TypeScript run by `tsx`, Node built-ins only (`node:http`, `node:child_process`, `node:fs`), vitest. Plain HTML/CSS/JS page, no build step.

**Spec:** `docs/superpowers/specs/2026-12-17-forge-dashboard-design.md`

## Global Constraints

- No new runtime dependencies. No frontend framework, no build step.
- Server binds `127.0.0.1` only. Default port 0 (OS picks), `--port <n>` overrides.
- Every `/api/*` request needs header `x-forge-token: <token>`; `/files/<token>/<project-id>/<path>` carries it in the path. `Host` must be `127.0.0.1:<port>` or `localhost:<port>`, else 403.
- `/files` serves only paths that resolve inside a project's `docs/forge/` or `graphify-out/`, and only extensions `.html .md .json .svg .png .css .js`.
- Embedded project HTML goes in `<iframe sandbox="allow-scripts">` (never `allow-same-origin`).
- The dashboard always uses the machine config (`loadConfig(home)`), never `.forge.json`.
- No lesson changes without Apply on that exact proposal. Claude supplies only `verdict, reason, keep, tags, body`; the server builds the rest.
- Project lessons are read-only and not part of Optimise.
- No test calls the real `claude` or the network.
- Must work on Windows, including project paths with spaces (`C:\dev-Projects\Paths EMR`).
- Task 2 edits `skills/scope/SKILL.md`, so the branch needs a fresh eval receipt (`/run-evals`) before its PR.

## Review Focus

1. **Path with spaces or non-ASCII in a project folder** (`Paths EMR`) — project ids and `/files` URLs must still work. Test in Task 2 and Task 6.
2. **Traversal in `/files`** — `..`, `%2e%2e`, backslashes, absolute paths, a symlink out of `docs/forge` — must 404, never serve. Test in Task 6.
3. **Claude returns junk** (non-JSON, wrong shape, `keep` not in the group, tags outside known namespaces, timeout, non-zero exit) — that group becomes an `invalid` proposal with the error; the run continues. Test in Task 5.
4. **Offline / pull fails** — page still opens from the local clone; the pull error shows as a banner, not a crash. Test in Task 4.
5. **A project whose `state.json` is malformed or deleted** — listed with `status: 'missing' | 'unreadable'`, others still listed. Test in Task 2.

---

### Task 1: `dashboard.projectRoots` in machine config

**Files:**
- Modify: `src/config.ts` (`ForgeConfig`, `loadConfig`)
- Test: `tests/config.test.ts`

**Interfaces:**
- Produces: `ForgeConfig.dashboard?: { projectRoots: string[] }` — roots expanded like `store.path` (`~` → home, relative → under home). Absent key → `undefined`. `resolveConfig` passes it through unchanged.

- [ ] **Step 1: Write failing tests** in `tests/config.test.ts`:
  - `it('reads dashboard.projectRoots and expands ~')` — config `{store:{backend:'local',path:'~/l'}, dashboard:{projectRoots:['~/code','C:/dev-Projects']}}` → `projectRoots` equals `[join(home,'code'), 'C:/dev-Projects']`.
  - `it('leaves dashboard undefined when absent')`.
  - `it('rejects projectRoots that is not an array of strings')` — throws mentioning `dashboard.projectRoots`.
- [ ] **Step 2: Run** `npx vitest run tests/config.test.ts` — Expected: the three new tests FAIL.
- [ ] **Step 3: Implement** in `loadConfig` (and keep `resolveConfig` carrying `dashboard`).
- [ ] **Step 4: Run** `npx vitest run tests/config.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Config: dashboard.projectRoots"`

### Task 2: Project registry and discovery

**Files:**
- Create: `src/projects.ts`
- Modify: `src/cli.ts` (usage header + `projects` group), `skills/scope/SKILL.md` (after writing `state.json` on approval: run `forge projects add`)
- Test: `tests/projects.test.ts`, `tests/cli.test.ts`

**Interfaces:**
- Consumes: `readState(dir)` from `src/state.ts`, `ForgeConfig.dashboard` (Task 1).
- Produces:
  ```ts
  export const REGISTRY = ['.claude', 'forge', 'projects.json'] // joined under home; content: { projects: string[] }
  export async function registerProject(home: string, dir: string): Promise<boolean>   // true if added; stores resolve(dir); idempotent
  export async function unregisterProject(home: string, dir: string): Promise<boolean>
  export interface ProjectInfo {
    id: string            // stable opaque id: first 12 hex of sha256(resolved path, lower-cased on win32)
    name: string          // basename(path)
    path: string
    status: 'ok' | 'missing' | 'unreadable'
    error?: string
    state: ForgeState | null
    diagrams: { name: string; file: string }[]   // file relative to project, e.g. 'docs/forge/architecture.html'; only .html with a sibling <name>.archify.json
    graph: { html: string | null; report: string | null } // 'graphify-out/graph.html', 'graphify-out/GRAPH_REPORT.md' when present
    source: ('registry' | 'scan')[]
  }
  export async function listProjects(home: string, roots: string[]): Promise<ProjectInfo[]>  // sorted by name; dedupe by resolved path (case-insensitive on win32)
  ```
- CLI: `forge projects add [dir]` (default cwd's git root via existing `projectRoot`), `forge projects remove <dir>`, `forge projects list [--json]`.

- [ ] **Step 1: Write failing tests** in `tests/projects.test.ts` using temp dirs:
  - `registers once` — two `registerProject` calls → registry has one entry, second returns `false`.
  - `scans root children with docs/forge/state.json` — root with `a/docs/forge/state.json`, `b/` (no state) → only `a`, `source: ['scan']`.
  - `merges registry and scan` — same project in both → one entry, `source: ['registry','scan']`.
  - `handles a folder name with spaces` — `Paths EMR` → `name: 'Paths EMR'`, id is 12 hex chars.
  - `marks missing and unreadable` — registered path deleted → `status:'missing'`; `state.json` = `{bad` → `status:'unreadable'`, `error` set; other projects still returned.
  - `lists diagrams only with an archify source` — `architecture.html` + `architecture.archify.json` + `index.html` → diagrams `[{name:'architecture', file:'docs/forge/architecture.html'}]`.
  - `finds graph files` — `graphify-out/graph.html` present, no report → `graph: {html:'graphify-out/graph.html', report:null}`.
  - In `tests/cli.test.ts`: `forge projects add` then `list --json` shows the project.
- [ ] **Step 2: Run** `npx vitest run tests/projects.test.ts tests/cli.test.ts` — Expected: new tests FAIL.
- [ ] **Step 3: Implement** `src/projects.ts` and the CLI group; add the one-line `forge projects add` instruction to the scope skill's approval step.
- [ ] **Step 4: Run** same command — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Projects: registry and discovery"`

### Task 3: Project lessons reader

**Files:**
- Create: `src/project-lessons.ts`
- Test: `tests/project-lessons.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface ProjectLesson {
    skill: string; text: string            // text = the full bullet, continuation lines joined with '\n', leading '- ' removed
    title: string | null                   // leading **…** without the trailing period
    tags: string[]                         // from 'Tags: a, b.'
    status: string | null                  // from 'Status: x.' or the '(x — …)' marker
    slug: string | null                    // from '(x — slug)' or '(x — portable: slug)'
    portable: boolean                      // '(… — portable: slug)'
  }
  export function parseLessonsSection(skill: string, markdown: string): ProjectLesson[]
  export async function readProjectLessons(projectDir: string): Promise<ProjectLesson[]> // .claude/skills/*/SKILL.md, sorted by skill
  ```

- [ ] **Step 1: Write failing tests** with the four formats from the spec (copy the Eventfull examples verbatim):
  - `**Run vitest through the wrapper.** … Tags: skill:backend, tests. Status: active.` → `title:'Run vitest through the wrapper'`, `tags:['skill:backend','tests']`, `status:'active'`.
  - `… (observed — portable: tailscale-ssh-check-hangs-batch-ssh)` → `status:'observed'`, `slug:'tailscale-ssh-check-hangs-batch-ssh'`, `portable:true`.
  - `… (observed — disable-blocked-actions-with-reason)` → `portable:false`, slug set.
  - Plain bullet → all optional fields null/empty, `text` intact.
  - Section ends at the next line starting with `#` (any heading level).
  - Indented continuation line belongs to the previous bullet.
  - No `## Lessons` heading → `[]`. Missing `.claude/skills` → `[]` (no throw).
- [ ] **Step 2: Run** `npx vitest run tests/project-lessons.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** Never throw on content; unreadable files are skipped.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Project lessons reader"`

### Task 4: Dashboard data (library read, stats, background pull)

**Files:**
- Create: `src/dashboard/data.ts`
- Test: `tests/dashboard-data.test.ts`

**Interfaces:**
- Consumes: `loadConfig`, `LocalStore`, `createStore`, `similarPairs`, `nearDuplicateTags`, `SIMILAR_MIN` (export it from `src/cli.ts` already — move to `src/similarity.ts` if importing `cli.ts` pulls in too much), `companionStatus`.
- Produces:
  ```ts
  export function libraryDir(store: StoreConfig): string       // git: join(path, subdir ?? 'lessons'); local: path
  export async function readLibrary(store: StoreConfig): Promise<Lesson[]> // new LocalStore(libraryDir(store)).list(); no pull
  export interface LessonStats {
    total: number; byStatus: Record<LessonStatus, number>
    byTag: [string, number][]; byStack: [string, number][]   // desc by count, then name; stacks = 'stack:*' tags
    nearDuplicatePairs: number; nearDuplicateTags: [string, string][]
    newest: { id: string; date: string }[]                    // 5 newest by max evidence date, active lessons only
  }
  export function lessonStats(lessons: Lesson[], min?: number): LessonStats
  export interface Sync { state: 'idle' | 'pulling' | 'done' | 'failed'; at: string | null; error: string | null }
  export function createSync(store: StoreConfig, pull?: () => Promise<void>): { status(): Sync; start(): Promise<void> }
    // local backend: start() resolves immediately with state 'done'. git: runs `git pull` in the clone; never throws, records error.
  ```

- [ ] **Step 1: Write failing tests:**
  - `libraryDir` for both backends.
  - `lessonStats` on 4 fixture lessons (one retired, two near-identical bodies, tags `stack:next`, `auth`) → exact counts; `nearDuplicatePairs` counts only active lessons.
  - `createSync` with an injected `pull` that rejects `new Error('offline')` → after `start()`, `status()` is `{state:'failed', error:'offline'}`; `start()` itself resolves.
- [ ] **Step 2: Run** `npx vitest run tests/dashboard-data.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Dashboard data: library stats and background pull"`

### Task 5: Optimise and Apply

**Files:**
- Create: `src/dashboard/optimise.ts`
- Test: `tests/dashboard-optimise.test.ts`

**Interfaces:**
- Consumes: `similarPairs`, `validateLesson`, `styleWarnings`, `LessonStore.merge`, `resolveClaudeBin`/`systemDeps` from `evals/src/claude-bin.ts`.
- Produces:
  ```ts
  export type RunClaude = (prompt: string) => Promise<string>  // returns stdout; rejects on exit≠0 or timeout
  export function claudeRunner(timeoutMs?: number): RunClaude | null   // null when the claude binary cannot be resolved
  export function groupPairs(pairs: SimilarPair[], cap: number): Lesson[][] // union-find over pairs; groups ordered by best score desc; at most `cap`
  export function buildPrompt(group: Lesson[]): string
  export interface Proposal {
    id: string                          // random
    sources: Lesson[]                   // snapshot at suggestion time
    verdict: 'merge' | 'special-case' | 'distinct' | 'invalid'
    reason: string
    merged: Lesson | null               // only for verdict 'merge' and valid
    warnings: string[]                  // styleWarnings(merged.body)
    droppedTags: string[]               // union of source tags minus merged.tags
    error?: string                      // for 'invalid'
  }
  export function toProposal(group: Lesson[], stdout: string): Proposal
  export async function suggest(lessons: Lesson[], run: RunClaude, opts?: { min?: number; cap?: number; onProgress?: (done: number, total: number) => void }): Promise<Proposal[]>
  export async function apply(p: Proposal, store: LessonStore): Promise<MergeResult>
  ```
- Claude output contract (put in the prompt, verbatim): reply with one JSON object only: `{"verdict":"merge"|"special-case"|"distinct","reason":"…","keep":"<one source id>","tags":["…"],"body":"…"}`; `keep/tags/body` only for `merge`. Prompt also carries the dedupe rules from `skills/lessons/SKILL.md` (§ `dedupe`, steps 2–3) — read that file at runtime, do not copy text into code.
- `claudeRunner` runs `claude -p --output-format json` with tools disabled (check `claude --help` for the flag; use `--allowedTools ""` / `--tools ""` as the installed CLI supports), prompt on stdin, default timeout 120 s; unwraps the CLI's JSON envelope (`result` field) before returning.
- Merged lesson built by the server: `{ id: keep, scope:'portable', status: <kept source's status>, tags, evidence: <kept source's evidence>, retired_reason: null, body }`, then `validateLesson`. Defaults: `min = SIMILAR_MIN`, `cap = 10`. Groups containing a retired lesson are skipped.
- `apply`: re-read each source with `store.read` (git store pulls first); if any is missing or its `body`/`tags` differ from the snapshot, throw `Error('lessons changed since this suggestion — run Optimise again')`; else `store.merge(merged, sources.map(s => s.id))`. Refuse non-`merge` proposals.

- [ ] **Step 1: Write failing tests** (fake `RunClaude`, `LocalStore` in a temp dir):
  - `groupPairs` joins A–B and B–C into one group; respects `cap`.
  - `toProposal` valid merge → `merged.id === keep`, evidence equals kept source's, `droppedTags` correct.
  - `toProposal` for each junk case → `verdict:'invalid'` with `error`: not JSON; `keep` not a source id; tag outside known namespaces; empty body.
  - `toProposal` `distinct` → `merged: null`.
  - `suggest` with a runner that rejects for group 1 and succeeds for group 2 → two proposals, first `invalid`; `onProgress` called with `(1,2)`, `(2,2)`.
  - `apply` happy path → source files removed, merged lesson readable.
  - `apply` after a source body changed on disk → throws the exact "lessons changed…" message; nothing written.
  - `apply` on a `distinct` proposal → throws.
- [ ] **Step 2: Run** `npx vitest run tests/dashboard-optimise.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Dashboard: optimise suggestions and apply"`

### Task 6: Server and `forge dashboard` command

**Files:**
- Create: `src/dashboard/server.ts`
- Modify: `src/cli.ts` (usage header, `dashboard` command), `README.md` (short "Dashboard" section: command, what it shows, `dashboard.projectRoots` config)
- Test: `tests/dashboard-server.test.ts`

**Interfaces:**
- Consumes: Tasks 2–5.
- Produces:
  ```ts
  export interface DashboardDeps {
    home: string
    staticDir: string                     // <forge root>/dashboard
    runClaude: RunClaude | null           // null → Optimise disabled
    lsRemote?: LsRemote
    sync?: ReturnType<typeof createSync>  // injected in tests
  }
  export async function startDashboard(deps: DashboardDeps, port?: number): Promise<{ url: string; token: string; port: number; close(): Promise<void> }>
  ```
- Routes (all JSON unless noted):
  - `GET /` and static assets from `staticDir` (no token; the page reads the token from `location.search` `?t=`).
  - `GET /api/overview` → `{ store: { backend, remote, path }, stats: LessonStats, projectLessonTotal: number, companions: CompanionRow[], sync: Sync, optimiseAvailable: boolean }`
  - `GET /api/companions/latest` → rows with `latest`, via existing `withLatest` (export it from `cli.ts` or move it beside `companionStatus`).
  - `GET /api/lessons` → `Lesson[]`
  - `GET /api/projects` → `(ProjectInfo & { lessonCount: number })[]`
  - `GET /api/projects/:id/lessons` → `ProjectLesson[]` with `inLibrary: boolean` added for `portable` ones (slug matches a library id or alias).
  - `POST /api/refresh` → starts `sync.start()`, returns `Sync`.
  - `POST /api/optimise` → `{ runId }`; `GET /api/optimise/:runId` → `{ done, total, finished, proposals: Proposal[] }` (poll; one run at a time → 409 if busy).
  - `POST /api/apply` body `{ proposalId }` → `MergeResult` or `{ error }` with 409/422.
  - `GET /files/:token/:projectId/*` → file bytes with content-type by extension.
- CLI: `forge dashboard [--port <n>] [--no-open]` prints `Forge dashboard: <url>`, opens it (`start "" <url>` on win32, `open` on darwin, `xdg-open` elsewhere), runs until SIGINT, then `close()`.

- [ ] **Step 1: Write failing tests** (start on port 0, use `fetch`):
  - `/api/overview` without token → 401; with wrong `Host: evil.com` → 403; with token → 200 and `stats.total` matches fixture.
  - `/files` serves `docs/forge/architecture.html` from a project in a folder named `Paths EMR`.
  - `/files` returns 404 for each of: `../state.json`, `%2e%2e/%2e%2e/secret.txt`, `docs\\..\\..\\secret.txt`, `docs/forge/notes.txt` (bad extension), `src/index.html` (outside allowed dirs), wrong token, unknown project id.
  - Optimise with `runClaude: null` → `POST /api/optimise` 409 and `optimiseAvailable:false`.
  - Optimise → poll → apply round trip with a fake runner → 200 and the lesson list shrinks by one.
  - Overview responds while an injected `sync.start()` never resolves (does not await the pull).
  - Server address is `127.0.0.1`.
- [ ] **Step 2: Run** `npx vitest run tests/dashboard-server.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** server + CLI command + README section. Path guard: `decodeURIComponent` each segment, reject segments containing `/`, `\`, or `..`, then `realpath` and check it starts with `realpath(project)/docs/forge/` or `/graphify-out/`.
- [ ] **Step 4: Run** `npm run verify` — Expected: typecheck clean, all tests PASS.
- [ ] **Step 5: Commit** `git commit -m "forge dashboard: local server"`

### Task 7: The page

**Files:**
- Create: `dashboard/index.html`, `dashboard/app.js`, `dashboard/style.css`

**Interfaces:**
- Consumes: Task 6 routes. Token from `new URLSearchParams(location.search).get('t')`, sent as `x-forge-token`.

- [ ] **Step 1: Build three tabs** per the spec sketch:
  - **Overview:** store line + sync status/banner + Refresh; stat tiles (total, by status, near-duplicates, project lessons); top tags and stacks; companions table (state, update command when behind/missing), upstream "latest" filled in after `/api/companions/latest`; **Optimise lessons** button (disabled with reason when unavailable).
  - **Lessons:** search box + tag/stack/status filters, client-side; each lesson shows rule, tags, evidence, retired reason.
  - **Optimise panel** (opens from the button): progress `done/total`; each proposal shows sources side by side, merged text, verdict, reason, warnings, dropped tags; **Apply** only on valid `merge`; result or error inline; refresh stats after apply.
  - **Projects:** table (name, phase, size, UI, approvals, escalation, lesson count, status); selecting one shows sub-tabs Diagrams (buttons per diagram, one `<iframe sandbox="allow-scripts">`), Graph (iframe or "not generated yet"), Report (`GRAPH_REPORT.md` as `<pre>` text via `textContent`), Lessons (grouped by skill, filter box, "not in library yet" badge).
  - All server text inserted with `textContent`, never `innerHTML`.
  - Light/dark via `prefers-color-scheme`.
- [ ] **Step 2: Verify in a browser** — run `npm run forge -- dashboard`, open the URL, check each tab against real data (Eventfull diagrams and graph render; `Paths EMR` loads; Optimise disabled message appears when `CLAUDE_BIN` points nowhere). Screenshot the Overview and an Eventfull diagram.
- [ ] **Step 3: Run** `npm run verify` — Expected: PASS.
- [ ] **Step 4: Commit** `git commit -m "forge dashboard: page"`
