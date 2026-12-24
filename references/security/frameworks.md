# Security frameworks — what Forge checks against, and when

The generated `security` skill and the `security` reviewer use this file. It
has two tiers. The technical tier runs wherever a `security` skill exists. The
compliance tier runs only for the regimes a project turns on.

Framework lists change between editions. Update this file when an edition
changes; every other file links here.

Never say that a project "is compliant" with a framework. A review checks code.
It does not check process, contracts, or evidence, and it certifies nothing.

## Technical tier

| Framework | Version and source | How Forge uses it | Runs in |
|---|---|---|---|
| CWE | MITRE CWE, cwe.mitre.org | Each finding carries its CWE id. security-audit already writes it | per PR, full audit |
| OWASP Top 10 | 2025, top10.owasp.org/2025 | Each finding carries its category. The coverage table has one row per category | per PR, full audit |
| OWASP Top 10 for LLM Applications | 2026, genai.owasp.org/top-10-for-llm-applications-2026 | Same as the OWASP Top 10. Use it only when the project has LLM or MCP code | per PR, full audit |
| CVSS | v4.0, first.org/cvss/v4-0 | Each finding carries an estimated base score and vector, labelled `estimated` | per PR, full audit |
| OWASP ASVS | 5.0.0, asvs.owasp.org | The coverage table has one row per chapter, at the project's target level | full audit |
| STRIDE | Microsoft threat model categories | Check each trust boundary for the six threat types | threat model, full audit |
| SLSA | v1.1, slsa.dev | The security skill states the target build level as a binding rule. Supply chain checks report against it | full audit; per PR when the supply chain boundary changes |
| MITRE ATT&CK | Enterprise matrix, attack.mitre.org | Logging and detection checks name the techniques that a gap leaves unseen | full audit |

### OWASP Top 10:2025

A01 Broken Access Control · A02 Security Misconfiguration · A03 Software Supply
Chain Failures · A04 Cryptographic Failures · A05 Injection · A06 Insecure
Design · A07 Authentication Failures · A08 Software or Data Integrity Failures ·
A09 Security Logging and Alerting Failures · A10 Mishandling of Exceptional
Conditions

### OWASP Top 10 for LLM Applications:2026

LLM01 Prompt Injection · LLM02 Sensitive Information Disclosure · LLM03
Excessive Agency · LLM04 Supply Chain · LLM05 Data and Model Poisoning · LLM06
Unbounded Consumption · LLM07 Misinformation · LLM08 Hidden Context Exposure ·
LLM09 Vector and Embedding Weaknesses · LLM10 Improper Output Handling

### OWASP ASVS 5.0.0 chapters

V1 Encoding and Sanitization · V2 Validation and Business Logic · V3 Web
Frontend Security · V4 API and Web Service · V5 File Handling · V6
Authentication · V7 Session Management · V8 Authorization · V9 Self-contained
Tokens · V10 OAuth and OIDC · V11 Cryptography · V12 Secure Communication · V13
Configuration · V14 Data Protection · V15 Secure Coding and Architecture · V16
Security Logging and Error Handling · V17 WebRTC

ASVS target level: L1 by default. Use L2 for a `product` that holds personal,
payment, or health data.

### CVSS v4.0 bands

None 0.0 · Low 0.1–3.9 · Medium 4.0–6.9 · High 7.0–8.9 · Critical 9.0–10.0

## Compliance tier

A regime is active when the scope names it, or when a data fact implies it and
the user keeps it. `/forge:build` proposes each implied regime with its reason,
and the user keeps or removes it. A regime the user removed is not active. The
project's `## Compliance in scope` section lists the active regimes.

