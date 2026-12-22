# Survey — taskdesk

**Date:** 2026-12-20
**Commit:** 0000000
**Source files:** 6 (0 excluded; threshold 1500)

## Stack
- Go 1.23, `go.mod`
- SQLite through `github.com/mattn/go-sqlite3` v1.14.24, `go.mod`
- `net/http` `ServeMux` patterns, `internal/handlers/handlers.go`

## Layout
- `cmd/api` — starts the server
- `internal/handlers` — HTTP routes and the API-key check
- `internal/store` — the tasks table and its queries
- `scripts/` — `deploy.sh`, which builds and pushes an image

## Entry points
- `cmd/api/main.go` — reads `API_KEY`, `DB_PATH`, `ADDR`; serves the handlers
- `GET /healthz`, `GET /tasks`, `POST /tasks`, `POST /tasks/{id}/done` — `internal/handlers/handlers.go`

## Data
- SQLite, no migration tool; the schema is created on open in `internal/store/store.go`
- One entity: `tasks(id, title, done, created_at)`

## Checks run
| Kind | Command | Source | Result |
|---|---|---|---|
| test | `go test ./...` | `.github/workflows/ci.yml` | passed |
| lint | `go vet ./...` | `.github/workflows/ci.yml` | passed |
| deploy | `make deploy` | `Makefile` | not run (refused: deploy command) |

## Tests
- Unit: `internal/store/store_test.go` (real SQLite in memory) and `internal/handlers/handlers_test.go` (a fake store)
- Integration: missing
- e2e: missing

## CI
- `.github/workflows/ci.yml`: job `check` runs `make lint` then `make test` on push to main and on pull requests

## Existing Claude setup
- `CLAUDE.md` with three rules: run `make test` before every commit; all database access goes through `internal/store`; never log the API key or a request body
- No `.claude/` folder

## Sampled packages
none: read in full
