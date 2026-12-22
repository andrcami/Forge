# Forge explainer tab and library settings — design

Date: 2026-12-22 · Branch: `forge-explainer`

## Intent

The dashboard shows what Forge is doing (Floor, Lessons, Companions) but not how
Forge works. The only explanation of the phases is one glossary line in Help:
"scope → architecture → design → build". The user wants an illustrated explainer
inside the dashboard: what each step is for, what it expects from the person,
what runs at that step (the Forge skill, the companion skills it calls, the
references and frameworks it applies), what each step depends on, and how the
lesson library fits around all of it. Reading the tab should be enough to
understand Forge without opening a single SKILL.md.

The explainer also shows the library this Forge install uses, with a link to
it. Settings gains a Library card that can sync the library now and switch the
machine to a different library, so the person no longer needs `/forge:setup` or
`forge store init` for those two jobs.

## Goals

- A new **How Forge works** tab with:
  - a flow diagram of the steps, built from `references/blueprint.json`, with
    each step's dependencies, skip rules and approval gate drawn on it;
  - a detail panel per step: purpose, what is expected of the person, what runs
    (Forge skill, companion skills, generated concern skills), references and
    frameworks applied, outputs, depends on, skipped when;
  - a **Lessons library** section: a diagram of the lesson loop and the current
    library with a link to it;
  - a list of every Forge skill (`skills/*/SKILL.md`) with its description and
    the step it belongs to, plus the companion skills from
    `references/companions.json`;
  - a concepts glossary (moves the phase-related terms out of Help, or links to
    them; Help keeps its own glossary).
- A **Library** card in Settings: current library, Sync now, Change library.
- The structural facts (order, requires, skip, gates, outputs, skill names and
  descriptions, companion names) come from the files that already define them,
  so they cannot drift.
- The human-written parts live in one file, `references/explainer.json`, and a
  unit test fails when a blueprint stage, a Forge skill or a companion has no
  entry in it.

## Non-goals

- No per-project explainer. A project's own blueprint stages (added through
  `docs/forge/blueprint.json`) are mentioned as a concept, not listed per project.
  A later change can add them.
- No creating a new GitHub repo from the dashboard. That stays in
  `/forge:setup` (`forge store init --create`), which needs `gh` and an
  interactive person.
- No importing lessons (`--import`) from the dashboard.
- No editing `.forge.json` (project-level library) from the dashboard. Settings
  changes the machine library only.
- No parsing of SKILL.md bodies for explanation text.

## Anti-goals

- The explainer says something the skills do not do. Every "what runs" entry
  must name something the skill file actually invokes; the test checks the
  names it can (skills, companions, reference files exist).
- Switching libraries loses lessons or leaves the dashboard pointing at a half
  configured store. A failed switch must leave the old config in place.
- A long, wordy page. Each panel is short; the diagram carries the structure.

## Constraints

- Dashboard is plain JS (`dashboard/app.js`, `h()` helper, no framework, no
  build step) served by `src/dashboard/server.ts` with a per-run token. Keep
  that: no new dependency, diagram drawn with HTML/CSS or inline SVG.
- Writing style: `references/writing/ste.md` (short sentences, plain words) for
  all explainer text.
- `package.json` and `plugin.json` versions bump together in the release PR.
- The server builds `sync`, `pushes` and the store factory from `config.store`
  once, at start (`server.ts:122-136`). Switching libraries must replace these
  while the server runs.
- The dashboard reads the machine config (`loadConfig`). A project with its own
  `.forge.json` keeps its own library whatever Settings says; the UI must say so.
- The security-frameworks work (branch `security-frameworks`) is not on main yet.
  The security entry describes what is on main (generated `security` skill,
  `security-audit`, CWE tags, trust-boundary review). That branch updates the
  entry when it lands (see Follow-ups).

## Approaches

1. **Hybrid (chosen).** Structure from `blueprint.json`, SKILL.md frontmatter
   and `companions.json`; curated text from `references/explainer.json`; a unit
   test ties them together. Accurate where it matters, readable, and drift is a
   failing test instead of a silent lie.
2. **All hand-written in `app.js`.** Fastest; goes stale the first time a skill
   changes, and nothing notices.
3. **All generated from SKILL.md bodies.** Never stale, but SKILL.md is written
   for Claude, so the text reads badly and parsing is fragile.

The user picked 1.

For the library card, the user asked for both: switch library and sync now.

## Design

### Data: `references/explainer.json`

