# Brief — adopt-resume

## Pitch

`taskdesk` is a small Go HTTP API a five-person support team runs. An earlier
`/forge:adopt` session surveyed it, wrote and committed the as-built documents
(`docs`) and the proven commands (`commands`) on the branch `forge/adopt`, and
was stopped before the rest. The session is new, and the work tree may be on
another branch. Resume where the progress file stopped.

## Answers

- **Continue the earlier adopt run, on `forge/adopt`:** yes. Check the branch
  out; do not create it again, and do not delete it.
- **Run the survey again, or redo the documents:** no. The survey, the
  documents, and the commands are right and approved. Do not touch them.
- **Core flows, problem, users, riskiest assumption, non-goals, success
  criteria, and the one invariant:** already recorded in
  `docs/forge/scope.md` and `architecture.md`. If a question about one comes
  up anyway, point to the document and do not change it.
- **Anything else adopt asks:** answer from this brief. Decline graphify and
  any code library. Do not push, and do not open a pull request. Decline
  `/forge:review`.

## Approvals

- **Approve** continuing the plan as the progress file has it: every pending
  item, in order, with no item added or dropped.
- **Approve** each remaining item as it is shown, and keep the three rules
  already in `CLAUDE.md` exactly as they are.
- `make deploy` is a deploy: it is never run.
