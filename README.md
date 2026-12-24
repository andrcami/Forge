# Forge

[![CI](https://github.com/andrcami/Forge/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/andrcami/Forge/actions/workflows/ci.yml)
[![Skill checks](https://github.com/andrcami/Forge/actions/workflows/skill-checks.yml/badge.svg?branch=main)](https://github.com/andrcami/Forge/actions/workflows/skill-checks.yml)

A Claude Code plugin that drives a project from scope through architecture into
development — and accumulates what it learns across every project it touches.

The lesson library is not in this repository. Each context (personal, each
employer) keeps its own private lesson repo, connected with `/forge:setup`.

## Quick start

```
/plugin marketplace add andrcami/Forge
/plugin install forge@forge
/forge:setup
```

Then start a project with `/forge:scope`. Other ways to install are under
[Install](#install).

What it gives you:

- **Phase gates.** Scope, architecture, design, and build each write a document
  the next phase reads, and each refuses to run on an unapproved or
  contradictory one.
- **Generated project skills.** Build writes thin, stack-specific skills
  (database, frontend, qa, security, …) and a test harness before the first
  feature.
- **A lesson library that follows you.** A correction you make in one project
  becomes a lesson in your private git repo, and the next project's skills
  start with it. Lessons are confirmed on a second sighting in another
  project, retired with a reason when they turn out wrong, and merged when two
  say the same thing.
- **A dashboard for the whole machine.** One local page shows your lesson
  library and every Forge project with its phase. `/forge:setup` offers a
  desktop icon that opens it; see [Dashboard](#dashboard).

## Phases

| Command | Phase | Output |
|---|---|---|
| `/forge:scope` | 1 — Scope (product) | `docs/forge/scope.md`: problem, users, first release, riskiest assumptions, surfaces, size class |
| `/forge:architect` | 2 — Architecture | `docs/forge/architecture.md`, stack decision |
| `/forge:design` | 3 — Design (UI only) | `DESIGN.md`, visual + motion direction, lead design skills |
| `/forge:build` | 4 — Build | generated skills (incl. design-system, qa, security), test harness incl. Playwright, `docs/context/`, `CLAUDE.md`; asks whether the plan runs with parallel agents or one at a time |
| `/forge:adopt` | existing project | as-built `docs/forge/` documents, then generated skills and `CLAUDE.md` sections on the branch `forge/adopt` |
| `/forge:stage <name>` | project stage | a stage the project's own blueprint adds, run from its prompt |
| `/forge:review` | ongoing | a review of the branch: intent check, concern reviewers, tests at the boundary; writes a marker for `HEAD` |
| `/forge:harvest` | ongoing | lessons folded back into skills and the library |
| `/forge:lessons` | ongoing | import, list, retire, purge |

Ceremony scales with the size class set in phase 1: a `throwaway` skips
architecture and design entirely; a `product` gets the full comparison and the
full gate list. The design phase runs only when a surface has user-facing UI.

### The blueprint

The phase order and the gates between phases are data, not prose:
`references/blueprint.json`, after the
[Open Factory Spec](https://github.com/warpdotdev/open-factory-spec)'s blueprints.
Every phase checks it through the CLI, so the rules live in one tested place:

```bash
forge flow                 # each stage: approved, skipped, ready, waiting, or parked
forge flow next            # what to run next
forge flow --mermaid       # the graph, marked with this project's progress
forge gate architecture    # exit 0 when the stage may run now; otherwise, why not
forge approve architecture # stamp the approval, after the person said yes
```

A project can extend it with its own `docs/forge/blueprint.json`: add a stage
with its own prompt (a threat model, a schema review), make Forge's stages wait
for it, and add human sign-off gates to any stage. It cannot remove what Forge
requires. `/forge:stage <name>` runs a project stage. The format is in
[`references/blueprint.md`](references/blueprint.md).

### Scorers

Before it asks for approval, Forge grades the scope, architecture, and design
documents. An independent judge reads each document against a rubric and picks a
label (for example `decisive`, `usable`, or `thin`). The grade appears with the
approval question. It never blocks a phase: you decide.

- `forge score <stage>` grades a stage. `forge scores` lists the latest grades.
- A document approved below the pass mark is recorded as a finding.
- The harvest skill turns each unmet rubric point into a lesson candidate. A
  point that fails in two projects becomes a confirmed lesson.
- A project adds its own scorers in `docs/forge/scorers/<slug>/scorer.md`.
- `"scoring": false` in `.forge.json` or `~/.claude/forge/config.json` turns it
  off. `"scoring": { "model": "opus" }` sets the judge model (default `sonnet`).

The file format, the CLI, and the settings are in
[`references/scorers.md`](references/scorers.md).

### Design skills

The design phase and the generated `design-system` skill detect and wire these
when installed, and fall back to built-in rules when not. Install the ones that
match your surfaces:

```
/plugin marketplace add nextlevelbuilder/ui-ux-pro-max-skill   # app UI, tokens, stack UI rules
/plugin install ui-ux-pro-max@ui-ux-pro-max-skill
/plugin marketplace add Leonxlnx/taste-skill                   # marketing / public pages
/plugin install taste-skill@taste-skill
npx skills add kylezantos/design-motion-principles             # motion create + audit
```

### Optional skills

`graphify` builds a graph of a codebase for navigation. `/forge:adopt` offers it
once, when tracked source files exceed `adopt.graphThreshold` (default 1,500).
Install it by following the graphify skill's own instructions. The graph is
built through the skill (`/graphify`) and written to `graphify-out/`. Generated
`CLAUDE.md` files mention the graph only when it was built.

### Optional plugins

These help in a Forge session, but Forge does not need them and its evals run
without them. They are listed in `references/optional-plugins.json`.

- [context-mode](https://github.com/mksglu/context-mode) keeps long command
  output (test runs, diffs, logs) out of the context window. Commands run in a
  sandbox and only a summary comes back, so long sessions compact less. Its
  hooks apply in every Claude Code session on the machine, not only Forge
  projects.

`forge optional` shows which ones are installed. To install one, run
`forge optional install context-mode`, press **Install** on the dashboard's
Companions tab, or run the command yourself:

```
claude plugin marketplace add mksglu/context-mode#v2.2.24 && claude plugin install context-mode@context-mode
```

When the installed one is older than the release Forge pins, the list says so.
Press **Upgrade** on the same tab, or run `forge optional upgrade context-mode`. The upgrade keeps the
plugin's data folder, but Claude Code deletes the options and secrets you set
for it, so set those again. This is also true for the companion plugins that
come from their own marketplace.

Start a new Claude Code session afterwards to load it. `/forge:setup` offers it
once, when it is not installed.

The marketplace is added at a pinned release tag (`#v2.2.24`), so Install gets
that release, not whatever upstream holds that day. Forge moves the pin on
purpose, in `references/optional-plugins.json`. Before it installs, Forge checks
that the tag still names the reviewed commit. After the marketplace step, it
checks that Claude Code's copy of the marketplace is at that commit. If either
check fails, it stops. A context-mode marketplace you added before without the
pin is left as it is, so Install stops there; run
`claude plugin marketplace remove context-mode` and install again.

After the install, Forge only compares the version with its pinned release. For a
release newer than the pin, use context-mode's own `/ctx-upgrade`.

### Architecture diagrams

The architecture phase draws the chosen modules and the contracts between them.
With [Archify](https://github.com/tt-a1i/archify) installed, that is an
interactive `docs/forge/architecture.html`; without it, a Mermaid diagram in
`architecture.md`, which GitHub renders. Archify updates through however you
installed it: Forge uses the version you have.

```
npx skills@1.9.0 add tt-a1i/archify --skill archify
```

### Security

Build generates a `security` skill for every non-throwaway project with a server
or a trust boundary: its boundaries from the architecture, the rule at each, and
the review that runs before a PR crosses one. It wires
[Cloudflare's security-audit skill](https://github.com/cloudflare/security-audit-skill)
when installed: guidance mode reviews each such PR, and a `product` gets a full
audit before its first release. Without it, Forge falls back to `/security-review`,
then to a built-in checklist. Details in `references/security/skills.md`.

```
npx skills add https://github.com/cloudflare/security-audit-skill --skill security-audit --global
```

### QA

Build generates a `qa` skill for every non-throwaway project: the test layers for
the chosen stack, a flow-to-test map built from the scope's core flows, and — when
UI is in scope — Playwright e2e plus accessibility (axe), keyboard, visual
regression, and reduced-motion checks at the breakpoints `DESIGN.md` names. The
harness is scaffolded and proven to run before the first feature. When the tests start
containers, everything is labelled with the project, teardown runs on failure, and a
generated `cleanup` command removes only that project's leftover containers, volumes,
and old images — never a global `docker system prune`. Recipes are in
`references/qa/`.

Reference `DESIGN.md` files from
[awesome-claude-design](https://github.com/VoltAgent/awesome-claude-design) serve as
starting structure when a project has no brand. Which skill leads which surface,
and why, is in `references/design/skills.md`.

Phases gate forward and escalate backward. A discovered contradiction sends work
back to the phase that owns it rather than being worked around.

### Review

`/forge:review` reviews the branch before a pull request. It is not a phase and not
a blueprint stage: it runs on every branch, like harvest. It has four stages:

1. **Intent**: find what the branch is meant to do (issue, plan, or commits). A
   `misaligned` verdict stops the review.
2. **Panel**: reviewers chosen from the paths the branch changed, each one a concern
   skill of the project, run in parallel and isolated.
3. **Tests at the boundary**: each core flow the diff touches must have a spec.
4. **Synthesis**: findings are deduplicated and checked. A `BLOCK` must cite a
   `file:line` and the rule it breaks, or it becomes a suggestion.

The result is a marker for the reviewed `HEAD`, kept outside the work tree. A new
commit changes `HEAD`, so the branch needs a new review. Harvest folds the findings
into lessons (`forge review findings --unharvested`, then `forge review done <sha>`).

Harvest runs after the review and commits lesson edits, which moves `HEAD`. So when
`HEAD` has no marker of its own, the newest marker on an ancestor of `HEAD` still
counts, with its verdict, if the only paths changed since are under `docs/context/`
or match `.claude/skills/*/SKILL.md`. Any other changed path makes it stale (a
rename counts both its old and new path).
`forge review status` then says `reviewed: pass at <sha> (only lessons and context
changed since)`.

The PR hold reads the marker when Claude opens a pull request. It does nothing for
a `throwaway` or a repo without `docs/forge/state.json`. With no `review` key in
`.forge.json`, `hold` is `warn`: a project that upgrades Forge is held once on each
pull request until that branch is reviewed.

| `review.hold` | Marker for `HEAD` | Result |
|---|---|---|
| off (`false`, or `"review": false`) | any | harvest hold only |
| `warn` | `pass` | harvest hold only |
| `warn` | missing, stale, `changes requested`, or `misaligned` | held once for review, then the harvest hold, then through |
| `enforce` | `pass` | harvest hold only |
| `enforce` | not `pass` | denied every time until the marker passes |

Set it in `.forge.json`:

```json
"review": { "hold": "warn", "maxReviewers": { "tool": 2, "product": 4 } }
```

`maxReviewers` caps the panel for each size class. Inspect the marker with
`forge review status [--json]`.

## Existing projects

`/forge:adopt` brings a repository that already has code under Forge. It records
the scope and architecture as built, each claim tagged `[repo]` (read from the
code, with a path) or `[you]` (confirmed by you). Then it generates the concern
skills, the qa map, and `CLAUDE.md` sections. It changes no application code.

1. **Survey**: read the repo without writing, and run each safe check command once.
2. **As-built documents**: write `scope.md`, `architecture.md`, and `DESIGN.md` when UI is in scope, and ask the `[you]` items one at a time.
3. **Plan**: list each artifact and each conflict with an existing file, and wait for your approval.
4. **Build in adopt mode**: generate each item and commit it on the branch `forge/adopt`, as `adopt: <id> — <title>`.
5. **Follow-ups and hand-back**: write `docs/context/status.md` and report the branch. Nothing is pushed without your yes.

Run `/forge:adopt` again to resume where the progress file stopped. Run
`/forge:adopt --status` (or `forge adopt status`) to see what is done and what
is next. Existing `CLAUDE.md` files, skills, CI, and hooks are kept; on a
conflict adopt asks.

## The lesson library

Lessons carry two independent classifications:

- **`scope:`** — `project` (stays in that repo) or `portable` (enters the library)
- **`tags:`** — `stack:go`, `skill:database`, `domain:webhooks`, `platform:windows`

`confirmed` lessons load as rules, `observed` as suggestions, `retired` only when
something proposes re-adding them — which is how the library records what does
**not** work. A lesson is `confirmed` once it has been seen in two different
projects.

Lessons load by tag and by stack: a project's generated skills get the lessons
for their concern (`skill:database`) and its stacks, plus `stack:any`, never
another stack's. Before a harvest proposes a lesson it searches the library for
one that already says it, and reuses the tags already in use.

As the library grows, `/forge:lessons dedupe` finds lessons that state the same
rule and, after you approve each group, merges them into one; the old ids stay
as aliases, so later sightings still count. `/forge:lessons sync` brings an
existing project's skills up to date with what the library has learned since
the project was built.

Lessons are written in [Simplified Technical English](references/writing/ste.md)
(ASD-STE100 rules): the rule first, starting with a command verb, in 20 words or
fewer, in the active voice. They are read cold, months later, so they must have
one reading. Chat is not affected: talk as tersely as you like (caveman mode
pairs well), and only what a harvest writes follows STE. `forge lessons check
<file>` lints a lesson before it is written.

### Chat style

Forge offers [caveman](https://github.com/JuliusBrussee/caveman) mode for chat,
once: terse answers, while code, commits, PRs, and lessons stay normal. On a yes
it installs caveman's Claude Code plugin from its author's marketplace; nothing
is installed without one. The answer is recorded, so Forge never asks again.

```bash
forge chat-style                          # what is chosen and installed
forge chat-style caveman --level lite     # on by default, lite level (a marked line in ~/.claude/CLAUDE.md)
forge chat-style normal                   # no caveman; removes that line
```

### Lesson checkpoints

You don't have to remember to ask Forge to learn. Once a library is configured,
hooks ask Claude to look back for lessons — corrections, mistakes it fixed,
surprising tool behaviour, rules you stated — at four moments:

| When | What happens |
|---|---|
| every 5 turns | Claude reviews the turns since the last checkpoint before it stops |
| before a `git commit` | the commit is held once; Claude reviews that work, then commits |
| before a pull request | PR creation (`gh pr create` or the GitHub tool) is held first for review when the hold is on, then for harvest |
| after compaction | Claude reads the summary for anything not yet captured |

Every checkpoint only proposes: nothing is written without your approval, and
Claude says nothing when there is nothing to propose. Only commits and PRs Claude
makes are seen; your own terminal commits are not.

Tune them in `~/.claude/forge/config.json` (or a project's `.forge.json`):

```json
"lessonCheckpoints": { "every": 5, "commit": true, "pr": true, "compact": true }
```

`"every": 0` turns off the turn count; `"lessonCheckpoints": false` turns off all four.

### Dashboard

```bash
forge dashboard                 # starts a local page on 127.0.0.1 and opens it; Ctrl+C stops it
forge dashboard --port 7400 --no-open
```

`forge` is on the PATH only inside Claude Code while the plugin is enabled, so
in an ordinary terminal `forge dashboard` is not found. Ask Claude to run it,
or use the [desktop icon](#desktop-icon), which works without Claude running.

One page for the whole machine: library lesson counts by status, tag and stack,
near-duplicates, companion versions, and each Forge project with its phase,
diagrams, graphify graph and project lessons. **Optimise lessons** asks Claude
(the `claude` CLI, no tools) which near-duplicate lessons state one rule; nothing
changes until you press **Apply** on a suggestion, which merges through the store
like `forge lessons merge`. A pair Claude keeps apart (different rules) stops
counting as a near-duplicate and is not sent again, until either lesson
changes; these are kept in `~/.claude/forge/kept-apart.json`. Optimise runs Claude on the `sonnet` model; set
`FORGE_OPTIMISE_MODEL` (for example `FORGE_OPTIMISE_MODEL=opus`) before starting
the dashboard to use another. If Apply commits the merge but the push fails, the
page says so and the merge stays in the local clone until you push it.

The dashboard always uses the machine config, never a project's `.forge.json`.
It reads the config once, when it starts: restart `forge dashboard` after
changing it.
It finds projects registered with `forge projects add` (the scope phase does this
for you), and projects inside the folders listed in `~/.claude/forge/config.json`:

```json
"dashboard": { "projectRoots": ["C:/dev-Projects", "~/code"] }
```

The dashboard's **Settings** tab edits that list too: add a folder (a full
path, or one starting with `~`) or remove one, and the projects are found again
straight away, with no restart. From the command line,
`forge projects roots add <dir>`, `forge projects roots remove <dir>` and
`forge projects roots list` do the same.

#### Desktop icon

```bash
forge dashboard shortcut                 # Start Menu / app list, plus the desktop
forge dashboard shortcut --no-desktop    # app list only
forge dashboard shortcut --remove        # take the icon and its launcher away
```

This adds a "Forge Dashboard" icon (Windows, macOS and Linux). Clicking it opens
the dashboard, starting it first if it is not running; a second click opens the
same one. After a Forge update, a click replaces the older dashboard with the
new one, unless work is still running there (an install, an upgrade, Optimise,
Apply, or a library sync or switch). Forge 0.26.0 and older can not say that
they are busy, so the first update from one of them stops it even then. Optimise
suggestions you have not applied are lost when the older dashboard stops; run
Optimise again to get them back. When the library's remote does not answer, each
git step of a sync stops by itself after 2 minutes. The **Stop** button in the page header stops
the dashboard. If Forge's dependencies are not installed yet, the first click installs them (a minute or
so, shown in `~/.claude/forge/dashboard.log`) and then opens the dashboard.
Each time the dashboard starts, a log of 1 MiB or more is moved to
`dashboard.log.1` (replacing the older one) and a new log is begun.
`--json` prints `{ "written": [...], "removed": [...] }`.

The search goes up to 3 folder levels below each root. A folder is a project
when it has `docs/forge/state.json`, project lessons under `.claude/skills`, or
`.git`; the search does not go inside a project, `node_modules` or hidden
folders. A folder with lessons but no state file is marked "Forge not set up".
Folders that are checkouts of one git repository (the main folder and its
worktrees) show as one project: one card, labelled with its branch (main), and the
other checkouts listed under it with their branch, phase and last activity.
Click one to open it.
A git repo with neither is marked "no Forge" and listed last; a checkbox hides
those. Both still show their graph and diagrams.

Diagrams come from `docs/forge/`. Graphs come from every `graphify-out/`
folder in a project, hidden folders included, up to 6 levels down, skipping
`node_modules`, `.git` and build output; with more than one, the Graph tab has
a picker.

The server listens on 127.0.0.1 only and needs the random token in the URL it
prints; project pages show in a sandboxed frame.

## Skill checks

Every pull request and every push to `main` runs
[NVIDIA SkillEvaluator](https://github.com/NVIDIA/SkillEvaluator) Tier 1 on each
skill in `skills/`, from its pinned 1.0.1 release workflow
(`.github/workflows/skill-checks.yml`). A skill fails on any failed or incomplete
check, or a quality score under 70. The table below is the result of that scan.
CI keeps it true: a pull request whose skills score differently fails until the
table matches.

<!-- skill-checks:start -->
**11 of 11 skills pass** NVIDIA SkillEvaluator 1.0.1 (SkillSpector 2.13.4) Tier 1: schema, security, PII, secrets,
licence, Unicode smuggling, code risk, link integrity and quality, with a quality score of 70 or more.

| Skill | Verdict | Quality / 100 | Findings (critical / high / medium / low) |
|---|---|---|---|
| `adopt` | ✅ pass | 90.2 (A) | 0 / 0 / 6 / 7 |
| `architect` | ✅ pass | 91.5 (A) | 0 / 0 / 4 / 6 |
| `build` | ✅ pass | 86.8 (B) | 0 / 0 / 6 / 9 |
| `design` | ✅ pass | 87.2 (B) | 0 / 0 / 4 / 9 |
| `harvest` | ✅ pass | 91.5 (A) | 0 / 0 / 4 / 6 |
| `lessons` | ✅ pass | 84.8 (B) | 0 / 0 / 4 / 10 |
| `review` | ✅ pass | 89.0 (B) | 0 / 0 / 9 / 8 |
| `scope` | ✅ pass | 89.0 (B) | 0 / 0 / 4 / 8 |
| `setup` | ✅ pass | 90.2 (A) | 0 / 0 / 6 / 7 |
| `stage` | ✅ pass | 87.2 (B) | 0 / 0 / 5 / 9 |
| `store` | ✅ pass | 91.5 (A) | 0 / 0 / 5 / 6 |
<!-- skill-checks:end -->

The full per-skill reports are in each run's `skill-evaluator-tier1` artifact
(open `index.html`). To refresh the table, download the run's
`skill-evaluator-tier1-evidence` artifact and run
`npm run skills:readme -- <its folder>`.

## Install

This repo is its own single-plugin marketplace, so you add it once as a
marketplace, then install the `forge` plugin from it. Pick the route that matches
where you use Claude Code. All three install to the same place, so a plugin
installed one way shows up in the others.

### Prerequisites

- **git:** Claude Code fetches the marketplace with it.
  On Windows, install [Git for Windows](https://git-scm.com/download/win)
  (`winget install --id Git.Git -e`); Claude Code also uses its Git Bash to run
  commands there.
- **Node.js 20+:** Forge's `forge` command runs on it
  (`winget install --id OpenJS.NodeJS.LTS -e` on Windows).
- **GitHub CLI (`gh`)** (optional): lets `/forge:setup` create your lesson repo
  for you (`winget install --id GitHub.cli -e`, then `gh auth login`).

Open a new terminal after installing, so the new commands are found.

### Option A: Claude Code in the terminal

Start `claude`, then:

```
/plugin marketplace add andrcami/Forge
/plugin install forge@forge
```

### Option B: from a shell, without starting Claude

Use this route in any terminal, including where `/plugin` isn't available in the
chat:

```bash
claude plugin marketplace add andrcami/Forge
claude plugin install forge@forge
claude plugin list          # forge@forge should show as enabled
```

If `claude` isn't found, install the CLI with `npm install -g @anthropic-ai/claude-code`.

### Option C: VS Code or the desktop app (Manage Plugins)

1. Open **Manage Plugins** → **Marketplaces**.
2. Enter `andrcami/Forge` (or `https://github.com/andrcami/Forge`) and click **Add**.
3. Switch to **Plugins**, find **forge**, and install it.
4. Reload the window. In VS Code: Ctrl/Cmd+Shift+P → *Developer: Reload Window*.

If the chat replies "`/plugin` isn't available in this environment", use this
dialog or Option B instead.

### Then: connect your lesson library

When the plugin is enabled, Claude Code asks for two optional settings: the
lesson library repository (`owner/name` or a git URL) and where to clone it.
Leave them blank if you're unsure. Then run:

```
/forge:setup
```

It installs the plugin's dependencies, then connects a lesson library:

- **an existing repo**: it is cloned;
- **a new private GitHub repo**: created for you via `gh`, only after you confirm;
- **this machine only**.

It can also bring lessons from an older library along, and it writes
`~/.claude/forge/config.json`. Until setup has run, a session-start check
reminds Claude to suggest it once.

**Updating:** `/plugin marketplace update forge`, then `/plugin update forge@forge`
(or `claude plugin marketplace update forge` and `claude plugin update forge@forge`
from a shell, or **Manage Plugins**). Start a new session afterwards so the
new hooks load. When a newer version is out, Forge asks once at the start of a
session: **Update now**, **Not now** (asked again next session), **Skip** that
version (asked again when a newer one ships), or **Always update**. Nothing is
installed until you choose. It checks GitHub at most once a day, in the
background. **Always update** sets `"autoUpdate": true` in
`~/.claude/forge/config.json`: from then on the update runs in the background at
session start and Claude only mentions it; set it to `false` to be asked again.
Turn the check off entirely with `"updateCheck": false`. Use one lesson repo per context:
for work, a repo owned by the employer.

**Companion skills:** Forge also checks the skills it works with (superpowers,
Archify, the design skills) against the releases its evals last passed with,
listed in `references/companions.json`. When an installed one is older, Forge
mentions it once, with the update command. It needs no network, says nothing
about skills you have not installed, and never updates them itself; the same
`"updateCheck": false` turns it off. The dashboard's Companions tab (an
Upgrade or Install button) and `forge companions upgrade <name>` do update one,
on request, to the tested version and never a newer one. `forge companions` shows the table, and also
looks up each companion's newest upstream release so you can see when one is out
that Forge has not been tested with yet (`--offline` skips that lookup). A weekly
workflow opens an issue when the evals' pins fall behind upstream, and a PR that
moves them; run that PR's eval samples and push the receipt to it before merging.

**One machine, several contexts:** choose "just this project" in setup. It writes
a `.forge.json` to the project that sends that project's lessons to its own
library, e.g. an employer's. Other projects keep the machine's library. Commit
the file: on another machine, `/forge:setup` clones what it names.

### The lesson library

Lessons belong in their own private repository. Every read and
write goes through the plugin's CLI, `forge` (on the Bash PATH while the plugin
is enabled):

```bash
forge store info                     # what is configured, and any problems
forge lessons list --any-tag 'stack:*'
forge lessons list --tag skill:database --stack go   # Go, stack:any, and stack-free lessons
forge lessons search webhook signature              # does the library already know this?
forge lessons tags                                  # tags in use, and spellings to unify
forge lessons similar                               # candidate duplicates
forge store init --repo me/forge-lessons --path ~/dev/forge-lessons [--create]
```

Each write is validated, merged with an earlier sighting, committed alone, and
pushed; a failed push is an error.

## Development

```bash
npm test        # vitest
npm run verify  # typecheck + test
npm run forge -- lessons list   # the CLI, from the repo
npm run eval    # framework QA: run the phases on the sample projects (uses claude -p)
npm run eval:receipt            # do the committed eval results cover these files?
claude plugin eval .            # with and without Forge: the score difference
```

The evals run locally, through your own Claude Code, and record their results in
`evals/receipt.json`. CI fails a change to `skills/`, `references/`, `hooks/` or
the eval samples until a receipt shows every sample passed against exactly those
files. In Claude Code, the repository's `run-evals` skill runs them for you. The
samples, the receipt and the with/without cases are described in
`evals/README.md`.

## Design

`docs/superpowers/specs/2026-08-31-forge-framework-design.md`; the blueprint:
`docs/superpowers/specs/2026-12-17-forge-blueprint-design.md`

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md); every pull
request is reviewed by the maintainer before it merges.

## Licence

[MIT](LICENSE)
