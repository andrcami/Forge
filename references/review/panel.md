# Choosing the review panel

The panel is the set of concern skills that review a branch. Choose it from the
paths the branch changed. The skills are the project's generated skills in
`.claude/skills/`.

## 1. Map each path to a concern

- Read the `## Boundaries` section of each generated skill. Match each changed
  path against it. A path can match more than one skill.
- A path that no skill owns goes to `backend` when it is server-side code, else
  to `frontend`. When the project has no skill of that name, give the path to
  the other one.
- A change to docs only needs no reviewer. Say so, and run stages 1, 3, and 4.
- A change to lockfiles only gets the `security` reviewer alone when the
  `security` skill has the supply chain row in `## Trust boundaries`. This is an
  exception to "Always include `qa`" below. Without that row, it needs no
  reviewer, as for docs.

## 2. Add the fixed members

- Always include `qa`.
- Include `security` when a changed path is on a row of the `## Trust
  boundaries` table in `.claude/skills/security/SKILL.md`.
- A branch whose only change is tests gets `qa` alone.

## 3. Apply the cap

- The cap is `review.maxReviewers` in `.forge.json`, by size class. The
  defaults are `tool: 2` and `product: 4`.
- Under the cap, keep every matched skill.
- Over the cap, keep `qa`, because it is always included. Then keep `security`
  when it matched a row other than the supply chain row. Fill the rest with the
  skills that have the most changed lines in their paths. A `security` match on
  the supply chain row alone ranks with them, by the changed lines in the
  supply chain paths. `qa` and `security` count toward the cap.
- Name each skill you dropped, and say that its paths were not reviewed by
  their owner.

## 4. Count the changed lines

Use `git diff --numstat <base>...HEAD`. A skill's count is the sum of added and
removed lines in the paths it owns.

## Example

A `product` changes `src/db/schema.ts` (40 lines), `src/api/invite.ts`
(25 lines), `src/web/InviteForm.tsx` (10 lines), and `README.md`. The
`security` skill lists the API handlers as a trust boundary. The matches are
`database`, `backend`, `frontend`, `qa`, and `security`: five, over the cap of
4. Keep `qa` and `security`, then `database` (40 lines) and `backend`
(25 lines). Report that `frontend` was dropped. `README.md` needs no reviewer.

A `tool` changes only `package-lock.json`. Its `security` skill has the supply
chain row. The panel is `security` alone: it checks the new and changed
dependencies against the SLSA target and reports in the A03 coverage row.
