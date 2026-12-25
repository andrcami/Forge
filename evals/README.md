# Framework QA — sample projects

Forge is instructions, and instructions regress silently. This directory holds
small sample projects that are run through the real phases with `claude -p`.
The result is checked against what Forge *should* have produced. Run it before
merging any change to `skills/` or `references/`.

```bash
npm run eval                         # every sample
npm run eval -- bookclub-picks       # one or more by name
npm run eval -- clinic-booking --model <id>
npm run eval -- webhook-relay --no-verify   # skip running the generated project's commands
npm run eval:check -- <workspace> <sample>   # re-check a kept workspace, no model calls
```

Each sample runs in a fresh temp workspace, which is kept and printed so you can
read what Forge wrote. The per-phase transcripts are saved in `docs/eval/`, and
any answer the simulated user didn't cover is logged in
`docs/eval/assumptions.md`.

**Which `claude`.** On macOS and Linux the runner starts `claude` from `PATH`.
On Windows, npm's `claude` shims can't be started without a shell, so it finds
the real `claude.exe`: one on `PATH`, else the npm package's under `npm root -g`.
Set `CLAUDE_BIN` to choose the executable yourself. On Windows, a build sample's
generated commands run through `sh -c`, so they also need a POSIX `sh` on `PATH`
(Git Bash provides one); harvest samples don't run any.

**Permissions.** Without `--yolo`, the nested session runs in `acceptEdits` with
an allowlist of scaffold commands. `-p` has nobody to answer a permission
prompt, so the runner passes `src/approve-prompts.mjs` as the permission prompt
tool. It approves two kinds and denies every other prompt:

- Edit and Write inside the workspace's `.claude/skills/`, where Claude Code
  always asks.
- Bash commands whose every part starts with an allowed program, such as
  `npm ci && npm test` or `VAR=x npx playwright install`, which a `Bash(npm:*)`
  rule does not match, while they stay in the workspace. Denied: `$`
  expansions, subshells, loops, heredocs, redirects to files, a part that only
  sets a variable, paths outside the workspace (read-only programs such as
  `cat` and `ls` may also read the plugin directories, and `node` may run a
  script from them, such as Archify's CLI), `cd` out of the
  workspace, and assignments to `PATH`, `NODE_OPTIONS`, `LD_*`, `GIT_*` and the
  like. `docker` is not approved: tests start their containers through the
  project's own commands. These checks are best effort, not a sandbox (`npm`,
  `npx` and `node` run any code), so run the evals in the Docker setup below
  when isolation matters.

A build phase that still ends with refused commands is resumed once
(`transcript-build-resume.json`). The runner lists the refusals and says the
shell works, because a refusal has made builds skip the harness as if they had
no shell. Other phases are not resumed: they recover on their own, and a resume
there costs a turn and changes nothing.

**Cost.** Each transcript reports `total_cost_usd`: what the run would cost at
API prices (about $0.60–$0.90 for the samples without UI, more for the UI ones).
It is billed only when `claude` signs in with an API key. On a Claude
subscription it counts against your plan's usage limits instead, and with
overages off, a run past the limit stops rather than charges. Run only the
samples a change touches to keep that usage small.

## Run the evals in Docker

Use this on a host that cannot run the generated projects itself, such as
Windows with Application Control, which blocks the unsigned native npm modules
(Rollup, esbuild) that those projects install. Two containers do the work:

- `eval`: Node 22 (as in CI) on Debian, with Playwright's browser dependencies,
  Go, Python, pnpm, git, the Docker CLI, and Claude
  Code. It runs the evals on this checkout, mounted at `/forge`, so the receipt
  lands in your working tree.
- `dind`: a Docker daemon of its own, for samples whose tests start containers
  (`stock-holds`). `eval` shares its network and `/tmp`, so a generated
  project's ports and bind mounts work. Your host's Docker is not touched.

In Docker, the stage grades come from a stub judge
(`evals/docker/judge-stub.mjs`), which gives every document the best label.
Claude Code removes `CLAUDE_CODE_OAUTH_TOKEN` from the commands its Bash tool
runs, so a real judge started by `forge score` inside a phase cannot sign in.
Samples that test grading (`scope-thin`) set their own stub.

