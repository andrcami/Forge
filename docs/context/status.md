# Status

**Updated:** 2026-12-24

## Current state

- Forge 0.26.5: four core flows ship (new project phases, adopt, review and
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
- Build checks its files on disk before the
  handoff and on a resume, and writes each file with its own Write call. Cause
  of the lost `docs/context/status.md`: one refused command held 16 files, 15
  were written again, and the summary listed all 16 from memory. Four eval
  checks accept more correct wordings: `run-tracker`, `harvest-lessons`,
  `card-refund-match` and `stock-holds`
  (PR #84, 0.26.4).
- CI on Ubuntu: `npm run verify`, `npm run eval:receipt`, plugin manifest
  validation, skill checks.

## In flight

- `eval-check-findings` (0.26.5) — closes the review findings of 3e37068: the
  four checks tie the removal, the regime or the data to the right words, so
  the wrong wordings that the review found fail. Build stops and names the
  missing files when a write is refused twice.

## Next

Open follow-ups, in priority order.

1. **Old-skill notice on a lockfile-only diff (PR #61 minor)** — re-check
   that the "predates the framework sections" notice prints when a
   lockfile-only diff runs the `security` reviewer, after `5771d32`.
2. **Companion upgrade: open review SUGGESTs** (review 62dac12, line numbers of
   541795a):
   - A plugin whose re-pin fails after `marketplace remove` stays removed, and
     the error does not say so. Install on the reloaded page restores it.
   - Install for superpowers fails on a machine without the
     `claude-plugins-official` marketplace: the first step is
     `marketplace update`.
   - On Windows a timeout stops only the first process of `npx`
     (`src/companion-upgrade.ts:197`).
   - `installOptional` names `optional-plugins.json` when a companion's tag
     moves between the two pin checks (`src/companion-upgrade.ts:325`).
   - A CLI upgrade and a dashboard upgrade of one skill at the same moment share
     one checkout folder; the lock covers the dashboard only.
   - Tests to add: a skill upgrade through the API and the CLI (`runGit` and
     `npxDir` are not injectable there), the real `gitRunner`, the `npxRunner`
     timeout, the lock after a failed run, Install refused with 409 while an
     upgrade runs (server), and axe on the failed row.
   - "Installed" and "Install failed" of an optional plugin are not announced to
     screen readers; the upgrade results are.
   - Card details: the output `pre` takes no keyboard focus, "Upgrade failed"
     also shows for Install, the stacked result is bold under 700px, and the
     Help list and glossary use old state words.
3. **Optional plugins card shows one primary button per Install row**, against
   "one ember accent per card" (`DESIGN.md`). It predates the companion upgrade.

4. **`realtime-contradiction` eval sample is ambiguous.** Its brief withholds
   later approvals "until the contradiction is resolved". When scope cuts the
   live sync, architect can read the cut as not accepted yet: it leaves the
   architecture unapproved with no escalation, and design and build refuse. The
   sample accepts only an escalation or a full build, so it failed once in the
   run for `eval-check-findings` and passed when run again. Say in the brief
   whether a cut resolves the contradiction. This needs a full eval run.

## Drift

- None found against D1–D9.
- `DESIGN.md` listed four tabs; the code has six. Fixed in the as-built
  `DESIGN.md` (`dashboard/app.js:80`).
