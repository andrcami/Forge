---
name: gitflow
description: "Branching, PR, and release procedure for the Forge repo. Use whenever creating a branch, opening a PR, releasing, or hotfixing."
---

# Git flow

Trunk-based with short feature branches: every change is a branch off `main`,
merged by PR with a merge commit. No `develop` branch. Several Claude sessions
work on this repo at once, so each branch lives in its own worktree.

## Feature work

```bash
git fetch origin main
git worktree add ../Forge-<slug> -b <slug> origin/main
cd ../Forge-<slug>
npm ci
# ...work, commit...
npm run verify
git push -u origin <slug>
```

Open the PR with base `main`. Delete the branch after merge — local and
remote — and remove only your own worktree.

- Never switch branches, stash, or reset in a checkout or worktree another
  session uses. Look for its work first (`MERGE_HEAD`, staged changes, running
  tests or evals).
- Ask before you push or open a PR.

## Before the PR — gates

1. **Local green** — `npm run verify` passes (on Windows, the 3 known failures
   in `docs/context/status.md` only).
2. **Review** — `/forge:review` passes for this `HEAD` (`forge review status`).
3. **Harvest** — run `/forge:harvest` and fold this branch's lessons back. Its
   lesson and `docs/context/` commits keep the review from step 2 valid.
4. **Docs sweep** — README, `DESIGN.md`, specs, and anything contradicting a
   binding decision. The PR body names what was updated or states "no doc
   impact".
5. **Memory** — `docs/context/status.md` updated in this same PR.
6. **Review agents** — `code-review` / `pr-review-toolkit` where available.
7. **Test coverage** — new behaviour has tests at the right layer, and the `qa`
   skill's flow-to-test map is current.
8. **Evals** — a change to `skills/`, `references/`, `hooks/` or `evals/` has a
   fresh `evals/receipt.json` (`run-evals` skill).
9. **Version** — a release bumps `.claude-plugin/plugin.json`, `package.json`
   and `package-lock.json` together (`npm version <x.y.z> --no-git-tag-version`
   plus the manifest).

## CI

- `ci.yml` — on PR and push to `main`: `npm ci`, `npm run verify`,
  `npm run eval:receipt`, plugin manifest validation.
- `skill-checks.yml` — skill evaluator and README skill table check.
- `evals.yml` — optional model run, only with an `ANTHROPIC_API_KEY` secret.
- `pin-check.yml` — weekly pin comparison; opens a pin-move PR.

## Lessons

<!-- Filled by forge-harvest. -->

Rules (confirmed in the library):

- GitHub's `delete_branch_on_merge` cannot distinguish a release PR from a feature PR. (library: auto-delete-branch-kills-develop)
- Do not chain file writes with a commit in one shell command. (library: forge-commit-hook-blocks-whole-command)
- Set `MSYS_NO_PATHCONV=1` when you pass a path-like argument to a command in Git Bash on Windows. (library: msys-rewrites-paths-in-git-bash)
- Read the diff's file list against the brief, not the agent's report. (library: read-the-diff-not-the-agent-report)
- Before you delete a branch or a worktree after a PR merge, make sure that the PR is merged. (library: verify-pr-merged-before-branch-cleanup)
- Start a feature in its own git worktree when another session can use the same checkout. (library: worktree-when-checkout-shared)

Suggestions (observed once; not yet rules):

- Suggestion (observed): Ask the user for an explicit "merge" in the current turn before you run `gh pr merge`. (library: ask-before-merge-in-auto-mode)
- Suggestion (observed): Merge a pull request automatically only when every check is "pass" or "skipping". (library: auto-merge-needs-all-checks-pass)
- Suggestion (observed): Raise the version in `.claude-plugin/plugin.json` in each pull request that users must get through a plugin update. (library: bump-plugin-version-per-release)
- Suggestion (observed): Before a push, check the upstream of the branch with `git rev-parse --abbrev-ref @{u}`. (library: check-branch-upstream-before-push)
- Suggestion (observed): Read the CI check results in one command and merge in a later command, only after every check passes. (library: check-ci-before-merge-separately)
- Suggestion (observed): Look for an open PR on a branch before you push new commits to it. (library: check-open-pr-before-pushing-to-branch)
- Suggestion (observed): Look at what other sessions did in a shared checkout before you switch branches there. (library: check-shared-checkout-before-branch-switch)
- Suggestion (observed): Check `gh pr view --json mergeable` before you wait for CI on a pull request. (library: conflicting-pr-gets-no-ci)
- Suggestion (observed): Read the install step first when a Dependabot major-version PR fails CI. (library: dependabot-major-eresolve-means-wait)
- Suggestion (observed): Revert duplicate uncommitted edits against the branch HEAD, not against another branch. (library: drop-duplicate-edits-against-head)
- Suggestion (observed): Fetch the remote and branch from `origin/main` before you start a PR in a clone that a tool manages. (library: fetch-before-branching-from-managed-clone)
- Suggestion (observed): When a worktree folder on Windows does not delete, look for a process that still runs in that folder before you blame git or the branches. (library: find-hung-shell-before-blaming-locked-worktree)
- Suggestion (observed): Use `gh api repos/<owner>/<repo>/actions/jobs/<job-id>/logs` to read the log of a finished job while its workflow run is still in progress. (library: gh-job-log-run-in-progress)
- Suggestion (observed): Poll `gh pr checks <n> --json bucket` until no check is "pending". (library: gh-pr-checks-watch-can-return-early)
- Suggestion (observed): Retry `gh pr create` later when GitHub returns HTTP 500 for one branch; do not change the request. (library: gh-pr-create-500-retry-later)
- Suggestion (observed): Add a `.gitattributes` file that keeps shell scripts LF (`*.sh text eol=lf`) in each repository that has them. (library: gitattributes-lf-for-shell-scripts)
- Suggestion (observed): Do not filter multi-line CLI records with a line `grep` before you judge them. (library: grep-hides-multiline-records)
- Suggestion (observed): When a small change must go into the PR of another session, and that session works in the same checkout, edit the files but do not commit them. (library: hand-small-edits-to-branch-owner)
- Suggestion (observed): Do not commit in the branch or worktree of another agent's session. (library: integrate-peer-branch-own-checkout)
- Suggestion (observed): On Windows, move the shell out of a worktree folder before `git worktree remove`. (library: leave-worktree-before-remove-windows)
- Suggestion (observed): Write a multi-line commit message as a single-quoted here-string in Windows PowerShell 5.1. (library: powershell-51-has-no-and-and-heredoc)
- Suggestion (observed): Put a git ref that contains `@{...}` in single quotes when you run git from Windows PowerShell. (library: powershell-quote-git-reflog-refs)
- Suggestion (observed): Regenerate each committed report that CI compares with the code as the last step before you open a pull request. (library: regenerate-checked-reports-last-before-pr)
- Suggestion (observed): Run a long-lived local app for the owner from its own git worktree on the main branch. (library: run-local-app-from-own-worktree)
- Suggestion (observed): Run `git status` before you make a branch, and again before you edit files that other work can touch. (library: shared-checkout-use-worktree)
- Suggestion (observed): Stage each file by its path. (library: stage-named-files-shared-tree)
- Suggestion (observed): Tell subagents to run long test suites in the foreground. (library: subagent-foreground-long-tests)
- Suggestion (observed): Look for junctions before you delete a worktree folder on Windows. (library: windows-recursive-delete-follows-junctions)
- Suggestion (observed): After `git worktree move`, make the npm workspace links in `node_modules` again. (library: worktree-move-breaks-workspace-links)
