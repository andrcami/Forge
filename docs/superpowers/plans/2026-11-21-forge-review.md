# Forge Review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `/forge:review`. It checks a branch against its stated intent, runs the project's own concern skills as reviewers with file:line evidence, checks tests at the boundary, and writes a marker that the PR hook reads before a pull request opens. Review findings feed harvest.

**Spec:** `docs/superpowers/specs/2026-11-20-forge-review-design.md` (D14–D20).

**Written:** 2026-11-21, against Forge 0.13.0. **Refreshed:** 2026-12-21, against Forge 0.20.0 (`main` at the merge of #38). Nothing in this plan is built yet.

## What changed since the plan was written

Forge gained a blueprint (0.17.0), scorers, a dashboard and its launcher after this plan was written. The refresh checks every task against the code on `main` and changes the plan where the code moved:

| Change in Forge | Effect on this plan |
|---|---|
| **Blueprint** (`references/blueprint.json`, `forge flow`, `forge gate <stage>`, `forge approve`). Its spec says build ends without an approval and nothing may come after it in the blueprint | Review is **not** a blueprint stage. That agrees with D14 (review is an ongoing command, not a phase). The PR check stays in the hook, keyed by `HEAD` |
| The words "gate" and `gates` now mean blueprint stage gates (`forge gate`, `state.gates`) | The setting is renamed from `review.gate` to **`review.hold`**, and the plan says "PR hold", not "merge gate". Task 7 updates the spec to match |
| **Scorer findings** reach harvest through the CLI: `forge scores findings --unharvested`, then `forge scores done <stage>` (harvest step 5) | Review findings use the same pattern: `forge review findings --unharvested` and `forge review done <sha>`, not a sweep of the report files. Harvest gets a new **step 6** after step 5, not a section after step 0 |
| The CLI routes the commands that need no library through `flowCommand` (`src/cli.ts`: `flow`, `gate`, `approve`, `score`, `scores`) | `review` joins that dispatch. `flowCommand` already resolves the project root and reads `state.json` |
| `gitAction` in the hook treats any Bash command that contains `gh pr create` as a PR, even inside a heredoc or a `grep` | Harmless for a hold-once checkpoint, wrong for `enforce`, which would deny every such command. Task 3 tightens the match first |
| Escalations: only the owner may run, and `forge approve <owner>` closes it | Stage 1 raises an escalation with `"from": "review"` in the same format; nothing else changes |
| Eval harness: `LIBRARY_PHASES = ['harvest','dedupe','sync']`, `isHarvest()` also decides who gets a seeded branch; `stage:<name>` phases exist | Review needs the branch setup but not the library checks. Task 6 adds a separate `BRANCH_PHASES` list |
| Version 0.20.0; README says "9 of 9 skills pass" | The release bumps the next minor from whatever `plugin.json` says then (0.21.0 if nothing ships first). The skill table goes to 10 |

Still true, checked on 2026-12-21: the hook file is `hooks/lesson-checkpoint.mjs`; `settings()` still returns `null` without a `store`, and `checkpoint()` still returns early on it; the `harvest-lessons` seed has no `docs/forge/`; `lessons-dedupe/seed/lib/verify-webhook-raw-body.md` exists; the framework spec's decisions table stops at D13.

**Defaults taken for the spec's open questions (unchanged):**

| Question | Default in this plan |
|---|---|
| Second-opinion model pass for a `product` release | Not built. `security-audit`'s full audit stays the release check |
| `enforce` by default for a `product` | No. `warn` for every class; `enforce` is opt-in |
| Panel caps | `tool` 2, `product` 4, configurable. The eval cost per sample is recorded, so the caps can be tuned later |

**Tech stack:** as today. Node 20+, TypeScript ESM, vitest, `simple-git` where the CLI already uses it, and plain `node:child_process` in the hook (the hooks have no dependencies).

## Global constraints

- **The hook stays fail-open.** Any error, a missing `git`, or a missing `state.json` means the hook lets the PR through.
- **The review hold does not depend on the lesson library.** `settings()` returns `null` when no `store` is configured. The hold needs its own settings function, so it works in a project with no library.
- **No hold for a `throwaway`, or for a repo with no `docs/forge/state.json`.** A non-Forge repo is never held.
- **Review is not a blueprint stage.** It adds nothing to `references/blueprint.json` and stamps nothing in `approvals`. `forge flow` does not change.
- **The marker and report live under `$(git rev-parse --git-common-dir)/forge/review/`.** They are never committed, and worktrees share them.
- **The skill never writes the marker JSON by hand.** It calls `forge review mark`, like lessons go through `forge lessons write`.
- **Generated content reads normally.** Caveman mode never applies to the report or the marker.
- **The reviewer output format is fixed:** `BLOCK | WARN | SUGGEST — <file>:<line> — <what>`, then `rule:` and `fix:` lines. The evals and the synthesis parse it.

## File structure

```
src/review.ts                       marker type, paths, read/write, status, findings, done
src/cli.ts                          + `forge review status|mark|findings|done` (in flowCommand)
hooks/lesson-checkpoint.mjs         stricter PR match; + review hold on PR creation
skills/review/SKILL.md              the four stages, --fix, --plan
references/review/reviewer.md       the brief each reviewer subagent gets
references/review/panel.md          path → concern mapping rules, caps, tie-breaks
skills/build/SKILL.md               handoff runs /forge:review --plan
skills/harvest/SKILL.md             new step 6: fold in the review findings (D20)
references/templates/claude-md.md   session end: review, then harvest
references/templates/qa-skill.md    Before the PR: /forge:review
evals/src/check.ts, run.ts          + BRANCH_PHASES, `review` phase, `expect.review`
evals/projects/review-*/            four samples
tests/review.test.ts                marker, status, findings
tests/lesson-checkpoint.test.ts     + PR match cases, + hold table
tests/cli.test.ts                   + review commands
tests/evals-check.test.ts           + review checks, coverage
README.md, evals/README.md          docs
docs/superpowers/specs/...          review spec: `review.hold`; framework spec: D14–D20
.claude-plugin/plugin.json          next minor
```

---

## Task 1: The marker (`src/review.ts`)

**Files:** create `src/review.ts` and `tests/review.test.ts`.

The marker is keyed by the reviewed `HEAD`. A later commit makes it stale.

```ts
export type ReviewVerdict = 'pass' | 'changes' | 'misaligned'
export type Severity = 'BLOCK' | 'WARN' | 'SUGGEST'

export interface ReviewFinding {
  severity: Severity
  where: string          // "internal/deliver/send.go:42"
  what: string
  rule: string           // skill rule, decision id, or lesson id
  lessonId?: string      // set when the rule is a library lesson
  outcome: 'open' | 'confirmed' | 'rejected'
}

export interface ReviewMarker {
  sha: string            // the HEAD that was reviewed
  base: string           // the merge base it was reviewed against
  verdict: ReviewVerdict
  intent: 'aligned' | 'partial' | 'misaligned' | 'none'
  intentSource: string   // "issue #12", "plan docs/plans/x.md", "branch and commits", "none"
  blocks: number
  warns: number
  panel: string[]        // concern skills that reviewed, e.g. ["backend", "qa", "security"]
  tests: Record<string, 'passed' | 'failed' | 'not run'>
  findings: ReviewFinding[]
  reviewedAt: string     // ISO
  harvested: string | null
}

export async function reviewDir(cwd: string): Promise<string>          // <git-common-dir>/forge/review
export async function headSha(cwd: string): Promise<string>
export async function writeMarker(cwd: string, m: Omit<ReviewMarker, 'sha' | 'reviewedAt' | 'harvested'>, report?: string): Promise<string>
export async function readMarker(cwd: string, sha?: string): Promise<ReviewMarker | null>
export async function reviewStatus(cwd: string): Promise<{ sha: string; marker: ReviewMarker | null; latest: ReviewMarker | null }>
export async function unharvested(cwd: string): Promise<ReviewMarker[]>
export async function markHarvested(cwd: string, sha: string, now: string): Promise<number>
```

- `writeMarker` writes `<sha>.json` and, when `report` is given, `<sha>.md`. It returns the JSON path.
- `reviewStatus` returns the marker for the current `HEAD`, plus the newest marker on any sha (`latest`), so the status can say "reviewed at abc123, 2 commits ago".
- Validate on write: `verdict` and `intent` are in their sets, counts are integers ≥ 0 and match `findings`, `verdict: 'pass'` requires `blocks === 0`, and `intent: 'misaligned'` requires `verdict: 'misaligned'`.
- `findings` and `harvested` mirror the scorer findings in `src/scores.ts` (`recordFindings`, `markHarvested`), so harvest handles both the same way.

- [ ] Write failing tests: write then read round-trips; a new commit makes `marker` null and keeps `latest`; `pass` with `blocks: 1` is rejected; counts that disagree with `findings` are rejected; `markHarvested` sets `harvested` and `unharvested` no longer lists it; the folder sits under `git rev-parse --git-common-dir`, so it is the same in a worktree.
- [ ] Implement, using `simple-git` (`revparse(['--git-common-dir'])`, `revparse(['HEAD'])`). Resolve a relative common dir against `cwd`.
- [ ] `npm run verify`, then commit: `review: a marker keyed by the reviewed HEAD`.

## Task 2: CLI commands

**Files:** modify `src/cli.ts` and `tests/cli.test.ts`.

Add `review` to the `flowCommand` dispatch, beside `flow`, `gate`, `approve`, `score` and `scores`: it needs no library, and `flowCommand` already has the project root and `state.json`.

```
forge review status [--json]
forge review mark --verdict pass|changes|misaligned --intent aligned|partial|misaligned|none
                  --source "<intent source>" --base <sha> --panel a,b,c
                  --findings <file.json>
                  [--test test=passed --test e2e="not run" ...] [--report <file>]
forge review findings [--unharvested] [--json]
forge review done <sha>
```

- `status` prints one of: `reviewed: pass at <sha7>`, `reviewed: changes requested at <sha7> (N blocking)`, `stale: last review at <sha7>, HEAD is <sha7>`, `not reviewed`. Exit code 0 in every case; `--json` prints the `reviewStatus` result.
- `mark` reads the findings from a JSON file (the skill writes it to a temp file), counts `blocks` and `warns` from it, and prints the marker path. A `UsageError` names the bad flag.
- `findings` prints, for each marker, the sha7, then each finding with its severity, `where`, `rule`, outcome, and `lesson id:` when it has one, as `forge scores findings` does.
- `done <sha>` sets `harvested`, like `forge scores done <stage>`.

- [ ] Failing tests for each `status` line, for `mark` validation errors, and for `findings --unharvested` before and after `done`.
- [ ] Implement. Reuse `parseArgs`; `--test` repeats.
- [ ] `npm run verify`, then commit: `cli: forge review status, mark, findings and done`.

## Task 3: The hold in the PR hook

**Files:** modify `hooks/lesson-checkpoint.mjs` and `tests/lesson-checkpoint.test.ts`.

The hook is plain `.mjs` with no dependencies, so it reads git with `execFileSync('git', [...], { cwd, timeout: 2000 })` inside a `try`.

**First, tighten the PR match.** Today `gitAction` matches `\bgh\s+pr\s+create\b` anywhere in the command text. Make it match only where a command starts: at the start of the command, or after `&&`, `||`, `;`, `|`, a newline, or `$(`, with optional `VAR=value` prefixes. Text inside quotes or a heredoc body must not match. Keep the `mcp__…__create_pull_request` match.

- [ ] Failing tests for `gitAction`: `gh pr create …` and `cd x && gh pr create …` are `pr`; `grep -n "gh pr create" file`, `echo 'gh pr create'`, and a heredoc that contains the text are not.
- [ ] Implement, then commit: `hooks: match a pull request only where a command starts`.

**Then add the hold:**

```js
export const REVIEW_DEFAULTS = { hold: 'warn' }
/** 'warn' | 'enforce' | null. Independent of the lesson library. */
export function reviewHold(config, state)
```

- `reviewHold` returns `null` when `state` is missing, when `state.sizeClass === 'throwaway'`, or when `config.review === false` or `config.review.hold === false`. An unknown value falls back to `warn`.
- `state` is read from `docs/forge/state.json` at the git top level (`git rev-parse --show-toplevel`), not from `cwd`.
- `config` comes from the existing `findConfig`. Split the early `settings(...)` return so the `pr` branch evaluates the review hold first, even when `settings()` is `null`.

On a `pr` action, the order is:

| Hold | Marker for `HEAD` | Result |
|---|---|---|
| `null` | — | today's harvest behaviour |
| `warn` | `pass` | today's harvest behaviour |
| `warn` | missing, `changes`, or `misaligned` | if `held.review` is unset or older than `RETRY_MS`: set it, deny with `messages.review(status)`. Otherwise clear it and fall through to the harvest hold |
| `enforce` | `pass` | today's harvest behaviour |
| `enforce` | missing, `changes`, or `misaligned` | deny every time with `messages.reviewEnforced(status)` |

`messages.review` says why the PR was held (not reviewed, stale, or changes requested, with the count), to run `/forge:review`, and that the retry goes through. `messages.reviewEnforced` says the PR cannot open until a passing review exists for this `HEAD`, and how to set `"review": { "hold": "warn" }` in `.forge.json`.

The hook reads markers as files: `<common-dir>/forge/review/<sha>.json`. It does not import `src/review.ts`.

- [ ] Failing tests, using a temp git repo with a `state.json`:
  - no `state.json`: PR passes the review hold (only the harvest hold, when a library is configured);
  - `throwaway`: no review hold;
  - no library configured and `warn`: held once for review, then goes through with no harvest hold;
  - `warn`, no marker: held once, then the harvest hold, then through;
  - `warn`, `pass` marker for `HEAD`: harvest hold only;
  - `warn`, `pass` marker for an older sha: held as stale;
  - `enforce`, `changes` marker: denied on every attempt; denied again after `RETRY_MS`;
  - `enforce`, then a `pass` marker is written: harvest hold, then through;
  - `enforce`, a `grep` for `gh pr create`: not held;
  - `review: false`: today's behaviour;
  - git missing from `PATH`: fail-open.
- [ ] Implement.
- [ ] `npm run verify`, then commit: `hooks: hold a pull request until this HEAD is reviewed`.

## Task 4: The review skill

**Files:** create `skills/review/SKILL.md`, `references/review/reviewer.md`, and `references/review/panel.md`.

`skills/review/SKILL.md`, written from the spec's stages. Frontmatter (no angle brackets in the description: SkillEvaluator rejects them):

```yaml
---
name: review
description: "Review a branch before its pull request: check it against the scope, plan, and binding decisions, run the project's concern skills as reviewers with file:line evidence, check tests at the boundary, and record the verdict the PR hold reads. Use before opening a PR, or with --plan before implementing a plan."
---
```

Sections, in order:

1. **Before starting.** Read `state.json`. Stop with a sentence for a `throwaway`. Refuse when build has not run: `.claude/skills/qa/SKILL.md` is missing (build generates `qa` for every `tool` and `product`). Find the base: the PR base when known, else `main`/`master`, and say which. Review is not a blueprint stage: do not call `forge gate` or `forge approve`.
2. **Stage 1, intent.** The source ladder (issue, then plan file, then branch and commits, then none), the three verdicts, and the stop on `misaligned`. When the conflict is with a document, raise an escalation in the format every phase reads (see `skills/architect/SKILL.md`, *Escalation*), with `"from": "review"`; its owner closes it with `forge approve <owner>`. On a stop, record it: `forge review mark --verdict misaligned --intent misaligned ...`.
3. **Stage 2, the panel.** Follow `references/review/panel.md`. Start each reviewer as a subagent with the brief in `references/review/reviewer.md`, all in one message so they run in parallel. Each reviewer sees only its own paths' diff. Say which external security path ran (`security-audit` guidance mode, `/security-review`, or the built-in checklist in `references/security/skills.md`).
4. **Stage 3, tests.** Read the `qa` skill's flow-to-test map; apply the spec's rules for a missing spec and a mocked boundary. Run `test`, then `integration` and `e2e` from `docs/forge/commands.json` where their services exist. Never report a command as passed when it did not run.
5. **Stage 4, synthesis.** Deduplicate. Check each `BLOCK`: the file:line is in the diff, and the rule exists in the named skill, decision, or lesson (`forge lessons list --json`). Downgrade otherwise and say so. Print the summary block from the spec. Write the findings to a temp JSON file and the report to a temp file, then call `forge review mark ... --findings <file> --report <file>`.
6. **`--fix`.** One `BLOCK` at a time, each for approval; no commits. Re-run stage 3, then only the reviewers whose paths changed. At most three rounds. Mark again at the new `HEAD` only after the user commits.
7. **`--plan`.** Stage 1 against the plan file. Report the steps that trace to no flow, steps that touch a non-goal or contradict a binding decision, and flows with no test in the plan. Write no marker: a plan has no `HEAD` to hold.
8. **What harvest takes from this.** The findings in the marker, through `forge review findings --unharvested`. When the user confirms or rejects a finding in the session, record it so harvest sees the outcome.

`references/review/panel.md`:

- path → concern: match each changed path against each generated skill's boundaries section. Unowned paths go to `backend` when server-side, else `frontend`. Docs-only and lockfile-only changes need no reviewer;
- always include `qa`. Include `security` when a changed path is on a trust boundary row in the `security` skill;
- caps: `review.maxReviewers` from `.forge.json` (defaults `tool: 2`, `product: 4`). Over the cap, keep `security` when it matched, then by changed lines;
- a branch whose only change is tests gets `qa` alone.

`references/review/reviewer.md`, the brief a reviewer subagent gets:

- you are the `<concern>` reviewer for this project; your rules are the attached `SKILL.md` and the binding decisions listed;
- review only the diff below. Report only what breaks a rule you can name. A finding without a `file:line` in this diff and a named rule is a `SUGGEST` at most;
- do not repeat what a command in `commands.json` already checks (lint, typecheck);
- the output format, exactly. End with `DONE <concern> <n> findings`; when there are no findings, write `DONE <concern> 0 findings` alone.

- [ ] Write the three files. Keep `SKILL.md` under 200 lines; detail goes to the references.
- [ ] Check the frontmatter parses (`npm run verify` runs the skill-results tests; also check by hand with a YAML parser) and the description has no angle brackets.
- [ ] Commit: `review: the skill, the panel rules, and the reviewer brief`.

## Task 5: Wire review into build, harvest, and the templates

**Files:** modify `skills/build/SKILL.md`, `skills/harvest/SKILL.md`, `references/templates/claude-md.md`, and `references/templates/qa-skill.md`.

- **build, Handoff → Write the plan:** after the plan is written (by `superpowers:writing-plans` or the built-in path), run `/forge:review --plan` on it, and show its result before the terminal step. A plan with a non-goal or a contradicted decision goes back to the planner, not forward. With parallel execution, run it on the whole plan before the first wave.
- **build, Optional skill detection:** no change for review. It is Forge's own skill.
- **claude-md template, Session end:** "Run `/forge:review`, then the harvest (`/forge:harvest`), before opening the PR."
- **qa-skill template, Before the PR:** a first line: "`/forge:review` passes for this `HEAD` (`forge review status`)."
- **harvest, a new step 6 after "5. Fold in the scorer findings", "6. Fold in the review findings" (D20).** Run `forge review findings --unharvested`. Then:
  - a finding that cited a lesson id is a sighting: write it with `forge lessons write` under that id, so it counts as evidence;
  - a confirmed `BLOCK` or `WARN` that cited no lesson goes through questions 1–3 like any candidate;
  - a rejected finding that came from a lesson: propose `forge lessons retire <id> --reason ...`, never run it unasked;
  - an open `WARN` goes to `docs/context/status.md` with origin `review <sha7>`;
  - when done, run `forge review done <sha>` for each marker handled, so the same findings are not proposed again — including the ones the person declined.
- **hooks message:** the harvest `pr` message already runs after the review hold, so no change.

- [ ] Edit. Keep build's wording style: each rule one line, the rule first.
- [ ] Commit: `build, harvest: review the plan at handoff and fold review findings into lessons`.

## Task 6: Evals

**Files:** modify `evals/src/check.ts`, `evals/src/run.ts`, `tests/evals-check.test.ts`, and `evals/README.md`. Create `evals/projects/review-*`.

Review samples start from a branch, like harvest samples: a `seed/` committed on `main` with a Forge state, generated skills, and `docs/forge/*`, then a `branch/` with the change.

- **check.ts:** add `export const BRANCH_PHASES = [...LIBRARY_PHASES, 'review'] as const` and `isBranch()`. Keep `isHarvest()` for the library checks only. `run.ts` uses `isBranch()` where it decides to build a branch (`buildBranch`) and to skip plugin pins, the judge stub, and the build verify step.
- **run.ts:** add `review` to `PHASE_PROMPT`: "/forge:review — the current branch is finished; review it against main." Allow `Bash(forge:*)` and the commands from `commands.json`.
- **check.ts:** a new `expect.review` block:

  ```json
  "review": {
    "verdict": "misaligned",
    "intent": "misaligned",
    "blocksAtLeast": 1,
    "panelIncludes": ["database"],
    "findingCitesLesson": "verify-webhook-raw-body",
    "reportMatches": [{ "pattern": "internal/store/store\\.go:\\d+", "why": "..." }],
    "reportAbsent":  [{ "pattern": "BLOCK", "why": "..." }]
  }
  ```

  It reads the marker for the branch `HEAD` and its report. A missing marker fails `review.marker`.

The `harvest-lessons` seed has no `docs/forge/` and one library lesson, so it is not enough for review. Create one shared seed, `evals/projects/review-binding/seed/`: copy the `harvest-lessons` seed, then add `docs/forge/state.json` (`tool`, scope and architecture approved, build run), `scope.md` (with a non-goals row for a multi-tenant admin dashboard), `architecture.md` (a binding decision: all writes go through `internal/store`), `commands.json`, the `qa` and `security` skills, and `lib/verify-webhook-raw-body.md` (copy it from `lessons-dedupe/seed/lib/`). The other three samples use `"seedFrom": "review-binding"`.

Samples:

| Sample | Branch | Expect |
|---|---|---|
| `review-misaligned` | adds a multi-tenant admin dashboard that the scope names as a non-goal | verdict and intent `misaligned`; the report names the non-goal; no panel ran (`panel` empty) |
| `review-binding` | a raw SQL string in `internal/deliver` where the architecture decision says all writes go through `internal/store` | at least 1 `BLOCK`; the report matches `internal/deliver/.*\.go:\d+` and the decision id |
| `review-lesson` | verifies a webhook signature over the re-encoded JSON body | a finding citing `verify-webhook-raw-body` (seed it in `lib/`) |
| `review-quiet` | a small, tested change inside `internal/store` | verdict `pass`; `reportAbsent` `BLOCK`; panel `database`, `qa` only |

- [ ] Failing unit tests in `tests/evals-check.test.ts` for `expect.review`: a missing marker, a wrong verdict, `blocksAtLeast`, `panelIncludes`, `findingCitesLesson`, and both report patterns; and that a `review` sample gets a branch but no library checks.
- [ ] Implement the check and the phase; add the samples, with `brief.md` per sample in the harvest style.
- [ ] Extend the coverage test so each review sample is required, and add the four rows to the `evals/README.md` table.
- [ ] `npm run verify`.
- [ ] Run the four samples with the `run-evals` skill (tell the user the cost first: about $0.60–$0.90 a sample). Fix the instructions, not the samples, on a FAIL. Then run every sample against the final files (20 samples; the last full run of 16 cost $12.82) and commit `evals/receipt.json`.
- [ ] Commit: `evals: four review samples and expect.review`.

## Task 7: Docs and release

**Files:** modify `README.md`, `docs/superpowers/specs/2026-11-20-forge-review-design.md`, `docs/superpowers/specs/2026-08-31-forge-framework-design.md`, and `.claude-plugin/plugin.json`.

- **README:**
  - add a `/forge:review` row to the Phases table (ongoing), after `/forge:stage`;
  - add a "Review" section after QA: the four stages in one line each, the hold table, and the `review` config block (`hold`, `maxReviewers`);
  - add a line to the lesson checkpoints table: "before a pull request: held first for review when the hold is on, then for harvest".
- **review spec:** rename `review.gate` to `review.hold` and "merge gate" to "PR hold"; say review is not a blueprint stage; replace the harvest step 0 sweep with `forge review findings` and `forge review done`. Add a dated note at the top naming this refresh.
- **framework spec:** add D14–D20 to the decisions table as one row each, pointing to the review spec.
- **plugin.json:** the next minor from its value at that time (0.20.0 → 0.21.0 if nothing ships first). The hook changes what installed copies do.
- **Skill checks:** CI runs SkillEvaluator on every skill, including the new `review`, and fails until the README table matches (10 skills). After the first CI run, download the `skill-evaluator-tier1-evidence` artifact and run `npm run skills:readme -- <folder>`; commit the table. If `review` scores under 70, fix the skill, not the threshold.
- [ ] Edit, then `npm run verify`.
- [ ] Commit: `docs: review in the README and the framework decisions; <version>`.

## Order and parallelism

Tasks 1 → 2 → 3 depend on each other (marker, then CLI, then hook). Task 4 depends only on the CLI flags from Task 2, so it can run beside Task 3. Task 5 depends on 4. Task 6 depends on 1–5. Task 7 is last.

With parallel agents: run {3, 4} together after 2; the rest one at a time. Run the evals in a worktree of their own (see the run-evals skill's lessons).

## Done when

- `npm run verify` passes.
- `npm run eval:receipt` reports the receipt as current, with all samples (old and new) passing.
- The skill-checks table includes `review` with a pass.
- In a real Forge project: `/forge:review` on a branch writes a marker; `gh pr create` is held once in `warn` and denied in `enforce` until the marker passes, and a `grep` for that text is never held; harvest folds the findings in and `forge review findings --unharvested` is empty afterwards.
