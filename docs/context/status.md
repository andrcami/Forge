# Status

**Updated:** 2026-12-24

## Current state

- Forge 0.26.7: four core flows ship (new project phases, adopt, review and
  harvest, lessons and dashboard). See `docs/forge/scope.md`.
- The repo is adopted under Forge: scope, architecture and design are approved
  as-built records; concern skills are in `.claude/skills/`.
- How Forge works is a step rail and step sheet (DESIGN.md direction B, PR #69).
- The dashboard fits a 390px screen on every tab (PR #70). Optional plugins
  (context-mode) are in the README, `/forge:setup`, `forge optional` and the
  Companions tab (PR #71).
- The vitest suite passes on Windows (0.25.2). context-mode installs from the
  pinned tag `v2.2.24` (commit `d1c6a98`), checked before and after the
  marketplace step (PR #74, 0.25.3). On Windows no program Forge starts by
  bare name comes from the current folder (`src/child-env.ts`, PR #75, 0.25.4).
- Library lesson `adopt-say-asbuilt-changes-no-code` now starts with a
  command verb (rewritten in place with `forge lessons merge`).
- The Optional plugins card has its own browser spec (`e2e/ux/optional.spec.ts`),
  and a real `forge optional install context-mode` was run against a temp
  HOME in four cases, all as designed (PR #77).
- Eval samples cover the lockfile-only review panel (PR #66).
- On Windows the current-folder lookup is off for the CLI, both spawning hooks,
  the evals runner and `pin-check`: the flag must be set on the Node process
  itself, because libuv reads it from the parent. `where.exe` ignores the flag,
  so `src/claude-bin.ts` runs its lookups from System32. A `windows` CI job
  tests this (PR #80, 0.25.6).
- The `about` text in `references/optional-plugins.json` says when Install
  stops and how to remove an old unpinned marketplace (PR #78, 0.25.5).
- Compliance activation has eval samples: `card-refund-match`,
  `newsletter-signups` and `run-tracker` (PR #79).
- Each companion has an Upgrade or Install button on the Companions tab, and
  `forge companions upgrade <name>`; the target is the tested version only
  (`src/companion-upgrade.ts`). A real run by hand upgraded `taste-skill` and
  installed `archify` on Windows (PR #79, 0.26.0).
- After a Forge update, `forge dashboard` (and so the desktop icon) replaces an
  older running dashboard, unless work is going there. Optimise suggestions not
  yet applied are lost with it (PR #81, 0.26.1). Left as is: a stale
  `dashboard.json` sends its old token to whatever program now has the port
  (loopback only), and no test covers the 12 s limit of a start that waits for
  another (origin: review d738bc3).
- Git commands that talk to the library's
  remote (pull, push, fetch, clone, `ls-remote`) stop after 2 minutes, a clone
  after 5, with git's helper processes (`src/remote-git.ts`). A retry after a
  push that failed now pushes the commit it left: a lesson write, and `forge
  store init`, which also handles a remote that is still empty. Two older ways
  to lose a lesson are closed (`src/store/remote.ts`): the repair after a failed
  pull no longer resets a branch with a commit that is not pushed, and setup
  refuses a half clone instead of committing its missing files as deleted. Before, a pull that
  hung kept the dashboard busy until Stop. simple-git's own timeout leaves
  `git pull` running on Windows, so it is not used. Local git commands have no
  limit: a kill in the middle of one can leave an `index.lock`. So a local
  `commit` that waits for a GPG passphrase can still hang. In a terminal on
  Linux or macOS, the CLI stops git but maybe not its network helper
  (PR #82, 0.26.2).
- One Forge process at a time works in the library
  clone (`src/store/lock.ts`, lock file `.git/forge.lock`). Two sessions that
  wrote at once on 2026-12-24 collided. A write is one lock, one pull and one
  push; it no longer reports a failure when only the read after it failed. A
  waiter gives up after 100 s, before an agent's shell does, and changes nothing.
  When Forge is killed and its git lives on, the lock still counts, for 15
  minutes at most. Forge 0.26.2 and older, and git run by hand, do not know
  the lock. Open (review 414d5d6, SUGGEST): when Windows gives the process id of
  a crashed Forge to another program, the lock counts while that program runs;
  the error names the file to delete (PR #83, 0.26.3).
- CI on Ubuntu: `npm run verify`, `npm run eval:receipt`, plugin manifest
  validation, skill checks.
- Build checks its files on disk before the handoff and on a resume, and writes
  each file with its own Write call. Cause of the lost `docs/context/status.md`:
  one refused command held 16 files, 15 were written again, and the summary
  listed all 16 from memory. Four eval checks accept more correct wordings
  (PR #84, 0.26.4).
- Companion upgrade fixes (PR #85, 0.26.5): one install or upgrade at a time on
  a machine, CLI and dashboard together
  (`src/install-lock.ts`). A timeout ends the whole process tree of npx, claude
  and git (`src/run-program.ts`, shared with `src/remote-git.ts`). Install of
  superpowers adds the official marketplace when it is not there. An error says
  so when a failed re-pin left the plugin uninstalled. The Companions tab
  announces installs, keeps focus, and has no primary button per row.
- Old-skill notice (PR #86, 0.26.6): `forge review mark` adds the
  old-skill notice on a lockfile-only diff that `security` reviewed. A security
  skill from before 0.24.0 has no supply chain row, so there nobody reviews such
  a diff; the saved report now says that and names the refresh.

## In flight

- `optional-upgrade` (0.26.7) — an optional plugin older than its pin shows
  "behind" and has an Upgrade button and `forge optional upgrade <name>`: the
  re-pin steps of the companions (`repinPlugin` in `src/optional.ts`). A
  companion at the tested commit whose manifest has another number shows both.
  Left: the `about` text in `references/optional-plugins.json` still says that
  Forge only shows whether a plugin is installed. Change it in the next PR that
  runs the evals. Left: a re-pin removes the marketplace, and Claude Code then
  deletes the plugin's saved options and data; the page and the README say so.
  `claude plugin uninstall <id> --keep-data` before the removal kept the data
  folder in a test (2026-12-24). It would change the companion steps too.
  Left (review): `/api/companions/upgrade` checks the row before it waits for
  the install lock and not again inside it, as the optional route now does. A
  second run could then re-pin a companion that is already current.

## Next

Open follow-ups, in priority order.

1. **Widened eval checks: open review findings** (review 3e37068). Each fix
   changes a digested file, so it needs a full eval run. No real run produced
   these wordings; the reviewer made them up.
   - WARN `stock-holds/expect.json:62`: the "remove … also/even … fail" branch
     names no container and has no negation guard, so "does not remove the
     container, even when tests fail" passes.
   - WARN `stock-holds/expect.json:62`: "Containers are removed when a run
     fails" and "remove the container in a `finally` block" fail.
   - WARN `run-tracker/expect.json:15`: "none for PCI. No card payments, US
     health data is stored" passes, and so does "not decided whether heart rate
     is PHI".
   - WARN `card-refund-match/expect.json:15`: "PCI DSS stays. GDPR removed at
     the user's request" passes; the removal is not tied to PCI.
   - SUGGEST `harvest-lessons/expect.json:34`: "count … from one" also matches
     unrelated lessons.
   - SUGGEST `skills/build/SKILL.md:269`: say what to do when a write is refused
     again. Line 266: the fonts can come from an `@fontsource` package.

## Drift

- None found against D1–D9.
- `DESIGN.md` listed four tabs; the code has six. Fixed in the as-built
  `DESIGN.md` (`dashboard/app.js:80`).
