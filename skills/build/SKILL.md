---
name: build
description: Phase 4 of Forge — scaffold the project repo, generate its concern skills from the architecture and design decisions, and hand off to implementation planning. Use after architecture (and design, when UI is in scope) is approved.
---

# Phase 4 — Build

> **Paths.** `references/…` below lives in the Forge plugin, not in this project:
> it is `../../references/…` from the base directory of this skill. Every other path
> (`docs/…`, `DESIGN.md`, `.claude/…`) is in the project being worked on. When a
> generated file links a Forge reference, write the resolved absolute path.

Scaffold the repo and generate the skills that will govern it. No application
code is written here. There are two exceptions when UI is in scope: the design
tokens file, and a placeholder entry page — the project name on the page ground,
styled only by the tokens — so the e2e smoke spec has something real to load and
the harness can be proven before the first feature exists.

## Before starting

The phase order lives in the blueprint (`references/blueprint.json`, extended
by the project's `docs/forge/blueprint.json` when it has one), and the `forge`
CLI enforces it. While the plugin is enabled `forge` is on the Bash PATH; if it
is not found, call `${CLAUDE_PLUGIN_ROOT}/bin/forge`.

Run `forge gate build`. **If it exits non-zero, refuse to run**: relay what it
printed and what would unblock it. With Forge's blueprint, build needs an
approved scope, an approved architecture unless the class is `throwaway`, and an
approved design when UI is in scope; a project's blueprint can add stages build
waits for. An open escalation blocks everything. Read `docs/forge/state.json`.

When `state.json` has `origin: "adopted"`, build runs only from `/forge:adopt`.
Follow "Adopt mode" below. A direct `/forge:build` on an adopted project says to
run `/forge:adopt`, which resumes where it stopped. Then stop.

A refresh of the `security` skill is the one exception, on built and adopted
projects alike. When the user asks for it, or accepts the offer in a review,
run only "Refresh an existing security skill" below. Do not scaffold, and do not
change the other skills.

Read `docs/forge/architecture.md` — it decides which skills exist. When UI is in
scope, read `DESIGN.md` — it decides what the design-system skill says.

## Which concern skills to generate

An output of the architecture decision, not a fixed list.

| Concern skill | Generated when | Wire when present |
|---|---|---|
| `backend` | server-side code exists | — |
| `database` | a persistent store was chosen | — |
| `frontend` | UI is in scope | `ui-ux-pro-max` (stack guidelines), `design-motion-principles` |
| `design-system` | UI is in scope | the visual lead(s) named in `DESIGN.md`, `design-motion-principles`, `frontend-design` |
| `qa` | class is not `throwaway` | `superpowers:test-driven-development`, `qa-tests`, `engineering:testing-strategy`, `webapp-testing` |
| `security` | class is not `throwaway`, and server-side code exists or the scope names accounts, payments, or personal data; or any compliance regime is active (for a `throwaway`, see the stop rule in "Generating the security skill") | `security-audit` (guidance mode per PR, full audit before a `product`'s first release), `/security-review` |
| `devops` | deployed anywhere | — |
| `gitflow` | always | — |
| `context-memory` | always | — |
| domain skills | architecture names bounded contexts | — |

A Go API with no UI gets backend, database, qa, security, devops, gitflow, context-memory —
and no frontend anything, and a `qa` skill with no e2e or UI/UX section. Generate the design-system skill even when thin, and name it exactly `design-system` (not after the design direction), so other skills and plans can name it: it owns
tokens, component inventory, and the visual rules that drift without a file to
hold them.

`frontend` and `design-system` are separate files because they change for
different reasons: one when the stack or data flow changes, the other when the
look does.

`dataviz` and niche skills stay opt-in — suggest them when the scope mentions
charts or analytics, do not wire them by default.

## Generating a skill

From `references/templates/skill.md`. Each generated skill contains:

- The binding architecture decisions it enforces
- Its boundaries and contracts
- The exact commands for this stack
- A **link** to the Forge stack reference for generic know-how — never inline it
- An empty `## Lessons` section

Then **load library lessons tagged `skill:<concern>`** for this project's stack —
`forge lessons list --tag skill:<concern> --stack <s> [--stack <s>]... --status confirmed --status observed`,
via the CLI the `store` skill describes. Pass one `--stack` for each stack tag
the architecture chose (language, framework, datastore: `--stack go --stack sqlite`).
`--stack` keeps lessons for those stacks, for `stack:any`, and lessons with no
stack tag, so a Go lesson never lands in a Python project. Seed the Lessons
section: `confirmed` as rules, `observed` as suggestions marked as such. End
each seeded line with its library id, `(library: <id>)`, so `/forge:lessons sync`
can later tell which library lessons a skill already holds. This is the point
where a new project inherits what every prior project learned.

## Generating the qa skill

From `references/templates/qa-skill.md`. The tests are decided by the scope, not
by the code — there is no code yet, which is the point: the test plan exists
before the first feature does.

- **Layers** — the runner, location, and command for each layer this stack has,
  from the architecture's stack. Check each location is inside its runner's
  include glob
- **Flow-to-test map** — one row per v1 core flow from the scope, each with the
  e2e spec that will cover it, status `planned`. Implementation plans pick their
  tests from this table
- **Binding rules** — one per architecture decision with a failure mode, naming
  the integration test that guards it
- **Riskiest assumptions** — one row per riskiest assumption in the scope,
  quoting it word for word, with what fails if it is wrong and the test that
  guards it. When no test can prove it (it depends on another team, say), name
  the test that limits the damage and the check made by hand before launch
- **UI/UX checks**, when UI is in scope — Playwright e2e plus the accessibility,
  keyboard, visual-regression, and reduced-motion checks from
  `references/qa/playwright.md`, at the breakpoints and themes `DESIGN.md` names,
  scaled by size class per `references/qa/testing.md`
- **Before the PR** — the commands, plus the review skills that are present

The `design-system` skill's review gate and the `qa` skill's UI/UX checks are
the same gate seen from two sides: design says what must hold, qa says how it is
tested. Write the checks once, in `qa`, and link to them from the design-system
skill.

## Generating the security skill

From `references/templates/security-skill.md`. Like `qa`, it exists before the
code does: the architecture already names the boundaries.

- **Trust boundaries** — one row per place less-trusted input enters, from the
  architecture: auth, tenant or user data, uploads, webhooks, outbound calls
  built from input, secrets, LLM input. Each with its rule
- **Binding rules** — the architecture decisions with a security consequence,
  each naming the `qa` integration test that guards it
- **Review before the PR** — detect what is installed and wire it, per
  `references/security/skills.md`: `security-audit` in guidance mode leads, then
  `/security-review`, then the built-in checklist. Say which path you took. For a
  `product`, add the full audit before the first release
- **Frameworks** — the technical tier from `references/security/frameworks.md`,
  the ASVS target level, and the SLSA build level target
- **Compliance in scope** — the regimes the user confirmed in the step below.
  Say which regimes are on and why. Write `None.` when no regime applies

**Confirm the regimes before you write the skill.** Read the scope's compliance
line and the architecture. A regime the scope names is on. For each regime that
only a data fact implies, write the regime and its reason, and ask the user to
keep or remove it. Record each answer in the scope's compliance line. Only the
regimes the scope names and the regimes the user keeps go in the skill.

When the class is `throwaway` and a regime is named or proposed, stop before you
generate any skill. Ask the user to reclassify the project or drop the regime.
Example: a throwaway CSV tool that would hold card numbers conflicts with PCI
DSS.

A static site with no server and no accounts gets no `security` skill: it has no
boundary to hold. An active compliance regime overrides this: a static site with
an EU contact form gets a `security` skill for GDPR.

### Refresh an existing security skill

A project built before the framework sections has a `security` skill without
`## Frameworks`. `/forge:review` reports it. Refresh it when the user asks or
accepts the review's offer:

1. When the scope doc has no compliance line, ask the compliance questions from
   `/forge:scope` and write the line.
2. Add `## Frameworks` and `## Compliance in scope` from the template, filled as
   above.
3. Add the supply chain row to `## Trust boundaries` when it is missing.
4. Keep `## Trust boundaries`, `## Binding rules`, and `## Lessons` as they are.

Change only the `security` skill and, when you record answers, the scope doc.

## Generating the design-system skill

From `references/templates/design-system-skill.md`, filled from `DESIGN.md`. A
`throwaway` with UI gets the template's accessibility floor and nothing else.

- **Binding rules** — the `DESIGN.md` non-negotiables, the token names (never
  raw values in components), and the motion lens weighting
- **Which skill leads what** — the per-surface leads from `DESIGN.md`, so a later
  session loads the right one instead of whichever it remembers. Name each skill
  by its installed name; when a lead is absent, point to the built-in rules in
  `references/design/skills.md`
- **Review gate** — what runs before a UI PR, from `DESIGN.md`. Wire what is
  present: the motion audit from `design-motion-principles`, the real-browser
  inspector from `taste-skill` for public pages, the UX checklist from
  `ui-ux-pro-max`, `design:accessibility-review`. State the fallback for each
  that is absent
- **Tokens file** — emit the tokens from `DESIGN.md` into the stack's native form
  (CSS variables, a Tailwind theme, a Swift/Kotlin theme) as the single source.
  This is the one piece of UI code the build phase writes, because every later
  component depends on it

Generated `SKILL.md` frontmatter must be valid YAML: quote the `description`
value, since a colon followed by a space inside an unquoted value breaks the
parse and the skill silently fails to load.

Generated content reads normally. Caveman mode applies to conversation, never to
a generated `SKILL.md` or `CLAUDE.md`.

## Scaffolded structure

- `.claude/skills/` — the generated concern skills. Every directory there holds a
  `SKILL.md`; when you merge or drop a planned skill (say, a domain skill folded
  into another), remove its directory too. An empty skill directory reads as a
  skill that failed to generate
- `docs/context/` — `status.md`, `decisions.md` seeded from the architecture doc,
  `README.md`
- `CLAUDE.md` — from `references/templates/claude-md.md`
- `DESIGN.md` — already written by the design phase; link it from `CLAUDE.md`,
  do not copy it
- `docs/forge/commands.json` — the commands `CLAUDE.md` lists, in a form CI and
  tools can run without parsing prose. Each value is one shell command run from
  the repo root; omit a key the project does not have:

  ```json
  { "install": "npm ci", "test": "npm test",
    "integration": "npm run test:integration", "e2e": "npx playwright test",
    "services": "Postgres 16 at DATABASE_URL" }
  ```

  - `test` is required and **passes on a fresh clone with only the stack's
    toolchain installed** — unit tests, and anything that brings its own
    dependencies (an embedded or in-memory store, a container the test starts).
    It is what an agent runs after every change, so it cannot depend on a
    service someone has to start first
  - `integration` holds the layers that need an external service; `services`
    says which, and CI provides them. Omit both when nothing needs a service
  - `e2e` exists exactly when Playwright does
  - `cleanup` exists exactly when a command, a test, or the harness starts a
    container (Docker, Podman, Compose, Testcontainers, the Playwright image). It
    removes **only this project's** containers, volumes, and images, and exits 0
    when there is nothing to remove. Recipe and rules:
    `references/qa/testing.md` → "Containers the tests start"

  Proving the harness runs means running these commands — at least `install`
  and `test` here, and the rest wherever the services and a browser exist. When
  `cleanup` exists, run it last, then confirm no container labelled
  `forge.project=<project>` is left (`docker ps -aq --filter label=forge.project=<project>`
  prints nothing)
- Fonts — when UI is in scope, the typefaces `DESIGN.md` names are bundled with
  the repo (`next/font/local` with the files committed, or an `@fontsource`
  package), never fetched from a font CDN at build time: a build that needs the
  network fails in offline CI and whenever the CDN hiccups
- Repo bones — `git init`, the branch model, a CI skeleton for the chosen stack
- Test harness — each layer's runner configured and **proven to run**: one
  trivial passing test per layer, executed, so the first real test lands in a
  harness known to collect it. When UI is in scope: `playwright.config.ts`, the
  auth setup project, one smoke spec that loads the app and runs an axe scan, and
  the pinned Playwright Docker image for visual baselines. CI runs every layer;
  e2e uploads its report and traces on failure

## Check the files on disk

Write each new file that you author with its own Write call. Tools can generate
their own files, such as a lockfile. Do not write many files in one shell
command: when that command is refused or fails, all of its files can be missing.

Do this check before the handoff, and again each time you resume a build. Do it
also when you think that nothing is left: run `ls` before you say so. Skip it
when the build stopped before it generated a skill.

1. List the path of every file that this phase must leave: the `SKILL.md` of each
   concern skill, `docs/context/status.md`, `docs/context/decisions.md`,
   `docs/context/README.md`, `CLAUDE.md`, `docs/forge/commands.json`, the package
   manifest, `.gitignore`, the CI workflow, and the harness files. When UI is in
   scope, add the tokens file, the entry page, and the font files that you
   commit (an `@fontsource` package has none). Add each file from a refused or
   failed command.
2. Run `ls` with all of these paths in one command. It names each missing path.
3. Write each missing file. Then run `ls` again, until no path is missing. When
   the write of a file is refused a second time, stop. Tell the user which files
   are missing and why.

Take the list of created files in your summary from this output, not from
memory. Do not say that the build is done while a path is missing.

## Optional skill detection

Detect, use when present, degrade when absent. **State which path you took.**

| Skill | Used for | Absent → |
|---|---|---|
| `superpowers` | planning, TDD, verification | terse built-in path |
| `caveman` | interaction token cost | normal prose |
| `context-mode` | reference reading | direct reads |
| `graphify` | codebase navigation, offered by /forge:adopt when tracked source files exceed adopt.graphThreshold (default 1,500) | omitted from generated CLAUDE.md unless the graph was built |
| `ui-ux-pro-max` | app UI, tokens, stack UI rules | built-in rules in `references/design/skills.md` |
| `taste-skill` | public pages, art direction | `ui-ux-pro-max`, then `frontend-design` |
| `design-motion-principles` | motion create + audit | the lens table in `references/design/skills.md` |
| `superpowers:test-driven-development` | test-first implementation | the `qa` skill's layers and map |
| `qa-tests` / `engineering:testing-strategy` | coverage review before PR | the checklist in `references/qa/testing.md` |
| `webapp-testing` or a Playwright MCP server | driving the running app interactively while writing e2e specs | write specs from the flow, run them headless |

Design skills only matter when UI is in scope. Their install commands are in
`references/design/skills.md` — offer them once, do not block on them.

## Adopt mode

`/forge:adopt` runs build one item at a time, on the branch `forge/adopt`. It
changes no application code. The as-built documents are the source of every
rule. Each rule below names the adopt item id it produces.

- Skip repo bones (`git init`, the branch model, a CI skeleton). Item `skill-gitflow` records the branch model the repo already uses.
- Generate each concern skill as above. Item `skill-<concern>` (for example `skill-backend`, `skill-qa`).
- Take each skill's rules from the as-built binding decisions, and its boundaries from real paths. Library lessons load by stack as above.
- Keep every existing skill in `.claude/skills/`.
- When a generated skill has the same concern as an existing skill, show it as a merge into that file for approval. Never replace the file.
- Run `/forge:lessons import` over the existing skills before the first `skill-*` item.
- Build the `qa` flow-to-test map from the confirmed flows. Item `skill-qa`.
- Name the existing spec that covers each flow. When a flow has no spec, the row says `missing`.
- Read the `security` boundaries from the code (auth middleware, webhook handlers, upload routes), each with its path. Item `skill-security`.
- Infer the data facts from the code (payment SDKs, personal data fields, health records, EU hosting). Propose each regime they imply, with its evidence path, for the user to confirm. Item `skill-security`.
- Do not scaffold a test harness. Write `docs/forge/commands.json` with the commands the survey proved. Item `commands`.
- Record a missing layer (no e2e, no integration) as a follow-up, not a scaffold. Item `status`.
- Keep the root `CLAUDE.md`. Add Forge's sections: session start, skills index, authority order, session end. Item `claude-md`.
- Ask before you add a line that contradicts an existing rule.
- Write no hook configuration: no hooks in `.claude/settings.json`, no `.forge.json`. The plugin's hooks already apply, and the review hold defaults to `warn`. Keep existing hooks.
- For a repo over the graph threshold, propose one folder-level `CLAUDE.md` per top-level package that has its own stack or boundary. Approve each one alone. Item `claude-md-<package>`.
- Seed `docs/context/` from the as-built architecture. Item `context`.
- Commit `docs/forge/` and `DESIGN.md` with item `docs`.
- When the graph was built, add its output folder (`graphify-out/`) to `.gitignore`. Item `gitignore`.
- Write `docs/context/status.md` last, with the follow-ups. Item `status`.
- In "Check the files on disk", check only the files of the current item, before you commit it.
- Skip **Handoff**. There is no implementation plan.

## Handoff

### Ask how the plan runs: parallel agents or one at a time

Before the plan is written, ask the user once whether its independent tasks
should run as **parallel agents** or **one at a time**. Skip the question when
`state.json` already holds an `execution` entry, for example in a resumed
session. Give the trade-off in two lines:

- **Parallel agents** finish independent work sooner. Each agent works in its
  own git worktree and branch, the agents use more of the plan's usage at once,
  and two tasks that touch the same files conflict at merge.
- **One at a time** is slower, but each task builds on the last one's merged
  result, and there is nothing to merge between agents.

Recommend one at a time for a `throwaway`, and for a `tool` whose first release
is a few tasks in one module. Recommend parallel agents when the first release
has independent work in separate modules or surfaces. Never start parallel
agents without an explicit yes. Record the answer in `docs/forge/state.json`:

```json
"execution": { "parallel": true, "maxAgents": 3, "decided": "<ISO timestamp>" }
```

`maxAgents` is the number of agents the user allows at once; it is 1 when
`parallel` is false.

When the answer is **parallel**, the plan must:

- Group the tasks into **waves**. Tasks in one wave share no files and do not
  wait for each other. A task that needs another's result goes in a later wave.
- Name the files each task changes, so the waves can be checked for overlap.
- Give one task each shared file that many tasks would otherwise edit: the
  schema and its migrations, lockfiles, shared types, `CLAUDE.md` and
  `docs/context/`.
- Run each agent in its own worktree and branch, merge a wave's branches
  before the next wave starts, and run the `qa` skill's test command after each
  merge.
- **Commit the build's output before the first wave**: `.claude/skills/`,
  `CLAUDE.md`, `docs/`, and the harness. A worktree is cut from a commit, so an
  agent in one sees only what is committed; uncommitted skills do not exist for it.
- **Tell each agent which skills to load.** A subagent starts with a fresh
  context: it does not inherit the skills this session loaded, and nothing makes
  it read one. Its prompt names the task's skills (see "Write the plan") and
  says to load them before it changes any file. `qa` is always one of them.
- Use `superpowers:dispatching-parallel-agents` or
  `superpowers:subagent-driven-development` to run the waves when present, or
  one subagent a task through the Agent tool when absent.

When the answer is **one at a time**, write the plan as usual.

### Write the plan

Invoke `superpowers:writing-plans` when present, or a built-in plan path when
absent. Say which, and pass it the `execution` choice.

Every task in the plan names the generated skills it needs, by the concern it
touches: `database` for a migration, `frontend` and `design-system` for a page,
`security` for a trust boundary, and `qa` always. Whoever runs the task, this
session or a subagent, loads those skills before writing code, so their rules
and lessons apply.

### Review the plan

After the plan is written, by `superpowers:writing-plans` or the built-in path,
run `/forge:review --plan` on it.

- Show its findings as it printed them, before the terminal step. `--plan`
  writes no marker, so the result text is all there is to show.
- A plan with a non-goal or a contradicted decision (verdict `misaligned`) goes
  back to the planner, not forward. Run `/forge:review --plan` again on the
  revised plan, and show that result before the terminal step.
- With parallel execution, run it on the whole plan before the first wave.

Showing the result is the terminal step — do not start implementing.
