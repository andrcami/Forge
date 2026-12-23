---
name: context-memory
description: "How Forge's repo keeps memory between sessions — docs/context/status.md, decisions.md, and when to update them. Use at session start, at session end, and whenever a decision is made outside the architecture doc."
---

# Context-memory standard

Settled by the architecture decision (`docs/forge/architecture.md`). Do not
re-litigate these in code.

## Binding rules

- At session start, read `docs/context/status.md`, then
  `docs/context/decisions.md`, then the binding decisions in
  `docs/forge/architecture.md`.
- Rewrite `status.md` (current state, in flight, next). Do not append to it.
- Append to `decisions.md`, one entry per decision made outside the
  architecture doc. Never rewrite an entry; supersede it.
- Update memory in the same PR as the work it describes.
- Several sessions work on this repo at once: each works in its own worktree,
  and memory changes merge through PRs, not through a shared checkout.

## Boundaries

- **Owns:** `docs/context/`.
- **Reads:** `docs/forge/` (scope, architecture, state), `DESIGN.md`,
  `docs/superpowers/specs/`.

## Commands

- Where the project stands: `npm run forge -- flow`
- What to run next: `npm run forge -- flow next`

## Reference

`references/templates/context/` — the templates these files came from.

## Lessons

<!-- Filled by forge-harvest. Each line: the rule, then a one-clause source.
     Prune stale lines in the same pass as you add new ones. -->

Rules (confirmed in the library):

- Give a decision record its number when its branch is rebased for merge, not when the branch starts. (library: decision-ids-collide-in-parallel)

Suggestions (observed once; not yet rules):

- Suggestion (observed): Search the repo docs and memory first when the user asks you to recall a decision from another Claude session. (library: recall-decisions-from-other-sessions)
