# Forge dashboard — design

Date: 2026-12-17
Status: draft, awaiting approval (builder check done)

## Intent

Forge has grown fast: more projects, more lessons, more companion skills. The
state of all of it is spread over CLI commands (`forge companions`,
`forge lessons …`) and files inside each project. The user wants one simple
page, shipped with Forge, to see that state at a glance and to act on one
thing from it: tidy the lesson library by merging lessons that say the same
thing.

## Goals

1. **Overview** — lesson library statistics and companion-skill status.
   - Lessons: total; counts by status (`observed`, `confirmed`, `retired`), by
     scope (`project`, `portable`), by tag and by stack (`stack:*` tags); the
     number of near-duplicate pairs (`similarPairs`) and near-duplicate tags
     (`nearDuplicateTags`); the newest lessons by evidence date.
   - Companions: one row per entry in `references/companions.json` — name,
     tested tag, installed version, state (`current`, `newer than tested`,
     `behind`, `not installed`, `installed, version unreadable`), and the update
     command when behind or missing. Same data as `forge companions`.
2. **Lessons** — a searchable, filterable list (tag, stack, status) with each
   lesson's body, tags and evidence. Read-only except for Optimise/Apply below.
3. **Optimise lessons** — a button that asks Claude, through the Claude Code
   CLI, to propose merges. Claude only suggests. Each proposal shows the
   source lessons side by side and the proposed merged lesson. Nothing changes
   until the user clicks **Apply** on a proposal. Apply goes through the
   existing store merge (validate, commit, push).
4. **Projects** — every Forge project on the machine with its phase, size
   class, whether UI is in scope, approval dates, and open escalation. Selecting
   a project shows:
   - its archify diagrams (`docs/forge/*.html` that have a matching
     `*.archify.json`), each viewable embedded;
   - its graphify graph (`graphify-out/graph.html`) embedded, and
     `graphify-out/GRAPH_REPORT.md` rendered as text, when present;
   - a plain "not generated yet" note when either is absent;
   - **its project lessons** (decided by the user), read-only, grouped by the
     skill that owns them. See "Project lessons" below. The project row also
     shows the count.

## Non-goals

- Editing lessons by hand in the page, retiring, retagging, or importing.
  The CLI and `/forge:lessons` keep those.
- Generating diagrams or graphs. The page only shows what archify and graphify
  already wrote.
- Installing or updating companions. The page shows the command; the user runs it.
- Advancing project phases or approving anything.
- Multi-user or remote access. Hosting it anywhere.

## Anti-goals (failure even if it "works")

- Any lesson change without the user clicking Apply on that exact proposal.
- The server reachable from other machines, or another website in the browser
  able to trigger a merge or read files.
- The server returning any file outside the allowed project folders.
- A build step, a frontend framework, or a heavy new dependency for a page this
  small.
- Slow to open: the overview must not wait on network or on Claude.

## Constraints

- Lives in the Forge repo; TypeScript run with `tsx` like the rest of `src/`.
  No frontend build: plain HTML, CSS and JS served as static files.
- Reuse, do not copy: `resolveConfig`/`createStore`, `similarPairs`,
  `nearDuplicateTags`, `validateLesson`/`styleWarnings`, `companionStatus`,
  `readState`, and the store's `merge`.
