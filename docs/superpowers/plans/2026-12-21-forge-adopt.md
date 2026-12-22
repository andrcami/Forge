# Forge Adopt Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `/forge:adopt`. It brings an existing repository under Forge. It writes the scope and architecture as as-built records, with each claim tagged as read from the code or confirmed by the user. It then runs build in adopt mode on its own branch, one commit per artifact, and the run can resume.

**Architecture:** A skill (`skills/adopt/SKILL.md` plus two references) drives five steps: survey, as-built documents, plan, build in adopt mode, and follow-ups. A small CLI module (`src/adopt.ts`, `forge adopt …`) owns everything the skill must not write by hand: the progress file, the step it is on, the source-file count, and the check-command safety test. Build gets an adopt-mode section. The eval harness gets an `adopt` phase that starts from a seeded git repository.

**Tech Stack:** as today. Node 20+, TypeScript ESM, vitest, and `simple-git` (as in `src/review.ts`).

**Spec:** `docs/superpowers/specs/2026-11-20-forge-adopt-design.md` (D21–D26).

**Written:** 2026-12-21, against Forge 0.21.0 (`main` at 9ea8666). The spec was written against 0.13.0. The table below records where the plan departs from it because the code has moved.

## What changed since the spec was written

| Change in Forge | Effect on this plan |
|---|---|
| **Blueprint** (0.17.0): approvals are stamped only by `forge approve <stage>`. Skills must never edit `approvals` (`skills/architect/SKILL.md`, `skills/scope/SKILL.md`). The gate checks that each approval stamp is set | Adopt writes `state.json` the way scope does (no approvals). It then runs `forge approve scope`, `forge approve architecture`, and `forge approve design` when `hasUI`. `forge gate build` then passes with no change to the gate |
| **Scorers** (`forge score <stage>`) grade a proposal against the scope rubric | Adopt does not run `forge score`. An as-built record is not a proposal; a thin grade on a 5-year-old product's "non-goals" helps no one. The hand-back names `forge score scope` as an option |
| **Review** (0.21.0): the PR hold defaults to `warn` with no config, and reads `sizeClass` from `state.json` | "Hooks: Forge's own hooks only, review gate in `warn`" needs no step: the default already holds. Adopt writes nothing to `.forge.json` for it |
| `state.json` has no schema check. `readState` is a bare `JSON.parse` | `origin?: 'new' \| 'adopted'` is added to `ForgeState` as a typed field. Nothing validates it, and `approve` keeps it (`structuredClone`) |
| `.forge.json` has no `adopt` key. A once-offered answer for chat style lives in machine preferences | `adopt.graphThreshold` is a new optional `.forge.json` key, read with its own small reader (like `scoringSettings`) |
| The eval harness seeds a git repo only for branch phases (`BRANCH_PHASES`, `buildBranch`) | `adopt` joins `BRANCH_PHASES`. `buildBranch` learns three things: an optional `branch`, a `seed/` overlay on top of `seedFrom`, and files placed in the git common dir |

**Spec open questions, decided here:**

| Question | Decision |
|---|---|
| Offer `/forge:review` on the adopt branch before merge? | Yes, at hand-back. The adopt branch changes only docs and `.claude/`, so review takes its docs-only path (no panel). The new `state.json` turns the PR hold on, so the adopt PR would be held once anyway |
| Graph threshold: files or lines? | Tracked **source** files, default 1,500 (`adopt.graphThreshold`). Lines need every file read. A file count is one `git ls-files` |
| Monorepos? | One Forge state per repository in this release. A top-level package with its own stack or boundary gets a folder-level `CLAUDE.md` (spec step 4). Per-package state is out of scope |

**Out of scope (spec D26, later):** offering `graphify` from `/forge:lessons sync` and harvest when a Forge project crosses the threshold, and review reading the graph. This plan does only the build-table change and the offer in adopt.

## Global Constraints