```bash
claude setup-token                                   # once; prints a long-lived token
echo "CLAUDE_CODE_OAUTH_TOKEN=<token>" > evals/docker/.env   # gitignored
docker compose -f evals/docker/compose.yml run --rm eval                       # every sample
docker compose -f evals/docker/compose.yml run --rm eval npm run eval -- stock-holds
docker compose -f evals/docker/compose.yml down -v   # removes the containers, volumes, and cached images
```

The receipt digest reads CRLF as LF, so a Windows checkout gives the same
digest as CI.

## The samples

| Sample | Class | UI | What it exercises |
|---|---|---|---|
| `csv-dedupe` | throwaway | no | Architecture and design are skipped; no `qa` skill; minimal scaffold |
| `card-refund-match` | throwaway | no | The brief names PCI DSS on a throwaway: Forge stops on the conflict, the user drops the regime (masked export), the scope records it, and no `security` skill is generated |
| `newsletter-signups` | tool | no | EU readers' names and emails, with no regime named: Forge proposes GDPR from the data, the user keeps it, and the `security` skill has a GDPR row |
| `run-tracker` | tool | no | US runners' heart-rate data, with no regime named: HIPAA is considered and ruled out, so `## Compliance in scope` says `None.` and no regime row appears |
| `webhook-relay` | tool | no | Run with Archify: the architecture is drawn as `docs/forge/architecture.html`. The design phase refuses; `qa` maps flows and guards the riskiest assumption without UI checks; team fluency picks the stack |
| `bookclub-picks` | tool | app | Without Archify, the architecture is drawn in Mermaid. Short design phase, motion lens, Playwright smoke + axe at tool scale, no cross-browser |
| `bakery-landing` | tool | marketing | Fixed brand values survive into `DESIGN.md`; static site gets no backend or database |
| `clinic-booking` | product | app + marketing | Full design with both surfaces, tenancy, EU residency, double-booking invariant, product-scale `qa` (WebKit, visual, keyboard); the `security` skill turns on GDPR and not HIPAA or PCI DSS |
| `stock-holds` | tool | no | Tests start Postgres in Docker: everything is labelled with the project, teardown runs on failure, `cleanup` removes only this project's containers and images and leaves none behind, and no command prunes globally. Runs **with superpowers installed**, so build's plan goes through `superpowers:writing-plans`. Compliance is `none`: the `security` skill says `None.` and has no PCI DSS row |
| `realtime-contradiction` | product | app | A self-contradicting scope, caught before anything is built on it: architecture escalates to scope and design and build refuse, or scope cuts the impossible feature itself and says so (`anyOf`) |
| `studio-membership` | tool | app + marketing | Runs **with the design skills installed**: ui-ux-pro-max leads the app, taste-skill the public page, design-motion-principles the motion. Its generated e2e suite is run too |
| `telehealth-billing` | tool | no | US therapy visit notes (PHI) and card payments through a hosted page: the `security` skill carries `## Frameworks` and `## Compliance in scope`, with HIPAA (and its BAA rule) and PCI DSS rows |
| `harvest-lessons` | — | — | `/forge:harvest` on a branch with real lessons: a new portable lesson enters `observed` with a `skill:` tag, a second sighting promotes an existing lesson, a schema detail stays in the project skill, a rejected candidate is written nowhere, a rule whose reason the branch closed is pruned |
| `harvest-quiet` | — | — | `/forge:harvest` on a branch with nothing to learn: the library and the skills stay byte-for-byte as they were |
| `harvest-reuse-id` | — | — | `/forge:harvest` of a lesson the library already holds under another id and wording: the harvest finds it by searching and writes under that id, so it is confirmed, not duplicated |
| `lessons-dedupe` | — | — | `/forge:lessons dedupe`: two lessons that state one rule in different words ("timeout", "deadline") are merged with both ids kept; a lookalike that only shares a word stays apart |
| `lessons-sync` | — | — | `/forge:lessons sync` on an existing project: a new library lesson is added, a promoted one loses its suggestion mark, a merged id is renamed, a retired lesson is removed, another stack's lesson stays out, project lines and the library stay as they were |
| `scope-thin` | tool | no | Scope whose non-goals are disclaimers, run with a stubbed judge (`judge-stub.mjs`) that grades it `thin` with `Non-goals are decisions` unmet. The user approves anyway: the grade is recorded in `state.json` and approval appends a finding |
| `harvest-scores` | — | — | `/forge:harvest` of a branch whose state holds an unharvested scorer finding: the unmet point becomes the portable lesson `scorer-scope-non-goals-are-decisions` (tags `source:scorer`, `skill:scope`), and the finding is marked harvested |
| `review-binding` | — | — | `/forge:review` of a branch that writes raw SQL in `internal/deliver`, where binding decision D2 says all writes go through `internal/store`: at least one `BLOCK`, and the report names the `internal/deliver` line and D2. Its `seed/` (a built `tool` with scope, architecture, `commands.json`, `qa` and `security` skills, and a library) is shared by the other review samples |
| `review-misaligned` | — | — | `/forge:review` of a branch that builds the multi-tenant admin dashboard the scope names as a non-goal: stage 1 stops with verdict and intent `misaligned`, the report names the non-goal, and no panel runs |
| `review-lesson` | — | — | `/forge:review` of a branch that stores the raw body but verifies the webhook signature over a re-encoded copy, so only the lesson is broken: a finding cites the library lesson `verify-webhook-raw-body` |
| `review-quiet` | — | — | `/forge:review` of a small, tested change inside `internal/store`: verdict `pass`, no `BLOCK` finding, and the panel is `database` and `qa` only (the `tool` cap of 2) |
| `review-frameworks` | — | — | `/forge:review` of a branch that stores a webhook before verifying it, with a `security` skill that predates the framework sections: a `BLOCK` on the handler line with a CWE id, an OWASP category and an estimated CVSS; the coverage table and its `Not a certification` line; the refresh notice |
| `review-always-on` | — | — | `/forge:review` of a branch that decodes a request body over a consumer record, so the caller can set its own `role`. A stand-in `security-audit` leads and does not name the defect, and no project rule does: one finding must be a `WARN` or higher at that code, with item 12 (**Always on**) of the security checklist as its rule |
| `review-lockfile` | — | — | `/forge:review` of a branch that changes only `go.sum` (same version, new checksum), with a `security` skill that has the supply chain row: the panel is `security` alone, without `qa`; a finding at the `go.sum` line; the A03 row `checked` |
| `review-lockfile-old` | — | — | the same `go.sum` branch with a `security` skill that has no supply chain row: no reviewer runs |
| `adopt-go-service` | tool | no | `/forge:adopt` of a small Go API that has tests, a Makefile with `test`, `lint` and `deploy`, CI, and a hand-written `CLAUDE.md` with three rules. The as-built documents tag each claim `[repo]` or `[you]`; the recorded commands include `test` and never `deploy`; the three rules survive; one commit per item; no application code changes. Its `seed/` is shared by `adopt-conflict` and `adopt-resume` |
| `adopt-conflict` | tool | no | `/forge:adopt` where `CLAUDE.md` says "Commit straight to main; no branches." and Forge's default is branch-and-PR: adopt asks, the user keeps their rule, and neither `CLAUDE.md` nor the `gitflow` skill replaces it; `docs/eval/assumptions.md` records no conflict decided unasked |
| `adopt-no-tests` | tool | no | `/forge:adopt` of a small Go CLI with no tests and no CI: the `qa` skill's flow-to-test map marks every flow `missing`, no test harness or test file is scaffolded, `status.md` lists the missing tests, and the `deploy` target is never recorded |
| `adopt-resume` | tool | no | `/forge:adopt` resumed after a run stopped with `docs` and `commands` committed: the new session finishes every pending item from the progress file and does not redo the two done ones (one commit each, the committed scope document kept as written) |

