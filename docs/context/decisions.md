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

## 2026-12-23 — How Forge works tab: "Rail and sheet"

**Decision:** The explainer tab becomes a vertical step rail (Once per project,
then a boxed, slate "For each branch of the plan" loop) with the selected
step's sheet beside it, one line-icon set for steps, skill kinds and sections,
and folding sheet sections. Recorded in `DESIGN.md`.
**Why:** Chosen by the user from three rendered directions
(`docs/design/2026-12-23-explainer-ux-mockups.html`); the user asked for the
branch loop to be more prominent (revision 2).
**Alternatives rejected:** A · Station line (panel below the flow, scroll away
from the selection); C · Documents on the line (too wide, build's outputs do
not fit one node). Reasons in `DESIGN.md`.

## 2026-12-24 — Claude-Red is a source of gaps, not a companion

**Decision:** Forge does not install or load `SnailSploit/Claude-Red`. A
comparison with it gave items 12–16 of the built-in security checklist, in our
own words.
**Why:** It is written for attacks on live targets, and a review needs a
`file:line` and a rule. Its AI skill holds prompt-injection samples that would
enter the reviewer's context, and several files are larger than 350 KB.
**Alternatives rejected:** Add it as a companion — for the reasons above. Copy
its web checklists — `security-audit` already covers most of those topics.

## 2026-12-25 — How Forge works is part of the Help tab

**Decision:** The dashboard has one Help tab, last. It holds the to-do list, How
Forge works (rail and sheet, unchanged), the how-tos, and one A–Z word list.
Recorded in `DESIGN.md`.
**Why:** Both tabs explained Forge, and six words had two definitions. The user
asked for the merge and approved the name and the order.
**Alternatives rejected:** Keep the name "How Forge works" — people look for
"Help" when they are stuck. Move all words to `references/explainer.json` — it
needs a paid eval run, and some words are only about the dashboard.
