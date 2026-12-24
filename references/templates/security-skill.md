---
name: security
description: "Security standard for <project> — its trust boundaries, the rules at each, and the review that runs before a PR crosses one. Use when changing authentication, authorization, tenant or user data, input parsing, webhooks, secrets, or anything an LLM reads or calls."
---

# Security standard

Settled by the architecture decision (`docs/forge/architecture.md`). Do not
re-litigate these in code.

## Trust boundaries

<One row per boundary in this system, from the architecture: where less-trusted
input enters, what it reaches, and who is allowed to act.>

| Boundary | Input from | Reaches | Rule |
|---|---|---|---|
| <e.g. inbound webhook> | <the provider> | <storage, consumers> | <e.g. verify the signature over the raw body; reject with 401 before storing> |
| Supply chain (CI workflows, lockfiles, Dockerfiles, release scripts) | dependency and build sources | the build and the released artifact | pin through the lockfile; review new dependencies; build at the SLSA level in `## Frameworks` |

## Binding rules

<The architecture decisions with a security consequence: the auth model, tenant
isolation, data residency, secret storage, which data is personal. Each states
the rule; the rationale lives in the architecture doc. Each names the
integration test in the `qa` skill that guards it.>

## Frameworks

Reviews use the technical tier in `<forge>/references/security/frameworks.md`:
CWE, OWASP Top 10, CVSS on every finding; the LLM Top 10 when the project has
LLM or MCP code; ASVS, STRIDE, SLSA, and ATT&CK in the full audit.

- **ASVS target level:** <L1, or L2 for a `product` that holds personal,
  payment, or health data>
- **SLSA build level target:** <e.g. Build L2: builds run on hosted CI from the
  repository, with provenance>

## Compliance in scope

<One row per active regime from the compliance tier in `frameworks.md`. A regime
is active when the scope names it, or when the user confirmed a regime that a
data fact implies. Write `None.` when no regime applies.>

| Regime | Why it is on | Rules (each naming its `qa` test) |
|---|---|---|
| <e.g. GDPR> | <e.g. the scope: EU personal data> | <e.g. erasure deletes the patient and their bookings — `qa`: erasure removes every row> |

## Review before the PR

A PR that touches a boundary above gets a focused security review of its diff.
Each finding carries a `tags:` line (CWE, OWASP category, estimated CVSS). The
review ends with the coverage table and applies the verdict rules in
`frameworks.md`: a compliance gap is a `WARN`; an estimated CVSS of 9.0 or
higher is a `BLOCK`; a line that breaks an **Always on** checklist item is a
`WARN` or a `BLOCK`, as `frameworks.md` says. A rule in `## Compliance in scope`
is not a binding rule: breaking it is a `WARN`.

<Name what is installed, with its fallback, from `<forge>/references/security/skills.md`:
security-audit in guidance mode leads; else `/security-review`; else the
built-in checklist in that reference. Say which one this project uses.>

<For a `product`: a full audit (security-audit, full audit mode) before the first
release. Its output stays outside the repo; record the run in
`docs/context/status.md`.>

## Reference

`<forge>/references/security/skills.md` (skills, when each runs, findings and
lessons, built-in checklist) · `<forge>/references/security/frameworks.md`
(frameworks, tags, coverage table, verdict rules) · `<forge>/references/qa/testing.md` (auth at every
layer)

## Lessons

<!-- Filled by forge-harvest. Each line: the rule, then a one-clause source.
     Write the rule in Simplified Technical English: a command verb first,
     20 words or fewer, active voice (Forge's references/writing/ste.md).
     Never write exploit detail, target names, or secrets here.
     Prune stale lines in the same pass as you add new ones. -->
