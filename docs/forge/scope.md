---
origin: adopted
---

# Scope — Forge

**Date:** 2026-12-23
**Size class:** product [you]

## Problem

A project's `.claude/skills/` compounds value: each branch folds its lessons
back into the skill that owns them, so later sessions start ahead of earlier
ones. Two limits: [you]

1. The value is trapped in one repo. A lesson learned there is often
   stack-agnostic and would prevent the same bug anywhere, but no other project
   can see it. [you]
2. New projects start cold. There is no path from "I have an idea" to a repo
   with the right skills, the right architecture, and the lessons of every
   prior project already loaded. [you]

Also missing: [you]

- **One view across projects.** Nothing shows every project's phase and the
  shared lesson library in one place.
- **A way in for existing code.** A repo that was not started with Forge has no
  way to get the same documents, skills and lessons.
- **A check before the pull request.** Nothing checks a branch against its
  scope, plan and binding decisions, with evidence, before the PR opens.

## Users

Solo developers first, small teams that share one lesson library second. When
their needs conflict, the solo developer wins. [you]

## Today's alternative

None recorded: different users and teams work differently. [you]

## Core flows

1. **New project phases** — `/forge:scope` → `/forge:architect` →
   `/forge:design` → `/forge:build`, each gated by `forge gate` and
   `forge approve`. [repo] `skills/scope/SKILL.md`, `skills/build/SKILL.md`,
   `src/blueprint.ts`, `references/blueprint.json`
   **Check:** in an empty repo, run scope through build; each phase refuses
   until the one before it is approved, and build ends with generated skills
   and a `CLAUDE.md`. [you]
2. **Adopt an existing repo** — survey → as-built documents → plan → one
   commit per item on `forge/adopt`. [repo] `skills/adopt/SKILL.md`,
   `src/adopt.ts`
   **Check:** on an existing repo, `/forge:adopt` ends on `forge/adopt` with
   as-built documents, one commit per item, and no application code changed. [you]
3. **Review and harvest** — `/forge:review` records a verdict for `HEAD`;
   `/forge:harvest` folds lessons into skills and the library before a PR.
   [repo] `skills/review/SKILL.md`, `skills/harvest/SKILL.md`, `src/review.ts`,
   `hooks/lesson-checkpoint.mjs`
   **Check:** on a branch, `/forge:review` writes a verdict for `HEAD`,
   `/forge:harvest` adds the branch's lessons to a skill or the library, and a
   PR is held until both ran. [you]
4. **Lessons and dashboard** — lesson library in a local folder or a git repo,
   managed by `/forge:lessons`; a local dashboard shows projects, library,
   companions and the "How Forge works" explainer. [repo] `src/store/`,
   `skills/lessons/SKILL.md`, `src/dashboard/server.ts`, `dashboard/app.js`
   **Check:** `forge dashboard` opens on 127.0.0.1 and shows every registered
   project with its phase, the library's lessons, and How Forge works on
   the Help tab. [you]

## First release

| Flow | v1 | Later |
|---|---|---|
| New project phases | ✓ | |
| Adopt an existing repo | ✓ | |
| Review and harvest | ✓ | |
| Lessons and dashboard | ✓ | |

All four flows ship today, at version 0.24.1. [repo] `.claude-plugin/plugin.json`,
`package.json`. None is behind a flag. [repo] `src/cli.ts`

## Riskiest assumptions

| Assumption | If wrong | How v1 finds out |
|---|---|---|
| A lesson learned in one project prevents the same mistake in another. [you] | The library is noise; the main reason for Forge is gone. | Lessons reach `confirmed` from a second project. |
| Users accept phase gates and approvals instead of going straight to code. [you] | Users bypass the gates; the documents go stale. | Projects reach build without bypassing gates. |
| Model-run phases give results that are stable enough run to run. [you] | Phases drift; users cannot trust a gate. | Eval samples pass on each change (`evals/receipt.json`). |
| Small teams share one git lesson library without it turning noisy. [you] | Teams fork libraries or stop writing lessons. | Merge and retire activity stays small next to new lessons. |

## Non-goals

- Not a code generator. Forge scaffolds skills, documents and repo structure;
  application code comes later through the normal development workflow. [you]
- Not a replacement for `superpowers`. Forge delegates planning, TDD and
  verification to it where present. [you]
- Not a hosted service. The lesson store is git: no API, no server, no
  accounts. (The dashboard is a local server on 127.0.0.1.) [you]
- Not stack-opinionated. Every stack competes on merit. [you]

## Success criteria

- Every eval sample passes on each change; CI checks the receipt. [you]
- Library lessons are confirmed by a second project and loaded by later
  projects. [you]
- New and adopted projects get through the phases to a first PR without
  bypassing gates. [you]
- Review finds fewer issues that a library lesson already covers. [you]

## Surfaces

- **CLI** — `forge`. [repo] `bin/forge`, `src/cli.ts`
- **Claude Code plugin** — skills and hooks. [repo] `.claude-plugin/plugin.json`,
  `skills/`, `hooks/hooks.json`
- **Web app (local)** — the dashboard, served on 127.0.0.1. [repo]
  `src/dashboard/server.ts`, `dashboard/`

The dashboard has user-facing UI, so the design phase applies.

## Brand and feel

- Charcoal and ember palette, flame mark, system type. [repo]
  `dashboard/style.css`, `assets/icons/`
- Three adjectives: clear, guiding, workmanlike. [you]
- Must not feel like: a generic SaaS analytics template. [you]
- Real imagery: none beyond the flame icon. [repo] `assets/icons/`

## Constraints

- **Budget:** none. [you]
- **Team:** one developer, with Claude. [you]
- **Deadline:** none. [you]
- **Compliance / regulated data:** none — no card payments, EU personal data
  or health data. [you]
- **Systems that must be integrated:** Claude Code plugin system [repo]
  `.claude-plugin/plugin.json`; git and GitHub for the lesson store and `gh`
  [repo] `src/store/git.ts`, `src/setup.ts`; GitHub Actions CI on Node 22
  [repo] `.github/workflows/ci.yml`.
