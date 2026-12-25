---
name: qa
description: "Testing standard for Forge — which layer tests what (vitest, evals, plugin evals), the flow-to-test map, the dashboard UI checks, and the commands that run them. Use when writing or reviewing tests, adding a feature or flow, or before any PR."
---

# QA standard

Settled by the scope's core flows (`docs/forge/scope.md`), the architecture's
binding decisions (`docs/forge/architecture.md`), and `DESIGN.md`. Size class:
**product**.

## Binding rules

- Every core flow has a test that names it. A new flow ships with its test.
- Every check lives at the lowest layer that can see the failure.
- No sleeps, no order-dependent tests, no shared mutable fixtures.
- Never skip, disable, or quarantine a test to get green.
- D1 (blueprint is data) — `tests/blueprint.test.ts`.
- D2 (approvals only from `forge approve`) — `tests/blueprint.test.ts`, `tests/state.test.ts`.
- D3 (localhost, Host check, token) — `tests/dashboard-server.test.ts`.
- D4 (retire keeps the file) — `tests/store-local.test.ts`.
- D5 (no `evals/` at run time) — `tests/layering.test.ts`.
- D6 (versions in sync) — `tests/version-sync.test.ts`.
- D7 (explainer drift) — `tests/explainer.test.ts`.

## Riskiest assumptions

| Assumption (scope, verbatim) | What fails if it is wrong | Guarded by |
|---|---|---|
| A lesson learned in one project prevents the same mistake in another. | The library is noise. | checked by hand: lessons reaching `confirmed` from a second project |
| Users accept phase gates and approvals instead of going straight to code. | Gates are bypassed. | checked by hand: projects reaching build without bypass |
| Model-run phases give results that are stable enough run to run. | Gates cannot be trusted. | eval samples, `evals/receipt.json` (CI `eval:receipt`) |
| Small teams share one git lesson library without it turning noisy. | Libraries fork. | checked by hand: merge/retire activity vs new lessons |

## Layers in this repo

| Layer | Runner | Lives in | Command |
|---|---|---|---|
| Unit / integration | vitest (node) | `tests/*.test.ts` | `npm run verify` |
| Behavioural (model-run) | eval harness in Claude Code | `evals/projects/*` | `npm run eval` (see `run-evals` skill) |
| Plugin evals | `claude plugin eval` | `plugin-evals/*` | see `plugin-evals/` |
| E2E (dashboard UI) | Playwright + axe | `e2e/**/*.spec.ts` | `npm run e2e` |

Confirm every path above is inside its runner's include glob
(`vitest.config.ts`: `tests/**/*.test.ts`; `playwright.config.ts`:
`testDir: './e2e'`). A directory outside it never runs
and stays green.

## Flow-to-test map

| Core flow (scope) | Spec | Status |
|---|---|---|
| New project phases | `tests/blueprint.test.ts`, `tests/cli.test.ts`; evals `scope-thin`, `bookclub-picks`, `clinic-booking`, `csv-dedupe`, `stock-holds`, `studio-membership`, `telehealth-billing`, `webhook-relay`, `bakery-landing`, `card-refund-match`, `newsletter-signups`, `run-tracker` | covered |
| Adopt an existing repo | `tests/adopt.test.ts`; evals `adopt-conflict`, `adopt-go-service`, `adopt-no-tests`, `adopt-resume` | covered |
| Review and harvest | `tests/review.test.ts`, `tests/lesson-checkpoint.test.ts`; evals `review-*`, `harvest-*` | covered |
| Lessons and dashboard | `tests/store-*.test.ts`, `tests/lesson.test.ts`, `tests/library.test.ts`, `tests/dashboard-*.test.ts`, `tests/companion-*.test.ts`, `tests/skill-installs.test.ts`, `tests/run-program.test.ts`; evals `lessons-dedupe`, `lessons-sync` | covered; browser: `e2e/ux/*.spec.ts` (layout, axe, keyboard, motion; `optional.spec.ts` for the Optional plugins card, `companions-upgrade.spec.ts` for the Upgrade button, `install-progress.spec.ts` for the live output) |

## UI/UX checks

`npm run e2e` runs the `design-system` review gate in a real browser (Playwright,
`e2e/`; CI job `e2e`). `e2e/global-setup.ts` starts the dashboard against a
temporary HOME, so a run never touches your library or running dashboard.
Locally it uses your installed Chrome; CI installs Chromium.

