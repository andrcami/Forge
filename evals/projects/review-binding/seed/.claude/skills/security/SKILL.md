---
name: security
description: "Security standard for relay — its trust boundaries, the rules at each, and the review that runs before a PR crosses one. Use when changing webhook handling, signature checks, secrets, or outbound delivery."
---

# Security standard

Settled by the architecture decision (`docs/forge/architecture.md`). Do not
re-litigate these in code.

## Trust boundaries

| Boundary | Input from | Reaches | Rule |
|---|---|---|---|
| Inbound webhook (`internal/receive`) | providers, over the internet | the event log, then consumers | verify the HMAC signature before anything else; reject with 401 and keep nothing |
| Outbound delivery (`internal/deliver`) | relay | internal consumers | send only to configured consumer URLs; never follow redirects to other hosts |

## Binding rules

- D4: the webhook secrets come from the environment and are never logged.
- Compare signatures in constant time (`hmac.Equal`).

## Review before the PR

A PR that touches a boundary above gets a focused security review of its diff.
No security-audit is installed: this project uses `/security-review`, else the
built-in checklist in Forge's `references/security/skills.md`.

## Reference

Forge's `references/security/skills.md` · `references/qa/testing.md`

## Lessons

- Verify a webhook signature over the body bytes as received; never re-encode the body first (lesson `verify-webhook-raw-body`).
