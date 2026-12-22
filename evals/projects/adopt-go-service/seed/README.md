# taskdesk

A small task API for one team. Go, SQLite, no front end.

```
GET  /healthz            open
GET  /tasks              list tasks
POST /tasks              {"title": "..."} adds one
POST /tasks/{id}/done    marks one done
```

Every route but `/healthz` needs the `X-API-Key` header. Run it with
`API_KEY=... go run ./cmd/api`.