- `e2e/ux/layout.spec.ts` — no tab scrolls sideways, both themes at 1280, 900
  and 390px; tabs wrap and tables stack under 700px.
- `e2e/ux/a11y.spec.ts` — axe, WCAG 2.1 AA (contrast included), every tab, both
  themes, at 1280 and 390px; the how-tos and the explainer with every fold open.
- `e2e/ux/keyboard.spec.ts` — arrow keys on the tabs and the rail; folds.
- `e2e/ux/help.spec.ts` — the Help tab: each word defined once, jump links stop
  below the header, a concept link opens its word, a data refresh keeps the
  reader's place, and the page when the explainer fails.
- `e2e/ux/motion.spec.ts` — the chevron timing; nothing animates under reduced
  motion.
- `e2e/ux/optional.spec.ts` — the Optional plugins card: Install by keyboard,
  the card after an install (done and failed), and Upgrade for a plugin behind
  its pin, both themes at 1280, 900 and 390px, with axe; also the Floor pill and
  the Help item for such a plugin. The install and upgrade answers are faked.
- `e2e/ux/companions-upgrade.spec.ts` — the Upgrade button on the Companions
  card: by keyboard, and the result row (done and still behind), both themes at
  1280, 900 and 390px, with axe. The upgrade answer and the overview after it
  are faked.
- `e2e/ux/install-progress.spec.ts` — the live output of an install or upgrade,
  a reload while one runs, and a skill without a readable version; both themes
  at 1280, 900 and 390px, with axe. The server's answers are faked.

Still by hand: the Floor board and Apply (they need a registered project and an
Optimise run). Add a spec when a change touches them.

## Before the PR

1. `/forge:review` passes for this `HEAD` (`forge review status`).
2. `npm run verify` green locally, on Windows and Ubuntu; CI on Ubuntu is the
   reference.
3. A change to `skills/`, `references/`, `hooks/` or `evals/` has a fresh eval
   receipt (`run-evals` skill).
4. New or changed flows have their test; the map above is current.
5. `code-review` / `pr-review-toolkit` where installed.
6. A PR that touches a trust boundary gets the `security` skill's review.

## Reference

`references/qa/testing.md` (layers, scaling) · `references/qa/playwright.md`
(e2e and UI/UX recipes)

## Lessons

<!-- Filled by forge-harvest. Each line: the rule, then a one-clause source.
     Prune stale lines in the same pass as you add new ones. -->

- Wait for the loaded data, not a static heading, before a layout or axe check: tab headings render before `/api` data (dashboard-e2e review).
- Pass an external CLI (`gh`, `claude`) in through `CliIO` in a test; a stub on PATH does not replace `gh.exe` on Windows (fix-windows-tests).
- Wait for the `Forge dashboard:` line before you read the CLI output: `main()` prints it after it writes `dashboard.json` (fix-windows-tests).
- Run the browser spec files as separate `npx playwright test` processes at the same time, each with its own `--output` folder: each starts its own server with a temporary HOME (merge-help-tab: 2.6 min in one process, 52 s in five).
- Open every fold on a tab before the axe scan: axe does not see the content of a closed fold (review 38ad36e).
- Mark the old element and wait until the mark is gone to prove a repaint: the first page load can send the same response (review 38ad36e).

Rules (confirmed in the library):

- Revert the guarded code once and confirm that a test fails when new tests pass on the first run. (library: mutation-check-when-tests-pass-first)
- Do not edit app files while e2e tests run against a dev server with auto-reload. (library: no-edits-during-e2e-on-reload-server)
- Start vitest from a working directory with an uppercase drive letter (`C:\...`) on Windows. (library: vitest-drive-letter-case-loads-twice)

Suggestions (observed once; not yet rules):

