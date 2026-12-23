# Context memory

Any session — human or agent — should cold-start from these files without
replaying old conversations.

- `status.md` — current state, in flight, next. Rewritten, not appended.
- `decisions.md` — one entry per decision. Appended, never rewritten.

The binding architecture decisions (D1–D9) and the one invariant live in
`docs/forge/architecture.md`. The dashboard's look lives in `DESIGN.md`. Older
design specs are in `docs/superpowers/specs/`.

Memory updates ship in the same PR as the work they describe. Stale memory is
worse than no memory.
