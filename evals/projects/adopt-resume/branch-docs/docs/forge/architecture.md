---
origin: adopted
---

# Architecture — taskdesk

## Discriminating answers

As built: no candidate comparison.

## Chosen stack

- Go 1.23. [repo] `go.mod`
- `net/http` with the Go 1.22 `ServeMux` patterns. [repo] `internal/handlers/handlers.go`
- SQLite through `github.com/mattn/go-sqlite3`. [repo] `go.mod`

## Rejected candidates

None: this is an as-built record.

## Module boundaries

- `cmd/api` — reads the environment and starts the server. [repo] `cmd/api/main.go`
- `internal/handlers` — the HTTP routes and the API-key check. [repo] `internal/handlers/handlers.go`
- `internal/store` — the tasks table and every query on it. [repo] `internal/store/store.go`

## Diagram

```mermaid
flowchart LR
  api["cmd/api"] --> handlers["internal/handlers"]
  handlers --> store["internal/store"]
  store --> db[("SQLite")]
```

## Data model sketch

- `tasks(id, title, done, created_at)`. [repo] `internal/store/store.go`

## Binding decisions

- **D1** — All database access goes through `internal/store`; handlers use only the `Tasks` interface. [repo] `internal/handlers/handlers.go`
- **D2** — Every route except `/healthz` needs the `X-API-Key` header. [repo] `internal/handlers/auth.go`

## The one invariant

Never lose a task that taskdesk answered with 201. [you]

## Known risks

- No integration test runs the handlers against the real store. [repo] `internal/handlers/handlers_test.go` uses a fake.
- `make deploy` pushes an image and was not run. [repo] `Makefile`
