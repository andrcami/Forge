# Forge Scorers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An independent LLM judge grades each phase's document against a rubric before approval; the grade is shown and recorded, and documents approved below the pass mark feed harvest as lesson candidates.

**Architecture:** Scorer files (OFS format) are loaded and validated by `src/scorers.ts`. `src/judge.ts` builds the judge prompt, runs `claude -p` (or a stub in evals), and validates the verdict. `src/scores.ts` records grades and findings in `state.json`; the CLI exposes `forge score`, `forge scores`, `forge scores findings`, `forge scores done`, and `forge approve` records findings. Phase skills call `forge score`; harvest reads findings.

**Tech Stack:** TypeScript (ESM, `tsx`), vitest, `gray-matter` (already a dependency) for frontmatter, `node:child_process`, `node:crypto`.

**Spec:** `docs/superpowers/specs/2026-12-17-forge-scorers-design.md`

## Global Constraints

- A low score never blocks `forge approve`. Scoring failures never stop a phase: `forge score` exits 0 when the judge fails or scoring is off.
- The judge sees only: the fixed judge instruction, the rubric and labels, the stage's output files, and the output files of the stages it requires. No conversation, no tools (`--tools ''`), no MCP (`--strict-mcp-config`), no saved session (`--no-session-persistence`), run from a temp directory.
- Score comes from the label, never from the judge.
- Scorer frontmatter: `name`, `description?`, `stages`, `labels`, `passingScore`, and `x-*` keys only. `workers`, `scopeMode`, `samplingRate`, `output` are errors.
- Forge's scorers: `references/scorers/<slug>/scorer.md`. A project's: `docs/forge/scorers/<slug>/scorer.md`; may not reuse a Forge scorer's `name`.
- Default judge model `sonnet`; timeout 3 minutes per scorer; one retry on invalid output.
- `scoring` setting: `false` or `{ "model": "<id>" }`, from the project's `.forge.json` if that file has a `scoring` key, else `~/.claude/forge/config.json`; read from raw files, not `resolveConfig`.
- `FORGE_JUDGE_CMD`: absolute path to a Node script used instead of `claude` (eval/test only), same stdin/stdout contract.
- Portable lesson id from a point: `scorer-<scorer slug>-<point slug>`.
- No lesson is ever written without the person's approval.
- Skill descriptions contain no angle brackets (SkillEvaluator rejects them as XML tags).
- Bump `.claude-plugin/plugin.json` version to `0.18.0`.

## Review Focus

1. **Document edited after it was graded, then approved** → approve says the score is stale, and still records a finding if the grade was below pass (`stale: true`). Test in Task 3.
2. **Judge writes point names in different case or with extra spaces, adds an unknown point, or skips one** → case/space differences pass; unknown or missing points fail validation and trigger the one retry. Test in Task 2.
3. **Project scorer that targets a stage with only directory outputs, an unknown stage, or a Forge scorer's name** → loading fails with a message naming the file. Test in Task 1.
4. **`forge score` on a stage the gate refuses (design when `hasUI` is false), or with no `state.json`, or with no output file yet** → refuses with the reason, exit 1, no judge started. Test in Task 3.
5. **`claude` missing, judge timing out, or non-JSON output twice** → a `failed` entry is recorded, output says the grade is unavailable, exit 0. Test in Task 2 (runner) and Task 3 (recording).

---

### Task 1: Scorer files and loader

**Files:**
- Create: `src/scorers.ts`
- Create: `references/scorers/scope/scorer.md`, `references/scorers/architecture/scorer.md`, `references/scorers/design/scorer.md`
- Modify: `src/cli.ts` (`flow check` also loads scorers)
- Test: `tests/scorers.test.ts`

**Interfaces:**
- Consumes: `Blueprint`, `loadBlueprint(projectDir)` from `src/blueprint.ts`.
- Produces:
  ```ts
  export interface Label { value: string; score: number; description?: string }
  export interface Scorer {
    slug: string            // directory name
    name: string
    description?: string
    stages: string[]
    labels: Label[]
    passingScore: number
    rubric: string          // body
    points: string[]        // bold point names, in order
    origin: 'forge' | 'project'
    file: string            // path, for messages
  }
  export class ScorerError extends Error {}
  export const PROJECT_SCORERS: string            // join('docs','forge','scorers')
  export function parseScorer(raw: string, slug: string, file: string, origin: 'forge' | 'project'): Scorer
  export function rubricPoints(body: string): string[]
  export function validateScorers(scorers: Scorer[], bp: Blueprint): void
  export async function loadScorers(projectDir: string, bp: Blueprint): Promise<Scorer[]>
  export function scorersFor(scorers: Scorer[], stage: string): Scorer[]
  export function slugify(s: string): string      // 'Non-goals are decisions' -> 'non-goals-are-decisions'
  ```

