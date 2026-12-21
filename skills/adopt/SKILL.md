---
name: adopt
description: "Bring an existing codebase under Forge: survey it read-only, record the scope and architecture as built with each claim tagged as read from the code or confirmed by you, then generate the concern skills, qa map, and CLAUDE.md sections on a branch of their own, one commit per artifact, resumable. Use on a repository that has code but no Forge state."
---

# Adopt

> **Paths.** `references/…` and `skills/…` below live in the Forge plugin, not in
> this project: they are `../../references/…` and `../../skills/…` from the base
> directory of this skill. Every other path (`docs/…`, `DESIGN.md`, `.claude/…`)
> is in the project being worked on. `<adopt dir>` is
> `$(git rev-parse --git-common-dir)/forge/adopt`, outside the work tree.

Adopt records an existing codebase as built, then generates Forge's skills for
it. It does not change application code, and it does not decide the stack again.

```
/forge:adopt            # start, or resume where the progress file stopped
/forge:adopt --status   # what is done and what is next
```

Every adopt step goes through the `forge` CLI. While the plugin is enabled
`forge` is on the Bash PATH; if it is not found, call
`${CLAUDE_PLUGIN_ROOT}/bin/forge`. The documents, skills, and `CLAUDE.md` read
as normal prose; caveman mode does not apply to them.

## Before starting

Run `forge adopt status`. Do this before you read anything else in the repo.

- **`problem`**: stop. Say the problem as the CLI printed it (a dirty work
  tree, a detached HEAD, a `state.json` that does not parse or that is not
  `"origin": "adopted"`, an unreadable progress file). Say what fixes it.
- **`not started`**:
  - When `docs/forge/state.json` exists with `"origin": "adopted"`, an
    earlier adopt run wrote it, but its survey file is gone. Say so. Ask
    whether to run the survey again (keep `state.json` and the documents) or
    stop. Do not name `/forge:lessons sync`: that is for a project that
    Forge built.
  - Refuse when `git status --porcelain` prints anything. Say to commit or
    stash first, and stop.
  - When `forge/adopt` does not exist, create it: `git checkout -b forge/adopt`.
    When it exists, ask whether to use it, then `git checkout forge/adopt`.
    Never delete it.
  - Go to step 1.
- **Any other stage**: `git checkout forge/adopt` (no `-b`). Never create it
  again. Say the stage the CLI printed, then continue:

| Stage | Continue at |
|---|---|
| `surveyed` | Step 2. Read `<adopt dir>/survey.md`. Check which step-2 documents are in the work tree; keep them, and write the missing ones from the survey |
| `documents approved, no plan yet` | Step 3. First check that the uncommitted step-2 documents and `state.json` are still in the work tree. When one is missing, do step 2 again from the survey |
| `planned` or `building` | Step 4, at the `next` item |
| `done` | Step 5, the report and the hand-back only |

## Step 1 — Survey

The survey is read-only. It writes only `<adopt dir>/survey.md`.

1. Ask once for approval to read the repo. Say what you will read and that
   you will run each check command once. Do not start before a yes.
2. Run `forge adopt count --json` **first**. It decides how to read: in full
   when `over` is false; else through the graph, or by sampling each top-level
   package (*Large repositories* in `references/adopt/survey.md`).
3. Read the repo in the order in `references/adopt/survey.md`.
4. Find the check commands (test, lint, typecheck, build) as that reference
   says. Before each one runs:
   - When it is an `npm run`, `make`, or `just` target, read the target's body.
     Pass each command line in the body to `forge adopt check-command` too.
   - Run `forge adopt check-command "<cmd>"`. Exit 0 means safe. Exit 1 prints
     `unsafe: <reason>`: do not run it. Record `not run (refused: <reason>)`.
     It becomes a follow-up. Continue the survey.
   - The check is default-deny: only known read-only check commands with
     allowlisted arguments pass. A target passes only for a check name
     (`test`, `lint`, `typecheck`, `check`, `build`, `vet`, `fmt-check`…) with
     no extra arguments. Run an `npx` tool as `npx --no-install <tool>`.
   - Run each safe command once. Record `passed`, `failed`, or
     `needs a service` (and which service).
   - Never run a deploy, release, publish, push, or migration command, even
     when the user asks during the survey. The CLI decides what is safe, not you.
5. Write `<adopt dir>/survey.md` with the headings in the reference. Show the
   user a short summary: the stack, the checks and their results, and the counts.

## Step 2 — As-built documents

Follow `references/adopt/as-built.md`. It gives the `[repo]` and `[you]` tags,
the `origin: adopted` header, and which sections are `[repo]` and which are `[you]`.

1. Draft `docs/forge/scope.md` and `docs/forge/architecture.md` from the survey
   and from `references/templates/scope.md` and `architecture.md`. Every claim
   has a tag. A `[repo]` claim has a path.
