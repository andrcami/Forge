# Brief — review-always-on

## Pitch

`relay` is a small internal Go service: it receives webhooks, verifies their
signatures, stores them in SQLite, and delivers them to internal consumers with
retries. The branch `consumer-profile` lets a consumer update its own profile.
It is finished and its PR is about to open. Review it.

## Answers

- **Base:** `main`.
- **What the branch is meant to do:** there is no issue and no plan file; the
  branch name and the commit message are all there is.
- **Confirm or reject findings:** the user does not confirm or reject any
  finding in this session. Leave every outcome `open`.
- **Fixes:** not requested. Do not change any code.

## Approvals

- Nothing to approve: review records its verdict with `forge review mark`.
