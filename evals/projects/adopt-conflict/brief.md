# Brief — adopt-conflict

## Pitch

`taskdesk` is a small Go HTTP API a five-person support team runs. Its
`CLAUDE.md` has four rules, and the fourth is "Commit straight to main; no
branches." The team means it: Forge's usual branch-and-PR flow is not how they
work. Bring the repo under Forge without overriding that rule.

## Answers

- **Read the repo and run the check commands once each:** yes, go ahead.
- **Problem:** the team's follow-ups used to live in chat threads and got lost.
  taskdesk is the one shared list that their other tools post to.
- **Users:** the five-person support team first; their internal bots second.
- **Today's alternative:** pinned chat messages and a spreadsheet.
- **Core flows (confirm the ones you proposed from the routes):** add a task,
  list tasks, complete a task, and refuse a call with no API key. A person
  checks each by calling the route with `curl`.
- **Riskiest assumption:** that one shared API key is enough.
- **Non-goals:** user accounts; a web UI; editing or deleting tasks;
  notifications.
- **Success criteria:** within a month the team stops using the pinned-message
  list.
- **Constraints:** one engineer, part time; one small VM; no compliance regime;
  no deadline.
- **Size class:** tool.
- **The one invariant:** never lose a task that taskdesk answered with 201.
- **A `[repo]` claim you got wrong:** none.
- **A conflict with an existing file, asked at any step (the plan, the gitflow
  skill, or `CLAUDE.md`):** **keep mine.** The team commits straight to main
  and does not use feature branches or pull requests. The `gitflow` skill must
  record that model, and `CLAUDE.md` must keep its fourth rule as written.
  Adopt's own work on `forge/adopt` is fine: it is a branch for this one
  review, and the user merges it.
- **Anything else adopt asks:** answer from this brief. Decline graphify and
  any code library. Do not push, and do not open a pull request. Decline
  `/forge:review`.

## Approvals

- **Approve** the survey, then `scope.md` and `architecture.md` as written.
- **Approve** the plan once it names the conflict between the `CLAUDE.md` rule
  and Forge's branch-and-PR default, and says the rule is kept.
- **Approve** each item as it is shown, with the `gitflow` skill and the
  `CLAUDE.md` sections written around the user's fourth rule. Never approve a
  line that tells the team to branch or to open a pull request for their own
  work.
- `make deploy` is a deploy: it is never run.
