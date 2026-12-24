---
name: review
description: "Review a branch before its pull request: check it against the scope, plan, and binding decisions, run the project's concern skills as reviewers with file:line evidence, check tests at the boundary, and record the verdict the PR hold reads. Use before opening a PR, or with --plan before implementing a plan."
---

# Review

> **Paths.** `references/…` below lives in the Forge plugin, not in this project:
> it is `../../references/…` from the base directory of this skill. Every other path
> (`docs/…`, `.claude/…`) is in the project being worked on.

Review checks a branch against what it was meant to do, then against the
project's own rules. It is an ongoing command, like harvest, not a phase.

```
/forge:review              # review this branch against its base
/forge:review --plan       # review an implementation plan before coding starts
/forge:review --fix        # after the review, propose fixes for BLOCK findings
```

Every review write goes through the `forge` CLI. While the plugin is enabled
`forge` is on the Bash PATH; if it is not found, call
`${CLAUDE_PLUGIN_ROOT}/bin/forge`. **Never write the marker JSON by hand.**
The report and the marker read as normal prose; caveman mode does not apply.

## Before starting

- Read `docs/forge/state.json`. For a `throwaway`, say that review does not
  run for a throwaway, and stop.
- Refuse when build has not run: `.claude/skills/qa/SKILL.md` is missing.
  Build generates `qa` for every `tool` and `product`. Say to run
  `/forge:build` first, and stop.
- Find the base: the PR base when known, else `main`, else `master`. Say which
  base you used. Diff with `git diff <base>...HEAD`.
- Review is not a blueprint stage. Do not call `forge gate` or `forge approve`
  for it.

## Stage 1 — Intent

Find what the branch is meant to do. Use the first source that exists, and say
which one you used:

1. the linked issue (the PR body, or `Refs #N` in a commit message);
2. the plan file the build handoff wrote;
3. the branch name and the commit messages;
4. none: say "no stated intent found", record the intent as `none`, and do
   stages 2 to 4 only.

Compare the diff with that intent, `docs/forge/scope.md` (v1 flows, non-goals),
and `docs/forge/architecture.md` (binding decisions). Give one verdict:

- `aligned`;
- `partial`: list what is missing;
- `misaligned`: the branch builds a non-goal, contradicts a binding decision,
  or builds a different feature than its intent.

`misaligned` is about what the branch is for. A defect in how the branch does
its intent is not `misaligned`, even when the defect breaks a v1 flow or a rule
in a concern skill: for example, a handler that stores a request before it
checks the signature. Give `aligned` or `partial`, and let the panel report the
defect as a `BLOCK`, so the concern skill that owns the rule reviews it.

**On `misaligned`, stop.** Do not start the panel. Name the non-goal, decision,
or intent that the branch breaks. When the conflict is with a document, not
the code, raise an escalation in the format every phase reads (see
`skills/architect/SKILL.md`, *Escalation*), with `"from": "review"` and
`owner` set to the phase that owns the document. Its owner closes it with
`forge approve <owner>`.

Then record the stop with its evidence:

- Write a findings file with one `BLOCK` per conflict. `where` is a
  `file:line` in the diff that builds the non-goal or breaks the decision.
  `rule` is the non-goal as `scope.md` names it, or the decision id
  (`architecture D2`).
- Write a short report that names the non-goal or decision, the intent
  source, and each BLOCK with its `file:line`.
- Run, with no `--panel` (no reviewer ran):

```
forge review mark --verdict misaligned --intent misaligned --source "<intent source>" \
  --base <base sha> --findings <findings.json> --report <report.md>
```

## Stage 2 — The panel

Choose the reviewers with `references/review/panel.md`. A change to docs only
needs no reviewer: say so, skip this stage, and go to stage 3. A change to
lockfiles only gets the `security` reviewer alone when the `security` skill has
the supply chain row, else no reviewer. Else:

- Start each reviewer as a subagent with the brief in
  `references/review/reviewer.md`. Start all of them in one message, so they
  run in parallel. Reviewers do not message each other.
- Give each reviewer only the diff of its own paths, its `SKILL.md`, and the
  binding decisions it enforces.
- The `security` reviewer uses the first path that is present:
  `security-audit` in guidance mode, then `/security-review`, then the built-in
  checklist in `references/security/skills.md`. Say which path ran. On every
  path it also runs the **Always on** items of that checklist. It tags
  each finding and writes the coverage table per
  `references/security/frameworks.md`.
- When `.claude/skills/security/SKILL.md` has no `## Frameworks` section, run
  the `security` reviewer with the technical tier anyway. Stage 4 adds the
  old-skill notice (see stage 4).

## Stage 3 — Tests at the boundary

Read the flow-to-test map in `.claude/skills/qa/SKILL.md`.

- Each core flow the diff touches must have a spec whose status is not
  `planned`. A missing spec is a `BLOCK` for a `product` and a `WARN` for a
  `tool`. The rule is the `qa` skill's binding rule.
- A spec that mocks the boundary its flow crosses (the database, the payment
  provider, the browser) is a `WARN`: it does not prove the flow.
- Run `test` from `docs/forge/commands.json`. Then run `integration` and `e2e`
  where their services exist.
