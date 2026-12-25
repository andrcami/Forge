---
name: plugin-skills
description: "Standard for Forge's shipped prose — skills/*/SKILL.md, references/, hooks/, and the evals that prove them. Use when changing any shipped skill, reference, template, scorer, the blueprint, the explainer text, or a hook."
---

# Plugin-skills standard

Settled by the architecture decision (`docs/forge/architecture.md`). Do not
re-litigate these in code.

## Binding rules

- Write shipped text in Simplified Technical English
  (`references/writing/ste.md`).
- Keep the blueprint the single source of the phase order; a skill names a
  stage, it does not restate the order. (architecture D1)
- Keep `references/explainer.json` in step with the blueprint, the skills and
  `references/companions.json`; `tests/explainer.test.ts` fails on drift.
  (architecture D7)
- A change to `skills/`, `references/`, `hooks/` or `evals/` needs a fresh
  eval receipt before the PR merges: CI runs `npm run eval:receipt`. Use the
  `run-evals` skill to run the samples and commit `evals/receipt.json`.
- Bump the version in `.claude-plugin/plugin.json`, `package.json` and
  `package-lock.json` together on each release. (architecture D6)
- A skill description has no angle brackets (the skill evaluator rejects them).
- A skill that pushes, publishes or opens a PR asks the user first.
  (architecture D9)

## Boundaries

- **Owns:** `skills/`, `references/`, `hooks/`, `.claude-plugin/plugin.json`.
- **Contracts:**
  - Skills call the `forge` CLI (owned by `backend`) and quote its output.
  - `skills/*/SKILL.md` frontmatter feeds the README table (`npm run
    skills:readme`, checked by `skill-checks.yml`).
  - Eval samples in `evals/projects/` assert on what skills write; a wording
    change can break a `contains` pattern.
- Repo-local skills (this folder, `.claude/skills/`) are not shipped. Do not
  put Forge-codebase rules in `skills/`.

## Commands

- Explainer drift: `npx vitest run tests/explainer.test.ts`
- README skill table: `npm run skills:readme`
- Evals: see the `run-evals` skill (`npm run eval`, `npm run eval:check`,
  `npm run eval:receipt`)
- Pins: `npm run pins:check`
- Full check: `npm run verify`

## Reference

- `references/writing/ste.md` — the writing standard.
- `evals/README.md` — the eval harness.
- `.claude/skills/run-evals/SKILL.md` — running evals and its lessons.

## Lessons

<!-- Filled by forge-harvest. Each line: the rule, then a one-clause source.
     Write the rule in Simplified Technical English: a command verb first,
     20 words or fewer, active voice (Forge's references/writing/ste.md).
     Prune stale lines in the same pass as you add new ones. -->

- When you add a rule or a severity to the review, update every step that
  lists the valid rules. In the Always on change, stage 4 of the review skill
  did not know the new rule, so a `BLOCK` that cited it fell to `SUGGEST`.
  (branch: security-checklist-gaps)