- Must run on Windows (the user's machine), macOS and Linux.
- Respects the store's existing rules, for example that a `retired` lesson cannot
  be merged with an active one. Store errors show in the page as-is.

## Approaches considered

| | Approach | Trade-off | Outcome |
|-|-|-|-|
| A | **Local server** — `forge dashboard` starts a `node:http` server on 127.0.0.1, serves a static page and a small JSON API, runs `claude` for Optimise. | A process runs while the page is in use. Only option where Optimise → Apply works from a button. Reuses all existing data code. | **Chosen by the user.** |
| B | Static snapshot — `forge dashboard` writes one HTML file and opens it. | Nothing running, simplest. Buttons cannot run anything; Optimise becomes "copy this command". | Rejected: defeats the button. |
| C | claude.ai artifact or Claude Code panel. | Artifact cannot read local projects or the lesson store; a panel is too small for diagrams and graphs. | Rejected. |

## Design (decided)

### Command

`forge dashboard [--port <n>] [--no-open]`

- Binds to `127.0.0.1` only. Default port: pick a free one (port 0) unless
  `--port` is given. Prints the URL and opens it in the default browser
  unless `--no-open`.
- Runs until Ctrl+C. Documented in the CLI usage header in `src/cli.ts`.

### Finding projects

Two sources, merged and de-duplicated by resolved path:

1. **Registry** — `~/.claude/forge/projects.json`, a list of absolute project
   paths. The scope phase adds the project to it when it first writes
   `docs/forge/state.json`. (Builder: add a small `registerProject(dir)` helper
   and call it from where state is first written; the scope skill instructs
   writing state, so the helper is also exposed as `forge projects add [dir]`
   for the skill to call.)
2. **Scan roots** — a new optional `dashboard.projectRoots` array in the
   machine config (`~/.claude/forge/config.json`), for example
   `["C:/dev-Projects"]`. Each root's direct children that contain
   `docs/forge/state.json` are projects. This backfills projects made before
   the registry existed.

A registered path whose `state.json` is gone is listed as "missing". The page
stays read-only; the user removes it with `forge projects remove <dir>`.

### Project lessons

Project lessons are not in the store. They are bullets under a `## Lessons`
heading in each project's `.claude/skills/<skill>/SKILL.md`, written by hand
and by `/forge:harvest`, in more than one format. Seen in Eventfull:

- `- **Title.** text … Tags: skill:backend, tests. Status: active.`
- `- text … (observed — some-slug)`
- `- text … (observed — portable: some-slug)`
- plain `- text …` with no markers.

Reader (new, `src/project-lessons.ts`):

- For each skill folder, take the lines after `## Lessons` up to the next `#`
  or `##` heading. Each top-level `- ` bullet, with its continuation lines, is
  one lesson.
- Best effort extraction, never a failure: bold title, `Tags: …`, `Status: …`,
  the `(status — slug)` marker, and whether it is marked `portable:`. Anything
  not found stays empty; the raw text always shows.
- A skill with no `## Lessons` heading, or an empty one, is skipped.

The page lists them per skill, with a filter box. Lessons marked `portable:`
whose slug is not an id or alias in the store get a "not in the library yet"
badge, so the user sees what `/forge:harvest` has not promoted. No write
actions on project lessons, and they are not part of Optimise.

### API (all JSON, all on the same server)

- `GET /api/overview` — lesson stats + companions (local only, no network).
- `GET /api/companions/latest` — optional, slower: adds upstream newest tag
  (the `withLatest` path of `forge companions`). Loaded after the page renders.
- `GET /api/lessons` — all lessons including retired.
- `GET /api/projects` — projects with state, lists of diagrams/graph files,
  and project-lesson counts.
- `GET /api/projects/<project-id>/lessons` — that project's lessons by skill.
- `GET /files/<project-id>/<relative path>` — serves a file from that
  project, only when the resolved path is inside its `docs/forge/` or
  `graphify-out/`, and only `.html`, `.md`, `.json`, `.svg`, `.png`, `.css`,
  `.js`. `project-id` is an opaque id the server assigned, never a raw path.
- `POST /api/optimise` — starts an optimise run; returns proposals (see below).
- `POST /api/apply` — body: one proposal id. Applies it.

### Security

- Listen on `127.0.0.1` only.
- A random token is generated at start and put in the URL the server opens
  (`?t=…`). The page sends it on every request in a header. Every `/api/*`
  request without the right token is refused. `/files/*` takes the token as a
  query parameter, since iframes cannot set headers.
- Check the `Host` header is `127.0.0.1:<port>` or `localhost:<port>`
  (DNS-rebinding guard).
- Embedded project HTML is shown in a sandboxed `<iframe sandbox="allow-scripts">`
  (no `allow-same-origin`), so a project's page cannot call the API.

### Optimise → Apply

1. Server takes candidate groups from `similarPairs` over active lessons
   (default threshold as `forge lessons similar`; a threshold slider in the page
   is optional). Pairs sharing a lesson join into one group.
2. For each group (capped, e.g. 10 per run, to bound cost and time), server
   runs the Claude Code CLI non-interactively (`claude -p`, JSON output) with
   no tools allowed. The prompt contains the group's lessons in full and the
   same rules `/forge:lessons dedupe` follows (`skills/lessons/SKILL.md`,
   `dedupe` section): decide same rule / special case / different; for "same",
   write one merged lesson in Simplified Technical English, with tags = union
   minus wrong ones. Output is a fixed JSON shape:
   `{ verdict: "merge" | "special-case" | "distinct", reason, merged?: <lesson markdown> }`.
3. Server parses `merged` with `parseLesson`, runs `validateLesson` and
   `styleWarnings`. Invalid output becomes a proposal marked "invalid" with
   the error, no Apply button.
4. Page shows each proposal: sources side by side, merged text, verdict,
   reason, style warnings, and dropped tags. Only `merge` verdicts get Apply.
   Other verdicts are shown as "kept apart" with the reason.
5. **Apply** calls the store's `merge(into, from)` — the same path as
   `forge lessons merge`. Result (ids removed, dropped tags, pushed or not) or
   the store's error is shown. The lesson list and stats refresh.
6. Proposals live in server memory for the session only. Applying one whose
   source lessons changed since the run (id gone, or body differs) is refused
   with "lessons changed since this suggestion — run Optimise again".
7. If `claude` is not on PATH, the Optimise button is disabled with a note
   saying so. Progress shows per group while the run goes.

### Page

One HTML page, three tabs: **Overview**, **Lessons**, **Projects**.
Sketch:

```
Forge dashboard                                   store: git — andrcami/forge-lessons
[Overview] [Lessons] [Projects]

Lessons  142   confirmed 61 · observed 70 · retired 11   near-duplicates 9   [Optimise lessons]
Top tags  stack:next 24 · auth 12 · testing 11 …
Companions
  superpowers        v7.1.0   installed 7.0.2   BEHIND   /plugin update superpowers
  archify            v3.3.5   installed 3.3.5   current
  design-motion…     v2.1.1   —                 not installed   npx skills add …

Projects
  Eventfull     build   product  UI   approved: scope 12-15 · arch 12-15 · design 12-15
  Roadworks     design  tool     UI   …
  ▸ Eventfull: Diagrams [architecture] [deploy-flow] [flow-register] … | Graph | Report
     ┌───────────── embedded diagram / graph ─────────────┐
```

Visual style: plain and readable, light and dark via `prefers-color-scheme`.
The builder picks details.

## Calls made after the builder check (author's calls, open to correction)

- **Which store.** The dashboard always uses the machine config
  (`~/.claude/forge/config.json`), never a `.forge.json` in the folder it was
  started from. It is a machine-wide view. The header names the store.
- **Network and the git store.** `GitStore.list()` pulls before every read.
  The dashboard reads the local clone directly (as `LocalStore` would) so the
  overview opens with no network wait, pulls once in the background when the
  server starts, and refreshes the page data when that pull ends. A **Refresh**
  button repeats the pull. Apply still goes through `GitStore.merge()`, which
  pulls first; the staleness check (Optimise → Apply step 6) runs after that
  pull, so changes from another machine are caught at Apply.
- **What Claude writes in a merge.** Claude returns only the merged `tags`,
  `body`, and which source id to keep (`keep`, one of the group's ids). The
  server builds the lesson: id = `keep`, scope `portable`, status and evidence
  from the store's merge rules, never from Claude. Claude cannot invent
  evidence, set a status, or claim another lesson's id. The JSON shape in
  step 2 becomes `{ verdict, reason, keep?, tags?, body? }`.
- **Token for embedded files.** The token goes in the path
  (`/files/<token>/<project-id>/<relative path>`), so files an embedded page
  loads by relative path carry it too.
- **Scope counts.** The store holds portable lessons only, so the overview
  counts library lessons by status, tag and stack. It adds one line with the
  total project lessons across all projects.
- **Project lessons are read-only** and stay out of Optimise, because merging
  them would mean rewriting each project's skill files. The "not in the
  library yet" badge is the author's addition.

## Left to the builder

- File layout (suggested: `src/dashboard/server.ts`, `src/dashboard/data.ts`,
  `src/projects.ts`, static files in `dashboard/`).
- Exact `claude` CLI flags for "no tools, JSON output", checked against the
  installed CLI's `--help`.
- Group size cap, similarity threshold default, and timeouts for a `claude` call.
- How the browser is opened on each OS.
- Tests: unit tests for project discovery, path guarding of `/files`, token and
  Host checks, the proposal staleness check, and parsing Claude's output
  (with a fake `claude`). No test calls the real Claude.
- Rendering `GRAPH_REPORT.md`: a minimal, safe markdown-to-text rendering is
  enough; no markdown dependency required.
