---
origin: adopted
---

# Scope — taskdesk

## Problem

The support team's follow-ups used to live in chat threads and got lost. taskdesk is the one shared list their other tools post to. [you]

## Users

- The five-person support team first. [you]
- Their internal bots, which call the API, second. [you]

## Today's alternative

Pinned chat messages and a spreadsheet. [you]

## Core flows

1. **Add a task** — `POST /tasks` answers 201 and the task shows in the list. [repo] `internal/handlers/handlers.go` · check: call the route with `curl` [you]
2. **List tasks** — `GET /tasks`. [repo] `internal/handlers/handlers.go` · check: call the route with `curl` [you]
3. **Complete a task** — `POST /tasks/{id}/done` answers 204 and the list shows it done. [repo] `internal/handlers/handlers.go` · check: call the route with `curl` [you]
4. **Refuse a call with no API key** — answers 401. [repo] `internal/handlers/auth.go` · check: call any route without the key [you]

## First release

All four flows ship today. [repo] `cmd/api/main.go`

## Riskiest assumptions

- One shared API key is enough. If a second team needs its own task list, the design changes. [you]

## Non-goals

- User accounts or per-user permissions. [you]
- A web UI. [you]
- Editing or deleting tasks. [you]
- Notifications. [you]

## Success criteria

Within a month the team stops using the pinned-message list, and every follow-up lands in taskdesk. [you]

## Surfaces

- An HTTP API, started by `cmd/api`. [repo] `cmd/api/main.go`

## Constraints

- Go 1.23, SQLite through `github.com/mattn/go-sqlite3`. [repo] `go.mod`
- CI runs `make lint` and `make test` on every push and pull request. [repo] `.github/workflows/ci.yml`
- One engineer, part time; one small VM; no compliance regime; no deadline. [you]

## Size class

`tool`. [repo] `cmd/api` is the only entry point, with one store and one handler package. Confirmed by the user. [you]
