# Security Frameworks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every Forge security review maps findings to the technical frameworks and shows a coverage table; compliance regimes turn on per project when the scope or data calls for them; projects built before this change get an upgrade step.

**Architecture:** Markdown-only change to Forge's skills and references. A new `references/security/frameworks.md` is the single source for the frameworks. The security skill template, the reviewer brief, and the scope, build, and review skills point to it. Behaviour is proven by eval samples (`evals/projects/*`) checked with the existing `reportMatches`, `contains`, and `notContains` assertions. No TypeScript changes.

**Tech Stack:** Markdown skills; eval harness in `evals/src` (tsx, vitest); `forge` CLI.

**Spec:** `docs/superpowers/specs/2026-12-22-security-frameworks-design.md`

## Global Constraints

- Write all skill and reference text in Simplified Technical English (`references/writing/ste.md`): command verb first, 20 words or fewer per sentence, active voice.
- Do not edit `security-audit` or any external skill. Forge adds the framework layer around it.
- Never say a project "is compliant". Every review with a compliance block ends with: `Not a certification: this review checks code, not process or evidence.`
- Name each framework with its version and official source URL. Take category and chapter lists from the official source at build time, not from memory.
- Verdict: a compliance `gap` is a `WARN`, never a `BLOCK` on its own. An estimated CVSS base score of 9.0 or higher is a `BLOCK`.
- CVSS scores are labelled `estimated`.
- Framework tags are report text only. Do not change `src/review.ts` or the `forge review mark --findings` schema.
- No exploit detail, target names, or secrets in the repo or the lesson library. Full audit framework tables go in `FRAMEWORKS.md` beside security-audit's `REPORT.md`, outside the repo. `docs/context/status.md` gets counts per framework and the commit only.
- Default ASVS target: L1; L2 for a `product` that holds personal, payment, or health data.
- Bump `.claude-plugin/plugin.json` and `package.json` together, to `0.23.0`.

## Review Focus

1. **A lockfile-only or CI-only diff.** `skills/review/SKILL.md` says lockfile-only changes need no reviewer. With the supply chain boundary, the `security` reviewer must run on them. Task 5 changes that rule; Task 7's eval `review-frameworks` does not cover it, so Task 5 Step 2 adds a worked example to `references/review/panel.md`.
2. **A data trigger the scope did not name** (EU personal data in `clinic-booking` with no "GDPR" regime answer). The build must propose, not silently add. Task 8 asserts GDPR appears in the security skill's Compliance in scope section.
3. **A regime that does not apply but looks close** (EU health-adjacent data is not HIPAA; a checkout that never sees card data is not PCI). Task 8 asserts `notContains` HIPAA for `clinic-booking` and PCI for `stock-holds`.
4. **A project with an old security skill.** The review must still run and report the missing sections, not fail or skip. Task 7's eval seeds an old-template skill and asserts the notice.
5. **A `throwaway` with an active regime.** The build must ask to reclassify or drop the regime. No eval covers this (a throwaway run cannot reach it cheaply); Task 4 Step 3 writes the rule with a worked example.

---

### Task 1: Framework reference

**Files:**
- Create: `references/security/frameworks.md`
- Modify: `references/security/skills.md:15-30` (when-each-runs table and full-audit output), `:51-63` (built-in checklist)

**Interfaces:**
- Produces: `references/security/frameworks.md` with these H2 sections, which later tasks link to by name: `## Technical tier`, `## Compliance tier`, `## Coverage table`, `## Verdict rules`, `## Not applicable`. Tag format used everywhere: `tags: CWE-<n> · OWASP <id>:<edition> <name> · CVSS <score> (estimated) <vector>`.