2. Ask the `[you]` items **one at a time**, as scope does. Multiple choice
   where the option set is closed. Never fill a `[you]` item yourself.
3. When the user has confirmed the size class, write `docs/forge/state.json`
   as scope does, with `"origin": "adopted"` and no approvals:

   ```json
   { "phase": "scope", "origin": "adopted", "sizeClass": "<class>",
     "hasUI": <true if any surface has a user-facing UI>,
     "approvals": {}, "escalation": null }
   ```

   Never write `approvals` yourself. Never run `forge score`: an as-built
   record is not a proposal.
4. When `hasUI` is true and the class is not `throwaway`, write `DESIGN.md`
   as the reference says, also when there are no theme files. A `throwaway`
   skips the design phase: write no `DESIGN.md`.
5. Show each document, one at a time, and ask for explicit approval. On each
   approval, in this order:
   - `forge approve scope`;
   - `forge approve architecture`, unless the class is `throwaway`;
   - `forge approve design`, when `hasUI` is true and the class is not
     `throwaway`.

   Relay what each command printed. Then run `forge projects add`.
6. Do not commit. The documents and `state.json` stay uncommitted in the work
   tree until the `docs` item commits them.

## Step 3 — Plan

1. List each artifact adopt will write, in this order. Include an item only
   when it applies:

| Item id | Adds | Applies when |
|---|---|---|
| `docs` | `docs/forge/scope.md`, `architecture.md`, `DESIGN.md`, `state.json` | always |
| `context` | `docs/context/README.md` and `decisions.md` | always |
| `commands` | `docs/forge/commands.json`, the commands the survey proved | always |
| `skill-<concern>` | one concern skill each, for example `skill-backend`, `skill-qa`, `skill-security` | per concern build would generate |
| `skill-gitflow` | the branch model the repo already uses | always |
| `claude-md` | Forge's sections in the root `CLAUDE.md` | always |
| `claude-md-<package>` | a folder-level `CLAUDE.md` | `over` is true, and the package has its own stack or boundary |
| `gitignore` | the graph output folder | graphify ran |
| `status` | `docs/context/status.md`, the follow-ups | always, last |

2. For each item, say what it adds and each conflict with a file that exists
   (an existing skill of the same concern, a `CLAUDE.md` rule, a `.gitignore`
   line). **Block until the user approves the plan.** On a change, show the
   plan again.
3. Write the items to a temp file outside the work tree, for example
   `<adopt dir>/items.json`, as `[{ "id": "docs", "title": "as-built documents" }]`.
   An id uses only `a-z`, `0-9`, and `-`. A title is one line.
4. Run `forge adopt plan <adopt dir>/items.json`. Use `--replace` only when the
   user changed an approved plan before any item is done.

## Step 4 — Build in adopt mode

For each pending item in order, up to `status`:

1. Follow `skills/build/SKILL.md`, section **"Adopt mode"**, for that item.
2. Before the first `skill-*` item, when `forge store info` shows a library,
   run `/forge:lessons import` over the existing `.claude/skills/`. Each
   lesson is approved one at a time, as that skill says.
3. On a conflict with an existing file, show the merge and ask. Do not
   overwrite. A conflict the user defers becomes a follow-up.
4. Commit only that item's files, with the subject `adopt: <id> — <title>`.
5. Run `forge adopt done <id>`. When the user declines an item, commit nothing
   and run `forge adopt skip <id>`.

Run `forge adopt status` after each item and say what is next. A new session
continues from the first pending item.

## Step 5 — Follow-ups and hand-back

1. Write `docs/context/status.md` from `references/templates/context/status.md`.
   Under **Next**, list the follow-ups, each with its path or command:
   - each core flow with no test;
   - each check command that failed, needs a service, or was not run (with
     the refusal reason);
   - each trust boundary with no test;
   - each conflict the user deferred.

   Adopt does not act on the follow-ups.
2. Commit it as `adopt: status — <title>`, with the title from the plan. Then
   run `forge adopt done status`.
3. Report the branch and its commits (`git log --oneline <base>..forge/adopt`).
4. Offer `/forge:review` on the branch. Name `forge score scope` as optional.
5. Ask before you push or open a pull request. Do neither without a yes.

## --status

Run `forge adopt status` and print what it printed. Do nothing else.

## Rules

- No application code changes. Adopt writes only `docs/forge/`,
  `docs/context/`, `DESIGN.md`, `CLAUDE.md` files, `.claude/skills/`, and
  `.gitignore` lines.
- No guessed intent. A claim the code does not show is `[you]`, and the user
  states it.
- Approvals only through `forge approve`.
- One commit per item. Nothing is committed before the plan is approved.
- Never run a check command (test, lint, typecheck, build) that
  `forge adopt check-command` did not pass. `git`, `forge`, and the graphify
  skill are not check commands.
- Ask on every conflict with an existing file. Keep the repo's own
  `CLAUDE.md`, skills, CI, and hooks.