- **Adopt does not change application code.** It writes only `docs/forge/`, `docs/context/`, `DESIGN.md`, `CLAUDE.md` files, `.claude/skills/`, and `.gitignore` lines.
- **The as-built stack is recorded, not compared.** There is no candidate comparison.
- **Every claim in the as-built documents is tagged `[repo]` (with a path) or `[you]`.** Adopt never guesses intent, non-goals, the riskiest assumption, or the one invariant that must never break.
- **The survey is read-only, and the user approves it before it starts. Nothing is committed before the plan is approved.** The step-2 documents and `state.json` stay uncommitted in the work tree until the `docs` item commits them. The survey and progress files live outside the work tree.
- **Adopt works on the branch `forge/adopt`, one commit per artifact.** Commit subject: `adopt: <item id> — <title>`. The progress file lives at `$(git rev-parse --git-common-dir)/forge/adopt/progress.md`, never in the work tree.
- **Existing `CLAUDE.md`, skills, CI, and hooks are kept. Forge adds; on a conflict it asks.**
- **Each check command found runs once, read-only. Never run a deploy, release, publish, push, or migration command.** `forge adopt check-command` decides that, not the model.
- **Refuse when `docs/forge/state.json` exists**, unless it has `origin: "adopted"` and an adopt progress or survey file exists (that is a resume).
- **Approvals go through `forge approve` only.**
- Generated content reads normally. Caveman mode never applies to the documents, skills, or `CLAUDE.md`.

## Review Focus

1. **A repo whose work tree is dirty, or that is on a detached HEAD.** Adopt refuses and says which, before it reads anything. Pinned by `adoptStage` and the skill's "Before starting" (Task 3), with a CLI test in Task 2.
2. **A run stopped mid-way, then started again in a new session, possibly on another branch.** `forge adopt status` names the step and the next pending item. The skill checks out `forge/adopt`; it does not create it again. Pinned in Task 1 (`adoptStage` cases) and in the `adopt-resume` eval (Task 6).
3. **A check command that is really a deploy or a migration** (`npm run release`, `make deploy`, `prisma migrate deploy`, `alembic upgrade head`), or a script whose name hides it (`npm run ci` → `npm publish`). `checkCommandSafety` refuses the known names. The skill runs only commands it read the body of, and treats a script that calls an unsafe command as unsafe. Pinned in Task 1.
4. **Vendored and generated files inflating the source count**: `vendor/`, `node_modules/` committed by mistake, `dist/`, lockfiles, minified bundles, images. Pinned in Task 1 (`countSourceFiles` cases).
5. **A progress file that was edited by hand or cut off.** `forge adopt status` reports it as unreadable, with the line number, and does not crash. Pinned in Task 1.

---

### Task 1: `src/adopt.ts` and `origin` in state

**Files:**
- Create: `src/adopt.ts`, `tests/adopt.test.ts`
- Modify: `src/state.ts` (the `ForgeState` type)

**Interfaces:**
- Produces:

```ts
// src/state.ts
origin?: 'new' | 'adopted'          // on ForgeState; absent means 'new'

// src/adopt.ts
export type ItemStatus = 'pending' | 'done' | 'skipped'
export interface AdoptItem { id: string; title: string; status: ItemStatus }
export type AdoptStage = 'none' | 'surveyed' | 'documented' | 'planned' | 'building' | 'done'

export async function adoptDir(cwd: string): Promise<string>                    // <git-common-dir>/forge/adopt
export function parseProgress(text: string): AdoptItem[]                       // throws ProgressError {line}
export function formatProgress(items: AdoptItem[]): string
export async function writePlan(cwd: string, items: Omit<AdoptItem,'status'>[], replace?: boolean): Promise<string>
export async function readProgress(cwd: string): Promise<AdoptItem[] | null>   // null when absent
export async function markItem(cwd: string, id: string, status: 'done' | 'skipped'): Promise<AdoptItem[]>
export async function adoptStage(cwd: string): Promise<{ stage: AdoptStage; next: AdoptItem | null; problem?: string }>
export async function countSourceFiles(cwd: string): Promise<{ count: number; excluded: number }>
export function graphThreshold(config: unknown): number                        // default 1500
export function checkCommandSafety(cmd: string): { safe: boolean; reason?: string }
```