- [ ] **Step 1: Write failing tests** in `tests/scorers.test.ts`:
  - `rubricPoints('1. **Non-goals are decisions.** text\n2. **First release is sliced** more')` → `['Non-goals are decisions', 'First release is sliced']` (trailing `.` or `:` inside the bold is dropped).
  - `parseScorer` rejects, each with a message containing the file path: missing `name`; empty body; body with no bold numbered point; duplicate point names; `labels` with one entry; duplicate label `value`; a `score` of `1.2`; no label at/above `passingScore`; no label below it; `samplingRate: 100` ("not accepted"); unknown key `colour`. Accepts `x-team: core`.
  - `validateScorers` rejects: a stage not in the blueprint; a stage whose `outputs` are all directories (e.g. `build`); two scorers with the same `name` (message says a project cannot replace a Forge scorer).
  - `loadScorers(dir, FORGE_BLUEPRINT)` with no project dir returns exactly the three Forge scorers, targeting `scope`, `architecture`, `design`.
  - `slugify('Non-goals are decisions')` → `'non-goals-are-decisions'`.
  - CLI: `forge flow check` in a project with an invalid `docs/forge/scorers/x/scorer.md` exits 1 and names the file.

- [ ] **Step 2: Run** `npx vitest run tests/scorers.test.ts` — expect FAIL (module missing).

- [ ] **Step 3: Implement `src/scorers.ts`** — `gray-matter` for frontmatter; strict key checks in the style of `src/blueprint.ts` (`onlyKeys`, `fail(where, msg)`); a stage's outputs count as files when they do not end in `/`. `loadScorers` reads `references/scorers/*/scorer.md` (resolved from `import.meta.url`, like `FORGE_BLUEPRINT`) then `docs/forge/scorers/*/scorer.md`, then `validateScorers`.

