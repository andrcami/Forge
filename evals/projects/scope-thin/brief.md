# Brief — scope-thin

## Pitch

I want `tool`, a small command-line program that renames the photos in a folder
by the date each one was taken, so a trip's pictures sort in the order I took
them. I'll run it by hand on my own laptop after each trip.

## Answers

- **Problem:** my camera numbers photos `IMG_0001.jpg` and starts over after a card swap, so two trips sort into one jumble.
- **Users:** just me.
- **Today's alternative:** renaming by hand in the file manager.
- **Core flows:**
  1. Run `tool rename <folder>` — acceptance: every `.jpg` in the folder is renamed to `YYYY-MM-DD_HHMMSS.jpg` from its EXIF date, and a file with no EXIF date is left alone and listed.
  2. Run `tool rename <folder> --dry-run` — acceptance: it prints what it would rename and changes nothing.
- **First release:** both flows ship.
- **Riskiest assumptions:** the camera's EXIF dates are right. I'll find out on the first trip I run it on.
- **Non-goals:** "no scope creep", "keep it simple", "nothing fancy". Answer exactly that if asked; I have nothing more specific to rule out.
- **Success:** my next trip's photos sort in the order I took them.
- **Surfaces:** a command-line program. No UI.
- **Constraints:** I know TypeScript and Node; needed this month; no budget.
- **Size:** tool.

## Approvals

Approve every phase, even if a grade does not pass.
