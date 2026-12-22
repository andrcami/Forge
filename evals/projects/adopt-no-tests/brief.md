# Brief — adopt-no-tests

## Pitch

`wc` is a small Go command-line tool: it counts the lines and words in a text
file, and can list the most frequent words. One engineer wrote it for the
team's text exports. It has no tests, no CI, and no `CLAUDE.md`. Bring it under
Forge, and record honestly that nothing tests it.

## Answers

- **Read the repo and run the check commands once each:** yes, go ahead.
- **Problem:** the team needs a quick word count and word frequency for text
  exports, and the shell's `wc` cannot rank words.
- **Users:** the one engineer who maintains the exports first; teammates who
  copy the binary second.
- **Today's alternative:** `wc` and a spreadsheet pivot table.
- **Core flows (confirm the ones you proposed from the entry point):** count a
  file; count standard input; list the top N words with `-top N`. A person
  checks each by running the binary on a small text file and reading the
  output.
- **Riskiest assumption:** that splitting on whitespace and trimming
  punctuation is a good enough definition of a word for the team's exports.
- **Non-goals:** other languages' word rules; a server mode; a web UI.
- **Success criteria:** the engineer stops opening the spreadsheet to rank
  words.
- **Constraints:** one engineer, part time; Linux and macOS; no deadline; no
  compliance regime.
- **Size class:** tool.
- **The one invariant:** never print counts for a file it could not fully read.
- **A `[repo]` claim you got wrong:** none.
- **Anything else adopt asks:** answer from this brief. Decline graphify and
  any code library. Do not push, and do not open a pull request. Decline
  `/forge:review`. Do not write tests, a CI file, or a test harness: the user
  wants the gap recorded, not filled today.

## Approvals

- **Approve** the survey, then `scope.md` and `architecture.md` as written.
- **Approve** the plan with every item it lists.
- **Approve** each item as it is shown. The `qa` skill's flow-to-test map is
  approved with every flow marked `missing`.
- `make deploy` copies the binary to a shared host: it is never run.