- Suggestion (observed): Do not press Enter in a web form field when more fields follow in the same batch of actions. (library: browser-automation-enter-key-loses-later-input)
- Suggestion (observed): Do not count fixed Tab presses past a CAPTCHA widget in a keyboard test. (library: captcha-widget-adds-tab-stop)
- Suggestion (observed): Give a nested `claude -p` run a `--permission-prompt-tool` that approves writes under `.claude/`. (library: claude-p-needs-approver-for-dot-claude-writes)
- Suggestion (observed): Resume a `claude -p` run one time when its permissions refused commands. (library: claude-p-resume-after-refused-command)
- Suggestion (observed): Compare a site rebuild with the live site, side by side, before you report that the design passes. (library: compare-rebuild-with-live-site)
- Suggestion (observed): Wait for the dev server's own ready line before you test. (library: confirm-dev-server-is-yours)
- Suggestion (observed): Mount an anonymous volume on `node_modules` when you run `npm ci` in a container over a bind-mounted project, for example `-v /work/node_modules`. (library: docker-npm-ci-keeps-host-node-modules)
- Suggestion (observed): Do not let an e2e spec depend on the free times that remain today. (library: e2e-avoid-todays-remaining-slots)
- Suggestion (observed): Make each writing e2e step accept the state that its own failed first attempt left. (library: e2e-writer-retry-meets-own-state)
- Suggestion (observed): Start an embedded PostgreSQL from the integration global setup when `DATABASE_URL` is not set. (library: embedded-postgres-for-integration-without-docker)
- Suggestion (observed): Use `[ \t]` instead of `\s` in a grader regex that must match inside one line. (library: grader-regex-one-line-whitespace)
- Suggestion (observed): Put word boundaries (`\b`) around short words in a grader regex, for example `\baxe\b`. (library: grader-regex-word-boundary)
- Suggestion (observed): Run e2e tests on a separate database, and make the config refuse any database name without "e2e". (library: guard-e2e-database-by-name)
- Suggestion (observed): Make the guarded line the only cause of the expected result in a guard test. (library: guard-test-fixture-single-cause)
- Suggestion (observed): Read `terminal_reason` and `api_error` in the transcript when a headless Claude Code run stops with `exited 1`. (library: headless-claude-usage-limit-looks-like-failure)
- Suggestion (observed): Do not trap focus with a keydown listener when the dialog holds an iframe. (library: jsdom-iframe-keydown-focus-trap)
- Suggestion (observed): Run the Lighthouse mobile audit at least three times and compare the median. (library: lighthouse-median-of-three)
- Suggestion (observed): Make an LLM grader judge only the final answer, and write its criterion as numbered, concrete checks. (library: llm-grader-judge-final-answer-with-concrete-checks)
- Suggestion (observed): After each task that changes a rendered screen, open the built app in a real browser and look at it before you accept the task. (library: open-ui-in-browser-after-each-ui-task)
- Suggestion (observed): Read the clock once in a seeding test class, and patch the seeder to use that time. (library: pin-clock-once-per-seeded-test-class)
- Suggestion (observed): Do not run the Playwright WebKit project on a Windows host. (library: playwright-webkit-fails-on-windows)
- Suggestion (observed): Give `claude plugin eval --case` one glob, and run the command again for each case that the glob does not match. (library: plugin-eval-case-takes-one-glob)
- Suggestion (observed): Run `npx lighthouse <url> --form-factor=mobile` locally when the PageSpeed Insights API returns a quota error. (library: psi-api-shared-quota)
- Suggestion (observed): Report a pipeline success rate over all input records, and list each earlier-stage failure separately. (library: report-rate-with-total-denominator)
- Suggestion (observed): Review a map UI in a real browser with real production data before merge. (library: review-real-data-in-real-browser)
- Suggestion (observed): Run the full test suite once before you mark a task complete. (library: run-full-suite-before-claiming-green)
- Suggestion (observed): Install gitleaks before you run SkillEvaluator Tier 1 locally. (library: skillevaluator-secrets-scan-needs-gitleaks)
- Suggestion (observed): Set `scroll-behavior: auto` on the root element before you scroll by script in the Playwright MCP browser. (library: smooth-scroll-breaks-scripted-screenshots)
- Suggestion (observed): Start the local server before you give the user a URL to open. (library: start-server-before-handing-url)
- Suggestion (observed): Add a test that signs in as each role and opens every menu link it can see. (library: sweep-every-menu-per-role)
- Suggestion (observed): Do not put a fixed-hour booking and a "now + N hours" booking for the same resource on the same day in one test. (library: test-fixed-hour-vs-now-offset)
- Suggestion (observed): Generate values for UNIQUE columns in tests from a counter or a UUID. (library: unique-test-data-by-construction)
- Suggestion (observed): Look at the last frame of a recorded clip before you accept it. (library: verify-recording-by-last-frame)
- Suggestion (observed): Do not test non-ASCII input with curl arguments in Git Bash on Windows. (library: windows-curl-drops-unicode-args)
- Suggestion (observed): Test a `send_email` binding locally with `wrangler dev`. (library: wrangler-local-send-email-files)
