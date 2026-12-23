---
origin: adopted
---

# DESIGN.md — Forge dashboard

<!-- Written by /forge:design. Token, rule, and rationale live together here so an
     agent can make its next decision and stay on-system in a case this file never
     covered. -->

**Date:** 2026-12-19 (as-built record by /forge:adopt, 2026-12-23)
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
- **Tabs** — Floor · Lessons · Companions · How Forge works · Settings · Help. [repo] `dashboard/app.js:80` One selected state: `--color-surface-2` fill. Keyboard: arrow keys move between tabs (`role="tablist"`).
- **Getting started checklist** — four steps, each done or not **from real data**, never from clicks: (1) projects found (2) a project has `docs/forge/state.json` (3) project or library lessons exist (4) no near-duplicate pairs left. Progress ring shows done/4. "Hide" stores the choice in `localStorage`. It comes back by itself only while there are no projects at all.
- **Section hint** — one line under a card title, 2px ember rule on the left, muted text. Says what the section is and what to do. Every card has one, at most one.
- **Pipeline board** — four columns: scope, architect, design, build. Header shows the phase number, name and count. An empty column shows a dashed box with one line about that phase. Repos with no Forge state (`no-state`, `no-forge`) go in a fifth, collapsed lane "Not on Forge (n)" under the board, not in a phase column.
- **Project card** — name, size class, UI flag, lesson count. Escalation: `--color-danger` border plus "sent back from <phase>". Missing or unreadable: muted, with the reason. Click or Enter opens the project detail below the board (diagrams · graph · report · lessons, as today).
- **Library card** — total, growth line (lessons added per week, from evidence dates), and the Optimise action with "Claude proposes; you Apply."
- **Status ring** — donut of confirmed / observed / retired, with the numbers as text under it. The chart never stands alone.
- **Companion list** — name and status pill. On the Companions tab, a full table with tested/installed/latest and the copyable update command.
- **Proposal card** (Optimise) — sources side by side, merged lesson, verdict, reason, warnings, Apply. Same behaviour as today.
- **Pill** — status only: success, danger, muted. Text always says the state; colour never carries it alone.
- **Help tab** — "Do this next" (built from current data: duplicates, companions behind, escalations), a glossary (lesson, observed, confirmed, retired, library, project lesson, harvest, companion, phase, size class, escalation), and "Not seeing a project?" with `forge projects roots add <folder>`.

## Layout

- Single column of cards, max width 1280px, centred. Page padding 24px.
- Floor order: checklist (when shown) → pipeline board → row of three (library 1.4fr · status 1fr · companions 1fr) → project detail when a card is selected.
- **Breakpoints:** ≥1100px as above. 700–1099px: board becomes 2×2, the row of three stacks to 1 + 2. <700px: board is one column per phase stacked, cards full width, header tabs scroll sideways.
- Density: medium. A board column shows up to 6 cards and then "+n more".

## Motion

- **Lens weighting:** primary Emil (restraint), secondary Jakub (polish), selective Jhey (play) — only on the checklist step turning done. Because: SaaS-style dashboard, opened several times a day.
- **Durations:** hover and press 100–120ms · popover and project detail open 160–200ms · checklist step done 300ms, once · data refresh: no animation.
- **Easing:** enter `cubic-bezier(.2,.8,.2,1)` · exit `cubic-bezier(.4,0,1,1)` · no spring.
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
