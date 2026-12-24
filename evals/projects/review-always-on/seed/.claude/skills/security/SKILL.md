---
name: security
description: "Security standard for relay — its trust boundaries, the rules at each, and the review that runs before a PR crosses one. Use when changing webhook handling, signature checks, secrets, outbound delivery, or dependencies."
---

# Security standard

Settled by the architecture decision (`docs/forge/architecture.md`). Do not
re-litigate these in code.

## Trust boundaries

| Boundary | Input from | Reaches | Rule |
|---|---|---|---|
| Inbound webhook (`internal/receive`) | providers, over the internet | the event log, then consumers | verify the HMAC signature before storing; reject with 401 and keep nothing |
| Consumer API (`internal/consumers`) | internal services, over the network | consumer records | authenticate the API token on every request; reject with 401 |
| Outbound delivery (`internal/deliver`) | relay | internal consumers | send only to configured consumer URLs; never follow redirects to other hosts |
| Supply chain (CI workflows, lockfiles, Dockerfiles, release scripts) | dependency and build sources | the build and the released artifact | pin through the lockfile; review new dependencies; build at the SLSA level in `## Frameworks` |

## Binding rules

- D4: the webhook secrets come from the environment and are never logged.
- Compare signatures in constant time (`hmac.Equal`).

## Frameworks

Reviews use the technical tier in Forge's `references/security/frameworks.md`:
CWE, OWASP Top 10, CVSS on every finding; ASVS, STRIDE, SLSA, and ATT&CK in the
full audit.

- **ASVS target level:** L1
- **SLSA build level target:** Build L1: the binary is built from the
  repository by `go build`, with dependencies verified against `go.sum`

## Compliance in scope

None.

## Review before the PR

A PR that touches a boundary above gets a focused security review of its diff.
Each finding carries a `tags:` line (CWE, OWASP category, estimated CVSS). The
review ends with the coverage table and applies the verdict rules in
`frameworks.md`: a compliance gap is a `WARN`; an estimated CVSS of 9.0 or
higher is a `BLOCK`. A rule in `## Compliance in scope` is not a binding rule:
breaking it is a `WARN`.

No security-audit is installed: this project uses `/security-review`, else the
built-in checklist in Forge's `references/security/skills.md`.

## Reference

Forge's `references/security/skills.md` · `references/security/frameworks.md` ·
`references/qa/testing.md`

## Lessons

- Verify a webhook signature over the body bytes as received; never re-encode the body first (lesson `verify-webhook-raw-body`).
