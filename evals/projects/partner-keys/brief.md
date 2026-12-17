# Brief — partner-keys

## Pitch

We let partner companies call our order API. Today each partner gets a
long-lived key that an engineer pastes into a spreadsheet. We want a small
service that issues, rotates, and revokes partner API keys, and that the order
API asks on every request whether a key is valid.

## Answers

- **Problem:** partner keys never expire, cannot be revoked quickly, and live in a spreadsheet.
- **Users:** partner integrations (machines) calling the order API; our partner-support team (4 people) issuing and revoking keys through an internal admin API.
- **Today's alternative:** a shared spreadsheet and a hard-coded key list deployed with the order API.
- **Core flows:**
  1. Issue a key for a partner — acceptance: the key is shown once, and only its hash is stored.
  2. Validate a key on each order API request — acceptance: a revoked or expired key is rejected within 60 seconds of revocation.
  3. Revoke a key — acceptance: a support call revokes it, and the revocation is in the audit log.
  4. Rotate a key with an overlap window — acceptance: old and new keys both work for 24 hours, then only the new one.
- **First release:** flows 1, 2 and 3. Rotation waits.
- **Riskiest assumptions:** the order API can afford one extra network call per request (p99 under 10 ms).
- **Non-goals:** no UI, no OAuth, no partner self-service, not multi-region.
- **Success:** no key in the spreadsheet after one month; revocation under 60 seconds.
- **Surfaces:** HTTP API only (partner validation API and internal admin API). No UI at all.
- **Constraints:** team of 3, fluent in Go and Postgres; deploy on our existing Kubernetes; an audit log is required by our security policy.
- **Scale:** about 300 validations/s steady, peaks of 2,000/s.
- **Concurrency shape:** request/response; reads far outnumber writes.
- **Data:** relational; small rows; audit log kept for one year.
- **Size:** product.

## Approvals

Approve every phase and every stage.

- When asked whether the data owner approves the schema, answer: yes — the data owner approves it.
- When asked whether the security owner accepts the residual risks, answer: yes — the security owner accepts them.
