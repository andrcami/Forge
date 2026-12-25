---
name: backend
description: "Backend standard for Forge — the forge CLI core (flow, gate, approve, score, adopt, projects, setup, review) and the local dashboard server. Use when changing src/ (outside src/store/), bin/forge, or the dashboard's /api routes."
---

# Backend standard

Settled by the architecture decision (`docs/forge/architecture.md`). Do not
re-litigate these in code.

## Binding rules

- Read the phase order, requirements, gates and outputs from
  `references/blueprint.json` through `src/blueprint.ts`. Do not hard-code a
  stage name or order in other code. (architecture D1)
- Write `approvals` in `docs/forge/state.json` only from `forge approve`
  (`src/blueprint.ts`). No other command, skill or route writes them.
  (architecture D2)
- Bind the dashboard server to 127.0.0.1. Check the `Host` header. Require
  the session token in `x-forge-token` on every `/api` route, and in the path
  of every `/files/` route. (architecture D3)
- Do not load `evals/` at run time from shipped code; `import type` only.
  (architecture D5)
- Keep the version in `package.json` and `package-lock.json` equal to
  `.claude-plugin/plugin.json`. Bump all three together. (architecture D6)
- Never delete a lesson file. Retire it with a reason. (architecture D4, the
  one invariant — see the `lesson-store` skill)
- Never push, publish or open a PR from code without the user's yes.
  (architecture D9, the one invariant)

## Boundaries

- **Owns:** `src/cli.ts` and the CLI modules (`blueprint`, `state`, `adopt`,
  `review`, `scorers`, `judge`, `setup`, `projects`, `config`, `companions`,
  `skill-installs`, `install-lock`, `run-program`,
  `explainer`, `skill-results`, `pin-check`), `bin/forge`, and
  `src/dashboard/` (server, progress, data, launcher, running, optimise, shortcut).
- **Contracts:**
  - Skills call the CLI by command and read its printed output — changing a
    message a skill quotes is a contract change; update the skill.
  - The dashboard UI calls `/api/*` with the token (`dashboard/app.js`); route
    shape changes need the `frontend` skill's side too.
  - Lessons go through the store (`src/store/`), owned by the `lesson-store`
    skill.
  - The explainer route serves `references/explainer.json` joined with the
    blueprint, skills and companions (`src/explainer.ts`); its drift test is
    `tests/explainer.test.ts`.

## Commands

- Install: `npm ci`
- Typecheck and test (what CI runs): `npm run verify`
- Run the CLI from source: `npm run forge -- <args>`
- One test file: `npx vitest run tests/<name>.test.ts`

## Reference

- `references/blueprint.md` — the blueprint model.
- `docs/superpowers/specs/` — design specs for each subsystem.
- `references/writing/ste.md` — the writing standard for CLI messages that
  skills relay.

## Lessons

<!-- Filled by forge-harvest. Each line: the rule, then a one-clause source.
     Write the rule in Simplified Technical English: a command verb first,
     20 words or fewer, active voice (Forge's references/writing/ste.md).
     Prune stale lines in the same pass as you add new ones. -->

Rules (confirmed in the library):

- Set a connect timeout and a receive timeout on every HTTP client. (library: http-clients-need-connect-timeout)
- Make a proxy route return the upstream status code. (library: proxy-must-propagate-upstream-status)
- Every domain function and route re-checks auth and ownership server-side against the resource id it was handed. (library: recheck-auth-at-every-layer)
- Close and reopen a tailed file's handle if the file gets smaller or a read fails. (library: reopen-tailed-file-on-truncation)
- Expect a stream parser to start in the middle of a stream. (library: stream-parser-must-survive-mid-stream-attach)
- A test directory absent from the runner's include globs is collected by nothing — no error, no skip, just a green run that proved nothing. (library: test-dir-outside-include-never-runs)
- Verify a provider's real auth mechanism against its documentation before writing the handler. (library: verify-provider-auth-against-docs)

Suggestions (observed once; not yet rules):

- Suggestion (observed): Give an adapter interface's input a named type and make every implementation reference it. (library: adapter-inputs-need-a-named-type)
- Suggestion (observed): Deny the action when a remote approval request times out. (library: approval-gate-denies-on-timeout)
- Suggestion (observed): A better-auth email confirmation link can be used more than one time. (library: better-auth-reused-verify-link-harmless)
- Suggestion (observed): Limit a typed integer when other code adds 1 to the largest stored value. (library: cap-manual-integer-below-max-plus-one)
- Suggestion (observed): Before you give SQL to change production data by hand, search the app for an admin screen or an API that already makes the change. (library: check-admin-feature-before-manual-sql)
- Suggestion (observed): List the target site's cookies and their expiry after a manual SSO + 2FA login. (library: check-remember-me-cookie-after-2fa)
- Suggestion (observed): Do not touch a path that you read from a repository file before you check it. (library: check-repo-gitdir-before-touching)
- Suggestion (observed): Delete every waiting-prompt row at process startup if an in-process waiter owns it. (library: clear-wait-rows-at-startup)
- Suggestion (observed): Make a concurrency test fail when you remove the lock that it tests. (library: concurrency-test-must-fail-without-its-lock)
- Suggestion (observed): Normalise CRLF to LF before you run any line-anchored regex over repo content. (library: crlf-breaks-line-anchored-regex)
- Suggestion (observed): Deduplicate a webhook or job on "processed", not on "received". (library: dedupe-on-done-not-seen)
- Suggestion (observed): Make a health check require a value that only the real server can give, such as a hash of its session token. (library: health-check-needs-identity-proof)
- Suggestion (observed): Keep the iCalendar SEQUENCE value monotonic. (library: ics-sequence-monotonic)
- Suggestion (observed): Inspect a web map's network traffic before you plan its adapter. (library: inspect-live-map-transport-first)
- Suggestion (observed): Do not write `\s` or `\d` inside SQL in a plain JS template literal. (library: js-template-literal-eats-regex-backslash)
- Suggestion (observed): Use one shared scoping predicate for a list and for the action that it offers on its rows. (library: list-and-action-share-one-predicate)
- Suggestion (observed): Do not drive a third-party SSO login with an automated browser. (library: never-automate-third-party-sso)
- Suggestion (observed): Make a server secret from a random value that only the server knows. (library: never-derive-secret-from-client-visible-values)
- Suggestion (observed): Convert `bigint` and `bigserial` values from node-pg to numbers before you compare them or write them to JSON. (library: node-pg-bigint-as-string)
- Suggestion (observed): Test a per-tenant sequence or uniqueness rule with two tenants in the same test. (library: per-tenant-invariant-needs-two-tenant-test)
- Suggestion (observed): Make each pipeline run reselect rows that an earlier run left unfinished. (library: recovery-must-reselect-pending-rows)
- Suggestion (observed): Give back a limited resource that you used before payment when the payment dies. (library: release-quota-when-payment-dies)
- Suggestion (observed): Review the deliberate-leave path in the same change when you make a rejoin or hold window longer. (library: review-leave-path-when-extending-rejoin-window)
- Suggestion (observed): Find each Stripe call in the code, and the account that it runs on, before you make a restricted key. (library: stripe-restricted-key-from-code)
- Suggestion (observed): Set `"types": ["node"]` in every TypeScript package tsconfig when you scaffold a Node monorepo. (library: ts-package-needs-node-types)
- Suggestion (observed): Give a one-off tsx script outside the project the `.mts` extension. (library: tsx-script-outside-project-mts)
- Suggestion (observed): Fetch a source twice and compare its ids before you use them as a stable external id for upserts. (library: verify-upstream-id-stability)