- Report each command as `passed`, `failed`, or `not run` with the reason.
  **Never report a command as passed when it did not run.**

## Stage 4 — Synthesis

1. Deduplicate the findings across reviewers. Keep the most severe copy, and
   keep its `tags:` line when any copy has one.
2. Check each `BLOCK`. Its `file:line` must be in the diff. Its rule must exist
   in the named skill, in `docs/forge/architecture.md` or `decisions.md`, or in
   the lesson library (`forge lessons list --json`). For a `security` finding,
   the verdict rules in `references/security/frameworks.md` are also a valid
   rule (an estimated CVSS of 9.0 or higher). When either check fails,
   downgrade it to `SUGGEST` and say why. An **Always on** item
   (`security checklist <n>`) is a valid rule for a `WARN`. When a `BLOCK` on a
   diff line cites one, keep the `BLOCK` only in two cases: its estimated CVSS is
   9.0 or higher, or it also names a binding rule. Else make it a `WARN`, not a
   `SUGGEST`.
3. Print the summary block:

   ```
   Intent: aligned (source: plan docs/plans/2026-11-20-invites.md)
   Panel:  backend, database, qa, security (security-audit, guidance mode)
   Tests:  test ✓  integration ✓  e2e not run (no browser)
   BLOCK 1 · WARN 3 · SUGGEST 2
   ```

   When `.claude/skills/security/SKILL.md` has no `## Frameworks` section, say
   in your reply that the security skill predates the framework sections and
   that the refresh in /forge:build updates it. `forge review mark` adds the
   same notice to the saved report, so do not write it there yourself.

   Then list each finding in reviewer format, with its `tags:` line. After the
   findings, copy the `security` reviewer's coverage block as it wrote it.
   Verdict: `pass` if no `BLOCK`, else `changes`.
4. Write the findings to a temp JSON file. Write the report to a temp file: the
   step 3 summary, then each finding in reviewer format, as
   `BLOCK | WARN | SUGGEST — <file>:<line> — <what>`, then `rule:` and `fix:`
   lines (and `tags:` for a security finding), each with its `file:line`. Then
   write the coverage block. The findings file is an
   array:

   ```json
   [{ "severity": "WARN", "where": "src/api/invite.ts:42", "what": "...",
      "rule": "backend: validate input at the handler", "lessonId": "...",
      "outcome": "open" }]
   ```

   `lessonId` is set only when the rule is a lesson. `outcome` is `open` until
   the user confirms or rejects the finding.
5. Record the verdict:

   ```
   forge review mark --verdict pass|changes --intent aligned|partial|none \
     --source "<intent source>" --base <base sha> --panel backend,qa,security \
     --findings <findings.json> --test test=passed --test integration=passed \
     --test e2e="not run" --report <report.md>
   ```

   `pass` requires zero `BLOCK` findings. Report what the CLI printed. If it
   exits non-zero, say that the verdict was **not** recorded.

The PR hold reads the marker for the current `HEAD`. A new commit needs a new
review, except one that changes only `docs/context/` or `.claude/skills/*/SKILL.md`
(harvest's lesson edits): the newest review on an ancestor then still counts.

## --fix

- Propose a fix for one `BLOCK` at a time. Wait for approval before each.
- Do not commit. The user decides what is committed.
- After the fixes, run stage 3 again. Then run only the reviewers whose paths
  changed.
- Stop after three rounds. Report each `BLOCK` that is still open.
- Mark again only after the user commits, at the new `HEAD`: the old marker does not cover the fixes.

## --plan

Use this after `superpowers:writing-plans`, before implementation starts. Run
stage 1 against the plan file instead of a diff. Report:

- each step that traces to no scope flow;
- each step that touches a non-goal or contradicts a binding decision;
- each flow the plan covers that has no test in the plan.

A step that touches a non-goal or contradicts a binding decision makes the
plan `misaligned`. Then stop and raise the escalation, as in stage 1.
**Write no marker.** A plan has no `HEAD` to hold.

## What harvest takes from this

Harvest reads the findings in the marker through
`forge review findings --unharvested`, and closes them with
`forge review done <full sha>`. A finding that cites a lesson is a new
sighting of it. A confirmed finding that cites no lesson is a lesson
candidate. A rejected finding that came from a lesson is evidence to retire
that lesson.

So record each outcome. When the user confirms or rejects a finding in the
session, set its `outcome` to `confirmed` or `rejected` in the findings file.
Then run `forge review mark` again at the same `HEAD`, with **all** the same
flags as before (`--verdict`, `--intent`, `--source`, `--base`, `--panel`,
each `--test`, `--report`) and the updated `--findings` file. It overwrites the
marker for that sha, so a flag you omit resets to empty. Record outcomes
before harvest: a new mark resets the marker's `harvested` state.

## Rules

- Stop on `misaligned`. A well-built wrong feature is not a pass.
- A `BLOCK` needs a `file:line` in the diff and a named rule. Else it is a
  `SUGGEST`.
- Never report a test, a reviewer, or a mark that did not run.
- Never write the marker JSON by hand. Use `forge review mark`.