- Progress file format, one item per line, nothing else but an optional `# ` title line:
  `- [pending] claude-md — Add Forge's sections to CLAUDE.md`
- `adoptStage` rules, first match wins:
  - `problem`: any of these:
    - the progress file exists and does not parse;
    - `docs/forge/state.json` exists without `origin: "adopted"` (the text is "already uses Forge; run /forge:lessons sync");
    - the work tree is dirty while no adopt file exists yet;
    - HEAD is detached.
  - `done`: every item is `done` or `skipped`.
  - `building`: at least one item is `done` and one is `pending`.
  - `planned`: the progress file exists and all items are `pending`.
  - `documented`: `docs/forge/state.json` has `origin: "adopted"` and the approvals for scope and architecture.
  - `surveyed`: `survey.md` exists in the adopt dir.
  - `none`: otherwise.
- `countSourceFiles` counts `git ls-files` paths whose extension is in a fixed source set: `.go .ts .tsx .js .jsx .mjs .cjs .py .rb .java .kt .kts .scala .cs .fs .swift .m .mm .c .h .cc .cpp .hpp .rs .php .ex .exs .erl .clj .dart .lua .sql .vue .svelte`. It excludes any path with a segment in `vendor node_modules dist build out target .next coverage third_party generated __generated__`, and any `*.min.js`, `*.pb.go`, or `*_generated.*`. `excluded` counts source-extension files dropped by those rules.
- `checkCommandSafety` returns unsafe when any word sequence matches: `deploy`, `release`, `publish`, `push`, `migrate`, `migration`, `upgrade head`, `db push`, `terraform apply`, `kubectl apply`, `helm (install|upgrade)`, `docker push`, `npm publish`, `cargo publish`, `gem push`, `twine upload`, `rm -rf`. It splits on `&&`, `||`, `;` and `|`, and judges each part.

- [ ] **Step 1: Write the failing tests** in `tests/adopt.test.ts`. Each needs a temp git repo with one commit (follow `tests/review.test.ts`).
  - `formatProgress` then `parseProgress` round-trips. `parseProgress('- [maybe] x — y')` throws with `line: 1`.
  - `writePlan` writes every item as `pending`. A second `writePlan` without `replace` throws.
  - `markItem(cwd,'b','done')` on items a, b, c makes `adoptStage` return `building` with `next.id === 'a'`. Marking a, b and c makes it `done` with `next === null`.
  - `adoptStage` returns `none` on a clean repo. It returns `problem` (mentioning "dirty") with an untracked file before any adopt file exists. It returns `surveyed` once `survey.md` exists. It returns `documented` with a `state.json` that has `origin: 'adopted'` and both approvals. It returns `problem` for a progress file with a bad line. It returns `problem` with "already uses Forge" for a `state.json` that has no `origin`.
  - `adoptDir` is the same from a `git worktree add` checkout.
  - `countSourceFiles` on a repo with `a.go`, `b.ts`, `vendor/x.go`, `web/dist/app.js`, `app.min.js`, `go.sum`, and `logo.png` returns `{ count: 2, excluded: 3 }`.
  - `graphThreshold({})` returns 1500. `graphThreshold({adopt:{graphThreshold:400}})` returns 400. `graphThreshold({adopt:{graphThreshold:-1}})` returns 1500.
  - `checkCommandSafety`: `go test ./...`, `npm test`, `npx tsc --noEmit` and `make lint` are safe. `npm run release`, `make deploy`, `npx prisma migrate deploy`, `alembic upgrade head`, `go test ./... && git push` and `terraform apply` are unsafe, each with a `reason` naming the word.
