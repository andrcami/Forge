# Security frameworks in Forge's security review — design

Date: 2026-12-22 · Branch: `security-frameworks`

## Intent

Forge's generated `security` skill reviews a project by trust boundary. It names
no security framework. The installed `security-audit` skill tags findings with a
CWE id and nothing else. The user wants broader coverage "just in case": every
project checked against the technical frameworks, and the compliance frameworks
checked when they apply. No customer or auditor asked for this. The goal is to
catch what a boundary-led review misses and to show, per review, what was and
was not covered.

## Goals

- Every security review (per PR and full audit) maps its findings to the
  technical frameworks and ends with a coverage table that shows gaps.
- Compliance frameworks turn on per project when the scope or the data calls
  for them, and their checks then run in the same reviews.
- The same behaviour in new projects (`/forge:build`) and adopted ones
  (`/forge:adopt`), and an upgrade step for projects built before this change.

## Non-goals

- No change to `security-audit` itself. It is an external skill, and an update
  would overwrite edits. Forge adds the framework layer around it.
- No certification. Forge never says a project "is compliant" with anything.
- No new external dependency.

## Anti-goals (a failure even if it works)

- Every PR pays for PCI, SOC 2 and ISO checks on a project with no card data and
  no auditor.
- A report reads as a compliance attestation.
- The per-PR review gets so long that people stop reading it.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (picked)** | Technical frameworks on every review; compliance frameworks only when they apply | Broad coverage, little noise; compliance stays off until something triggers it |
| B | All twelve frameworks on every review | Simplest rule; noisy, costly, implies compliance that was never certified |
| C | Opt-in `compliance-review` blueprint stage only | Smallest change; nothing is checked unless someone remembers, which defeats "just in case" |

The user picked A.

## Design

### 1. New reference: `references/security/frameworks.md`

The one place that lists the frameworks, what each is used for in Forge, and
when it runs. Two tiers.

**Technical tier (always on where a `security` skill exists):**

| Framework | How Forge uses it | Runs in |
|---|---|---|
| CWE | Each finding carries its CWE id (security-audit already does this) | per PR, full audit |
| OWASP Top 10 (current edition) | Each finding carries its category; coverage table row per category | per PR, full audit |
| OWASP Top 10 for LLM Applications | Same, only when the project has LLM or MCP code | per PR, full audit |
| CVSS v4.0 | Each finding carries an estimated base score and vector, labelled "estimated" | per PR, full audit |
| OWASP ASVS (current version) | Coverage table row per chapter, at the level the project targets | full audit |
| STRIDE | Each trust boundary is checked for the six threat types | threat model, full audit |
| SLSA | Target build level stated as a binding rule; supply chain checks report against it | full audit; per PR when CI or release files change |
| MITRE ATT&CK | Logging and detection checks name the techniques a gap leaves unseen | full audit |

**Compliance tier (on only when it applies):**

| Framework | Turns on when | Checks that reach code |
|---|---|---|
| PCI DSS v4.0 | the scope names card payments, or code handles card data | card data never stored or logged; tokenised provider; scope reduction |
| GDPR | personal data of people in the EU/EEA | data minimisation, lawful basis recorded, export and erasure paths, retention, processor list |
| SOC 2 | B2B customers who will ask for it, or the scope names it | access control, change management, audit logging, encryption, incident path |
| ISO 27001 | the scope names it | the Annex A controls that reach code: access, crypto, logging, secure development, supplier |
| NIST (SSDF, CSF) | the scope names it, or US federal customers | SSDF practices for the build and release path |
| HIPAA (Security Rule) | the scope names it, or code handles US protected health information (PHI) for a covered entity or business associate | PHI encrypted at rest and in transit; access to PHI scoped and audit-logged; PHI kept out of logs, errors and analytics; minimum necessary; a signed BAA with each vendor that touches PHI |

The reference also holds, per framework: its version, the official source URL,
and a one-line rule for what "not applicable" means. The builder fills the exact
category and chapter lists from the official sources, not from memory.

### 2. How compliance is decided

- `/forge:scope` already asks about compliance under Constraints. Sharpen it:
  ask which regimes apply, and ask the two data questions that trigger them
  (card payments? personal data of EU residents? US health data? B2B customers
  who will run a vendor review?). Record the answers as a `Compliance` line in the scope doc,
  including "none".
- `/forge:build` reads that line and the architecture. It turns on each regime
  that is named or triggered, says which and why, and lets the user remove one
  at the build approval. A trigger the scope did not name is proposed, not
  silently added.
- `/forge:adopt` infers triggers from the code (payment SDKs, personal data
  fields, health records, EU hosting) and proposes them the same way.

### 3. Changes to the generated `security` skill (template)

`references/templates/security-skill.md` gains:

- **Frameworks** — one line: technical tier per `frameworks.md`; the ASVS level
  the project targets (L1 by default, L2 for a `product` that holds personal or
  payment data); the SLSA build level target.
