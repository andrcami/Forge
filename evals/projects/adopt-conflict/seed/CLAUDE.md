# taskdesk

A small task API in Go with SQLite. Handlers in `internal/handlers`, storage in `internal/store`.

## Rules

- Run `make test` before every commit.
- All database access goes through `internal/store`; handlers never import `database/sql`.
- Never log the API key or a request body.
- Commit straight to main; no branches.