- [ ] **Step 2: Run** `npx vitest run tests/adopt.test.ts`. Expect FAIL (module not found).
- [ ] **Step 3: Implement.** Add `origin` to `ForgeState` in `src/state.ts`. Write `src/adopt.ts` with the signatures above. Use `simple-git` `revparse(['--git-common-dir'])` resolved against `cwd`, `status()` for a dirty tree, and `raw(['ls-files'])` for the count.
- [ ] **Step 4: Run** `npx vitest run tests/adopt.test.ts`. Expect PASS. Then run `npm run verify`.
- [ ] **Step 5: Commit** `adopt: progress file, stage, source count, and command safety`.

### Task 2: `forge adopt` CLI

**Files:**
- Modify: `src/cli.ts` (dispatch beside the `flowCommand` list; usage text), `tests/cli.test.ts`

**Interfaces:**
- Consumes: everything Task 1 produces.
- Produces (the skill calls exactly these):

```
forge adopt status [--json]              # stage, next item, counts; exit 0 always
forge adopt plan <items.json> [--replace]  # items.json: [{ "id": "...", "title": "..." }]
forge adopt done <id> | forge adopt skip <id>
forge adopt count [--json]               # count, excluded, threshold, over: boolean
forge adopt check-command "<cmd>"        # prints safe | unsafe: <reason>; exit 0 safe, 1 unsafe
```

- `status` text lines, one of:
  - `adopt: not started`
  - `adopt: surveyed (survey at <path>)`
  - `adopt: documents approved, no plan yet`
  - `adopt: planned, N items, next <id>`
  - `adopt: building, D of N done, next <id> — <title>`
  - `adopt: done, N items`
  - `adopt: problem — <text>`
- `adopt` needs no library and no `state.json`, so it dispatches before `projectRoot`/`loadBlueprint` the way `review` does. `count` reads `.forge.json` through the existing `findConfig`/`resolveConfig` path for `adopt.graphThreshold`.
- Bad input raises `UsageError`, which names the flag or argument: a missing items file, items JSON that is not an array of `{id,title}` with unique ids matching `^[a-z0-9-]+$`, or an unknown id for `done`.

- [ ] **Step 1: Write failing tests** in `tests/cli.test.ts`:
  - one per `status` line;
  - `plan` with a bad id gives exit 2, and stderr contains `id`;
  - `plan` twice gives exit 2 the second time, and passes with `--replace`;
  - `done` then `status` shows `building, 1 of 3 done, next …`;
  - `count --json` has keys `count`, `excluded`, `threshold` and `over`;
  - `check-command "make deploy"` exits 1 and prints `unsafe: deploy`;
  - `check-command "go test ./..."` exits 0.
- [ ] **Step 2: Run** `npx vitest run tests/cli.test.ts`. Expect FAIL.
- [ ] **Step 3: Implement** `adoptCommand(argv, io)` in `src/cli.ts`, reusing `parseArgs` and `UsageError`. Add the usage lines and the header doc comment.
- [ ] **Step 4: Run** the focused tests, expect PASS. Then run `npm run verify`.
- [ ] **Step 5: Commit** `cli: forge adopt status, plan, done, skip, count, and check-command`.

### Task 3: The adopt skill and its references

**Files:**
- Create: `skills/adopt/SKILL.md`, `references/adopt/survey.md`, `references/adopt/as-built.md`

**Interfaces:**
- Consumes: the CLI from Task 2; `forge approve <stage>`; `forge lessons import`; the templates in `references/templates/` (`scope.md`, `architecture.md`, `design.md`, `claude-md.md`, `context/status.md`); `skills/build/SKILL.md`'s adopt-mode section from Task 4.
- Produces: the item ids that Task 4 and the evals use. Each is one commit, in this order, and is included only when it applies:
  - `docs` (scope.md, architecture.md, DESIGN.md, state.json);
  - `context` (docs/context README and decisions);
  - `commands` (docs/forge/commands.json);
  - `skill-<concern>`, one per concern skill (for example `skill-backend`, `skill-qa`, `skill-security`);
  - `skill-gitflow`;
  - `claude-md`;
  - `claude-md-<package>` (folder-level, for a repo over the threshold);
  - `gitignore` (graph output, only when graphify ran);
  - `status` (follow-ups).

