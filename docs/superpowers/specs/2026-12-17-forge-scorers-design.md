# Forge scorers — design

Date: 2026-12-17. Status: proposed.

## Intent

Forge has no record of how good a phase's output was. A phase is approved
when the person says yes, and lessons come only from the person's
corrections. A thin scope, an architecture that ignores a non-goal, a
design with no accessibility floor: if the person approves it anyway,
nothing notices, and nothing learns.

Scorers add an independent judge. After a phase writes its document, a
separate LLM session grades the document against a rubric for that
stage. The person sees the grade beside the approval question. The grade
is recorded. A document approved below the pass mark brings the points it
failed into the next harvest as lesson candidates, so Forge also learns
from what the judge found, not only from what the person corrected.

The idea and the file format come from the
[Open Factory Spec](https://github.com/warpdotdev/open-factory-spec)'s
scorers (`scorers/<slug>/scorer.md`: frontmatter with labels and a
pass mark; the Markdown body is the rubric). OFS grades agent runs in a
factory. Forge grades phase documents in one person's project.

## Goals

- Every phase with a rubric is graded once its document is written,
  before the person is asked to approve it.
- The person sees the label, the score, and the judge's reasons, next to
  the approval question.
- The grade is recorded in `docs/forge/state.json`, with what was graded.
- Harvest turns each failed rubric point of a document approved below the
  pass mark into a lesson candidate, shown for approval like any other.
- Forge ships rubrics for scope, architecture, and design. A project can
  add rubrics for any stage, including the stages its own blueprint adds.

## Non-goals

- **No gate.** A low score never blocks `forge approve`. The person
  decides (chosen by the user).
- **No rubric for build** at first. Its output is skills and a harness,
  which the evals already check.
- **No grading of conversations or transcripts.** Only the documents a
  stage writes.
- **No sampling.** OFS's `samplingRate` exists because factories run
  thousands of tasks. A project runs each phase a few times; every run is
  graded.
- **No eval-sample scoring, no benchmarks.** Grading Forge's eval output
  to compare Forge versions is a separate idea (OFS benchmarks).
- **No dashboard view.** The `forge-dashboard` page could show scores
  later.

## Anti-goals

- A judge that blocks good work or nags. If people learn to ignore it, it
  has failed even if it works.
- Anything written to the lesson library without the person's approval.
  Scores propose lessons; they never write them.
- A judge that sees the phase's conversation or reasoning. It must grade
  the document as a later reader would meet it.
- A judge failure (no `claude`, a timeout, bad output) that stops a phase.
  Scoring is advice; when it cannot run, the phase goes on and says so.

## Approaches

Where the grading runs. The user picked A.

| | Approach | Trade-off | |
|---|---|---|---|
| A | **A separate judge started by the CLI.** The phase skill runs `forge score <stage>`; the CLI starts its own short `claude -p` session with the rubric and the documents only, parses the result, and records it. | Independent of the phase session. Parsing, recording, and the harvest feed are tested code, like `forge gate`/`forge approve`. One extra small model call per phase. The `forge-dashboard` branch already runs `claude -p` this way for Optimise. | **Chosen.** |
| B | A subagent inside the phase session, which records its verdict with `forge score record`. | Also independent, no extra process. But the grading lives in skill instructions, not code: harder to test, more variable. | Rejected. |
| C | The phase grades its own document. | Cheapest, but the author grades its own work and tends to pass it. | Rejected: defeats the purpose. |

What a low score does. The user picked 3.

1. Advice before approval only.
2. A gate: below the pass mark, `forge approve` refuses without an
   override reason. Rejected: an LLM judge is sometimes wrong.
3. **Advice plus learning** — 1, and low scores feed harvest. **Chosen.**

## Design

### Scorer files

Same shape as OFS. A scorer is a directory with a `scorer.md`:

```markdown
---
name: Scope quality
description: Is the scope specific enough to decide an architecture from?
stages: [scope]
labels:
  - value: decisive
    score: 1.0
    description: Every later phase can decide from it without asking again.
  - value: usable
    score: 0.7
    description: Usable, with gaps a later phase will have to ask about.
  - value: thin
    score: 0.3
    description: Missing or vague in ways that let a later phase build the wrong thing.
passingScore: 0.7
---
# Rubric

1. **Non-goals are decisions.** Each non-goal rules out something a
   reasonable person might build ("no realtime"), not a disclaimer.
2. **First release is sliced.** v1 names which core flows ship and which
   wait; it is not the whole wish list.
3. ...
```

- **Forge's scorers:** `references/scorers/<slug>/scorer.md`. One each for
  `scope`, `architecture`, `design`, written from what each phase skill
  already requires (the scope interview list, the architecture skill's
  "each candidate states", the design review gate).
- **A project's scorers:** `docs/forge/scorers/<slug>/scorer.md`. They add
  to Forge's; a project scorer may not reuse the `name` of a Forge scorer,
  so a project cannot replace or loosen one. Commit them.
- **Frontmatter**, validated strictly like the blueprint (unknown keys are
  errors, except `x-` keys, as in OFS):
  - `name` (required, unique across Forge's and the project's scorers)
  - `description` (optional)
  - `stages` (required, non-empty; every name must be a stage in the
    project's effective blueprint, and that stage must have `outputs`)
  - `labels` (required, two or more; unique `value`s; `score` in [0, 1];
    at least one at or above `passingScore` and one below — the OFS rule)
  - `passingScore` (required, in [0, 1])
  - The OFS fields `workers`, `scopeMode`, `samplingRate`, and `output`
    are not accepted: Forge has no workers or task scope, and every run
    is graded.
- **Body:** the rubric; must not be empty. Write it as numbered points,
  each starting with a short bold name (`1. **Non-goals are decisions.**`).
  The loader extracts these names; a scorer whose body has no named point,
  or two points with the same name, is invalid. *(Builder-check call:
  exact names are what make cross-project learning work, see Harvest.)*

A new module, `src/scorers.ts`, loads and validates scorers the way
`src/blueprint.ts` loads the blueprint, and is tested the same way.
`forge flow check` also validates the project's scorers.

### What the judge sees

For a stage, the judge's prompt holds, and holds nothing else:

1. A fixed judge instruction (in `src/scorers.ts`): grade only against the
   rubric; a point is met only if the document shows it; return the JSON
   below.
2. The rubric and the labels with their descriptions.
3. The stage's outputs: each path in the stage's `outputs` that is a file
   and exists. A directory in `outputs` is skipped (so no build grading by
   accident). If no output file exists, there is nothing to grade: `forge
   score` says so and exits non-zero without starting a judge.
4. As context, the approved output documents of the stages this stage
   `requires` (for architecture: the scope), so the judge can check, for
   example, that the architecture respects the scope's non-goals. These
   are marked as context, not as the thing graded.

### Running the judge

`forge score <stage>` runs every scorer that targets the stage, one after
another, each as its own judge call:

- `claude -p --output-format json --tools '' --strict-mcp-config
  --no-session-persistence --model <judge model>`, with the prompt on
  stdin, run from a temporary directory: no tools, no MCP servers, no
  project files, no saved session. This is the pattern the
  `forge-dashboard` branch uses for Optimise. `claude` is found with
  `evals/src/claude-bin.ts`.
- **Judge model:** `scoring.model` in the Forge config (machine or
  project), default `sonnet`, separate from whatever model the phase ran
  on (OFS: scorers do not inherit the workers' model).
- **Timeout:** 3 minutes per scorer.
- **The judge returns** JSON in its result text:

  ```json
  {
    "label": "thin",
    "points": [
      { "point": "Non-goals are decisions", "met": false, "note": "Lists 'no feature creep' and 'keep it simple' — neither rules anything out." },
      { "point": "First release is sliced", "met": true, "note": "Flows 1–3 ship; 4 waits." }
    ],
    "summary": "One sentence: why this label."
  }
  ```

  The CLI checks it: `label` is one of the scorer's labels; `points` has
  exactly one entry per rubric point, each `point` equal to that point's
  name as written in the rubric (compared after trimming and
  case-folding), `met` a boolean. The score comes from the label, never
  from the judge. On invalid output, the CLI asks once more with the
  validation error (for example, which point names were missing or
  unknown); a second failure is a failed score.
- **Failure** (no `claude`, timeout, invalid output twice): the scorer is
  recorded as `failed` with the reason, `forge score` prints it and exits
  0, and the phase goes on to the approval question saying the grade is
  unavailable. Scoring never blocks a phase (anti-goal).
- **Settings:** `scoring` is `false` (off) or an object
  `{ "model": "<id>" }`; absent means on with the default model. It is
  read like `lessonCheckpoints` in `hooks/lesson-checkpoint.mjs`: the
  project's `.forge.json` when that file has a `scoring` key, else
  `~/.claude/forge/config.json`. It is read from the raw files, not
  through `resolveConfig`, so a project can set `scoring` without naming a
  lesson store. *(Builder-check call.)* When off, `forge score` prints
  "scoring is off" and exits 0.
- **Output for the skill:** one block per scorer — name, label, score, pass
  or fail against `passingScore`, the summary, and the unmet points with
  their notes. `--json` gives the same as data.

### Recording

**`state.json` must exist before scoring.** `forge score` refuses without
it ("the scope phase writes state.json first"), and never creates one.
The scope skill changes to fit: it writes `state.json` with `sizeClass`,
`hasUI`, empty `approvals`, and `escalation: null` once the class is
confirmed and *before* it scores and asks for approval, and on a revision
it changes only those fields and keeps the rest (including `scores`). It
no longer writes the whole file at approval; approval is `forge approve
scope` only. *(Builder-check call: today scope writes the file at
approval, which would erase a score recorded before it.)*

`forge score` writes the latest grade to `state.json` under `scores`, one
entry per stage and scorer, replaced on each run:

```json
"scores": {
  "scope": {
    "Scope quality": {
      "label": "thin", "score": 0.3, "passingScore": 0.7, "passed": false,
      "summary": "…",
      "points": [{ "point": "Non-goals are decisions", "met": false, "note": "…" }],
      "graded": "<ISO timestamp>",
      "digest": "<sha256 of the graded output files>",
      "model": "sonnet",
      "costUsd": 0.03
    }
  }
}
```

Or, on failure: `{ "failed": "<reason>", "graded": "<ISO timestamp>" }`.

Re-scoring replaces this entry and nothing else. What harvest needs is
kept apart, so a later re-score cannot erase it. *(Builder-check call.)*

`forge approve <stage>`, after it stamps the approval, for each score of
that stage:

- Compares `digest` with the output files as they are now. If they
  differ, the document changed after it was graded: approve prints that
  the score is stale and suggests scoring again before the next approval.
  It does not refuse.
- If the score did not pass, appends a **finding** to `state.json`'s
  `findings` list — stale or not, because the person approved a document
  that was graded below the pass mark either way:

  ```json
  "findings": [
    {
      "stage": "scope", "scorer": "Scope quality",
      "label": "thin", "score": 0.3, "passingScore": 0.7,
      "unmet": [{ "point": "Non-goals are decisions", "note": "…" }],
      "approved": "<ISO timestamp>", "stale": false,
      "harvested": null
    }
  ]
  ```

  Approving the same stage again (after a revision or an escalation)
  appends another finding only if its latest score is also below the
  pass mark. Findings are never removed, only marked harvested.

`ForgeState` gains `scores` and `findings`; nothing else in state changes.

### The phase skills

Scope, architect, design, and the project `stage` skill each gain one
step, after the document is written and before the approval question:

> Run `forge score <stage>`. Show the person what it printed — label,
> score, and the unmet points — with the approval question. If a grade
> did not pass, say so plainly and offer to revise first; do not argue
> with the judge or re-run it to get a better grade. If it printed that
> scoring is off or failed, say that in one line and ask for approval as
> usual.

When the person revises the document, the skill runs `forge score` again
before asking again.

### Harvest

`forge scores [--json]` lists the latest grades; `forge scores findings
[--unharvested] [--json]` lists the findings. The harvest skill gains a
step 5:

> Run `forge scores findings --unharvested`. For each finding, take each
> unmet point as a lesson
> candidate and put it through the same four questions. A point that is
> about this project (a missing flow) is a project lesson or a
> `status.md` gap; a point that is about how Forge's phase did its work
> (non-goals came out as disclaimers) is a portable candidate, tagged
> `skill:<phase>` and `source:scorer`. Search the library first: if the
> same point failed in another project, reuse that lesson's id so the
> write becomes its second sighting.
> A portable lesson from a point gets the id `scorer-<scorer slug>-<point
> slug>` (for example `scorer-scope-non-goals-are-decisions`), so the same
> point failing in another project lands on the same lesson.
> When done, run `forge scores done <stage>` for each stage handled, so
> the same points are not proposed again — including points the person
> declined.

So "a rubric point that fails in two projects becomes a confirmed lesson"
needs no new mechanism: the deterministic id makes the second project's
write a second sighting, and the library's existing rule promotes
`observed` to `confirmed`. This is why point names must match exactly.

`forge scores done <stage>` sets `harvested` on that stage's unharvested
findings. The lesson checkpoint hooks need no change: they already ask
for a harvest.

### CLI summary

| Command | Does |
|---|---|
| `forge score <stage> [--json]` | Grades the stage's outputs with each scorer that targets it; records the result. |
| `forge scores [--json]` | Lists the latest grades. |
| `forge scores findings [--unharvested] [--json]` | Lists documents approved below the pass mark. |
| `forge scores done <stage>` | Marks a stage's findings as harvested. |
| `forge flow check` | Also validates project scorers. |

None needs the lesson library.

### Docs

- `references/scorers.md`: the format, the CLI, how harvest uses scores.
- README: a short section after the blueprint.
- Version bump: minor (new behaviour in installed copies).

## Evals

Scoring adds a judge call to scope, architecture, and design in every
phase sample. That raises the cost of a full run by about the price of a
few short Sonnet calls per sample.

- **Checker:** for each stage a sample expects approved, when Forge ships
  a scorer for it, `state.json` must hold a score for it: a valid label
  and points, or a `failed` reason. (A failed judge is a valid outcome;
  a missing entry means the skill skipped the step.)
- **New harvest sample, `harvest-scores`:** the seed's `state.json` holds a
  scope finding with one unmet point that is about how the phase worked.
  Expect: harvest writes a portable lesson with the point's deterministic
  id and `source:scorer`, and marks the finding harvested.
- **New phase sample, `scope-thin`:** a brief whose answers give
  disclaimers as non-goals, and whose approvals section approves
  regardless. The judge in this sample is a **stub**: the runner sets
  `FORGE_JUDGE_CMD` to a small script that returns a fixed `thin` verdict
  with the non-goals point unmet. `forge score` uses that command instead
  of `claude` when the variable is set (eval and test use only). Expect:
  the skill shows the grade, says it did not pass, the person approves,
  and `state.json` holds a finding for scope. The live judge is still
  exercised by every other phase sample. *(Builder-check call: a live
  judge may pass a thin scope on some runs, and a flaky sample breaks the
  eval receipt in CI.)*

## Left to the builder

- The exact rubric points and label wording for scope, architecture, and
  design, derived from the phase skills.
- The judge instruction text.
- How `forge score` output is laid out.
- Test structure, mirroring `tests/blueprint.test.ts`.
- Whether to extract the `claude -p` runner into a shared module now or
  after `forge-dashboard` merges (it has one in `src/dashboard/optimise.ts`).