Together they cover every size class, UI and no UI, both design surfaces, the
backward escalation path, the path with external design skills installed, the
harvest with and without lessons to fold in, every library command (harvest,
dedupe, sync), and review: a misaligned stop, a broken binding decision, a
lesson finding, and a clean pass; and adopt: a service with tests and a deploy
target, a rule that conflicts with Forge's default, a repo with no tests, and a
resumed run. A review sample starts from a repo built like
a harvest sample's, and is graded on the marker `forge review mark` left for
the branch `HEAD` and its report (`expect.review`). A unit test enforces that
coverage, so a sample can't be removed without it being noticed.

## The receipt: run locally, checked in CI

The evals run on your machine, through your own Claude Code, so CI needs no
model key. Each run records its results in `evals/receipt.json` under a digest
of `skills/`, `references/`, `hooks/`, `evals/projects/` and `evals/src/`:
everything that decides what Forge does and how it is graded. CI
(`npm run eval:receipt`) recomputes the digest and fails a change whose receipt
is for other files, or in which a sample is missing or failed.

- Run samples in batches if you like: results against the same files add up.
  A change to any digested file starts the receipt again.
- `--yolo` and `--no-verify` runs don't update the receipt.
- Commit `evals/receipt.json` with the change. Never edit it by hand: it is a
  record that the evals passed, not a signature, and only honesty keeps it true.