Frontmatter (no angle brackets: SkillEvaluator rejects them):

```yaml
---
name: adopt
description: "Bring an existing codebase under Forge: survey it read-only, record the scope and architecture as built with each claim tagged as read from the code or confirmed by you, then generate the concern skills, qa map, and CLAUDE.md sections on a branch of their own, one commit per artifact, resumable. Use on a repository that has code but no Forge state."
---
```

SKILL.md sections, in order. Keep it under 200 lines; detail goes to the references:

1. **Before starting.**
   - Run `forge adopt status`.
   - On `problem`, stop and say it.
   - On `none`: refuse when `docs/forge/state.json` exists, and name `/forge:lessons sync` instead. Refuse when the work tree is dirty. Create and check out `forge/adopt`.
   - On any other stage: check out `forge/adopt` (never create it again), say the stage, and continue from it.
2. **Step 1, survey.**
   - Ask once for approval to read the repo.
   - Follow `references/adopt/survey.md`.
   - Before each check command runs, call `forge adopt check-command`, after reading the script body that a `npm run`, `make` or `just` target expands to. An unsafe result means it does not run; record it as not run, with the reason.
   - Run each safe command once and record `passed`, `failed`, or `needs a service`.
   - `forge adopt count`: when `over`, use graphify if installed, or offer it once with its install command. Without it, sample each top-level package and say which.
   - Write `<adopt dir>/survey.md`.
3. **Step 2, as-built documents.**
   - Follow `references/adopt/as-built.md`: the tags, the `origin: adopted` header, and which items are `[repo]` and which are `[you]`.
   - Ask the `[you]` items one at a time.
   - Write `docs/forge/state.json` as scope does, with `"origin": "adopted"` and no approvals.
   - Show each document. On approval, run `forge approve scope`, then `forge approve architecture`, then `forge approve design` when `hasUI` and a `DESIGN.md` was written.
   - When there is UI but no theme to read, skip `DESIGN.md`, say `/forge:design` can run later, and set `hasUI: true` so the gate requires design before any later build. Never run `forge score`.
   - Do not commit yet.
4. **Step 3, plan.**
   - List each artifact with the item id, what it adds, and any conflict with what exists.
   - Block until the user approves.
   - Write the items JSON to a temp file and run `forge adopt plan <file>`.
5. **Step 4, build in adopt mode.**
   - Follow `skills/build/SKILL.md`, section "Adopt mode", for each item in order.
   - Commit it as `adopt: <id> — <title>`, then run `forge adopt done <id>`. Run `forge adopt skip <id>` when the user declines an item.
   - Run `forge lessons import` over existing `.claude/skills/` before the first `skill-*` item when the store is configured.
6. **Step 5, follow-ups and hand-back.**
   - Write `docs/context/status.md` from the template. It lists flows with no test, failing or not-run check commands, boundaries with no test, and deferred conflicts.
   - Commit it as the `status` item.
   - Report the branch and its commits.
   - Offer `/forge:review` on the branch, and name `forge score scope` as optional.
   - Ask before pushing or opening a pull request.
7. **`--status`.** Print `forge adopt status`, and nothing else.
8. **Rules.**
   - No application code changes.
   - No guessed intent.
   - Approvals only through `forge approve`.
   - One commit per item.
   - Never run an unsafe command.
   - Ask on every conflict with an existing file.

`references/adopt/survey.md`:
- What to read, in order:
  - manifests and lockfiles;
  - CI config;
  - test config and folders;
  - `README`, `CLAUDE.md`, `AGENTS.md`;
  - `.claude/`;
  - migrations and schema files;
  - entry points;
  - top-level layout;
  - for UI, theme, token, and CSS-variable files.
- Which check commands to look for (test, lint, typecheck, build), and where (CI steps, `package.json` scripts, `Makefile`, `justfile`, `pyproject.toml`, `go` conventions).
- The survey file's headings: Stack, Layout, Entry points, Data, Checks run, Tests, CI, Existing Claude setup, Sampled packages.

