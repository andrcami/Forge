---
name: scope
description: Phase 1 of Forge — the product phase. Interview the user to pin down the problem, users, the first release, and the riskiest assumptions; classify project size; and write the scope document. Use at the start of a new project, before any architecture, design, or implementation work.
---

# Phase 1 — Scope

> **Paths.** `references/…` below lives in the Forge plugin, not in this project:
> it is `../../references/…` from the base directory of this skill. Every other path
> (`docs/…`, `DESIGN.md`, `.claude/…`) is in the project being worked on. When a
> generated file links a Forge reference, write the resolved absolute path.

The product phase. Capture what is being built, for whom, what ships first, and
how much ceremony it warrants. Nothing is designed here and nothing is built —
but every later phase decides from this document, so a thin scope makes a
confident architecture for the wrong product.

## Before starting

The phase order lives in the blueprint (`references/blueprint.json`, extended
by the project's `docs/forge/blueprint.json` when it has one), and the `forge`
CLI enforces it. While the plugin is enabled `forge` is on the Bash PATH; if it
is not found, call `${CLAUDE_PLUGIN_ROOT}/bin/forge`.

Run `forge gate scope`. Scope may always run unless an escalation owned by
another phase is open; if the command exits non-zero, relay what it printed and
stop. Read `docs/forge/state.json` if it exists. If a scope is already approved,
say so and ask whether this is a revision before overwriting. If an escalation
owned by `scope` is open, this run is the revision that resolves it: start from
its `conflict` and `proposal`. Approving the revised scope closes it.

## The interview

**One question at a time.** Multiple choice where the option set is closed, open
where it is not. Do not batch questions into a form — the answers to early
questions change which later questions matter.

Cover, in roughly this order:

1. **The problem** — what is broken or missing, stated without a solution in it
2. **Users** — who they are, what each is trying to get done, and which one v1
   serves first when they conflict
3. **Today's alternative** — what those users do now instead (a spreadsheet, a
   competitor, nothing). This is what v1 has to beat, and the bar is usually
   lower or higher than assumed
4. **Core flows** — the three to seven paths that must work, each with the
   check a person would do to say it works. Each becomes an e2e test
5. **First release** — which flows ship in v1 and which wait. Slice by the
   smallest thing a real user would use, not by layer
6. **Riskiest assumptions** — what has to be true for this to be worth
   building, and how v1 will find out
7. **Non-goals** — what this deliberately does not do
8. **Success criteria** — observable, not aspirational
9. **Surfaces** — web app, marketing site, mobile, CLI, API only. This decides
   whether the design phase runs
10. **Brand and feel** — only when a surface has UI: existing brand assets, three
    adjectives, products whose feel they like or dislike. Capture, do not design
11. **Constraints** — budget, team size and fluency, deadline, compliance, systems
    that must be integrated. For compliance, ask which regimes apply. Then ask
    the data questions, because a regime can apply even when nobody names it:
    card payments? personal data of EU residents? US health data (PHI)? B2B
    customers who run vendor reviews? US federal customers? Record the regimes
    and the data facts, or `none`. The `security` skill turns its compliance
    checks on from this line (`references/security/frameworks.md`)

Stop asking once the answers stop changing what would be built.

When `product-management:product-brainstorming` is present and the problem
itself is still vague, use it to sharpen the problem before the interview, and
say so. When `product-management:write-spec` is present, a `product` may use it
to draft per-flow specs **after** approval — the scope stays the gate.

## Non-goals are load-bearing

The scope document's most valuable section at month three is the list of what you
decided not to build. The architecture phase uses it to reject candidates that
win only on capabilities this project does not want. Push for real non-goals —
"we are not doing realtime", "no mobile app", "single tenant only" — not polite
disclaimers.

## The first release is load-bearing too

Architecture sizes the system for v1 and keeps doors open for what follows; a
scope that does not separate the two gets an architecture for the whole wish
list. Push back on a v1 that contains every flow.

## Size classification

Propose a class from the interview; the user confirms. This is the ceremony dial
for every later phase.

| Class | Means | Architecture phase | QA gates |
|---|---|---|---|
| `throwaway` | script, spike, one-off | skipped (design too) | none |
| `tool` | single-purpose, one or few users | short — stack named + rationale | typecheck + test + build |
| `product` | multi-user, real data, will live | full — discriminators, 3 candidates, decision doc | full gates + review agents |

For `throwaway`, the interview stops at problem, core flows, and constraints.

A wrong guess costs one correction, so guess rather than asking cold.

## Output

Write `docs/forge/scope.md` from `references/templates/scope.md`.

Once the user has confirmed the size class, write `docs/forge/state.json` with
the class and surfaces. Do this before you grade the scope, because `forge score`
needs the file. On a revision, change only `sizeClass` and `hasUI` and keep
everything else (including `scores`):

```json
{
  "phase": "scope",
  "sizeClass": "<class>",
  "hasUI": <true if any surface has a user-facing UI>,
  "approvals": {},
  "escalation": null
}
```

## Grade it

Run `forge score scope`. Run it in the foreground with a 10-minute Bash timeout (600000 ms), because the judge can take minutes. Show the person what it printed — label,
score, and the unmet points — with the approval question. If a grade
did not pass, say so plainly and offer to revise first; do not argue
with the judge or re-run it to get a better grade. If it printed that
scoring is off or failed, say that in one line and ask for approval as
usual.

When the person revises the document, run `forge score scope` again before you
ask again.

## Approval

Present the scope and **ask for explicit approval**. Approval is
`forge approve scope` and nothing else: do not write `state.json` at approval.
The command stamps the approval, closes an escalation that scope owns, and prints
the next stage. If `forge gate scope` listed gates, ask each one first, and on a
yes run `forge approve scope --gate <name>`.

Then run `forge projects add`. The dashboard then finds this project.

Do not stamp the approval until the user has actually approved. The gate is the
approval, not the document.

## Next

State the next stage that `forge approve scope` printed (or run
`forge flow next`), and stop. With Forge's blueprint, a `throwaway` goes to
`/forge:build`; a `tool` or `product` goes to `/forge:architect`.
