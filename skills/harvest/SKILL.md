---
name: harvest
description: Fold a finished branch's lessons back into the owning skill, and portable ones into the shared library. Use before opening any PR.
---

# Harvest

Run **before the PR opens**. One pass, folding what this branch taught back into
the skills so the next session starts ahead.

Diff the branch's work and the `docs/context/status.md` deltas against the
relevant skills. For each candidate lesson, four questions in order:

## 0. Sweep the untracked build notes

Agent builds keep notes git does not track: scratch workspaces, plan ledgers,
review packages, fix reports. Deferred items live only there.

- Read every untracked build note. List each deferred item, accepted residual, and open finding.
- Copy each item into `docs/context/status.md` with its origin and why it matters.
- Skip an item that `status.md` already lists. If it is fixed, note where.
- Do not delete a build workspace before this sweep is done.

Example: a ledger line "defer: retry limit for `fetch-queue` (minor)" becomes a `status.md` gap.

## 1. Is it durable and general?

Would it bite the next unrelated feature? If it is one-off branch trivia, stop —
writing it costs more than it saves.

A recorded gap that is not fixed yet belongs in `status.md`, not a skill. Skills
hold standing rules, not open TODOs.

## 2. Which skill owns it?

A DB gotcha to `database`, a router constraint to `frontend`, an orchestration
pattern to `gitflow`. Add a terse line with a one-clause source (`PR #22`).

## 3. Is it portable, or project-specific?

- **Project** — stays in this repo's `.claude/skills/<owner>/SKILL.md` under
  `## Lessons`. Schema details, design tokens, this product's rules.
- **Portable** — becomes a library candidate. Provider behavior, language
  semantics, tooling traps, security patterns.

Ambiguous defaults to **project**.

## 4. Prune in the same pass

Remove skill lines describing a state that has since closed. A stale line is
worse than no line.

## 5. Fold in the scorer findings

Run `forge scores findings --unharvested`. For each finding, take each
unmet point as a lesson
candidate and put it through the same four questions. A point that is
about this project (a missing flow) is a project lesson or a
`status.md` gap; a point that is about how Forge's phase did its work
(non-goals came out as disclaimers) is a portable candidate, tagged
`skill:<phase>` and `source:scorer`. Search the library first: if the
same point failed in another project, use the same lesson id so the
write becomes its second sighting. Use the lesson id that `forge scores
findings` prints under each unmet point (`lesson id:`); it has the form
`scorer-<scorer slug>-<point slug>` (for example
`scorer-scope-non-goals-are-decisions`), so the same point failing in
another project lands on the same lesson. Do not compute it.
When done, run `forge scores done <stage>` for each stage handled, so
the same points are not proposed again — including points the person
declined.

## 6. Fold in the review findings

Run `forge review findings --unharvested`. Add `--json` to get each marker's
full `sha`. For each finding:

- A finding that cited a lesson id is a sighting. Write it with
  `forge lessons write` under that id, so it counts as evidence.
- A confirmed `BLOCK` or `WARN` that cited no lesson is a candidate. Put it
  through the same questions 1 to 3.
- A rejected finding that came from a lesson is evidence against that lesson.
  Propose `forge lessons retire <id> --reason ...`. Never run it unasked.
- An open `WARN` goes to `docs/context/status.md`, with origin `review <sha7>`.

When done, run `forge review done <full sha>` for each marker handled, so the
same findings are not proposed again — including the ones the person declined.
Use the full `sha` from `forge review findings --json`, not the short one.

## How to write it

Everything this pass writes or proposes follows Simplified Technical English:
library lessons, `## Lessons` lines, and the candidate list you show for
approval. Read `references/writing/ste.md` before you write. In short: the rule
comes first and starts with a command verb; rules have 20 words or fewer,
evidence sentences 25; active voice; one name for one thing.

This applies to the written text only. Talk to the user in whatever style the
session uses (terse or caveman mode is fine); quote lesson text unchanged.

## Writing to the library

Portable candidates are **shown for approval before write, never written
silently**. For each: the lesson text, proposed tags (including the `skill:` tag
that routes it), and proposed status.

A new lesson enters `observed`. If it matches an existing lesson's id, the write
appends evidence and any new tags. When that evidence spans two projects, it
promotes the lesson to `confirmed`: a sighting in a second, independent project
is what earns rule status. Two PRs in one project add evidence but do not promote.

Before you propose a lesson, look for one that already says it — a match is
found by meaning, not by id, so search with the rule's key words:

- `forge lessons search <key words>` ranks lessons by the words they share.
  Read the top hits. If one states the same rule, **reuse its id** so the write
  becomes a second sighting, and say "this confirms <id>". An id that was merged
  into another lesson still works: the write lands on the merged lesson.
- If a top hit is `retired`, show it with its reason. The library already
  learned that this rule did not hold; propose it again only with new evidence
  that answers that reason.
- `forge lessons tags` lists the tags in use, with counts. Reuse an existing
  tag value before you make a new one (`stack:typescript`, not a new `stack:ts`).
  A lesson behind an unknown spelling of a tag is a lesson no one loads.

Before you propose a library lesson, write it to a temp file and run
`forge lessons check <file>`. Fix any style warning, then show it. On approval,
run `forge lessons write <file>` (the `store` skill has the file format and where
the CLI is). Report the CLI's
output line — `added`, `promoted`, or `updated` — and stop on a non-zero exit:
an unpushed lesson is the one failure the store exists to prevent.

Report only what the CLI printed. If a command was refused, failed, or did not
run, say that the lesson was **not** written. Never report a write you did not
see confirmed.

## Checkpoints

Hooks also ask for a short harvest on their own: every few turns, before a
commit, after a compaction, and — as this full pass — before a pull request
(`lessonCheckpoints` in the Forge config sets which). Treat each as this pass
over the work since the last checkpoint: same four questions, same approval
before any write. When nothing qualifies, carry on without mentioning it — a
checkpoint that always talks gets ignored.

## Rules

- Harvest runs before the PR, not after. A lesson deferred is a lesson lost.
- Never write a library lesson the user has not seen.
- The library is not a diary. If you cannot state the lesson as a rule someone
  could follow, it is not ready to be written.