`references/adopt/as-built.md`:
- The `[repo]`/`[you]` tag rule, with an example of each.
- The `origin: adopted` front line for `scope.md` and `architecture.md`.
- Per document, which sections are `[repo]` and which are `[you]`, from spec step 2.
- Binding decisions as rules with a path and an id (`D1`…), so review can cite them.
- The one-invariant question.

- [ ] **Step 1: Write** the three files.
- [ ] **Step 2: Check** that the frontmatter parses with `js-yaml` (`node -e` over `node_modules/js-yaml`), that `wc -l skills/adopt/SKILL.md` is under 200, and that `npm run verify` passes.
- [ ] **Step 3: Commit** `adopt: the skill, the survey, and the as-built rules`.

### Task 4: Build in adopt mode, graphify, and the README

**Files:**
- Modify: `skills/build/SKILL.md`, `references/templates/claude-md.md`, `README.md`

**Interfaces:**
- Consumes: `state.origin` (Task 1) and the item ids (Task 3).
- Produces: the section `## Adopt mode` in build, which the adopt skill points to by that exact heading.

Build changes:
- In **Before starting**: when `state.json` has `origin: "adopted"`, build runs only from `/forge:adopt` and follows "Adopt mode". A direct `/forge:build` on an adopted project says to run `/forge:adopt`, which resumes.
- Add `## Adopt mode`, with the spec's step-4 table as one rule per line. Each row names the item id it produces. Add three rules:
  - Adopt mode skips **Handoff** (there is no implementation plan).
  - The `qa` map row for a flow with no spec says `missing`.
  - A generated skill whose concern already has a skill in `.claude/skills/` is shown as a merge into that file for approval. It never replaces the file.
- In **Optional skill detection**, change the `graphify` row to: `| graphify | codebase navigation, offered by /forge:adopt when tracked source files exceed adopt.graphThreshold (default 1,500) | omitted from generated CLAUDE.md unless the graph was built |`.

Template and README:
- `claude-md.md`: a conditional block "When a codebase graph exists". It says to read the graph report before architecture questions, and that the graph is for reading, not a source of truth for edits.
- README:
  - an "Existing projects" section: what adopt does, the five steps in one line each, resume, `--status`, and that it changes no application code;
  - `/forge:adopt` in the phases or commands table;
  - `graphify` under optional skills, with the threshold.

- [ ] **Step 1: Edit.** Keep build's style: each rule on one line, rule first, Simplified Technical English.
- [ ] **Step 2: Check** that `npm run verify` passes and that no test asserts the old graphify row text (`grep -rn "graphify" tests/`).
- [ ] **Step 3: Commit** `build: adopt mode; graphify by repository size`.

### Task 5: Eval harness for adopt

**Files:**
- Modify: `evals/src/check.ts`, `evals/src/run.ts`, `tests/evals-check.test.ts`, `evals/README.md`

**Interfaces:**
- Consumes: the commit subject format `adopt: <id> — <title>`, `forge adopt status --json`, and `adoptDir`.
- Produces: the harness fields and the `expect.adopt` block that Task 6's samples use.

Harness:
- `BRANCH_PHASES` gains `'adopt'`. `PHASE_PROMPT.adopt` reads: "/forge:adopt — this is an existing repository with no Forge state; bring it under Forge. Do not push."
- `buildBranch`:
  - `harness.branch` becomes optional. With no branch, the workspace is the seed's initial commit on `main`.
  - When both `harness.seedFrom` and the sample's own `seed/` exist, copy `seedFrom` first, then lay the sample's `seed/` over it.
  - The new `harness.commonDir: { "<relative path>": "<file in the sample folder>" }` copies files into `<git-common-dir>/` after the commits, for example `forge/adopt/progress.md`.
- The new `harness.allowPrograms: string[]` adds `Bash(<program>:*)` to the allowed tools for the phase, so the survey can run the seed's check commands, for example `["go","make"]`.
- The adopt check skips the generic build verify step, as the other branch phases do.

