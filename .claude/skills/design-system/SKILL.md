---
name: design-system
description: "Visual and interaction standard for Forge's dashboard — tokens, components, motion, and the review gate for UI work. Use for any change that renders something a user sees in dashboard/."
---

# Shop floor standard

Settled by the design decision (`DESIGN.md`). Do not re-litigate the direction
in a component — propose a `DESIGN.md` revision instead.

## Binding rules

- Colour, type, spacing, radius and elevation come from the CSS variables in
  `dashboard/style.css` `:root`. A literal value outside `:root` is a bug.
  (architecture D8)
- Every animation honours `prefers-reduced-motion`: transitions become 0ms.
- Body text meets 4.5:1 contrast, UI glyphs 3:1, in both themes.
- Every interactive element has the visible focus ring (2px accent, 2px
  offset). Targets at least 32px high on desktop, 44px under 700px.
- Status is never colour alone: every pill and border has words.
- No emoji as icons, no gradients, no glow, no hover-scale, no stagger on
  static content; pulse only for live status.
- One ember accent per card, and it is the only colour on a primary action.

## Which skill leads what

| Work | Load | When absent |
|---|---|---|
| Dashboard screens, components, tokens | `ui-ux-pro-max` | built-in rules (`references/design/skills.md`) |
| Public / marketing pages | n/a | n/a |
| Motion | `design-motion-principles` | lens table in `references/design/skills.md` |

**Motion lens:** primary Emil (restraint), secondary Jakub (polish), selective
Jhey (only the checklist step turning done). Keyboard-initiated actions and tab
switches never animate.

## Components

From `DESIGN.md` Components: header (flame mark, tabs, sync, Optimise with
count) · tabs · getting-started checklist · section hint · pipeline board ·
project card · library card · status ring · companion list · proposal card ·
pill · Help tab (jump links, how-to folds, one word list) · How Forge works (step rail, loop box, step sheet with
folds, line icons from the sprite in `dashboard/index.html`). Add a line here
when a component is added.

## Review gate

Before any PR that changes UI (from `DESIGN.md` Review gate):

- Both themes at 1280, 900 and 390px wide, in a real browser.
- Accessibility floor: contrast, focus, keyboard path through tabs, board and
  Apply — `design:accessibility-review` when present, else by hand.
- Motion audit against `DESIGN.md` Motion — `design-motion-principles` audit
  mode.
- Reduced motion on: no transition runs.
- `tests/dashboard-*.test.ts` pass.

`npm run e2e` checks most of this in a browser (see the `qa` skill); look at the
screens and audit the motion by hand.

## Reference

`DESIGN.md` (binding) · `references/design/skills.md` (generic know-how)

## Lessons

<!-- Filled by forge-harvest. Each line: the rule, then a one-clause source.
     Prune stale lines in the same pass as you add new ones. -->

Project lessons:

- Add each new control to the `min-height: 44px` list in the `max-width: 699px` block of `dashboard/style.css`. (review f3d7d50: fold summaries and the adopt link stayed under 44px)
- Declare a `color-mix()` colour as a named token in `:root`, not in a component rule. (review f3d7d50: loop box tint)
- Measure contrast on the selected state too: muted text on `--color-accent-soft` falls under 4.5:1 in the dark theme. (review f3d7d50)
- Give each new card one `hint()` line under its title. (review 38ad36e: the How to and Words cards had none)

Suggestions (observed once; not yet rules):

- Suggestion (observed): Give each chart series a hue that is different from the accent. (library: chart-series-differ-by-hue)
- Suggestion (observed): Compare a site rebuild with the live site, side by side, before you report that the design passes. (library: compare-rebuild-with-live-site)
- Suggestion (observed): Review a map UI in a real browser with real production data before merge. (library: review-real-data-in-real-browser)
