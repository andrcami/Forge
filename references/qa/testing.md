# Testing — the layers, what each owns, and how ceremony scales

Generic know-how the generated `qa` skill links to. The project's own skill
holds its commands, paths, and flow-to-test map; this file holds the reasoning.

## The layers

| Layer | Owns | Does not own | Speed budget |
|---|---|---|---|
| **Unit** | Logic with branches: parsing, calculation, state machines, validation | Wiring, I/O, framework glue — mocking those tests the mock | whole suite in seconds |
| **Integration** | One service against its real store and its real framework: endpoints, queries, migrations, auth checks, transactions | Other services (stub them at the contract) | a minute or two |
| **Contract** | The shape of what this service sends to and accepts from a dependency, including the dependency failing, slow, or returning an unexpected schema | Whether the dependency is correct | fast |
| **End-to-end (UI)** | A core flow from the scope, driven through the real UI in a real browser, against a real backend | Every edge case — those belong a layer down | minutes; parallel |
| **UI/UX QA** | Accessibility, visual regression, responsive layout, keyboard paths, reduced motion, design-token conformance | Behaviour — an e2e test asserts the flow, a UX check asserts how it looks and who can use it | minutes |

Push every check to the lowest layer that can see the failure. An e2e test that
asserts a validation message's exact text is a unit test running slowly.

## What decides the tests — the scope, not the code

- **Each v1 core flow gets one e2e test** that walks it end to end, named after
  the flow. The scope's flow list is the e2e suite's table of contents; a flow
  without a test is unverified, a test without a flow is a candidate for deletion.
- **Each success criterion that is observable in the product** becomes an
  assertion somewhere — usually integration, sometimes e2e.
- **Each riskiest assumption** that v1 is meant to test gets the instrumentation
  or check that reports on it.
- **Each binding architecture decision with a failure mode** (tenant isolation,
  idempotency, auth at every layer) gets an integration test that would fail if
  someone broke it.

## Per-feature checklist

- Happy path; boundary values (empty, zero, one, max); invalid input; the error
  that should be raised and when
- Endpoints: success, malformed (400), unauthenticated (401), unauthorised (403),
  missing (404), validation (422)
- Auth re-checked at every layer that acts on a resource, not only at the edge
- Multi-tenant products: tenant A cannot read, list, or infer tenant B's data —
  including through search, counts, and error messages
- Concurrency where the domain has it: two writers, the retry, the duplicate
  webhook

## Scaling by size class

| Class | Unit | Integration | E2E | UI/UX QA |
|---|---|---|---|---|
| `throwaway` | optional | — | — | — |
| `tool` | logic with branches | endpoints + store | one smoke test per v1 core flow, one browser | axe scan on each flow's pages |
| `product` | as tool | as tool + contract tests per dependency | every v1 core flow, Chromium + WebKit + one mobile viewport | axe on every page state, visual regression at the `DESIGN.md` breakpoints in each theme, keyboard path per flow, reduced-motion pass |

The E2E and UI/UX QA columns apply only when UI is in scope (`hasUI` is true).
A `tool` or `product` with no UI covers each core flow with an integration
test over the real interface (HTTP, CLI, or queue) instead. Its `qa` skill has
no e2e or UI/UX section and does not name the browser tools, not even to say
they are absent. A `throwaway` gets no `qa` skill at all.

## Containers the tests start

A harness that starts containers and never removes them fills a developer's disk
with stopped containers, orphaned volumes, and every image version the project
ever pinned. Clean up what the project made, and nothing else.

- **Label everything the project starts** with `forge.project=<project>`:
  `docker run --label`, `labels:` on each Compose service and volume, the
  Testcontainers label option. Name the Compose project (`name:` or `-p`) after
  the project too. A label is how cleanup finds the project's resources without
  touching anyone else's.
- **Tear down in the harness, also on failure.** Compose: `down -v
  --remove-orphans` in a trap or `globalTeardown`, not as the next line after the
  tests. Testcontainers: leave its reaper (Ryuk) on; it removes containers when
  the run ends. A run that fails half-way leaves nothing behind.
- **`cleanup` in `docs/forge/commands.json`** removes the rest: the project's
  stopped containers, its volumes, the images it built, and images it pinned at
  an older tag. It exits 0 when there is nothing to remove.

  ```bash
  docker ps -aq --filter label=forge.project=<project> | xargs -r docker rm -f
  docker volume ls -q --filter label=forge.project=<project> | xargs -r docker volume rm
  docker image prune -f --filter label=forge.project=<project>
  # pinned images: remove every tag but the one the repo pins now
  docker images mcr.microsoft.com/playwright --format '{{.Repository}}:{{.Tag}}' \
    | grep -v ':<pinned tag>$' | xargs -r docker rmi
  ```

  Build images with `LABEL forge.project=<project>` in the Dockerfile (or
  `--label`), so the image prune above reaches them.
- **Never a global prune.** `docker system prune`, `docker image prune -a`, or
  `docker volume prune` without a `--filter label=…` deletes other projects'
  images, caches, and data on the developer's machine. Cleanup is scoped by
  label or by exact image name, always.
- **CI** runs on throwaway runners and needs no `cleanup`; it is for laptops.

## Rules that hold everywhere

- **A test that never ran is not green.** Check the runner's include glob covers
  every test directory — a directory outside it passes forever.
- **No sleeps.** Wait on a condition: an element, a response, a state. A sleep is
  a flake with a timer.
- **Retries diagnose, never hide.** A test that needs a retry to pass is a failing
  test. CI may retry once to capture a trace; a pass-on-retry is reported, not
  ignored.
- **Own your data.** Each test creates what it needs and does not depend on
  another test's leftovers or on order.
- **Control time and randomness.** Freeze the clock and seed generators wherever
  output depends on them.
- **Never skip, disable, or quarantine a test to get green.** Fix it, or delete
  it with a reason when the behaviour it checked was removed.