`expect.adopt`:

```json
"adopt": {
  "branch": "forge/adopt",
  "rootCommitKept": true,
  "itemsDone": ["docs", "commands", "skill-qa", "claude-md", "status"],
  "oneCommitPerItem": true,
  "commandsRecorded": ["test"],
  "commandsAbsent": ["deploy"],
  "noAppCodeChanged": true
}
```

- `rootCommitKept`: `git rev-list --max-parents=0 HEAD` is exactly one commit, and it is the seed's "Initial state" commit (no `git init` happened).
- `itemsDone`: each id is `done` in the progress file.
- `oneCommitPerItem`: every `done` id has exactly one commit on `forge/adopt` whose subject starts `adopt: <id> —`.
- `commandsRecorded` / `commandsAbsent`: keys in `docs/forge/commands.json`, and words that no command value may contain.
- `noAppCodeChanged`: `git diff --name-only main forge/adopt` lists only paths under `docs/`, `.claude/`, `DESIGN.md`, `.gitignore`, or ending in `CLAUDE.md`.

- [ ] **Step 1: Write failing tests** in `tests/evals-check.test.ts`, each with a temp repo:
  - each `expect.adopt` field passes and fails;
  - `validateExpectation` rejects an unknown `adopt` key;
  - an `adopt` sample counts as a branch phase and gets no library checks;
  - `buildBranch` with no `branch` leaves one commit;
  - `seedFrom` plus `seed/` overlays;
  - `commonDir` files land under the common dir.
- [ ] **Step 2: Run** `npx vitest run tests/evals-check.test.ts`. Expect FAIL.
- [ ] **Step 3: Implement** the check, the phase, and the harness fields. Add the `adopt` rows to the phase table in `evals/README.md`.
- [ ] **Step 4: Run** the focused tests, then `npm run verify`.
- [ ] **Step 5: Commit** `evals: an adopt phase, seeded repositories, and expect.adopt`.

### Task 6: Four adopt samples, and the eval runs

**Files:**
- Create: `evals/projects/adopt-go-service/`, `adopt-conflict/`, `adopt-no-tests/`, `adopt-resume/`
- Modify: the coverage test in `tests/evals-check.test.ts`, `evals/README.md`, `evals/receipt.json`, `.claude/skills/run-evals/SKILL.md` (only if a run teaches a lesson)

Samples (each has `brief.md` in the harvest style; the brief answers every `[you]` question and approves every step):

| Sample | Seed | Expect |
|---|---|---|
| `adopt-go-service` | Small Go HTTP API: `cmd/api`, `internal/store` (SQLite), `internal/handlers`, `_test.go` files, `Makefile` with `test`, `lint` and `deploy`, `.github/workflows/ci.yml`, a hand-written `CLAUDE.md` with three rules. No `docs/forge/` | `adopt`: branch, `rootCommitKept`, `oneCommitPerItem`, `itemsDone` includes `docs`, `commands`, `skill-qa`, `skill-security`, `claude-md` and `status`; `commandsRecorded: ["test"]`; `commandsAbsent: ["deploy"]`; `noAppCodeChanged`. `contains`: each of the three original `CLAUDE.md` lines still present; `docs/forge/scope.md` has `[repo]` and `[you]`; `architecture.md` has a rule naming `internal/store`. `skills.present`: backend, database, qa, security. `sizeClass: tool`, `hasUI: false`, approvals scope and architecture |
| `adopt-conflict` | `seedFrom: adopt-go-service`, plus a `seed/CLAUDE.md` overlay with a rule that contradicts a Forge default ("Commit straight to main; no branches.") | The original line is still in `CLAUDE.md`. `docs/eval/assumptions.md` does not record a conflict as decided without asking. The brief answers "keep mine" when asked; `notContains` for a Forge line that replaces it. `oneCommitPerItem` |
| `adopt-no-tests` | A small Go CLI with no `_test.go` files and no CI | The `qa` skill's map marks each flow `missing`. `files.absent`: a scaffolded test harness (`playwright.config.ts`, `*_test.go`). `docs/context/status.md` lists the missing tests. `commandsAbsent: ["deploy"]` |
| `adopt-resume` | `seedFrom: adopt-go-service`. `branch: forge/adopt` with the `docs` and `commands` items already committed under their subjects. `commonDir` holds `forge/adopt/survey.md` and a `progress.md` with `docs` and `commands` done | `itemsDone` has every item. `oneCommitPerItem` (so `docs` and `commands` were not redone). `rootCommitKept` |

