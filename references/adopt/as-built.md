# As-built documents

Adopt records what was built. It does not compare stacks, and it does not
guess what was meant. The documents use Forge's templates
(`references/templates/scope.md`, `architecture.md`, `design.md`), so the
later phases and review read them as usual.

## The tag rule

Tag every claim. A claim without a tag is not finished.

- **`[repo]`**: read from the code. Put the path that shows it after the tag.
  When no path shows it, it is not `[repo]`.
- **`[you]`**: only the user knows it. Ask for it, and write what the user
  said. Never fill it yourself, and never infer it from the code.

Examples:

```markdown
- Payments go through Stripe Checkout. [repo] `src/billing/checkout.ts`
- Clinic managers are the first users; patients come later. [you]
```

When the user corrects a `[repo]` claim, keep the correction and tag it
`[you]`. When the code and the user disagree, record both, and add the
mismatch to the follow-ups.

## The `origin: adopted` header

`scope.md` and `architecture.md` start with this front matter, before the
title:

```markdown
---
origin: adopted
---

# Scope — <project name>
```

`DESIGN.md` has the same front matter when adopt writes it.

## scope.md

| Section | Tag | How |
|---|---|---|
| Problem | `[you]` | Ask. The code shows what was built, not why |
| Users | `[you]` | Ask who uses it and which user comes first |
| Today's alternative | `[you]` | Ask what users did before. `none recorded` is a valid answer |
| Core flows | `[repo]`, then `[you]` | Propose each flow from the routes, commands, and e2e specs, with its path. The user confirms each flow and names the check a person would do to say it works |
| First release | `[repo]` | The flows that ship today. A flow that is behind a flag or unfinished is marked so, with its path |
| Riskiest assumptions | `[you]` | Ask. Never propose one |
| Non-goals | `[you]` | Ask. Never propose one |
| Success criteria | `[you]` | Ask |
| Surfaces | `[repo]` | From the entry points and the UI folders |
| Brand and feel | `[you]` | Only when a surface has UI |
| Constraints | `[repo]` and `[you]` | `[repo]` for what the code shows (runtimes, CI, integrations); `[you]` for budget, team, deadline, compliance |
| Size class | `[repo]`, then `[you]` | Propose `throwaway`, `tool`, or `product` from the code. The user confirms it |

## architecture.md

| Section | Tag | How |
|---|---|---|
| Discriminating answers | none | Write `As built: no candidate comparison.` |
| Chosen stack | `[repo]` | The stack as chosen, each part with its manifest path. No rationale that the code does not show |
| Rejected candidates | none | Write `None: this is an as-built record.` |
| Module boundaries | `[repo]` | The bounded contexts from the folder layout, each with its path and what it owns |
| Diagram | `[repo]` | A Mermaid `flowchart`, one node per module above |
| Data model sketch | `[repo]` | From the migrations and schema files |
| Binding decisions | `[repo]` | Rules, as below |
| The one invariant | `[you]` | One question, as below |
| Known risks | `[repo]` and `[you]` | `[repo]` for a failing or refused check, a flow with no test; `[you]` for the rest |

### Binding decisions

State each decision as a rule that the code follows today. Give it an id
(`D1`, `D2`, …) and the path that shows it. Review and the generated skills cite
the id (`architecture D2`).

```markdown
- **D1** — All database writes go through `internal/store`. [repo] `internal/store/store.go`
- **D2** — HTTP handlers validate input with `zod` before any call. [repo] `src/api/middleware/validate.ts`
```

Write only rules that the code follows. A rule that the code breaks in some
places is not binding: add it to the follow-ups with the paths that break it.

### The one invariant

Ask one question, alone, after the binding decisions:

> What is the one thing this system must never do, or never lose, even when
> everything else breaks?

Do not propose an answer, and do not offer choices. Write the answer under its
own heading, `## The one invariant`, tagged `[you]`. When the user names none,
write `none named [you]`.

## DESIGN.md

Write it only when `hasUI` is true and the class is not `throwaway`. A
`throwaway` skips the design phase, and `forge approve design` refuses it.
Then run `forge approve design` after the user approves it.

| Section | Tag | How |
|---|---|---|
| Tokens (colour, type scale, space, radius) | `[repo]` | From the theme, token, and CSS-variable files, with their paths |
| Direction: three adjectives | `[you]` | Ask |
| Motion stance | `[you]` | Ask |
| Other sections | `[repo]` | From the components that exist, or `not recorded` |

When there are no theme files, write a minimal `DESIGN.md`: the `[you]`
direction and motion answers, and `no theme files found [repo]` under
**Tokens**. Say that `/forge:design` can run later to set a full direction.
The build gate requires an approved design whenever it applies.