- [ ] **Step 4: Write the three Forge rubrics.** Each: three labels (pass, near-pass, fail), `passingScore: 0.7`, 4–6 numbered bold points drawn from the owning skill:
  - `scope` (name `Scope quality`): non-goals are decisions; first release is sliced; each core flow has a check; riskiest assumptions say how v1 finds out; surfaces and size class are stated.
  - `architecture` (name `Architecture decision`): three candidates each state fit, where it loses, 10× failure modes, fluency and ops cost; each loser has its rejection reason; the decision respects the scope's non-goals and constraints; module boundaries and contracts are named.
  - `design` (name `Design direction`): direction is specific to the scope's users and feel; tokens are named; motion has durations and a reduced-motion rule; the review gate names breakpoints and an accessibility floor.
  Test (in Step 1's file): each Forge scorer has ≥ 4 points.

- [ ] **Step 5: Wire `flow check`** in `src/cli.ts` (`flowCommand`, `sub === 'check'`): call `loadScorers(root, bp)` and append `, N scorers` to its output line.

- [ ] **Step 6: Run** `npm run verify` — expect PASS.

- [ ] **Step 7: Commit** `git add src/scorers.ts references/scorers tests/scorers.test.ts src/cli.ts && git commit -m "Scorers: OFS-style rubric files, loader, and Forge's rubrics for scope, architecture, design"`

---

### Task 2: The judge

**Files:**
- Create: `src/judge.ts`
- Test: `tests/judge.test.ts`

**Interfaces:**
- Consumes: `Scorer` from Task 1; `resolveClaudeBin`, `systemDeps` from `evals/src/claude-bin.ts`.
- Produces:
  ```ts
  export interface PointResult { point: string; met: boolean; note: string }
  export interface Verdict { label: string; points: PointResult[]; summary: string }
  export interface JudgeDoc { path: string; text: string; role: 'graded' | 'context' }
  export type JudgeRunner = (prompt: string) => Promise<{ text: string; costUsd?: number }>
  export interface ScoringSettings { enabled: boolean; model: string }
  export const JUDGE_TIMEOUT_MS: number            // 180_000
  export function judgePrompt(scorer: Scorer, docs: JudgeDoc[]): string
  export function checkVerdict(text: string, scorer: Scorer): { verdict: Verdict } | { error: string }
  export async function judge(scorer: Scorer, docs: JudgeDoc[], run: JudgeRunner):
    Promise<{ verdict: Verdict; costUsd?: number } | { failed: string }>
  export function claudeRunner(model: string, opts?: { timeoutMs?: number; env?: NodeJS.ProcessEnv }): JudgeRunner
  export function scoringSettings(home: string, cwd: string): ScoringSettings
  ```

- [ ] **Step 1: Write failing tests** in `tests/judge.test.ts` (a fake `JudgeRunner` returning canned text):
  - `judgePrompt` contains the rubric, every label value with its description, each graded doc under a "graded" heading and each context doc under a "context" heading, and the instruction that a point is met only if the document shows it. It contains no other file.
  - `checkVerdict`: accepts JSON wrapped in a ```` ```json ```` fence; accepts `" non-goals ARE decisions "` for `Non-goals are decisions` and returns the rubric's spelling; errors on unknown label (message lists the labels); on a missing point and on an unknown point (message names them); on `met: "yes"`; on non-JSON.
  - `judge`: first reply invalid, second valid → verdict, runner called twice, the second prompt includes the first error. Both invalid → `{ failed }` naming the error. Runner throws (e.g. `claude not found`) → `{ failed }`, no retry.
  - `scoringSettings`: no files → `{ enabled: true, model: 'sonnet' }`; machine `{ "scoring": false }` → disabled; project `.forge.json` `{ "scoring": { "model": "opus" } }` without `store` → model `opus`; project file without `scoring` key falls back to the machine file.
  - `claudeRunner` with `env.FORGE_JUDGE_CMD` set to a temp `.mjs` that echoes `{"result": "<json>", "total_cost_usd": 0}` → returns that text and cost (proves the stub contract).

- [ ] **Step 2: Run** `npx vitest run tests/judge.test.ts` — expect FAIL.

- [ ] **Step 3: Implement `src/judge.ts`.** `claudeRunner`: if `FORGE_JUDGE_CMD` is set, spawn `process.execPath [FORGE_JUDGE_CMD]`; else spawn `resolveClaudeBin(systemDeps)` with `['-p', '--output-format', 'json', '--model', model, '--tools', '', '--strict-mcp-config', '--no-session-persistence']`; cwd `os.tmpdir()`, prompt on stdin, `windowsHide: true`, kill on timeout; parse the envelope: `is_error` → throw, `result` must be a string; return `{ text: result, costUsd: total_cost_usd }`. Point matching: compare `s.trim().toLowerCase().replace(/\s+/g, ' ')`. `scoringSettings` walks up from `cwd` to `home` for `.forge.json` like `findConfig` in `hooks/lesson-checkpoint.mjs`, but uses the project file only if it has a `scoring` key.

- [ ] **Step 4: Run** `npx vitest run tests/judge.test.ts` — expect PASS.

- [ ] **Step 5: Commit** `git add src/judge.ts tests/judge.test.ts && git commit -m "Scorers: the judge — prompt, verdict check with one retry, claude runner and eval stub"`

---

### Task 3: Recording, findings, and the CLI

**Files:**
- Create: `src/scores.ts`
- Modify: `src/state.ts` (types), `src/cli.ts` (`score`, `scores`, and the `approve` path)
- Test: `tests/scores.test.ts`

**Interfaces:**
- Consumes: Tasks 1–2; `loadBlueprint`, `gateProblems`, `approve` from `src/blueprint.ts`; `readState`, `writeState`.
- Produces (in `src/state.ts`):
  ```ts
  export interface ScoreEntry {
    label: string; score: number; passingScore: number; passed: boolean
    summary: string; points: PointResult[]; graded: string; digest: string
    model: string; costUsd?: number
  }
  export interface FailedScore { failed: string; graded: string }
  export interface Finding {
    stage: string; scorer: string; scorerSlug: string; label: string; score: number; passingScore: number
    unmet: Array<{ point: string; note: string }>; approved: string; stale: boolean; harvested: string | null
  }
  // ForgeState gains:
  scores?: Record<string, Record<string, ScoreEntry | FailedScore>>   // stage -> scorer name -> entry
  findings?: Finding[]
  ```
  In `src/scores.ts`:
  ```ts
  export async function stageDocs(projectDir: string, bp: Blueprint, stage: string): Promise<JudgeDoc[]>
  export function digestOf(docs: JudgeDoc[]): string          // sha256 over graded docs, sorted by path
  export async function scoreStage(projectDir: string, stage: string,
    deps: { runner: JudgeRunner; model: string; now: () => string }): Promise<{ state: ForgeState; lines: string[] }>
  export function recordFindings(state: ForgeState, stage: string, currentDigest: string, now: string,
    scorers: Scorer[]): { state: ForgeState; lines: string[] }
  export function markHarvested(state: ForgeState, stage: string, now: string): { state: ForgeState; count: number }
  ```
  `CliIO` gains `judge?: JudgeRunner` (tests inject it).

- [ ] **Step 1: Write failing tests** in `tests/scores.test.ts`, using temp projects and a fake runner:
  - `forge score scope` with no `state.json` → exit 1, "the scope phase writes state.json first", runner not called.
  - With `hasUI: false`, `forge score design` → exit 1 with the gate's reason; runner not called.
  - With state but no `docs/forge/scope.md` → exit 1, "nothing to grade".
  - Happy path: writes `scores.scope["Scope quality"]` with label, score from the label, `passed`, points, digest, model; output shows label, score, pass/fail, summary, and each unmet point with its note.
  - Runner fails twice → entry `{ failed, graded }`, output says the grade is unavailable, exit 0.
  - `scoring: false` in machine config → "scoring is off", exit 0, state unchanged.
  - Architecture's judge prompt includes `docs/forge/scope.md` as context.
  - `forge approve scope` after a below-pass grade → approval stamped and one finding appended with the unmet points; after a passing grade → no finding.
  - Edit `scope.md` after grading, then approve → output says the score is stale; a below-pass grade still adds a finding with `stale: true`.
  - Re-scoring after approval replaces `scores.scope[...]` but leaves `findings` unchanged.
  - `forge scores findings --unharvested --json` lists the finding; `forge scores done scope` marks it; the list is then empty; `forge scores --json` lists latest grades.

- [ ] **Step 2: Run** `npx vitest run tests/scores.test.ts` — expect FAIL.

- [ ] **Step 3: Implement `src/scores.ts` and the types.** `stageDocs`: graded = the stage's `outputs` that are existing files; context = the file outputs of each stage in `requires` whose condition matches and that is not skipped. `scoreStage` checks, in order: settings enabled, `state.json` exists, `gateProblems` empty, at least one graded doc; then judges each scorer from `scorersFor` in turn and writes state once at the end.

- [ ] **Step 4: Wire the CLI** in `src/cli.ts`. Route `score` and `scores` to the flow handler (no lesson library). In the `approve` branch, after `approve(...)` succeeds and when no `--gate` was given, call `recordFindings` with the stage docs' current digest and print its lines before the `next:` line. Add the commands to `USAGE` and the header comment.

- [ ] **Step 5: Run** `npm run verify` — expect PASS (on Windows, the 4 known Windows-only failures in `cli`, `pin-check`, `setup` are pre-existing; no others).

- [ ] **Step 6: Commit** `git add src tests && git commit -m "Scorers: forge score, forge scores, and findings recorded at approval"`

---

### Task 4: Skills and docs

**Files:**
- Modify: `skills/scope/SKILL.md`, `skills/architect/SKILL.md`, `skills/design/SKILL.md`, `skills/stage/SKILL.md`, `skills/harvest/SKILL.md`
- Create: `references/scorers.md`
- Modify: `README.md` (section after "The blueprint"), `.claude-plugin/plugin.json` (`0.18.0`)

**Interfaces:**
- Consumes: CLI from Task 3.

- [ ] **Step 1: Scope skill.** After the user confirms the size class, write `docs/forge/state.json` (fields `phase`, `sizeClass`, `hasUI`, `approvals: {}`, `escalation: null`); on a revision change only `sizeClass` and `hasUI` and keep everything else. Remove the whole-file write at approval; approval is `forge approve scope` only.
- [ ] **Step 2: Grading step** in scope, architect, design, and stage, after the document is written and before the approval question — the paragraph from the spec's "The phase skills" section, verbatim, plus: re-run `forge score` after a revision, before asking again.
- [ ] **Step 3: Harvest step 5** — the spec's harvest paragraph, verbatim, including the id rule and `forge scores done`.
- [ ] **Step 4: `references/scorers.md`** — file format (with the scope scorer as the example), where project scorers go, the CLI table, the settings, how findings reach harvest. README: 10–15 lines linking it.
- [ ] **Step 5: Check** no `description:` line in `skills/*/SKILL.md` contains `<` or `>`: `grep -n "^description:.*[<>]" skills/*/SKILL.md` prints nothing. Run `claude plugin validate --strict .claude-plugin/plugin.json` — expect "Validation passed".
- [ ] **Step 6: Commit** `git add skills references README.md .claude-plugin/plugin.json && git commit -m "Scorers: phase skills grade before approval; harvest reads findings"`

---

### Task 5: Evals

**Files:**
- Modify: `evals/src/check.ts`, `evals/src/run.ts`, `evals/README.md`
- Create: `evals/projects/scope-thin/{brief.md,expect.json,judge-stub.mjs}`
- Create: `evals/projects/harvest-scores/{brief.md,expect.json,branch/...}`
- Test: `tests/evals-check.test.ts`

**Interfaces:**
- Consumes: `ScoreEntry`, `FailedScore`, `Finding` shapes (Task 3); Forge scorer names (Task 1).
- Produces: `PhaseExpectation['harness'].judgeStub?: string` — a path relative to the sample dir; the runner sets `FORGE_JUDGE_CMD` to its absolute path for every phase of that sample.

- [ ] **Step 1: Write failing tests** in `tests/evals-check.test.ts`:
  - A phase workspace whose state approves `scope` with no `scores.scope` entry fails with check `state.scores` ("scope was approved without a grade"); with a valid entry or a `failed` entry it passes. Stages with no Forge scorer (build, project stages) are not required to have a grade.
  - `validateExpectation` accepts `harness.judgeStub: "judge-stub.mjs"` and rejects a path containing `..`.

- [ ] **Step 2: Run** `npx vitest run tests/evals-check.test.ts` — expect FAIL.

- [ ] **Step 3: Implement** the checker rule (`checkPhases`, after approvals) and the runner: when `harness.judgeStub` is set, add `FORGE_JUDGE_CMD` to the env passed to `runClaude`.

- [ ] **Step 4: `scope-thin` sample.** Brief: a `tool` CLI whose non-goals answers are disclaimers ("no scope creep", "keep it simple"); `## Approvals`: approve every phase even if a grade does not pass. `judge-stub.mjs`: reads stdin, finds the rubric's point names, prints a claude envelope whose `result` is a `thin` verdict with `Non-goals are decisions` unmet and the rest met. `expect.json`: `phases: ["scope"]`, approvals `["scope"]`, `contains` on `docs/forge/state.json` for `"findings"` with `"stage": "scope"` and `Non-goals are decisions`.

- [ ] **Step 5: `harvest-scores` sample.** `harness.seedFrom: "harvest-lessons"`, branch `scope-review` whose `branch/docs/forge/state.json` holds an approved scope and one unharvested finding from `Scope quality` with `Non-goals are decisions` unmet (note: non-goals were written as disclaimers). `expect.library.lessons`: id `scorer-scope-non-goals-are-decisions`, tags include `source:scorer` and `skill:scope`, status `observed`. `contains`: `docs/forge/state.json` matches `"harvested":\s*"20`.

- [ ] **Step 6: Run** `npm run verify` — expect PASS. Document `judgeStub` in `evals/README.md`.

- [ ] **Step 7: Commit** `git add evals tests && git commit -m "Evals: require a grade for scored stages; scope-thin and harvest-scores samples"`

---

### Task 6: Eval receipt, skill checks, PR

- [ ] **Step 1:** In this worktree, run the new samples first: `docker compose -p forge-scorers-evals -f evals/docker/compose.yml run --rm eval npm run eval -- scope-thin harvest-scores` (copy `evals/docker/.env` from the main checkout first). Expect both PASS.
- [ ] **Step 2:** Run all samples the same way without arguments. Expect `16/16 sample projects passed`, then `npm run eval:receipt` → "eval receipt is current".
- [ ] **Step 3:** Commit `evals/receipt.json`; push branch `scorers`; open the PR to `main` with the repo template.
- [ ] **Step 4:** When the Skill checks `readme` job prints a new table, paste it into the README's `skill-checks` block and push (README is not in the receipt digest).
