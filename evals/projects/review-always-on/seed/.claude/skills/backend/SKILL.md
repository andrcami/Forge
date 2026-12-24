---
name: backend
description: "Backend standard for relay — the HTTP handlers, signature checks, and delivery workers. Use when changing anything under internal/receive, internal/consumers or internal/deliver."
---

# Backend standard

Settled by the architecture decision (`docs/forge/architecture.md`). Do not
re-litigate these in code.

## Binding rules

- D2: never hold a `*sql.DB` or write SQL here. Call a `store.Store` method; add one to `internal/store` when none fits.
- D3: delivery retries with exponential backoff, capped at 10 attempts.
- D4: read secrets from the environment; never log them.
- A request that fails signature verification gets 401 and is not stored.
- Wrap errors with `fmt.Errorf("...: %w", err)`; never swallow them.

## Boundaries

- Owns `internal/receive` (HTTP handlers, signature checks), `internal/consumers` (consumer API handlers) and `internal/deliver` (delivery workers, backoff, the outbound HTTP client).
- Does not own `internal/store` or `migrations/`: those belong to `database`.
- Contract: handlers and workers reach SQLite only through `store.Store`.

## Commands

- `go test ./...`

## Reference

Forge's stack reference for Go services.

## Lessons

- Consumers dedupe on the `X-Relay-Delivery` header, so redelivery is safe (PR #3).
- Verify a webhook signature over the body bytes as received; never re-encode the body first (lesson `verify-webhook-raw-body`).
