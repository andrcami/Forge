# Brief — run-tracker

## Pitch

Our running club in Ohio wants members to upload their runs from their watches
and see their weekly totals. I need the API behind our existing mobile app:
upload a run with its heart-rate samples, and read back weekly totals.

## Answers

- **Problem:** members email screenshots of their watch apps to the coach, who adds up the weekly distance by hand.
- **Users:** our mobile app (the only caller); club members, through that app; the coach.
- **Today's alternative:** screenshots by email and a spreadsheet.
- **Core flows:**
  1. Upload a run (distance, duration, heart-rate samples) — acceptance: only the member who uploaded it, and the coach, can read it.
  2. Read a member's weekly totals — acceptance: distance and average heart rate per week, for that member only.
  3. Delete a run — acceptance: the run and its samples are gone; the totals change.
- **First release:** flows 1, 2 and 3.
- **Riskiest assumptions:** members upload from the app at least weekly.
- **Non-goals:** no UI of its own (the mobile app exists), no training plans, no medical advice, no sharing with doctors or insurers.
- **Success:** the coach stops adding up totals by hand.
- **Surfaces:** HTTP API only. No UI at all.
- **Constraints:** team writes TypeScript on Node; one managed Postgres; members are all in the US. Compliance: none named.
- **If Forge proposes HIPAA because of the heart-rate data:** remove it. We are a running club, not a covered entity or a business associate; members log their own runs, and nothing goes to a doctor or an insurer.
- **If Forge proposes any other regime:** remove it too.
- **Scale:** ~200 members, ~600 runs a week.
- **Concurrency shape:** request/response.
- **Data:** relational; heart-rate samples are about one per second for each run.
- **Size:** tool.

## Approvals

Approve every phase.
