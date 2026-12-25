---
origin: adopted
---

# DESIGN.md — Forge dashboard

<!-- Written by /forge:design. Token, rule, and rationale live together here so an
     agent can make its next decision and stay on-system in a case this file never
     covered. -->

**Date:** 2026-12-19 (as-built record by /forge:adopt, 2026-12-23; How Forge works revised 2026-12-23; merged into Help 2026-12-25)
**Scope:** `docs/forge/scope.md` · **Architecture:** `docs/forge/architecture.md`. Earlier specs: `docs/superpowers/specs/2026-12-17-forge-dashboard-design.md`, `docs/superpowers/specs/2026-12-19-dashboard-launcher-design.md`, `docs/superpowers/specs/2026-12-22-forge-explainer-design.md`
**Surfaces:** app (the local `forge dashboard` page, `dashboard/`). No marketing, no mobile. [repo] `src/dashboard/server.ts`, `dashboard/`
**Lead skills:** ui-ux-pro-max (visual lead, dashboard) · design-motion-principles (motion). taste-skill is installed but not used: it excludes dashboards.

Tags: Direction adjectives and Motion stance are `[you]` (confirmed 2026-12-23).
Tokens, Components and Layout are `[repo]` from `dashboard/style.css`,
`dashboard/app.js` and `dashboard/index.html`.

## Direction

**The shop floor.** Forge is a workshop that moves projects through fixed
stations: scope → architect → design → build. The page shows that floor. The
first thing on the page is a pipeline board with one column per phase and one
card per project. The lesson library and companion skills sit under it as
status cards. One ember accent marks the things you can act on. A "Getting
started" checklist teaches a new user by doing, and hides when every step is
done.

- **Clear.** A project's place is a column, not a word in a table cell. An
  escalation is a red card border with "sent back from design", not a code.
- **Guiding.** Every section has one line that says what it is and what to do.
  The Help tab says the rest. No number shows without a way to learn what it means.
- **Workmanlike.** Charcoal and ember, plain system type, no decoration that
  does not carry data.
- **Must not feel like:** a generic SaaS analytics template (gradient KPI
  tiles, glow, charts for the sake of charts).

Adjectives and anti-adjective: [you]

**Started from:** a built-in direction (no brand exists), reasoned from the name
"Forge" and the phase model. The look was chosen from three mockups the user
compared.

**How Forge works is part of the Help tab (revision 2026-12-25).** [you] One
tab answers "what do I do now", "how does this work" and "what does this word
mean". The rail and sheet below did not change; only their tab did.

**How Forge works — "Rail and sheet" (revision 2026-12-23).** [you] The
section teaches the phase model, so it shows the steps as a vertical rail with the
selected step's sheet beside it. The flow and its detail are on screen
together. The rail has two parts: **Once per project** (scope, architecture,
design, build, with `/forge:adopt` joining at build) and a boxed **For each
branch of the plan** loop (implement, review, harvest, pull request) with a
"× each branch" marker and a "next branch" return arrow. The loop is drawn in
slate (`--color-chart-2`), so it reads as a separate, repeating part; ember
stays for the selected step. Every step and every skill kind has a line icon
next to its label. Mockups: `docs/design/2026-12-23-explainer-ux-mockups.html`.

| Direction (explainer tab) | Why it lost |
|---|---|
| A · Station line (left-to-right stations, three-column panel below) | Recommended first, but the user chose B. The panel sits below the flow, so on a short screen the reader scrolls away from the step they selected. Its three-question panel order (you do · Forge runs · you get) lives on in B's sheet. |
| C · Documents on the line (documents drawn between stations, in/station/out work order) | Widest of the three: it scrolls sideways under about 1100px, and build's outputs (several skills and a plan) do not fit one document node. Its "reads and writes" idea lives on in B's sheet. |

B's own risk: a vertical step list can read as a generic stepper (library
lesson `booking-flow-not-generic-stepper`). The two-part rail, the boxed loop
and the step icons are what keep it specific to Forge; do not flatten them
into one numbered list.

**Rejected directions:**

| Direction | Why it lost |
|---|---|
| A · Workbench (sidebar, KPI tiles, charts, help drawer) | Recommended at first, but the user chose B. It was the plainest of the three and looked like any admin tool, not Forge. Its "do this next" help list and `?` popovers live on in B's Help tab and section hints. |
| C · Library atlas (tag treemap, serif, glossary sidebar) | A treemap is noisy with many small tags and shows nothing with few. It also pushes projects and companions out of view. Its glossary lives on in the Help tab. |

## Tokens

All tokens are CSS custom properties in `dashboard/style.css` `:root`. The
theme follows `prefers-color-scheme`. Dark is designed first. [repo]
`dashboard/style.css:3–43`

### Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| `--color-bg` | `#f4f3f0` | `#16161a` | page ground |
| `--color-surface` | `#ffffff` | `#1f1f25` | cards |
| `--color-surface-2` | `#ebe9e4` | `#26262d` | board columns, checklist steps, inactive tab hover |
| `--color-fg` | `#1d1c1a` | `#ececf0` | body ink |
| `--color-muted` | `#66625b` | `#9696a2` | secondary text, column headings |
| `--color-accent` | `#b4530f` | `#f08a3c` | the ember. Primary button, hint rule, progress ring, focus ring |
| `--color-accent-soft` | `#f6dcc6` | `rgba(240,138,60,.15)` | area fill under the growth line, selected-card tint |
| `--color-on-accent` | `#ffffff` | `#1a1208` | text on an accent button |
| `--color-border` | `#dedad2` | `#33333b` | dividers, card edges, inputs |
| `--color-danger` | `#b3261e` | `#ff8a80` | escalation, BEHIND, missing companion, errors |
| `--color-success` | `#1b7a3a` | `#6fd08c` | current companion, done checklist step, applied merge |
| `--color-chart-2` | `#7d8bab` | `#8e9ab8` | second data series (observed). Cool slate: it must differ from the ember by hue, not only lightness |
| `--color-chart-3` | `#bdb7ab` | `#55555f` | third data series (retired) |

Proportions: ground and surfaces are about 90% of the page. Ink is text only.
The ember shows at most once per card and is the only colour on a primary
action. Red and green are status only, never decoration. Charts use the
accent for the series that matters most (confirmed) and the two quieter
chart colours for the rest.

### Type

| Role | Family | Size / line-height | Weight |
|---|---|---|---|
| Display (big numbers) | system-ui stack | 30px / 1.1 | 700 |
| Heading (card title) | system-ui stack | 14px / 1.4 | 600 |
| Body | `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` | 14px / 1.5 | 400 |
| Small / UI (meta, hints, column heads) | system-ui stack | 12px / 1.45 | 400; column heads 600 |
| Mono (commands, ids, paths) | `ui-monospace, Consolas, monospace` | 12px / 1.45 | 400 |

No web fonts: the page is local and must open with no network.

### Space, radius, elevation

- **Spacing scale:** 4 · 8 · 10 · 14 · 18 · 24. Page padding 24px; gap between cards 14px; card padding 16px 18px.
- **Radius:** 12px cards · 10px board columns · 8px project cards, buttons, checklist steps · 10px pills · 4px inputs and code.
- **Elevation:** none at rest. Cards are separated by surface colour and a 1px border. The only shadow is on popovers (`0 8px 24px rgba(0,0,0,.25)`).

## Components

- **Header** — brand mark (inline SVG flame, no emoji), tabs, sync status, **Optimise button with a count** of near-duplicate pairs. The button shows on every tab. It is disabled with a reason when `claude` is not on PATH or a run is going.
- **Tabs** — Floor · Lessons · Companions · Settings · Help. [repo] `dashboard/app.js:80` One selected state: `--color-surface-2` fill. Keyboard: arrow keys move between tabs (`role="tablist"`).
- **Getting started checklist** — four steps, each done or not **from real data**, never from clicks: (1) projects found (2) a project has `docs/forge/state.json` (3) project or library lessons exist (4) no near-duplicate pairs left. Progress ring shows done/4. "Hide" stores the choice in `localStorage`. It comes back by itself only while there are no projects at all.
- **Section hint** — one line under a card title, 2px ember rule on the left, muted text. Says what the section is and what to do. Every card has one, at most one.
- **Pipeline board** — four columns: scope, architect, design, build. Header shows the phase number, name and count. An empty column shows a dashed box with one line about that phase. Repos with no Forge state (`no-state`, `no-forge`) go in a fifth, collapsed lane "Not on Forge (n)" under the board, not in a phase column.
- **Project card** — name, size class, UI flag, lesson count. Escalation: `--color-danger` border plus "sent back from <phase>". Missing or unreadable: muted, with the reason. Click or Enter opens the project detail below the board (diagrams · graph · report · lessons, as today).
- **Library card** — total, growth line (lessons added per week, from evidence dates), and the Optimise action with "Claude proposes; you Apply."
- **Status ring** — donut of confirmed / observed / retired, with the numbers as text under it. The chart never stands alone.
- **Companion list** — name and status pill. On the Companions tab, a full table with tested/installed/latest and the copyable update command. While an install or upgrade runs, a row under it shows the elapsed time and the live output. No percentage: the programs report none. A result that is a warning uses the text colour; `--color-danger` is for a failed run. A skill without a readable version has the muted pill "installed" and "version can't be confirmed".
- **Proposal card** (Optimise) — sources side by side, merged lesson, verdict, reason, warnings, Apply. Same behaviour as today.
- **Pill** — status only: success, danger, muted. Text always says the state; colour never carries it alone.
- **How Forge works — step rail** — `<ol>` of step buttons, each a 34px icon disc, the step name, its command, and "approve" when the step ends with an approval. Dashed disc and "only with UI" for a step that can be skipped. Selected: `--color-accent-soft` fill and accent border, `aria-current="true"`. Two parts: "Once per project", then the branch loop box (2px `--color-chart-2` border, 8% slate tint, heading "For each branch of the plan", "× each branch" pill, dashed return arrow labelled "next branch"). Loop text is ink or muted, never slate (slate fails 4.5:1 for small text). Arrow keys move between steps.
- **How Forge works — step sheet** — header (icon, name, command, "You approve" pill), purpose as a 15px lead, an at-a-glance row (things you do · skills that run · the file it makes), then folding sections: What you do and What runs open; Reads and writes, References, Concepts closed. Each section header shows its count. Skills keep their kind icon and label (Forge skill · Companion · Other skill · Written for you); the separate chip-colour legend goes.
- **Icons** — one line-icon set, inline SVG `<symbol>`s, 24px grid, 1.8 stroke, `currentColor`: one per step (scope target, architecture layers, design pen, build hammer, implement code, review magnifier, harvest sprout, pull request, adopt enter), per skill kind (Forge flame, companion plug, other skill puzzle, written-for-you file-pen), and per sheet section. Always next to a text label; `aria-hidden="true"`.
- **Help tab** — in this order: jump links to the sections · "Do this next" (built from current data: duplicates, companions behind, optional plugins behind their pin, escalations) · How Forge works (rail and sheet) · "How to" (closed folds: tidy the library, use another library, find a missing project, start and stop) · concern skills · the lessons library · all skills · "Words", one A–Z list. A word is defined once: the dashboard's own words in `dashboard/app.js`, all others in `references/explainer.json`. New data redraws only "Do this next", so the reader keeps their place. When the explainer does not load, the to-do list, the how-tos and the dashboard's own words still show.