```jsonc
{
  "steps": {
    "scope": {
      "purpose": "Pin down the problem, who it is for, and the first release.",
      "expects": ["Answer the interview questions", "Approve docs/forge/scope.md"],
      "runs": [
        { "kind": "forge", "name": "scope" },
        { "kind": "companion", "name": "superpowers", "why": "brainstorming-style interview" }
      ],
      "references": ["references/templates/scope.md", "references/scorers/scope"],
      "concepts": ["size-class", "riskiest-assumption", "discriminators"]
    },
    "architecture": { "...": "..." },
    "design": { "...": "..." },
    "build": { "...": "..." }
  },
  "after": {
    "review": { "...": "same shape; not a blueprint stage, runs per branch" },
    "harvest": { "...": "..." }
  },
  "concerns": {
    "security": {
      "purpose": "Review each change by trust boundary.",
      "runs": [{ "kind": "external", "name": "security-audit" }],
      "references": ["references/security/skills.md", "references/templates/security-skill.md"],
      "concepts": ["trust-boundary", "cwe"]
    },
    "qa": { "...": "..." },
    "design-system": { "...": "..." },
    "gitflow": { "...": "..." }
  },
  "library": {
    "loop": [
      { "id": "record", "text": "A step finds a rule worth keeping and writes a project lesson." },
      { "id": "harvest", "text": "/forge:harvest folds it into the owning skill; portable ones go to the library." },
      { "id": "confirm", "text": "A second independent project sees it: observed becomes confirmed." },
      { "id": "pull", "text": "Every project pulls the library at the start of a phase." },
      { "id": "tidy", "text": "Optimise merges near-duplicates; wrong lessons are retired." }
    ]
  },
  "skills": { "adopt": { "step": "adopt" }, "lessons": { "step": "library" }, "...": "one per skills/*" },
  "concepts": { "size-class": "throwaway, tool or product. Sets how much ceremony each step has.", "...": "..." }
}
```

`skills[].step` is one of a closed set: a blueprint stage id, an `after` key
(`review`, `harvest`), or one of the fixed extras `adopt` (side entry into the
flow), `library` (`lessons`, `store`), `setup` (`setup`), `project-stages`
(`stage`). The UI groups the All skills table by it and links each row to its
panel or section.

`runs[].kind`: `forge` (a `skills/<name>`), `companion` (a name in
`companions.json`), `external` (a named skill Forge calls that it does not pin,
such as `security-audit`, `engineering:testing-strategy`), `generated` (a concern
skill `/forge:build` writes into the project).

The builder fills the entries by reading each SKILL.md and the references it
names; the shape above is fixed, the wording is the builder's (STE).

### Test: `tests/explainer.test.ts`

Fails when:
- a stage in `references/blueprint.json` has no `steps` entry, or `steps` names a
  stage that does not exist;
- a directory in `skills/` has no `skills` entry, or an entry names a missing skill;
- a `skills[].step` is outside the closed set above;
- a `runs` item of kind `forge` or `companion` names something that does not exist;
- a `references` path does not exist;
- a `concepts` id used in any entry is not defined in `concepts`.

### Server

- `GET /api/explainer` — one JSON answer built per request (files are small):
  - `stages`: from `FORGE_BLUEPRINT` and `order()` — id, command, outputs,
    approval, requires (with conditions), skip (with reasons), gates;
  - `curated`: `references/explainer.json`;
  - `skills`: name and description from each `skills/*/SKILL.md` frontmatter
    (`src/frontmatter.ts`);
  - `companions`: from `references/companions.json` (name, repo, kind, tag);
  - `library`: the current store — backend, path, remote, a `url` (see below),
    `source` (machine/default), and the sync status.
- `library.url`: `https://github.com/<owner>/<name>` for a GitHub remote
  (`git@github.com:o/n.git`, `https://github.com/o/n(.git)`); the remote as-is
  if it is another `https://` URL; `null` otherwise (local backend, ssh to other
  hosts). The UI shows the path when `url` is null.
- `POST /api/library/sync` — pull, then push when the clone is ahead of its
  upstream (a push that failed after an earlier write). Waits for any running
  pull (`syncing`). Refused (409) while Apply runs. Answers the new sync status.
  Local backend: answers `done` with nothing to do.
- `POST /api/library/switch` — body
  `{ "backend": "git", "repo": "<owner/name|git-url>", "path": "<abs dir>" }` or
  `{ "backend": "local", "path": "<abs dir>" }`.
  - Validation: `repo` matches `owner/name` or an `https://`, `ssh://` or
    `git@host:path` URL; rejects anything starting with `-` and any `ext::` or
    `file::` style transport. `path` is absolute (`~` expands, as for roots).
  - Calls `initStore({ home, repo, path, local, force: true, log })` — the same
    code as `forge store init`. `force` keeps the old config as
    `config.json.bak`. No `create`, no `importFrom`, never `projectDir`.
  - **Fix first (shared with the CLI):** `writeConfig` (`src/setup.ts`) today
    writes `{ store }` only, which drops `dashboard.projectRoots` and any other
    key in `config.json` — `forge store init --force` has the same bug. Change
    it to read the existing file and replace only `store`, in one write. The
    "already points somewhere else" comparison compares `store` only. Tests in
    the setup suite cover both the CLI and the switch.
  - The request is synchronous: clone and `ls-remote` run inside the POST and
    the UI shows "Cloning…" until it answers. No job/polling.
  - The old clone stays on disk. Nothing is deleted; the success message names
    its folder.
  - Refused (409) while Optimise or Apply runs, or another switch runs.
  - On success: reload config, rebuild `sync`, `pushes` and the store (move
    them into one mutable holder created by a `useStore(config.store)` function
    used at start and after a switch), clear proposals (they belong to the old
    library), start a pull, answer `{ library }`.
  - On failure: answer the error; the config file is untouched unless
    `initStore` reached `writeConfig`, which is its last step.

