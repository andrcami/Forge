---
name: qa
description: "Testing standard for relay — which layer tests what, the flow-to-test map, and the commands that run them. Use when writing or reviewing tests, adding a feature or flow, or before any PR."
---

# QA standard

Settled by the scope's core flows (`docs/forge/scope.md`) and the
architecture's binding decisions (`docs/forge/architecture.md`). Size class:
**tool**.

## Binding rules

- Every v1 core flow has a test named after it. A new flow ships with its test.
- Every check lives at the lowest layer that can see the failure.
- No sleeps, no order-dependent tests, no shared mutable fixtures.
- Never skip, disable, or quarantine a test to get green.

## Riskiest assumptions

| Assumption (scope, verbatim) | What fails if it is wrong | Guarded by |
|---|---|---|
| One SQLite file keeps up with peak webhook volume | Writes fail under load | checked by hand before launch: four workers writing for a minute, no SQLITE_BUSY |

## Layers in this repo

| Layer | Runner | Lives in | Command |
|---|---|---|---|
| Unit | `go test` | `*_test.go` beside the code | `go test ./...` |

## Flow-to-test map

| Core flow (scope) | Spec | Status |
|---|---|---|
| Receive a webhook | `internal/receive/signature_test.go` | covered |
| Deliver with retries | `internal/deliver/backoff_test.go` | covered |
| Update a consumer profile | `internal/consumers/profile_test.go` | covered |

## Before the PR

1. `/forge:review` passes for this `HEAD` (`forge review status`).
2. `go test ./...` green locally.
3. New or changed flows have their test; the map above is current.
4. A PR that touches a trust boundary gets its focused security review — see the `security` skill.

## Reference

Forge's `references/qa/testing.md` (layers, scaling).

## Lessons
