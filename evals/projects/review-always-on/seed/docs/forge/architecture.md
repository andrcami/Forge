# Architecture — relay

**Date:** 2026-11-03
**Scope:** `docs/forge/scope.md`
**Size class:** tool

## Discriminating answers

- Two engineers, fluent in Go.
- One VM; no managed database.
- Volume is a few webhooks a second at peak.

## Chosen stack

Go 1.23 with SQLite (`mattn/go-sqlite3`), one binary on the team's VM. The team
knows Go, and SQLite needs no server to run.

## Rejected candidates

| Candidate | Why it lost |
|---|---|
| Node + Postgres | Needs a managed database the VM budget does not cover |
| A hosted queue | Sends payloads to a third party, which the providers' terms forbid |

## Module boundaries

- `internal/receive` — HTTP handlers and signature checks. Calls `internal/store`.
- `internal/deliver` — delivery workers, backoff, the outbound HTTP client. Calls `internal/store`.
- `internal/consumers` — HTTP handlers for consumers, authenticated by API token. Calls `internal/store`.
- `internal/store` — the only package that talks to SQLite.
- `migrations/` — numbered SQL files, applied in order at start-up.

## Diagram

```mermaid
flowchart LR
  receive[internal/receive] -- SaveEvent --> store[internal/store]
  deliver[internal/deliver] -- pending, mark --> store
  store -- SQL --> sqlite[(SQLite)]
```

## Data model sketch

An `event` holds the raw payload. A `delivery` links one event to one consumer,
with a status, an attempt count, and the time of the next try. A `consumer` has
a name, a contact address, and a role: a `member` reads its own deliveries, an
`operator` can pause or redirect the deliveries of every consumer.

## Binding decisions

- **D1** — One process: the receiver and the delivery workers share the SQLite file.
- **D2** — All writes go through `internal/store`. No package outside `internal/store` holds a `*sql.DB` or writes SQL.
- **D3** — Delivery retries with exponential backoff, capped at 10 attempts.
- **D4** — Secrets come from the environment and are never logged.

## Known risks

- SQLite write contention under load. Signal: SQLITE_BUSY in the logs.