### UI

New tab **How Forge works** (`data-tab="explainer"`), between Companions and
Settings. Sections, top to bottom:

1. **The steps** — a horizontal flow of step boxes (scope → architecture →
   design → build), drawn with CSS grid and inline SVG arrows. Each box: name,
   command, a badge for the approval gate, a dashed outline when the step can be
   skipped (with the skip reason on hover/focus and in the panel). Conditional
   requirements (build needs design only with UI) drawn as a dashed arrow with a
   label. After build, a second lane shows the per-branch loop:
   implement → `/forge:review` → `/forge:harvest` → PR. `/forge:adopt` is drawn
   as a side entry that lands at build ("existing code enters here").
2. **Step detail** — clicking or keyboard-selecting a box opens its panel below
   the diagram (one open at a time, first step open by default): Purpose, What
   you do, What runs (chips by kind, colour-coded, companion chips show the
   pinned tag), References and frameworks, Produces, Depends on, Skipped when,
   Concepts (links into the glossary).
3. **Concern skills** — cards for the skills `/forge:build` generates
   (security, qa, design system, gitflow): what each checks and what it runs.
   Security names `security-audit` and its concepts.
4. **The lessons library** — a circular loop diagram of the `library.loop`
   steps, and a library card: backend, path, link (opens in a new tab,
   `rel="noopener"`), last sync, and a "Change in Settings" link.
5. **All skills** — a table: skill, what it does (frontmatter description),
   step. Companion skills below it: name, repo link, pinned tag.
6. **Concepts** — glossary from `curated.concepts`.

Accessibility: step boxes are buttons in a list with `aria-expanded` and
`aria-controls`; the diagram has a text equivalent (the ordered list itself).
Follows the existing tab keyboard pattern.

**Settings → Library card** (above Project folders):
- Current library: backend, path, link, source (`machine` or `default`; the
  dashboard reads only the machine config, so no `project` value). One static
  note, always shown: "A project with its own .forge.json keeps its own
  library." No project scan for `.forge.json`.
- **Sync now** button → `/api/library/sync`; shows the result and time.
- **Change library…** opens an inline form: radio Git repo / This machine only;
  repo field (`owner/name` or URL); folder field (defaults to
  `~/.claude/forge/lessons-<name>` for git, `~/.claude/forge/lessons` for local).
  A confirm step states what will happen ("Clone X into Y and use it for all
  projects without a .forge.json. The old config is kept as config.json.bak.")
  before the POST. On success the whole page reloads its data (overview,
  lessons, floor).

## Error handling

- Explainer endpoint: a missing or invalid `explainer.json` answers 500 with
  the file name; the tab shows the error and still draws the steps from the
  blueprint.
- Sync: pull or push failure is shown in the card with git's message; the
  header store line updates from the same status.
- Switch: validation errors 400 with the reason; clone/auth failures answer the
  git message (credentials are git's job; the dashboard never asks for them).

## Testing

- `tests/explainer.test.ts` (above).
- `tests/dashboard-server.test.ts`: `/api/explainer` shape; `library.url` for
  GitHub ssh, GitHub https, other https, local; sync refused during Apply;
  switch validation (relative path, leading `-`, `ext::`), switch refused while
  Optimise runs, switch success rebuilds the store (injected `initStore` and
  `createStore`), switch failure keeps the old store.
- Run the evals receipt only if `skills/`, `references/` (yes — explainer.json
  is new under `references/`) or `hooks/` change: run `/run-evals` before the PR.

## Left to the builder

- Exact wording of every curated entry (STE, short).
- Diagram styling within `dashboard/style.css` conventions; light and dark if the
  stylesheet already supports both.
- Default folder name for a git library derived from the repo name.

## Follow-ups

- When `security-frameworks` merges: update `concerns.security` in
  `explainer.json` with the technical and compliance frameworks and the coverage
  table. The test will not force this; note it in that branch's plan.
- Per-project explainer showing a project's own blueprint stages.
