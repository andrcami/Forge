---
name: Scope quality
description: Is the scope specific enough to decide an architecture from?
stages: [scope]
labels:
  - value: decisive
    score: 1.0
    description: Every later phase can decide from it without asking again.
  - value: usable
    score: 0.7
    description: Usable, with gaps a later phase will have to ask about.
  - value: thin
    score: 0.3
    description: Missing or vague in ways that let a later phase build the wrong thing.
passingScore: 0.7
---
# Rubric

1. **Non-goals are decisions.** Each non-goal rules out something a reasonable
   person might build ("no realtime", "single tenant only"). A polite
   disclaimer, or a non-goal nobody would want, does not count.
2. **First release is sliced.** v1 names which core flows ship and which wait.
   A v1 that holds every flow is the whole wish list, not a release.
3. **Each core flow has a check.** Every core flow states what a person would
   do to say it works, so it can become an end-to-end test.
4. **Riskiest assumptions say how v1 finds out.** Each risky assumption is
   paired with the observation in v1 that would confirm or kill it.
5. **Surfaces and size class are stated.** The surfaces (web app, CLI, API and
   so on) are named, and the size class is chosen with a reason, because both
   decide which later phases run.
