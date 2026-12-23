# Status

**Updated:** 2026-12-23

## Current state

Version 0.25.0 on branch `optional-context-mode`; `main` is at 0.24.2.

## In flight

- `optional-context-mode`: optional plugins (context-mode) in the README,
  `/forge:setup` and the dashboard. Waiting on the full eval run before the PR.

## Next

- **Gap: the `clinic-booking` eval pattern is too narrow.** The qa-skill check
  in `evals/projects/clinic-booking/expect.json` needs
  `tenant|clinic [AB]\b|cross-clinic|\bRLS\b`. On 2026-12-23 a correct qa skill
  failed it: its guard row was "Clinic isolation — the app role cannot read or
  reference another clinic's rows". Widen the pattern to also accept
  `clinic isolation|another clinic`. A change to `evals/projects/` resets the
  whole eval receipt, so do it in the next PR that runs the full set anyway.
  Origin: eval run on `optional-context-mode`.

## Drift

None recorded.
