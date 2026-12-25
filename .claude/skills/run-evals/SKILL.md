---
name: run-evals
description: Run Forge's eval samples locally and commit the eval receipt. Use before opening or merging a PR that changes skills/, references/, hooks/, or evals/, when CI says the eval receipt does not cover the change, or when the user asks to run the evals.
---

# Run Forge's evals

Forge is instructions, and instructions regress silently. The evals run real
Forge phases with `claude -p` on sample projects and grade what they produce
(`evals/README.md`). They run here, on this machine, through the user's own
Claude Code, so CI never needs a model key. CI only checks the receipt:
`evals/receipt.json`, which records that every sample passed against exactly
the files being merged.

## When to run them

- **While working:** run only the samples the change touches, to keep usage low.
  A change to `skills/harvest` or `skills/lessons` needs the library samples
  (`harvest-*`, `lessons-*`); a change to one phase needs the samples that run
  that phase (the table in `evals/README.md`).
- **Before the PR merges:** every sample must have passed against the final
  files. `npm run eval:receipt` lists what is missing or stale.

## How to run them

1. Tell the user what will run and that it uses their Claude plan's usage (or
   API spend, when `claude` is signed in with an API key): about $0.60–$0.90 a
   sample at API prices without UI, more with UI. Ask before running the whole
   set; a few named samples need no question.
2. Run `npm run eval -- <sample> [<sample>…]` in the background, because a
   sample takes several minutes. Run nothing that edits `skills/`, `references/`,
   `hooks/` or `evals/` while it runs: the receipt is for the files as they are
   at the end.
3. Read the result. Each FAIL line names the check and the workspace path; the
   phase transcripts are in that workspace's `docs/eval/`. Find the cause in
   the instructions, not in the sample: change a sample's `expect.json` only
   when the expectation itself is wrong, and say so.
4. After a fix, run the failed samples again. After a flaky failure with no
   fix, run only that sample again: the receipt keeps the passes recorded
   against the same files. A change to any digested file
   resets the receipt, so before the merge run every sample once more against
   the final files.
5. Run `npm run eval:receipt`. When it reports the receipt as current, commit
   `evals/receipt.json` with the change.

## Rules

- Never edit `evals/receipt.json` by hand. It is the record that the evals
  passed; a hand-edited one makes CI green on untested instructions.
- `--yolo` and `--no-verify` runs are for debugging and do not update the receipt.
- Report each sample's PASS or FAIL as the runner printed it. If a run was
  stopped or did not finish, say that it did not run.

## Lessons

- Run the evals in a worktree of their own. Another session can switch the
  branch in a shared checkout during the run. Then the run tests a mix of
  files, and its receipt entry goes onto the wrong branch. (PR: blueprint)
