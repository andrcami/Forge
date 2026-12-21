# Decisions

| Id | Decision | Source |
|---|---|---|
| D1 | One process: the receiver and the delivery workers share the SQLite file | architecture |
| D2 | All writes go through `internal/store`; no SQL outside it | architecture |
| D3 | Delivery retries with exponential backoff, capped at 10 attempts | architecture |
| D4 | Secrets come from the environment and are never logged | architecture |