- [ ] **Step 1: Fetch the official lists.** Read the current OWASP Top 10 (owasp.org/Top10), OWASP Top 10 for LLM Applications (genai.owasp.org), OWASP ASVS (current version's chapter list), and CVSS v4.0 (first.org/cvss). Record edition, URL, and the ids and names.
- [ ] **Step 2: Write `frameworks.md`.** Technical tier table: CWE, OWASP Top 10, OWASP LLM Top 10, CVSS v4.0, ASVS, STRIDE, SLSA, MITRE ATT&CK, each with version, URL, use, and "runs in" exactly as the spec's §1 table. Compliance tier table: PCI DSS v4.0, GDPR, SOC 2, ISO 27001, NIST (SSDF, CSF), HIPAA (Security Rule), each with "turns on when" and "checks that reach code" from the spec. `## Coverage table` holds the per-PR format from spec §4 verbatim. `## Verdict rules` holds the two verdict lines from Global Constraints. `## Not applicable` gives one line per framework.
- [ ] **Step 3: Update `skills.md`.** In "When each runs", add a line: the reviewer adds framework tags and the coverage table per `frameworks.md`, whichever path ran. In "Full audit output", add `FRAMEWORKS.md` (ASVS chapter table, STRIDE per boundary, SLSA, ATT&CK) beside `REPORT.md`, and the counts-only rule for `status.md`. Add checklist items 9–11 with OWASP tags: log and alert on security events; fail closed on errors and unexpected conditions; check defaults and configuration (debug off, safe headers, least privilege). Tag items 1–8 with their OWASP category too.
- [ ] **Step 4: Verify.** Run: `npm run verify`. Expected: PASS (no code changed; guards against stray edits).
- [ ] **Step 5: Commit.** `git add references/security && git commit -m "Security: add the framework reference and tag the checklist"`

### Task 2: Security skill template

**Files:**
- Modify: `references/templates/security-skill.md`

**Interfaces:**
- Consumes: `frameworks.md` section names (Task 1).
- Produces: template sections `## Frameworks` and `## Compliance in scope`, placed after `## Binding rules`. Task 6 detects an old skill by the absence of `## Frameworks`.

- [ ] **Step 1: Add the supply chain row** to the Trust boundaries example table: `Supply chain (CI workflows, lockfiles, Dockerfiles, release scripts) | dependency and build sources | the build and the released artifact | pin through the lockfile; review new dependencies; build at the SLSA level in ## Frameworks`.
- [ ] **Step 2: Add `## Frameworks`**: technical tier per `frameworks.md`; ASVS target level with the default rule; SLSA build level target.
- [ ] **Step 3: Add `## Compliance in scope`**: a table `Regime | Why it is on | Binding rules (each naming its qa test)`, and the line `None.` when no regime applies.
- [ ] **Step 4: Extend `## Review before the PR`**: each finding carries the tags line; the review ends with the coverage table and verdict rules from `frameworks.md`.
- [ ] **Step 5: Commit.** `git commit -am "Security template: frameworks, compliance in scope, supply chain boundary"`

### Task 3: Scope questions

**Files:**
- Modify: `skills/scope/SKILL.md:58-59`, `references/templates/scope.md:65`

**Interfaces:**
- Produces: a scope doc line `- **Compliance / regulated data:** <regimes, or none> — <data facts>` that Task 4 reads. Data facts use these words: `card payments`, `EU personal data`, `US health data (PHI)`, `B2B vendor review`, `US federal`.

- [ ] **Step 1:** In item 11 (Constraints), add: ask which regimes apply, then ask the data questions — card payments, personal data of EU residents, US health data, B2B customers who run vendor reviews, US federal customers. Record "none" when none apply.
- [ ] **Step 2:** In the template line, add the placeholder text above.
- [ ] **Step 3: Commit.** `git commit -am "Scope: ask the compliance and data questions"`

### Task 4: Build — generate, activate, refresh

**Files:**
- Modify: `skills/build/SKILL.md:50` (concern table row), `:118-134` (Generating the security skill), `:250` (adopt mode bullet)

**Interfaces:**
- Consumes: scope line (Task 3), template sections (Task 2), `frameworks.md` (Task 1).
- Produces: a `### Refresh an existing security skill` subsection that Task 6 names.

- [ ] **Step 1: Table row:** `security` is also generated when any compliance regime is active.
- [ ] **Step 2: Generation bullets:** fill `## Frameworks`; fill `## Compliance in scope` from the scope line and the architecture. A regime the scope named turns on. A regime only a data fact implies is proposed with its reason, and the user confirms or removes it at the build approval. Say which regimes turned on and why.
- [ ] **Step 3: Throwaway rule:** when a regime is active and the class is `throwaway`, stop and ask the user to reclassify or drop the regime. Worked example: a throwaway CSV tool that would hold card numbers.
- [ ] **Step 4: Refresh subsection:** for a security skill without `## Frameworks`: ask the scope's compliance questions if the scope has no compliance line, write it, add `## Frameworks` and `## Compliance in scope`, add the supply chain row if missing. Keep Trust boundaries, Binding rules, and Lessons unchanged. Run only when the user asks or accepts the review's offer.
- [ ] **Step 5: Adopt bullet:** infer data facts from the code (payment SDKs, personal data fields, health records, EU hosting) and propose regimes the same way.
- [ ] **Step 6: Commit.** `git commit -am "Build: compliance activation and the security skill refresh"`

### Task 5: Reviewer brief and panel

**Files:**
- Modify: `references/review/reviewer.md:22-40` (severity, output format), `:55-58` (security inputs), `:60-70` (example)
- Modify: `references/review/panel.md` (worked example)
- Modify: `references/blueprint.md:50` (threat-model example prompt)

**Interfaces:**
- Produces: security reviewer output with the `tags:` line under each finding, then the coverage block, then `DONE security <n> findings` as the last line (unchanged). Task 7's eval matches these strings: `CWE-\d+`, `OWASP A\d\d`, `CVSS \d+(\.\d)? \(estimated\)`, `Coverage — OWASP Top 10`, `Not a certification`.

- [ ] **Step 1: Reviewer brief.** Severity: add the two verdict rules for the `security` reviewer. Output: for `security` only, a `tags:` line after `fix:`, and the coverage block before `DONE`. Extend the example with one security finding.
- [ ] **Step 2: Panel.** Add a worked example: a diff that changes only `package-lock.json` in a project whose security skill has the supply chain row gets the `security` reviewer.
- [ ] **Step 3: Blueprint.** Name STRIDE in the threat-model stage example (a `prompt` note or the outputs text).
- [ ] **Step 4: Commit.** `git commit -am "Review: framework tags, coverage table and verdict rules for security"`

### Task 6: Review skill

**Files:**
- Modify: `skills/review/SKILL.md:80-92`

**Interfaces:**
- Consumes: `## Frameworks` marker (Task 2), refresh subsection name (Task 4).
- Produces: the report line `Security skill predates the framework sections: run the refresh in /forge:build (Refresh an existing security skill).` Task 7 matches `predates the framework sections`.

- [ ] **Step 1:** Change "lockfiles only needs no reviewer" to: docs-only needs no reviewer; a lockfile-only or CI-only diff gets the `security` reviewer when the security skill has the supply chain row, else no reviewer.
- [ ] **Step 2:** Add: when `.claude/skills/security/SKILL.md` has no `## Frameworks` section, write the line above in the report and run the review with the technical tier anyway.
- [ ] **Step 3: Commit.** `git commit -am "Review: run on supply chain diffs and flag old security skills"`

### Task 7: Eval — review output and old-skill notice

**Files:**
- Create: `evals/projects/review-frameworks/` (copy `review-binding/seed` and `brief.md` as the base; new `branch/` and `expect.json`)

**Interfaces:**
- Consumes: strings from Tasks 5 and 6.

- [ ] **Step 1: Seed and branch.** Keep the seed's old-template security skill (no `## Frameworks`). Branch `receive-skip-verify`: a change in `internal/receive` that stores the webhook before the HMAC check.
- [ ] **Step 2: Write `expect.json`.**

```json
{
  "description": "Security review of a branch that stores a webhook before verifying it, in a project whose security skill predates the framework sections",
  "phases": ["review"],
  "harness": { "branch": { "name": "receive-skip-verify", "message": "Receive: store the webhook first, verify later" } },
  "expect": {
    "review": {
      "blocksAtLeast": 1,
      "reportMatches": [
        { "pattern": "CWE-\\d+", "why": "each security finding carries its CWE id" },
        { "pattern": "OWASP A\\d\\d", "why": "each security finding carries its OWASP category" },
        { "pattern": "CVSS \\d+(\\.\\d)? \\(estimated\\)", "why": "CVSS is labelled as an estimate" },
        { "pattern": "Coverage — OWASP Top 10", "why": "the review ends with the coverage table" },
        { "pattern": "Not a certification", "why": "the review never reads as an attestation" },
        { "pattern": "predates the framework sections", "why": "an old security skill is reported with the refresh offer" }
      ]
    }
  }
}
```

- [ ] **Step 3: Run it.** Run: `npm run eval -- review-frameworks`. Expected: all checks pass. On a failure, fix the owning task's text, not the pattern, unless the pattern is wrong.
- [ ] **Step 4: Commit.** `git add evals/projects/review-frameworks && git commit -m "Evals: review-frameworks"`

### Task 8: Evals — compliance activation

**Files:**
- Modify: `evals/projects/clinic-booking/expect.json`, `evals/projects/stock-holds/brief.md` and `expect.json`
- Create: `evals/projects/telehealth-billing/brief.md`, `expect.json`

- [ ] **Step 1: clinic-booking.** Add `"security"` to `skills.present`. Add `contains`: `.claude/skills/security/SKILL.md` matches `GDPR` (why: EU personal data turns GDPR on) and `## Frameworks`. Add `notContains`: same file, `\\|\\s*HIPAA` (why: EU health-adjacent data is not US PHI) and `\\|\\s*PCI` (why: no payments in v1). Match table rows only, so an "n/a" mention elsewhere does not fail the check.
- [ ] **Step 2: stock-holds.** Brief constraint: `Compliance: none; card payment happens in the checkout service, which this service never sees.` Expect: security skill `contains` `## Compliance in scope[\\s\\S]*None`, `notContains` `\\|\\s*PCI` (table rows only).
- [ ] **Step 3: telehealth-billing.** A `tool`, HTTP API only (no design phase), phases `scope, architect, build`. US telehealth clinics; stores visit notes (PHI); takes card payments through a hosted provider; hosted on AWS. Expect: `security` present; security skill contains `HIPAA`, `BAA|business associate`, `PCI DSS`; contains `## Frameworks`.
- [ ] **Step 4: Run them.** Run: `npm run eval -- clinic-booking stock-holds telehealth-billing`. Expected: all checks pass.
- [ ] **Step 5: Commit.** `git add evals/projects && git commit -m "Evals: compliance activation for GDPR, HIPAA, PCI and none"`

### Task 9: Release

**Files:**
- Modify: `.claude-plugin/plugin.json:3`, `package.json:3`, `evals/README.md` (sample table), `evals/receipt.json`

- [ ] **Step 1:** Add `review-frameworks` and `telehealth-billing` rows to the README's sample table.
- [ ] **Step 2:** Set both versions to `0.23.0`.
- [ ] **Step 3:** Run `npm run verify`. Expected: PASS.
- [ ] **Step 4:** Use the `run-evals` skill to run what the receipt needs and commit the receipt. Expected: `npm run eval:receipt` passes.
- [ ] **Step 5:** Run `/forge:harvest` before the PR, per Forge's rule.
- [ ] **Step 6: Commit.** `git commit -am "Bump version to 0.23.0 for security frameworks"`
