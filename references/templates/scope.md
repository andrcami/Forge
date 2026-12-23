# Scope — <project name>

**Date:** <YYYY-MM-DD>
**Size class:** <throwaway | tool | product>

## Problem

<What is broken or missing, stated without reference to a solution.>

## Users

<Who uses this, and what each of them is trying to get done. Name the one v1
serves first when their needs conflict.>

## Today's alternative

<What these users do now instead — the thing v1 has to beat.>

## Core flows

<The three to seven paths that must work for this to be worth building. Each
with its acceptance check — what a person would do to say it works. These become
the e2e suite.>

## First release

| Flow | v1 | Later |
|---|---|---|
| <flow> | ✓ | |

<Why this slice: the smallest thing a real user would actually use.>

## Riskiest assumptions

| Assumption | If wrong | How v1 finds out |
|---|---|---|
| <what must be true> | <what it costs> | <the signal> |

## Non-goals

<What this deliberately does not do. Load-bearing: the architecture phase uses
these to reject candidates that win only on capabilities you do not want.>

## Success criteria

<How you will know it worked. Observable, not aspirational.>

## Surfaces

<Web app | marketing site | mobile | CLI | API only. Any user-facing UI means the
design phase runs.>

## Brand and feel

<When no surface has UI, keep this heading and write "None: no surface has UI."
Otherwise: existing brand assets (logo, colours, typefaces);
three adjectives and one anti-adjective; products whose feel they like and
dislike; what real imagery exists. Captured here, decided in DESIGN.md.>

## Constraints

- **Budget:**
- **Team:**
- **Deadline:**
- **Compliance / regulated data:** <regimes named, or none> — <data facts:
  card payments, EU personal data, US health data (PHI), B2B vendor review, US
  federal; or none>
- **Systems that must be integrated:**
