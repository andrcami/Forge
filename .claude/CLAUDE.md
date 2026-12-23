# CLAUDE.md — Forge

Forge is a Claude Code plugin that drives a project from scope through
architecture and design into development, generates the project's concern
skills, and keeps a portable lesson library shared across every project. It also
adopts existing repos, reviews branches before their PR, and shows every
project and the library on a local dashboard. This repo is itself a Forge
project (adopted, `docs/forge/`).

Shipped plugin content lives in `skills/`, `references/`, `hooks/` and
`.claude-plugin/`. The skills in `.claude/skills/` are for working on this repo
only; they are not shipped.

## Session start

1. Read `docs/context/status.md` — current state, in-flight work, next steps.
2. Skim the skills index below and load those matching this session's work.
3. For anything architectural, `docs/forge/architecture.md` is binding.
4. For anything visual, `DESIGN.md` is binding.

## Skills index (`.claude/skills/`)

| Skill | Use for |
|---|---|
| `backend` | the `forge` CLI core (`src/`, `bin/forge`) and the dashboard server (`src/dashboard/`) |
| `lesson-store` | the lesson format and store (`src/store/`, `src/lesson.ts`, `src/library.ts`) |
| `plugin-skills` | shipped prose: `skills/`, `references/`, `hooks/`, the explainer text |
| `run-evals` | running the eval samples and committing `evals/receipt.json` |
| `frontend` | the dashboard page (`dashboard/`) |
| `design-system` | the dashboard's look, tokens, motion and UI review gate |
| `qa` | test layers, the flow-to-test map, checks before a PR |
| `security` | trust boundaries: dashboard server, served files, child processes, library, hooks, CI |
| `gitflow` | branches, worktrees, PRs, releases and version bumps |
| `context-memory` | `docs/context/` and when to update it |

## Commands

```bash
npm ci                      # install
npm run verify              # typecheck + tests (what CI runs)
npm run forge -- <args>     # the CLI from source, e.g. `npm run forge -- flow`
npm run forge -- dashboard  # the local dashboard
npm run eval                # eval samples (see the run-evals skill)
npm run eval:receipt        # check the receipt covers this change
npm run skills:readme       # refresh the README skill table
npm run pins:check          # compare eval pins with upstream
```

## Authority order (when documents disagree)

1. **`docs/forge/architecture.md`** — the binding architecture decision
2. **`DESIGN.md`** — the binding design decision, for anything visual
3. **`docs/context/decisions.md`** — decisions made since
4. **`docs/forge/scope.md`** — what is and is not being built

## Non-negotiable rules

- **The one invariant:** never lose a lesson in the library; never push to a
  production server without asking the user.
- D1 — The phase order and gates are data in `references/blueprint.json`.
- D2 — Approvals are written only by `forge approve`.
- D3 — The dashboard server binds 127.0.0.1, checks `Host`, and needs the
  session token on every `/api` request.
- D4 — Retire a lesson with a reason; never delete its file.
- D5 — Shipped code does not load `evals/` at run time.
- D6 — `package.json`, `package-lock.json` and `.claude-plugin/plugin.json`
  carry the same version.
- D7 — Explainer text lives in `references/explainer.json`; its drift test
  must pass.
- D8 — Dashboard colours are `:root` variables only.
- D9 — No push or PR without the user's yes.
- Several sessions work on this repo at once: work in your own worktree, and
  never change another session's checkout, branch or containers.

## Session end

Update `docs/context/status.md` in the same PR as the work. Run `/forge:review`,
then the harvest (`/forge:harvest`), before opening the PR. A change to
`skills/`, `references/`, `hooks/` or `evals/` also needs a fresh eval receipt.
