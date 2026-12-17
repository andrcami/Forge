# Scorers

A scorer grades a stage's documents against a rubric. An independent judge
(a separate `claude -p` call) does the grading. Forge runs it before the
approval question, so the person sees a grade when they decide.

Scoring never blocks a phase. A grade that did not pass is shown. The person
decides.

## A scorer file

A scorer is a directory with a `scorer.md`. This is Forge's scope scorer
(`references/scorers/scope/scorer.md`), shortened:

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

1. **Non-goals are decisions.** Each non-goal rules out something a reasonable
   person might build ("no realtime", "single tenant only"). A polite
   disclaimer does not count.
2. **First release is sliced.** v1 names which core flows ship and which wait.
```

Frontmatter rules:

- `name` is required. It is unique across Forge's scorers and the project's.
- `description` is optional.
- `stages` is required and not empty. Each name must be a stage in the
  project's blueprint, and that stage must have `outputs`.
- `labels` is required, with two or more. Each `value` is unique. Each `score`
  is from 0 to 1. At least one label is at or above `passingScore`, and at least
  one is below it.
- `passingScore` is required, from 0 to 1.
- Unknown keys are errors. Keys that start with `x-` are allowed.

The body is the rubric. It is numbered points. Each point starts with a short
bold name (`1. **Non-goals are decisions.**`). A body with no named point is
invalid. Two points with the same name are invalid. The judge answers once per
point, by name, and harvest uses the same name to make a lesson id.

The score comes from the label the judge picks. The judge does not give a number.

## Where scorers live

- **Forge's scorers:** `references/scorers/<slug>/scorer.md`. There is one each
  for `scope`, `architecture`, and `design`.
- **A project's scorers:** `docs/forge/scorers/<slug>/scorer.md`. They add to
  Forge's. A project scorer cannot reuse the `name` of a Forge scorer, so a
  project cannot replace or loosen one. Commit them.

`forge flow check` validates the project's scorers.

## The CLI

| Command | Does |
|---|---|
| `forge score <stage> [--json]` | Grades the stage's documents with each scorer that targets it. Records the result in `docs/forge/state.json`. |
| `forge scores [--json]` | Lists the latest grades. |
| `forge scores findings [--unharvested] [--json]` | Lists documents approved below the pass mark. Prints the suggested lesson id for each unmet point. |
| `forge scores done <stage>` | Marks a stage's findings as harvested. |
| `forge flow check` | Also validates the project's scorers. |

Notes:

- `forge score` needs `docs/forge/state.json`. The scope phase writes it first.
- The judge can take minutes, so run `forge score` in the foreground with a 10-minute Bash timeout (600000 ms); the Bash tool's default of 2 minutes can cut it off.
- A stage with no scorer prints "no scorer grades <stage>" and exits 0.
- If a scorer fails (no `claude`, timeout, or invalid output twice), `forge score`
  prints the reason, records it, and exits 0.
- `forge approve <stage>` checks each score. If the documents changed after they
  were graded, it says the score is stale. If a score did not pass, it records a
  finding. It never refuses because of a score.

## Settings

`scoring` is `false` (off) or an object `{ "model": "<id>" }`. Without it,
scoring is on and the model is `sonnet`. Each scorer has 3 minutes. An invalid
answer gets one retry.

Forge reads `scoring` from the project's `.forge.json` when that file has a
`scoring` key. Otherwise it reads `~/.claude/forge/config.json`. A project can
set `scoring` without naming a lesson store.

```json
{ "scoring": { "model": "opus" } }
```

When scoring is off, `forge score` prints "scoring is off" and exits 0.

## How findings reach harvest

1. The person approves a stage whose grade did not pass.
2. `forge approve` records a finding in `docs/forge/state.json`, with the unmet
   points.
3. The harvest skill runs `forge scores findings --unharvested`. Each unmet point
   is a lesson candidate. It goes through the same four questions as any other.
4. A portable lesson uses the id that `forge scores findings` prints, in the form
   `scorer-<scorer slug>-<point slug>`. When the same point fails in a second
   project, the write is a second sighting, and the library promotes the lesson
   to `confirmed`.
5. Harvest runs `forge scores done <stage>`, so the same points are not proposed
   again. This includes points the person declined.
