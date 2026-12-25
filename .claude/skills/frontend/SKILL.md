---
name: frontend
description: "Frontend standard for Forge's dashboard — plain HTML, CSS and JS with no framework or build, the /api contract with its token, and safe rendering. Use when changing dashboard/ (index.html, app.js, style.css)."
---

# Frontend standard

Settled by the architecture decision (`docs/forge/architecture.md`) and
`DESIGN.md`. Do not re-litigate these in code.

## Binding rules

- No build step, no frontend framework, no chart library: plain JS, inline
  SVG and CSS. (`DESIGN.md` Non-negotiables)
- Put all server-provided text in through `textContent` (the `h(...,{text})`
  helper). Never `innerHTML` with data. (`dashboard/app.js:3`)
- Send the session token on every `/api` call (`x-forge-token`); never put it
  in a URL other than the `/files/` path. (architecture D3)
- No web fonts or network fetches outside the local server: the page opens
  offline. (`DESIGN.md` Type)
- Look and motion follow the `design-system` skill.

## Boundaries

- **Owns:** `dashboard/index.html`, `dashboard/app.js`, `dashboard/style.css`.
- **Contracts:** the server's `/api/*` routes (`src/dashboard/server.ts`,
  owned by `backend`). Tabs: floor, lessons, companions, settings, help
  (`TABS` in `dashboard/app.js`). The explainer, on the Help tab, is fetched once per page load
  from `/api/explainer`.

## Commands

- Run it: `npm run forge -- dashboard` (opens `http://127.0.0.1:<port>/?t=<token>`)
- Dashboard tests: `npx vitest run tests/dashboard-*.test.ts tests/explainer.test.ts tests/icons.test.ts`
- Browser checks (the design-system review gate): `npm run e2e` (Playwright, `e2e/`)
- Full check: `npm run verify`

## Reference

- `DESIGN.md` — binding look and behaviour.
- `docs/superpowers/specs/2026-12-17-forge-dashboard-design.md`,
  `docs/superpowers/specs/2026-12-22-forge-explainer-design.md`.

## Lessons

<!-- Filled by forge-harvest. Each line: the rule, then a one-clause source.
     Write the rule in Simplified Technical English: a command verb first,
     20 words or fewer, active voice (Forge's references/writing/ste.md).
     Prune stale lines in the same pass as you add new ones. -->

Project lessons:

- Take a step's skip flag from its own `skip` rules; a `requires.when` belongs to the edge, not the step. (explainer-ux: Build showed "only with UI")
- Build a count in UI text from the list it counts, not as a fixed word. (review f3d7d50: "These four steps")
- Wrap every dashboard table with `tableWrap()`: it sets the column labels and ARIA roles that the stacked layout under 700px needs. (fix-390-overflow)
- Put the content of a table cell in one child element; under 700px the cell is a grid. (live-upgrade-panel)
- Keep the scroll position of a live box on its data, not on the element; a re-render replaces the element. (live-upgrade-panel)
- Set the scroll margin for both header states: sticky from 700px, static below. (review 38ad36e: jump links stopped too low on phones)

Rules (confirmed in the library):

- Set a connect timeout and a receive timeout on every HTTP client. (library: http-clients-need-connect-timeout)

Suggestions (observed once; not yet rules):

- Suggestion (observed): Hide the panel of a closed `<details>` menu with `display: none` when the panel is absolutely positioned. (library: closed-details-panel-overflows-page)
- Suggestion (observed): Use padding on the items, not `gap` on the row, in a CSS marquee that moves by `translateX(-50%)`. (library: css-marquee-padding-not-gap)
- Suggestion (observed): Use `minmax(0, 1fr)` for a grid track that holds long text with no break points. (library: css-grid-track-minmax-zero)
- Suggestion (observed): Calculate years of experience from the start date of the first role. (library: derive-tenure-from-dates)
- Suggestion (observed): Call `element.click()` again from a new task (`setTimeout`), not from a promise that can resolve at once. (library: dom-click-ignored-during-click-dispatch)
- Suggestion (observed): Make Enter in a game chat box send the message and return the keyboard to the game. (library: game-chat-enter-sends-and-returns-focus)
- Suggestion (observed): If the server sends no snapshots while nobody moves, add a hold sample at the last position one interval before the first new snapshot. (library: interpolation-hold-sample-after-idle-gap)
- Suggestion (observed): Load the Turnstile script when the form comes near the viewport, not with the page. (library: lazy-load-turnstile-script)
- Suggestion (observed): Add an opt-in diagnostics overlay before you change netcode for a player report of lag. (library: netcode-measure-with-overlay)
- Suggestion (observed): Do not put a labelled canvas visual behind the hero text on phones. (library: no-labelled-canvas-behind-hero-text-on-phones)
- Suggestion (observed): After each task that changes a rendered screen, open the built app in a real browser and look at it before you accept the task. (library: open-ui-in-browser-after-each-ui-task)
- Suggestion (observed): Do not set `break-inside: avoid` on a block that can be longer than a page. (library: print-css-avoid-break-on-long-blocks)
- Suggestion (observed): When a lazy-loaded module subscribes to a WebSocket that is already open, keep the session-start messages and replay them to each new listener. (library: replay-socket-messages-to-late-listeners)
- Suggestion (observed): Do not add a scripted import after the last line that starts with `import`. (library: scripted-import-insert-multiline)
- Suggestion (observed): Plan how a new service worker version will take control after each PWA deploy. (library: service-worker-serves-stale-after-deploy)
- Suggestion (observed): Show the start and the end of each item when a date filter selects by overlap. (library: show-full-range-under-date-filter)
- Suggestion (observed): Send an input to the server at once, or within a very short delay (50 ms or less), when client prediction applies that input at once. (library: throttle-input-matches-prediction)
- Suggestion (observed): Add `toolparamdescription="Spam check. Always leave this empty."` to each honeypot field when a form has WebMCP annotations. (library: webmcp-label-honeypot-fields)
