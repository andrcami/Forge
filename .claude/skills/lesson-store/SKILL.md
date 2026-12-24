---
name: lesson-store
description: "Lesson-store standard for Forge — the lesson format, the local and git backends, and the rules that keep the library from losing a lesson. Use when changing src/store/, src/lesson.ts, src/library.ts, src/project-lessons.ts, lesson commands in src/cli.ts, or the dashboard's library and Optimise routes."
---

# Lesson-store standard

Settled by the architecture decision (`docs/forge/architecture.md`). Do not
re-litigate these in code.

## Binding rules

- **The one invariant:** never lose a lesson in the library. Every change to
  the store must keep each lesson, its evidence and its aliases.
- Retire a lesson with a reason; do not delete its file. (architecture D4,
  `src/store/local.ts`)
- A merge keeps the evidence of every source and keeps the old ids as aliases.
  (`src/store/local.ts`, `tests/store-local.test.ts`)
- Do not merge a `retired` lesson with an active one. (`src/store/local.ts`)
- The git backend pulls before a read and commits and pushes after a write. A
  failed push must leave the local commit in place, never reset it.
  (`src/store/git.ts`)
- Never push the library without the user's approval of the lesson; the CLI
  writes only what a skill showed the user. (architecture D9)
- Validate a lesson before it is written (`validateLesson`, `forge lessons
  check`). Write lesson text in Simplified Technical English.

## Boundaries

- **Owns:** `src/store/` (`types.ts` `LessonStore`, `local.ts`, `git.ts`,
  `remote.ts` pull and push, `lock.ts` one Forge process at a time in the clone,
  `index.ts` `createStore`), `src/remote-git.ts` (git with a time limit), `src/lesson.ts` (format, validation),
  `src/library.ts`, `src/project-lessons.ts`, `src/similarity.ts`.
- **Contracts:**
  - `LessonStore` interface (`src/store/types.ts`) — backends are swappable
    behind it.
  - The lesson file format (frontmatter `id`, `scope`, `status`, `tags`,
    `evidence`, `retired_reason`, `aliases`, then the body) — other machines and
    older Forge versions read the same library.
  - The dashboard reads and applies merges through `/api/lessons`,
    `/api/optimise`, `/api/apply`, `/api/library/*` (`src/dashboard/server.ts`).

## Commands

- Store tests: `npx vitest run tests/store-local.test.ts tests/store-git.test.ts tests/lesson.test.ts tests/library.test.ts`
- Check a lesson file: `npm run forge -- lessons check <file.md>`
- Full check: `npm run verify`

## Reference

- `skills/store/SKILL.md` and `skills/lessons/SKILL.md` — how skills use the
  store.
- `docs/superpowers/specs/2026-08-31-forge-framework-design.md` — "Phase 4 —
  Lessons and harvest" (the two-axis model, tiers, lifecycle).

## Lessons

<!-- Filled by forge-harvest. Each line: the rule, then a one-clause source.
     Write the rule in Simplified Technical English: a command verb first,
     20 words or fewer, active voice (Forge's references/writing/ste.md).
     Prune stale lines in the same pass as you add new ones. -->

- To change the text of a library lesson, run `forge lessons merge <file>
  --from <id>` with the same id. `forge lessons write` keeps the text of a
  lesson that exists and adds only evidence and tags. (PR #76)
- Read the output of `forge lessons check` before you run `forge lessons
  write`. The check exits 0 on a style warning, so a `&&` chain writes the
  lesson anyway. (PR #77)
