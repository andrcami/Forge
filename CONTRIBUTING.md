# Contributing to Forge

Contributions are welcome: bug fixes, new stack references, better templates,
new eval samples, and improvements to the phases.

## How it works

1. **Open an issue first** for anything larger than a small fix, so we can agree
   on the approach before you build it.
2. **Fork** the repository and work on a branch in your fork.
3. **Open a pull request** against `main`. Fill in the template.
4. **Review.** Every pull request is reviewed and approved by the maintainer
   (@andrcami) before it merges. CI must be green. Expect questions; Forge's
   skills are instructions, and small wording changes can change behaviour.

## Before you open the PR

```bash
npm ci
npm run verify                      # typecheck + tests
claude plugin validate --strict .claude-plugin/plugin.json
```

Run single test files with `npm test -- tests/<name>.test.ts`, not `npx vitest`.
On Windows the npm scripts go through `scripts/vitest.mjs`, which upper-cases
the drive letter first. From a Git Bash `/c/...` path, or a VS Code terminal in
`c:\...`, plain `npx vitest` fails every file with "Vitest failed to find the
runner".

If you changed anything in `skills/`, `references/`, `hooks/` or `evals/`, run
the eval samples and commit the receipt they write:

```bash
npm run eval -- <sample>            # while you work: the samples your change touches
npm run eval                        # before the PR merges: every sample, against the final files
npm run eval:receipt                # what the receipt still misses
```

CI fails the PR until `evals/receipt.json` shows every sample passed against
exactly the files in it. In Claude Code, the `run-evals` skill does all of this.
Never edit the receipt by hand.

This uses your own Claude Code session, which counts against your plan's usage.

A change to `skills/` is also scanned by NVIDIA SkillEvaluator (the **Skill
checks** workflow). If a skill's score or findings change, the `readme` job
fails and prints the new results table: paste it into the README's
`skill-checks` block, or download the run's `skill-evaluator-tier1-evidence`
artifact and run `npm run skills:readme -- <its folder>`.

## Ground rules

- **No lessons in this repository.** The lesson library lives in each user's own
  private repo. Never include lesson files, client or project names, or
  findings from real codebases in code, docs, tests, or examples. Use invented
  examples.
  The one kind of lesson file allowed is an invented one inside an eval
  sample's fixtures (`evals/projects/*/seed/lib/`), where a harvest sample
  needs a library that already holds a lesson. It must be made up like the
  rest of the sample: no real project, PR, or finding behind it.
- **Skills stay thin.** Generic know-how goes in `references/`, linked from a
  skill rather than copied into it.
- **Bump the version** in `.claude-plugin/plugin.json` when installed copies need
  your change. The plugin cache is keyed by version. Bump `package.json` and
  `package-lock.json` to match (`npm version <x.y.z> --no-git-tag-version`);
  a test fails if they drift.
- **Keep PRs focused.** One concern per pull request.

## Conduct

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Licence

By contributing, you agree that your contribution is licensed under the MIT
licence in [LICENSE](LICENSE).