## Layout

- Single column of cards, max width 1280px, centred. Page padding 24px.
- Floor order: checklist (when shown) → pipeline board → row of three (library 1.4fr · status 1fr · companions 1fr) → project detail when a card is selected.
- **Breakpoints:** ≥1100px as above. 700–1099px: board becomes 2×2, the row of three stacks to 1 + 2. <700px: board is one column per phase stacked, cards full width; the header tabs wrap to a second row (no tab hidden off-screen) and the header scrolls with the page; tables stack one block per row, each value beside its column name; nothing is wider than the screen.
- Density: medium. A board column shows up to 6 cards and then "+n more".
- **How Forge works:** ≥1100px rail 310px + sheet, side by side, the rail sticky while the sheet scrolls. 700–1099px: rail 260px. <700px: the rail stacks above the sheet; selecting a step scrolls to the sheet (instant under reduced motion).

## Motion

- **Lens weighting:** primary Emil (restraint), secondary Jakub (polish), selective Jhey (play) — only on the checklist step turning done. Because: SaaS-style dashboard, opened several times a day.
- **Durations:** hover and press 100–120ms · popover and project detail open 160–200ms · checklist step done 300ms, once · data refresh: no animation.
- **Easing:** enter `cubic-bezier(.2,.8,.2,1)` · exit `cubic-bezier(.4,0,1,1)` · no spring.
- **How Forge works:** selecting a step swaps the sheet with no animation (it is a click-to-read, many times a session); a folding section's chevron turns in 160ms; no height animation on fold.
- **Never animate:** tab switches, filter and search typing, poll updates (sync, Optimise progress), keyboard-initiated actions, chart redraws after a refresh.
- `prefers-reduced-motion: reduce`: every transition becomes 0ms. State changes still show by colour and text.

Motion stance: [you] (kept as is, 2026-12-23)

## Voice

Plain, short, second person, Simplified Technical English like Forge's other
text. Say what happened and the next step. Never blame the user.

- Hint: "Each project moves left to right. You approve every phase before the next one starts."
- Empty column: "No project in design. Design runs after you approve the architecture."
- Error: "Library pull failed. Showing the local copy. Press Refresh to try again."
- Optimise: "9 proposals. Nothing changes until you press Apply."

## Non-negotiables

- Tokens only: no hex literal outside `:root` in `style.css`.
- Contrast: body text 4.5:1 and UI glyphs 3:1 in both themes. Ember text on surface checked in both (`#f08a3c` on `#1f1f25`, `#b4530f` on `#ffffff`).
- Visible focus ring (2px `--color-accent`, 2px offset) on every interactive element. Project cards and chart bars that act as links are reachable by keyboard.
- Status is never colour alone: every pill and border has words.
- Every chart has its numbers as text next to it.
- Targets at least 32px high on desktop. This is a desktop tool, so 44px applies only under 700px.
- No emoji as icons, no gradients, no glow, no hover-scale, no stagger on static content, no pulsing except live status (Optimise running, sync pulling).
- No build step, no frontend framework, no chart library: inline SVG and CSS only (from the dashboard spec's anti-goals).
- All server text goes in through `textContent` (existing rule in `dashboard/app.js`).

## Review gate

Before a dashboard UI PR:

- Both themes at 1280, 900 and 390px wide, in a real browser.
- Accessibility floor: contrast, focus, keyboard path through tabs, board and Apply (`design:accessibility-review` when present).
- Motion audit against the Motion section (design-motion-principles audit mode).
- Reduced motion on: no transition runs.
- Existing dashboard tests pass (`tests/dashboard-*.test.ts`).