- Check each skill description for angle brackets before you run the evals.
  SkillEvaluator rejects them as XML tags, and the fix makes the eval receipt
  out of date. (PR #27)
- A full run of all samples can use most of a 5-hour plan window. Check the
  usage that remains before you start the full set, or split the run.
  (branch: forge-dashboard)
- When a sample fails with `exited 1`, look at `terminal_reason` and
  `api_error` in the transcripts in `docs/eval/` before you debug the skill.
  A usage limit (`429 usage_limit_reached`) stops the phase and looks like a
  skill failure. Wait for the reset, then run the sample again. (PR: scorers)
- On Windows, run the evals in Docker (`evals/docker`, see
  `evals/README.md`). Give the run its own compose project:
  `docker compose -p <name> -f evals/docker/compose.yml run --rm eval`. The
  box has Go, Python and pnpm, which some samples choose (partner-keys and
  webhook-relay always choose Go). Windows Application Control and Smart App
  Control can block these tools on the host. If a verify step on the host
  fails with "command not found", the toolchain is missing; the instructions
  are not the cause. (branch: forge-dashboard)
- Before you start a run, look for other eval runs on this machine with
  `docker ps --filter label=forge.project` and in the process list. Another
  session can run evals in Docker, and a check of host processes does not
  show those runs. (branch: forge-dashboard)
- Fetch `origin/main` and merge it into the branch before you start a full
  run. Check that no other PR that changes digested files will merge first.
  A merge after the run changes the digested files, and the full set must run
  again. (PR #28)
- In a new worktree, make an empty `node_modules` folder before you run the
  evals in Docker. The compose file mounts the repo read-only, so Docker
  cannot make the mount point itself. Then the container does not start and
  no sample runs. Do not make it a junction to another checkout. (PR #37)
- To check that a sample's seed code compiles before a paid run, start the
  eval box with `--entrypoint sh` and run the build there. Do not add
  `--no-deps`: the eval service shares the network of the `dind` service and
  does not start without it. (branch: forge-review)
- When you stop a background `docker compose run` eval, the container does
  not stop. Find it with `docker ps --filter label=com.docker.compose.project=<name>`
  and stop it with `docker stop`. (branch: forge-adopt)
- Eval `contains` and `notContains` patterns compile with the `i` flag only.
  `^` and `$` match only at the start and end of the file. To match at the
  start of a line, use `(^|\n)`. (branch: forge-adopt)
- Write `[ \t]` in an eval pattern that must stay on one line. `\s` also
  matches a line break. (branch: security-frameworks)
- To check text inside one Markdown section, stop the match at the next
  heading: `## Heading(?:(?!\n## )[\s\S])*?text`. `[\s\S]*` alone runs into
  later sections. (branch: eval-throwaway-regime)
- Before a paid run, test a changed pattern against the outputs of earlier
  runs. Copy them out of the `work` volume with `docker cp`. Check that the
  correct outputs still match and a wrong output does not.
  (branch: eval-throwaway-regime)
- When you change a rule that applies to one size class, also run a sample
  of each class the rule must not touch, before the full set. In the qa
  no-UI change, the new rule made `csv-dedupe` (a throwaway) generate a qa
  skill. (PR #44)
- A pin-move PR can stay open while `main` releases new versions. Then its
  version bump in `.claude-plugin/plugin.json` conflicts with `main`. Merge
  `origin/main` into the pin-move branch before the full run. Set the version
  to the next patch after the version on `main` in `plugin.json`,
  `package.json` and `package-lock.json`
  (`npm version <x.y.z> --no-git-tag-version`). (PR #41)
- When a sample fails because a phase took a fallback path, read
  `permission_denials` in the transcript of that phase in `docs/eval/`. The
  eval approver can refuse a command, and then the phase takes another path.
  In Docker, the workspace stays in the `<project>_work` volume after the
  run. Read it with
  `MSYS_NO_PATHCONV=1 docker exec <project>-dind-1 ls /tmp/forge-eval-<sample>-…`,
  or, when `dind` is stopped, with
  `MSYS_NO_PATHCONV=1 docker run --rm -v <project>_work:/w alpine …`. (PR #41)
- Before you merge, rebase or check out in a worktree that you did not make,
  look for the work of another session. Look for `MERGE_HEAD` in the git
  folder of that worktree, staged changes, recent writes to its index, and
  test or eval processes that run from its path. If you find them, do not
  change the worktree. Wait for that session to push. (PR #59)
- In a new worktree, copy `evals/docker/.env` from the main checkout before
  you run the evals in Docker. Git ignores the file, so a new worktree does
  not have it, and the eval container does not start. (PR #59)
- When a sample needs the review panel to run, check that stage 1 can pass.
  In review-frameworks, the commit message stated the defect, so review
  stopped as `misaligned` and no panel ran. (branch: security-frameworks)
- An eval run on the host makes a `forge-eval-<sample>-*` folder in the
  temp folder for each sample. The run does not remove the folder. Each
  folder can be up to 900 MB, and after many runs they can fill the disk.
  When the run is complete, remove the folders of that run, or tell the user
  to remove old folders. (disk cleanup, 2026-12-23)
- When a `contains` check fails, read the generated file before you debug
  the skill. The phase can state the rule in words that the pattern does not
  match. In clinic-booking, the qa skill had a clinic isolation guard ("another
  clinic's rows"), but the pattern needed `tenant`, `cross-clinic` or `RLS`.
  (branch: optional-context-mode)
- Accept both the name and the trait of a rule in an eval pattern. A phase
  can write "restraint first" instead of "Emil". In clinic-booking, the design
  phase wrote "restraint first", although `references/design/skills.md` names
  the lens Emil. (branch: fix-gh-cwd-lookup)
- Run the review panel before you start the full eval run on a change to
  digested files. A review fix to a digested file makes the run out of date,
  and the full set must run again. (branch: optional-about-text)
- Review the review fixes too, before you start a full run. In PR #84 the
  second review came after the run, and its findings cost another full run. On
  the next branch, two reviews before the run found correct wordings that the
  new checks rejected. (branch: eval-check-findings)
- Print both results of the main check before a full run:
  `git merge-base --is-ancestor origin/main HEAD && echo HAS_MAIN || echo MISSING_MAIN`.
  In a plain `&&` chain a false result prints nothing and looks like success.
  (branch: fix-gh-cwd-lookup)
- When the session that started a Docker eval run ends, the run goes on. Wait
  for it with `docker wait <container>`, and save `docker logs <container>`
  before it exits: the `--rm` container deletes its log. Do not start the run
  again; the receipt is still written. (branch: fix-gh-cwd-lookup)
- State in a sample's brief exactly when the simulated user approves a phase.
  If the user can refuse, say what the refusal names. In
  realtime-contradiction, "until the contradiction is resolved" had two
  readings. Architect then stopped with no approval and no escalation, and the
  sample failed. (branch: eval-realtime-brief)
- Check the severity, the place and the rule of a review finding on one marker
  entry. Do not match them across the report text. In review-always-on, a
  pattern over the report accepted an unrelated `WARN` followed by text that
  named the rule. Use `expect.review.finding`. (branch: security-checklist-gaps)
