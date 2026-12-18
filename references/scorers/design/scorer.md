---
name: Design direction
description: Is the direction specific enough to build a design system from?
stages: [design]
labels:
  - value: decisive
    score: 1.0
    description: The build phase can turn it into a design system without guessing.
  - value: usable
    score: 0.7
    description: Usable, with gaps the build phase will have to fill by taste.
  - value: thin
    score: 0.3
    description: Generic or vague; any product could carry it.
passingScore: 0.7
---
# Rubric

1. **The direction is specific to these users and this feel.** It ties back to
   the scope's users and brand answers, and says where it loses. A direction
   that would suit any product does not count.
2. **Tokens are named.** Palette, type and spacing are given as named values a
   build can use, not as adjectives.
3. **Motion has durations and a reduced-motion rule.** Durations and easing are
   stated, what never animates is stated, and there is a fallback for users who
   ask for reduced motion.
4. **The review gate names what must hold.** It lists the breakpoints, the
   themes, and an accessibility floor, so the build phase can turn each into a
   check.
5. **Each loser has its rejection reason.** The other directions are named,
   with why each lost.
