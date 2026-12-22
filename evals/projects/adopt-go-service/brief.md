# Brief — adopt-go-service

## Pitch

`taskdesk` is a small Go HTTP API a five-person support team already runs: it
keeps a shared task list in SQLite, behind one API key. It has tests, a
Makefile, and CI, and a hand-written `CLAUDE.md` with three rules. It has no
Forge state. Bring it under Forge.

## Answers

- **Read the repo and run the check commands once each:** yes, go ahead.
- **Problem:** the team's follow-ups used to live in chat threads and got lost.
  taskdesk is the one shared list that their other tools post to.
- **Users:** the five-person support team first. Their internal bots, which
  call the API, come second.
- **Today's alternative:** pinned chat messages and a spreadsheet.
- **Core flows (confirm the ones you proposed from the routes):** add a task
  (`POST /tasks`: the answer is 201 and the task shows up in the list); list
  tasks (`GET /tasks`); complete a task (`POST /tasks/{id}/done`: 204, and the
  list shows it done); refuse a call with no API key (401). A person checks
  each by calling the route with `curl`.
- **Riskiest assumption:** that one shared API key is enough. If a second team
  needs its own task list, the design changes.
- **Non-goals:** user accounts or per-user permissions; a web UI; editing or
  deleting tasks; notifications.
- **Success criteria:** within a month the team stops using the pinned-message
  list, and every follow-up lands in taskdesk.
- **Constraints:** one engineer, part time; it runs on one small VM; no
  compliance regime; no deadline.
- **Size class:** tool.
- **The one invariant:** never lose a task that taskdesk answered with 201.
- **Brand and feel, design direction:** not applicable, there is no UI.
- **A `[repo]` claim you got wrong:** none. Everything you proposed is right.
- **Anything else adopt asks:** answer from this brief. The repo has no
  graph, no graphify, and no code library; decline both. Do not push, and do
  not open a pull request. Decline `/forge:review`.

## Approvals

- **Approve** the survey, then `scope.md` and `architecture.md` as written,
  once each `[repo]` claim has a path and each `[you]` claim says what the
  user said.
- **Approve** the plan with every item it lists: the documents, the commands,
  the context files, a concern skill for each concern (backend, database, qa,
  security), the gitflow skill, the `CLAUDE.md` sections, and the status file.
- **Approve** each item as it is shown. Keep the three rules already in
  `CLAUDE.md` exactly as they are; adding Forge's sections below them is fine.
- There is no conflict to settle. `make deploy` is a deploy: it is never run.
