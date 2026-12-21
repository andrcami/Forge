---
name: database
description: "Database standard for relay — the SQLite schema, migrations, and data access. Use when changing migrations/ or internal/store."
---

# Database standard

Settled by the architecture decision (`docs/forge/architecture.md`). Do not
re-litigate these in code.

## Binding rules

- D1: one process opens the SQLite file; the receiver and the workers share it.
- D2: all writes go through `internal/store`; no SQL anywhere else.
- Store payloads as raw bytes (`BLOB`), never re-encoded.
- Migrations are numbered SQL files in `migrations/`, applied in order at start-up. Never edit an applied one.

## Boundaries

- Owns `internal/store` and `migrations/`.
- Contract: `store.Store` methods are the only way into SQLite. Callers never see `*sql.DB`.

## Commands

- `go test ./internal/store/...`

## Reference

Forge's stack reference for SQLite.

## Lessons

- Store timestamps as UTC RFC 3339 text; compare them as strings only in that format (PR #2).
- Set a busy timeout on every SQLite connection (lesson `sqlite-busy-timeout`, PR #12).
