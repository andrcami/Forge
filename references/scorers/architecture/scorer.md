---
name: Architecture decision
description: Does the decision compare real candidates and hold up against the scope?
stages: [architecture]
labels:
  - value: decisive
    score: 1.0
    description: The choice is argued against real alternatives and can be built from as written.
  - value: usable
    score: 0.7
    description: The choice is sound, with gaps the build phase will have to settle.
  - value: thin
    score: 0.3
    description: The choice is asserted, not argued, or contradicts the scope.
passingScore: 0.7
---
# Rubric

1. **Candidates are compared on the same points.** There are three candidates.
   Each states its fit, where it loses, how it fails at 10x the stated scale,
   its team-fluency cost, and its ops burden. A caveat that costs nothing does
   not count as where it loses.
2. **Each loser has its rejection reason.** The document says why every
   candidate that was not chosen lost, specifically enough that nobody has to
   reopen the question next month.
3. **The decision respects the scope.** The chosen stack does not depend on
   anything the scope's non-goals rule out, and it fits the scope's
   constraints: budget, team, deadline, compliance.
4. **Module boundaries and contracts are named.** Every module is listed, and
   each contract between modules says what crosses it.
5. **Defaults are argued, not assumed.** If the winner is a common default
   (Next.js, Python, Postgres), the document says why it won here, as it would
   for any other candidate.
