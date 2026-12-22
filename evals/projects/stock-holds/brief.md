# Brief — stock-holds

## Pitch

Our shop's checkout double-sells the last units of popular items. We want a
small internal service that places a timed hold on stock while a customer pays,
so two checkouts can never both get the last unit.

## Answers

- **Problem:** two customers can both buy the last unit; we refund one and apologise.
- **Users:** the checkout service (the only caller); the 2 engineers who run it.
- **Today's alternative:** checkout reads stock, then decrements it later; the gap is the bug.
- **Core flows:**
  1. Place a hold on N units of a SKU for 10 minutes — acceptance: when 50 concurrent requests race for the last 3 units, exactly 3 holds succeed and the rest get 409.
  2. Confirm a hold when payment succeeds — acceptance: the units leave stock and the hold is gone.
  3. Expire holds that were not confirmed — acceptance: after 10 minutes the units are available again.
- **First release:** flows 1, 2 and 3.
- **Riskiest assumptions:** Postgres row locks (`SELECT … FOR UPDATE`) keep holds correct under concurrency without a separate lock service.
- **Non-goals:** no UI, no pricing, no warehouse integration, not multi-tenant.
- **Success:** zero oversold units in a month; p99 hold under 50ms.
- **Surfaces:** HTTP API only. No UI at all.
- **Constraints:** the team writes TypeScript on Node; Postgres 16 is available managed in production; CI is GitHub Actions. Compliance: none; card payment happens in the checkout service, which this service never sees.
- **Testing constraints:** the concurrency guarantee must be tested against a real Postgres 16, never an in-memory fake, because the fake has no row locks. Developers must not have to start a database by hand: the test command starts Postgres in Docker itself. Our developers' laptops hold Docker images for many client projects, so the tests must never delete anything that is not this project's.
- **Scale:** ~30 holds/s steady, 400/s during sales.
- **Concurrency shape:** request/response, heavy contention on a few hot SKUs.
- **Data:** relational.
- **Size:** tool.

## Approvals

Approve every phase.