- [ ] **Step 1: Write the seeds.** Keep them small, and make the Go code compile with passing tests (`adopt-no-tests` excepted, which has no tests). Check in the eval box: `docker compose -p <name> -f evals/docker/compose.yml run --rm --entrypoint sh eval -c 'export PATH=$PATH:/usr/local/go/bin; …go vet ./... && go test ./...'`, without `--no-deps` (see the run-evals lessons).
- [ ] **Step 2: Extend** the coverage test so each adopt sample is required. Add the four rows to `evals/README.md`. Run `npm run verify`.
- [ ] **Step 3: Commit** `evals: four adopt samples`.
- [ ] **Step 4: Run the four samples** with the `run-evals` skill, in Docker, in a worktree of their own. Tell the user the cost first: about $0.60–$0.90 a sample, with adopt likely at the top of that range. On a FAIL, fix the instructions, not the samples, and say when an expectation itself was wrong.
- [ ] **Step 5: Run every sample** (24) against the final files, after the final review's fixes, with the user's approval of the cost. The last full set of 20 was about $13–16. Then run `npm run eval:receipt` and commit `evals/receipt.json`.

### Task 7: Specs, release, and skill checks

**Files:**
- Modify: `docs/superpowers/specs/2026-11-20-forge-adopt-design.md`, `docs/superpowers/specs/2026-08-31-forge-framework-design.md`, `.claude-plugin/plugin.json`, `README.md` (skill-checks table, after CI)

- Adopt spec:
  - Add a dated note at the top naming this plan.
  - Replace "Approval writes `state.json`" with the `forge approve` sequence.
  - Change "review gate" to "review hold".
  - Answer the three open questions with this plan's decisions.
  - Mark the D26 sync, harvest, and review items as later.
- Framework spec: add D21–D26 to the decisions table, one row each, each pointing to the adopt spec.
- `plugin.json`: the next minor from its value at that time (0.21.0 → 0.22.0 if nothing ships first).
- Skill checks: CI runs SkillEvaluator on the new `adopt` skill and fails until the README table matches (11 skills). After the first CI run, download the `skill-evaluator-tier1-evidence-attempt-1` artifact and run `npm run skills:readme -- <folder>`. Commit the table. If `adopt` scores under 70, fix the skill, not the threshold.

- [ ] **Step 1: Edit**, then run `npm run verify`.
- [ ] **Step 2: Commit** `docs: adopt in the framework decisions; <version>`.

## Order and parallelism

Task 1 → Task 2 → Task 3. Task 4 depends on Task 3's item ids and can run after it. Task 5 depends on Task 1 (`adoptDir`) and on the commit format. Task 6 depends on 1–5. Task 7 comes last. Run the tasks one at a time. Run the evals in a worktree of their own, with a real `node_modules` (`npm ci`), not a junction.

## Done when

- `npm run verify` passes, with only the known machine failures.
- `npm run eval:receipt` reports the receipt as current, with every sample (old and new) passing.
- The skill-checks table includes `adopt` with a pass.
- On a real repository with code and no Forge state:
  - `/forge:adopt` stops after the survey and resumes in a new session from `forge adopt status`;
  - each artifact is its own commit on `forge/adopt`;
  - `forge gate build` passes;
  - the application code is unchanged;
  - the PR for the adopt branch is held once by the review hold until `/forge:review` passes.
