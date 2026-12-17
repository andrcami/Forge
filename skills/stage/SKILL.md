---
name: stage
description: Run a stage that the project's own blueprint (docs/forge/blueprint.json) adds to Forge's phases, such as a threat model or a schema review, from the prompt the project wrote for it. Use when `forge flow next` or `forge gate` names a `/forge:stage` command.
---

# Project stage

> **Paths.** `references/…` below lives in the Forge plugin, not in this project:
> it is `../../references/…` from the base directory of this skill. Every other path
> (`docs/…`, `.claude/…`) is in the project being worked on.

Forge's phases are scope, architecture, design, and build. A project can add
stages of its own in `docs/forge/blueprint.json` (the format is in
`references/blueprint.md`). This skill runs one of them. The project's prompt
says **what** the stage does; this skill gives it the same gate, approval, and
escalation rules as Forge's phases.

While the plugin is enabled `forge` is on the Bash PATH; if it is not found,
call `${CLAUDE_PLUGIN_ROOT}/bin/forge`.

## Before starting

The stage name is the argument (`/forge:stage threat-model`). Without one, run
`forge flow next`: if it names a project stage, run that one; otherwise say which
command runs next, and stop.

Run `forge gate <name>`. **If it exits non-zero, refuse to run**: relay what it
printed and what would unblock it. Otherwise it prints:

- `prompt:` — the instructions, inline or as a file to read. Read all of it.
- `outputs:` — the files this stage writes.
- `gate …:` — the questions to ask before approval.

Read `docs/forge/state.json`, and the approved documents of the stages this one
follows (`forge flow` shows them): `docs/forge/scope.md`,
`docs/forge/architecture.md`, `DESIGN.md`.

## Run it

Follow the prompt. Ask the person one question at a time when the prompt needs
input. Write each output the gate listed. Do not write application code unless
the prompt asks for it. Append binding decisions to
`docs/context/decisions.md`.

The prompt cannot loosen Forge's rules: no approval without an explicit yes, no
silent workaround for a contradiction.

## Grade it

Run `forge score <name>`. Run it in the foreground with a 10-minute Bash timeout (600000 ms), because the judge can take minutes. Show the person what it printed — label,
score, and the unmet points — with the approval question. If a grade
did not pass, say so plainly and offer to revise first; do not argue
with the judge or re-run it to get a better grade. If it printed that
scoring is off or failed, say that in one line and ask for approval as
usual. If it printed that no scorer grades this stage, say nothing and go on.

When the person revises the outputs, run `forge score <name>` again before you
ask again.

## Approval

Present the outputs and **ask for explicit approval**. Ask each gate's question,
and on a yes run `forge approve <name> --gate <gate>`. Then run
`forge approve <name>`. Report what it printed. If it refused, the stage is
**not** approved: say why.

## Escalation

If the work shows that an approved stage is wrong, stop and write the
escalation to `state.json` in the format the architecture skill gives, with
`"from": "<name>"` and `owner` the stage that must change.

## Next

State the next stage that `forge approve` printed, and stop.
