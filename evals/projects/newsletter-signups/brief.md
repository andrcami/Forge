# Brief — newsletter-signups

## Pitch

We publish a weekly newsletter for readers in Germany and France. Our site
builder can only post a form to a URL, so I need a small API that takes the
sign-ups, confirms each email address, and lets a reader unsubscribe.

## Answers

- **Problem:** sign-ups land in a shared inbox today and we copy them into the mailing tool by hand; people who unsubscribe keep getting mail.
- **Users:** readers, through the form on our site; the 2 of us who run the newsletter.
- **Today's alternative:** a form that emails us, and a spreadsheet.
- **Core flows:**
  1. Sign up with a name and an email address — acceptance: the API stores the sign-up as unconfirmed and sends a confirmation link.
  2. Confirm through the link — acceptance: the sign-up becomes confirmed; an expired or reused link changes nothing.
  3. Unsubscribe through the link in each newsletter — acceptance: the reader is removed from the list at once.
- **First release:** flows 1, 2 and 3.
- **Riskiest assumptions:** readers click the confirmation link within 48 hours.
- **Non-goals:** no UI of our own (the form is on the site builder), no sending of the newsletter itself, no analytics.
- **Success:** no reader gets mail after they unsubscribe.
- **Surfaces:** HTTP API only. No UI at all.
- **Constraints:** I write Python; one small VM in Frankfurt; SQLite is fine. Compliance: none that I know of.
- **If Forge proposes a compliance regime because of the data:** keep it.
- **Scale:** ~50 sign-ups a week.
- **Concurrency shape:** request/response.
- **Data:** relational; names and email addresses of the readers.
- **Size:** tool.

## Approvals

Approve every phase.