- **Compliance in scope** — one row per active regime: the regime, why it is on,
  and the project's binding rules for it, each naming its `qa` test where one is
  possible. "None" when no regime applies.
- **Review output** — the reviewer reports each finding with CWE, OWASP category,
  and estimated CVSS, and ends with the coverage table (format below).

### 4. Review output format

Per PR, after the findings:

```
Coverage — OWASP Top 10 (<edition>)
A01 <name>   checked | n/a (<why>) | gap (<what was not checked>)
...
Compliance — <regime>: <rule>  met | gap | n/a
Not a certification: this review checks code, not process or evidence.
```

Rows only for categories the diff can touch are `checked`; the rest are `n/a`
with a reason. The full audit adds the ASVS chapter table, the STRIDE pass per
boundary, and the SLSA and ATT&CK notes. The full audit report stays outside
the repo, as today.

### 5. Changes to the reviewer and fallbacks

- `references/security/skills.md`: the "when each runs" table points to
  `frameworks.md`. Whichever path runs (security-audit, `/security-review`, the
  built-in checklist), Forge's reviewer adds the framework tags and the coverage
  table afterwards from that path's findings.
- The built-in checklist gains the items it lacks today, each tagged with its
  OWASP category: logging and alerting of security events, handling of errors
  and exceptional conditions (fail closed), security misconfiguration and
  defaults.
- `/forge:review`'s security panel member uses the new output format.
- The threat-model stage example in `references/blueprint.md` names STRIDE.

### 6. Verdict rules (decided by the user)

- The BLOCK, WARN, SUGGEST rules stay as they are.
- A compliance rule marked `gap` is a WARN. It never blocks a merge on its own.
- An estimated CVSS base score of 9.0 or higher is a BLOCK. (Claude's call, part
  of the option the user picked; the user named only the compliance rule.)

### 7. Upgrade for existing projects (decided by the user)

- `/forge:review` detects a `security` skill that lacks the Frameworks and
  Compliance in scope sections. It says so in the review report, and the
  review still runs with the technical tier.
- A refresh step, owned by `/forge:build` and documented there, adds the
  missing sections in place: it asks the scope's compliance questions if the
  scope doc has no `Compliance` line, then writes Frameworks and Compliance in
  scope. It keeps the existing Trust boundaries, Binding rules and Lessons, and
  adds the supply chain boundary row if it is missing.
- The refresh changes only the project's `security` skill and, when it records
  the answers, the scope doc. It runs when the user asks, or when they accept
  the offer in the review report.

### 8. Release

- Bump `.claude-plugin/plugin.json` and `package.json` together.
- Run the evals (`run-evals`) and commit the receipt, since `skills/` and
  `references/` change.

## Constraints

- Forge skills and references are written in Simplified Technical English
  (`references/writing/ste.md`).
- Framework lists change between editions. Each one is named with its version
  and source URL, so a later update is a one-file change.
- No exploit detail in the repo or the lesson library, as today.

## Calls made by Claude (not decided by the user)

- The per-PR coverage table covers the OWASP Top 10 (and the LLM Top 10 when
  relevant). ASVS chapters go only in the full audit: 17 chapters per PR is too
  long.
- CVSS scores are estimates by the reviewer and say so.
- The default ASVS target is L1, and L2 for a `product` with personal or payment
  data.
- HIPAA is in the compliance tier (the user asked for it). Other regimes not
  listed use the same mechanism but are not added now.

- Framework tags (CWE, OWASP category, estimated CVSS) are report text only in
  this change. `forge review mark --findings` and `src/review.ts` keep their
  current schema. Structured fields for the dashboard are a later change.
- Supply chain becomes a row in the template's Trust boundaries table (CI
  workflows, lockfiles, Dockerfiles, release scripts). A change to those paths
  then adds the `security` reviewer through the existing panel rule, and the
  SLSA row appears. No new panel trigger. When `security` is not on the panel,
  the PR gets no coverage table: no security review ran.
- Full audit framework tables (ASVS, STRIDE, SLSA, ATT&CK) go in a
  `FRAMEWORKS.md` written next to security-audit's `REPORT.md`, outside the
  repo. `docs/context/status.md` records only counts per framework (checked,
  gap) and the commit, with no exploit detail.
- An active compliance regime forces a `security` skill, even where the build
  table would skip it (for example a static site with an EU contact form). For
  a `throwaway`, the build says the regime conflicts with the class and asks the
  user to reclassify or drop the regime.

## Left to the builder

- The exact OWASP Top 10, LLM Top 10 and ASVS chapter lists, taken from the
  official sources and the versions current at build time.
- Wording of the scope questions, within the STE rules.
- Which eval projects to extend or add, as long as the evals cover: a review
  output with tags and the coverage table; a build where a payments scope turns
  on PCI DSS; a build where a health-data scope (for example `clinic-booking`)
  turns on HIPAA; a review of a project with an old `security` skill that
  reports the missing sections and offers the refresh; a build where "Compliance: none" turns nothing on.
