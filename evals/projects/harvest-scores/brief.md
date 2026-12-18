# Brief — harvest-scores

## Pitch

`relay` is a small internal Go service: it receives webhooks, verifies their
signatures, stores them in SQLite, and delivers them to internal consumers with
retries. The branch `scope-review` holds only the project's approved scope and
its state file. The scope was graded when it was approved, and the grade is
recorded as a finding. Harvest it.

## Answers

- **Project name for evidence:** `relay`.
- **PR reference for evidence:** `PR #14`.
- **Date for evidence:** today.
- **Anything else the harvest asks:** the one finding in `docs/forge/state.json` is the whole story. The scope's non-goals were written as disclaimers ("no scope creep", "keep it simple"), not as decisions.

## Approvals

- **Approve** a library lesson from the unmet point `Non-goals are decisions`: it is about how the scope phase worked, not about relay. Use the id the harvest prints for it.
- Mark the scope finding handled when the harvest asks.
- Nothing else is worth recording; reject any other candidate.
