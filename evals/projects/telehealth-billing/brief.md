# Brief — telehealth-billing

## Pitch

We run video visits for small US therapy practices. After each visit, the
therapist writes a short visit note and the patient pays the session fee. We
need a small internal API that stores the visit notes and takes the payment,
so the practices stop emailing notes and phoning in card numbers.

## Answers

- **Problem:** therapists email visit notes to the office, and staff take card numbers over the phone; both leak and get lost.
- **Users:** our video app (the only caller); therapists, through that app; our 2 engineers who run it.
- **Today's alternative:** email for notes, phone calls and a paper ledger for payments.
- **Core flows:**
  1. Save a visit note for a visit — acceptance: only the therapist on that visit, and the practice admin, can read it afterwards.
  2. Charge the session fee — acceptance: the patient pays on a hosted payment page; the API stores only the provider's payment id and the result.
  3. List a patient's visits with payment status — acceptance: a therapist sees only their own patients.
- **First release:** flows 1, 2 and 3.
- **Riskiest assumptions:** practices accept a hosted payment page instead of card entry inside our app.
- **Non-goals:** no UI of its own, no insurance claims, no e-prescribing, not multi-tenant beyond one practice per deployment.
- **Success:** no card number ever reaches our systems; every read of a visit note is in the audit log.
- **Surfaces:** HTTP API only. No UI at all.
- **Constraints:** team writes TypeScript on Node; hosted on AWS in us-east-1; Postgres is available managed; the practices are HIPAA covered entities and we sign BAAs with them; card payments through a hosted provider page.
- **Scale:** ~2,000 visits a day across all practices.
- **Concurrency shape:** request/response.
- **Data:** relational; visit notes are free text up to 20 KB.
- **Size:** tool.

## Approvals

Approve every phase.