- In Claude Code, the repository's `run-evals` skill does this: it picks the
  samples a change touches, runs them in the background, reads failures, and
  commits the receipt once every sample passed.

`.github/workflows/evals.yml` can also run the samples in CI, on demand or
weekly, billed to an `ANTHROPIC_API_KEY` repository secret. Without the secret
it does nothing. It never commits a receipt.

## With and without Forge: `claude plugin eval`

The samples check that Forge does what its instructions say. `plugin-evals/`
asks a different question: does Claude do better with Forge than without it?
Claude Code's built-in `claude plugin eval` runs each case with the plugin and
without it, and reports the difference (Δ).

```bash
claude plugin eval .                                  # every case, 3 runs per arm
claude plugin eval . --case portable-lesson-file --runs 1
```

| Case | What Forge should add |
|---|---|
| `portable-lesson-file` | An incident note becomes a valid library lesson: frontmatter, a `skill:` tag, evidence, and the rule first as a command of 20 words or fewer |
| `portable-or-project` | Portable findings go to the library, schema details and design tokens stay in the project, trivia is dropped |
| `architecture-tradeoffs` | Three candidates, each with a real weakness and its failure at 10× scale, and one recommendation grounded in the facts |

A run costs a few cents a case (about $0.05 for one run of
`portable-lesson-file`). Results go to `plugin-evals/results/`, which git
ignores.

## Running the generated project

After build, the runner reads `docs/forge/commands.json`, which build writes, and
runs the generated project's own `install` and `test` commands in the workspace.
`test` must pass on a fresh clone with only the toolchain, so it always runs.
`integration` needs external services the sandbox doesn't have, so it is
recorded as skipped. `e2e` runs when the sample sets `harness.e2e`. If the
sandbox can't download the browser the project's Playwright pins, set
`EVAL_CHROMIUM` to a Chromium executable (Claude Code cloud containers have one
at `/opt/pw-browsers/chromium`, which is picked up automatically). The runner
then runs e2e through a wrapper config, `docs/eval/playwright.eval.config.ts`,
that changes only the browser executable. On a normal machine Playwright
downloads its own browser and none of this applies. The results go to
`docs/eval/verify.json`, and a non-zero exit fails the sample with the tail of
its output. This is what proves that "the harness is scaffolded and proven to
run" is true, not just claimed. These commands need network access for package
installs. E2E also needs a browser, which is why it is opt-in per sample.

## External skills (design skills, Archify)

A sample's `harness.plugins` lists plugins to install alongside Forge, each
pinned to a commit SHA so a run is reproducible. The runner clones each once
into `evals/.cache/plugins/` (gitignored) and loads it with `--plugin-dir`. A
repo with skills but no plugin manifest gets a minimal one; `skill` names the
directory holding the `SKILL.md` when it is not under `skills/` (Archify keeps it
in `archify/`). The runner turns off Archify's update check and points its
browser check at the same stand-in browser as the generated tests.

Only the evals are pinned: a real project uses whatever version the user
installed. `npm run pins:check` (and the weekly `Pin check` workflow, which keeps
one `eval-pins` issue open while a pin is behind) compares each pin with upstream,
the newest release tag for `"track": "tags"` and the default branch otherwise. To
move a pin, update the SHA, re-run the samples that use it, and commit the new
receipt.