| Regime | Version and source | Turns on when | Checks that reach code |
|---|---|---|---|
| PCI DSS | v4.0.1, pcisecuritystandards.org | this system takes card payments (a hosted payment page included) or handles card data. Payment in another system that this one never sees does not turn it on | never store or log card data; use a tokenised payment provider; keep card data out of this system's scope |
| GDPR | Regulation (EU) 2016/679, eur-lex.europa.eu | the system holds personal data of people in the EU or EEA | collect only the data a flow needs; record the lawful basis; give export and erasure paths; set retention; list the processors |
| SOC 2 | AICPA Trust Services Criteria, aicpa-cima.com | B2B customers will run a vendor review, or the scope names it | control access; record changes; keep audit logs; encrypt data; keep an incident path |
| ISO 27001 | ISO/IEC 27001:2022, iso.org | the scope names it | the Annex A controls that reach code: access, cryptography, logging, secure development, suppliers |
| NIST | SSDF SP 800-218 and CSF 2.0, nist.gov | the scope names it, or the customers are US federal | the SSDF practices for the build and release path |
| HIPAA | Security Rule, 45 CFR Part 164 Subpart C, hhs.gov | the scope names it, or code handles US protected health information (PHI) for a covered entity or a business associate | encrypt PHI at rest and in transit; scope and audit-log each access to PHI; keep PHI out of logs, errors, and analytics; use the minimum necessary PHI; have a signed BAA with each vendor that touches PHI |

## Tags on each finding

The `security` reviewer adds one `tags:` line to each finding:

```
tags: CWE-<n> · OWASP <id>:<edition> <name> · CVSS <score> (estimated) <vector>
```

For LLM or MCP code, add the LLM category after the OWASP category. When a
category does not fit, write `OWASP none`.

## Coverage table

The `security` reviewer writes this block after the findings and before the
`DONE` line:

```
Coverage — OWASP Top 10 (2025)
A01 Broken Access Control   checked | n/a (<why>) | gap (<what was not checked>)
...
A10 Mishandling of Exceptional Conditions   checked | n/a (<why>) | gap (<what>)
Compliance — <regime>: <rule>  met | gap | n/a
Not a certification: this review checks code, not process or evidence.
```

- Write all ten rows. Mark a row `checked` only when the diff can touch that
  category and you checked it. Mark it `gap` when the diff can touch it but you
  did not check it, and say what was not checked. Mark the other rows `n/a` with
  a reason. A `gap` in an OWASP row is not a finding.
- In a `Compliance` line, `gap` means the diff breaks the rule. It always has a
  `WARN` finding.
- Add the LLM Top 10 rows when the project has LLM or MCP code.
- Write one `Compliance` line per binding rule of each active regime that the
  diff can touch. Omit the compliance lines when no regime is active.
- Always write the last line.

The full audit adds the ASVS chapter table, the STRIDE pass per boundary, the
SLSA level check, and the ATT&CK notes. Write them to `FRAMEWORKS.md` beside
security-audit's `REPORT.md`, outside the repository.

## Verdict rules

These add to the BLOCK, WARN, and SUGGEST rules in
`references/review/reviewer.md`:

- A compliance rule that the diff breaks is a `WARN` finding at the diff line
  that breaks it, and it counts in the `DONE` line. This overrides the reviewer
  rule that a broken binding rule is a `BLOCK`. Mark that rule `gap` in its
  `Compliance` line. A compliance `gap` never blocks a merge alone.
- A compliance rule that the diff does not touch gets no finding.
- A finding with an estimated CVSS base score of 9.0 or higher is a `BLOCK`.
- An **Always on** item of the built-in checklist in
  `references/security/skills.md` is a named rule. A diff line that breaks it is
  a `WARN`. It is a `BLOCK` when its estimated CVSS base score is 9.0 or higher,
  or when it also breaks a binding rule of the project. Write the rule as
  `security checklist <n>`. When it also breaks a binding rule, name both.

## Not applicable

- **CWE, CVSS:** always applicable to a finding.
- **OWASP Top 10:** a category is `n/a` when the diff has no code of that kind,
  for example no query building for A05.
- **LLM Top 10:** `n/a` when the project has no LLM or MCP code.
- **ASVS:** a chapter is `n/a` when the project has none of its surface, for
  example V17 without WebRTC.
- **STRIDE, SLSA, ATT&CK:** `n/a` only for a `throwaway`.
- **Compliance regimes:** `n/a` when the regime is not active for the project.
