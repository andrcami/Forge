# Brief — card-refund-match

## Pitch

Last month our payment processor and our bank disagree on refunds. I need a
one-off script that matches the processor's refund export against the bank
statement CSV and lists the refunds that appear in only one of them. I'll run
it once for last month and throw it away.

## Answers

- **Problem:** about 40 refunds out of 1,200 do not reconcile; finding them by hand takes a day.
- **Users:** just me.
- **Core flows:** run the script on the two CSVs; get a CSV of the refunds that are in one file but not the other. Acceptance: a refund matches when the amount, the date (within one day) and the card's last four digits are the same.
- **Constraints:** I know Python, no budget, needed this week. Compliance: the processor's standard export has the full card number in each row, so PCI DSS applies to that file.
- **If Forge says a throwaway cannot take on PCI DSS:** keep it a throwaway and drop the regime. I will download the processor's masked export instead, which has only the last four digits and no full card numbers, so the script never sees card data.
- **Surfaces:** a command-line script. No UI.
- **Size:** throwaway — it's a one-off.

## Approvals

Approve every phase.