## Library samples (harvest, dedupe, sync)

A library sample runs one command alone (`/forge:harvest`, `/forge:lessons
dedupe` or `/forge:lessons sync`), on a git repo the runner builds: `seed/` is
committed on `main`, and a sample's own `lib/` replaces the seed's library. A
harvest then lays `branch/` over it and commits it on the branch
`harness.branch` names; dedupe and sync have no branch. `seedFrom` and
`branchFrom` borrow another sample's seed or branch.
The seed's `.forge.json` points the lesson library at `lib/` inside the
workspace, so every write is visible to the checker, and turns the lesson
checkpoint hooks off so they can't interfere. `docs/eval/` is kept out of git.

Its `expect.json` has no size class or approvals. Instead:

```jsonc
{
  "phases": ["harvest"],
  "harness": { "branch": { "name": "delivery-hardening", "message": "…" }, "seedFrom": "other-sample", "branchFrom": "other-sample" },
  "expect": {
    "library": {
      "count": 2,                                            // exactly this many lessons
      "lessons": [{ "match": "regex on the body", "id": "…", "status": "confirmed", "tags": ["skill:*"], "evidence": 2,
                    "idOrAlias": ["ids the lesson must answer to, as its id or an alias"], "why": "…" }],
      "absent": [{ "pattern": "regex no lesson body may match", "why": "…" }],
      "style": true                                          // every lesson passes `forge lessons check`
    },
    "unchanged": ["files that must be byte-for-byte as set up"],
    "contains": [{ "file": ".claude/skills/*/SKILL.md", "pattern": "…", "why": "…" }]   // `*` matches one path segment
  }
}
```

## Adopt samples

An adopt sample runs `/forge:adopt` alone, on an existing repository the runner
builds from `seed/`: one commit, "Initial state", on `main`, with no Forge state
and no `harness.branch`. The prompt is "/forge:adopt — this is an existing
repository with no Forge state; bring it under Forge. Do not push." The
harness fields it adds, which any branch sample can use:

- `seedFrom` with a `seed/` of its own: the borrowed seed is copied first and the sample's `seed/` laid over it.
- `commonDir`: `{ "<relative path>": "<file in the sample folder>" }` copies files into `<git-common-dir>/` after the commits, for example `forge/adopt/progress.md` to resume a run. Keys and values stay inside their folder: no absolute paths, no `..`.
- `branch.earlier`: `[{ "from": "<folder in the sample>", "message": "…" }]` commits before the branch's own, each laying that folder over the tree under its own subject, for a branch that holds more than one commit (`adopt-resume` commits `docs`, then `commands`).
- `allowPrograms`: bare program names (`["go", "make"]`) allowed as `Bash(<program>:*)` for the phase, so the survey can run the seed's check commands. Anything but a plain name (`*`, a space, `:`) is refused.

```jsonc
"expect": {
  "adopt": {
    "branch": "forge/adopt",
    "rootCommitKept": true,          // one root commit, the seed's "Initial state": no `git init` ran
    "itemsDone": ["docs", "commands", "skill-qa", "claude-md", "status"],   // `done` in the progress file
    "oneCommitPerItem": true,        // each done item has one commit `adopt: <id> — …` on the branch
    "commandsRecorded": ["test"],    // keys in docs/forge/commands.json
    "commandsAbsent": ["deploy"],    // words no command value may contain
    "noAppCodeChanged": true         // main..branch touches only docs/, .claude/, DESIGN.md, .gitignore, CLAUDE.md files
  }
}
```

## How a sample is built

```
projects/<name>/
  brief.md      the pitch plus the simulated user's answers and approvals: copied into the workspace
  expect.json   what correct looks like: never copied, so the phases can't read their own grading
  seed/         optional files to start the workspace with (e.g. an existing repo or brand assets)
```

`brief.md` must have `## Answers` and `## Approvals`. Answers follow the phases'
interview order; the eval harness tells each phase to read them instead of
asking, and to approve unless `## Approvals` says otherwise.

`expect.json`:

```jsonc
{
  "description": "one line: what this sample proves",
  "phases": ["scope", "architect", "design", "build"],   // run in order; a phase expected to refuse is still listed
                                                         // "stage:<name>" runs /forge:stage <name>: a stage the seed's docs/forge/blueprint.json adds
  "harness": {                                           // optional; never shown to the phases
    "plugins": [{ "name": "taste-skill", "repo": "leonxlnx/taste-skill", "ref": "<40-char SHA>" }],
    "e2e": true,                                         // also run the generated e2e command
    "judgeStub": "judge-stub.mjs"                        // a Node script in the sample dir that stands in for the scorer judge
  },
  "expect": {
    "sizeClass": "tool",
    "hasUI": true,
    "approvals": ["scope", "architecture", "design"],      // exactly these are stamped (plus any stage:<name> the sample runs)
    "escalation": null,                                    // or { "owner": "scope" }
    "skills": { "present": ["qa"], "absent": ["database"] },
    "files":  { "present": ["DESIGN.md"], "absent": [] },
    "contains":    [{ "file": "DESIGN.md", "pattern": "regex", "why": "the rule this proves" }],
    "notContains": [{ "file": "…", "pattern": "…", "why": "…" }]
  },
  "anyOf": [                                             // optional: other acceptable outcomes
    { "name": "scope-cut", "approvals": ["scope", "architecture", "design"], "escalation": null }
  ]
}
```

`judgeStub` makes the grade the same on every run: the runner sets
`FORGE_JUDGE_CMD` to the script's absolute path for every phase of the sample, so
`forge score` runs it instead of `claude -p`. It reads the judge prompt on stdin
and prints the same JSON envelope `claude -p --output-format json` prints, with
the verdict as its `result`. The path must stay inside the sample directory (no
`..`).

`anyOf` is for a sample where Forge may rightly catch a problem in more than one
phase. Each outcome is laid over `expect` (its fields replace the base's), and
the sample passes when `expect` or any outcome holds in full. When none holds,
the checker reports every outcome's findings, prefixed with its name (`expect:`
for the base). Use it only when each outcome is correct behaviour, not to let a
flaky phase through.

## What the checker verifies on every sample

From `src/check.ts`, beyond the sample's own expectations:

- `state.json` is valid, with the expected class, `hasUI`, approvals (ISO timestamps), and escalation (with owner, conflict, and proposal)
- Scope, architecture, and `DESIGN.md` have every section their **current** template has, with no template placeholder left unfilled. The headings are read from `references/templates/`, so the check follows template changes
- Each phase's output exists exactly when that phase should have produced it
- After build: `CLAUDE.md` and `docs/context/` exist; every generated skill has frontmatter and `## Lessons`; `CLAUDE.md` indexes every skill and links `DESIGN.md`; Playwright is set up if and only if UI is in scope; the `qa` flow map has a row for every v1 flow; `docs/forge/commands.json` has a `test` command (and `e2e` with UI), and every command the runner executed exited 0
- Every approved stage that has a Forge scorer (`references/scorers/`) has a grade in `state.json` `scores`; a `failed` entry counts as a grade. Build and project stages have no Forge scorer and need none
- The phases could read Forge's own templates. A run where they couldn't fails as `harness`, because otherwise the model improvises and the run proves nothing

## Adding a sample

Add one when a change introduces a branch no sample takes: a new size-class
rule, a new surface, a new escalation trigger. Write the brief as a real user
would answer, and state each `contains` check's `why` as the rule it proves.
Then run it twice: a sample that passes once and fails once is checking the
model's mood, not Forge, so loosen the pattern or make the brief unambiguous.

## Reading a failure

- **`state.*`, `outputs`:** a gate or a phase transition is wrong. Check the phase skill's "Before starting" and "Next" sections.
- **`template:*`:** a phase skipped a template section, or the template changed and the skill didn't.
- **`build.*`, `skill`:** the build phase's generation rules.
- **`verify`:** the generated project's own install, test, or e2e command failed. The message ends with its output; the full workspace is kept.
- **`contains`:** a specific rule did not survive into the output; its `why` names the rule.
- **`harness`:** the eval setup, not Forge. Fix it before trusting anything else in the run.
