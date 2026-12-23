# Decisions

Append one entry per decision made outside the architecture doc. Never rewrite
history — supersede an entry instead.

## 2026-12-23 — Forge is managed as a Forge project (adopted)

**Decision:** Forge's own repo is adopted with `/forge:adopt`. Scope,
architecture and design are as-built records (`origin: adopted`) of version
0.24.1. The binding decisions are D1–D9 in `docs/forge/architecture.md`.
**Why:** So `forge gate` passes for later Forge work (first: the redesign of
the dashboard's How Forge works tab), and Forge's own changes get the same
review, harvest and concern skills as any project.
**Alternatives rejected:** Apply the design method without a gate, as the
2026-12-19 dashboard design did — it gives no phase approval and no concern
skills.

## 2026-12-23 — Repo-local skills live in `.claude/skills/`, shipped skills in `skills/`

**Decision:** The concern skills adopt generates for working on Forge go in
`.claude/skills/`. They are not part of the plugin. Shipped skills stay in
`skills/`.
**Why:** Plugin users must not get skills that describe Forge's own codebase.
Changes in `.claude/skills/` also do not change the eval receipt's coverage
(`skills/`, `references/`, `hooks/`, `evals/`).
**Alternatives rejected:** None considered.

## 2026-12-23 — Project memory lives in `.claude/CLAUDE.md`, not the root

**Decision:** Forge's project `CLAUDE.md` is `.claude/CLAUDE.md`. The repo
root has no `CLAUDE.md`.
**Why:** The repo root is the plugin root. `claude plugin validate --strict`
(CI, `ci.yml`) warns that a root `CLAUDE.md` is not loaded as plugin context,
and `--strict` fails on the warning. Claude Code loads `.claude/CLAUDE.md` as
project memory too.
**Alternatives rejected:** Drop `--strict` from CI — it would hide other
manifest warnings.

## 2026-12-19 — Dashboard direction: "The shop floor"

**Decision:** Pipeline board first, charcoal and ember, system type, no
framework. Recorded in `DESIGN.md`.
**Why:** Chosen by the user from three mockups (see `DESIGN.md`, Rejected
directions).
**Alternatives rejected:** Workbench; Library atlas — reasons in `DESIGN.md`.
