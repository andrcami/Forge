# Companion upgrade button — design

**Date:** 2026-12-24 · **Status:** draft for approval · **Branch:** `companion-upgrade`

## Intent

The dashboard's Companions tab shows each companion skill or plugin, the
version Forge was tested with, what is installed, and upstream's newest
release. When a companion is out of date, the Update column shows a command
that the user must copy into Claude Code. The user wants an **Upgrade button**
there instead, like the Install button on the Optional plugins card, so that
bringing a companion up to date is one click.

## Decisions made with the user

1. **Target: the tested version only.** Upgrade brings a companion to the
   release Forge's evals passed with (`tag`/`commit` in
   `references/companions.json`). It never moves to a newer, untested release.
   So the button shows only while the newest upstream release *is* the tested
   one. Because every step pins the tested tag explicitly (plugin
   marketplace `#<tag>`, skill `<repo>@<tag>`), a newer untested upstream
   release does not hide the button: Upgrade still aims at the tested one.
3. **Plugins re-pin their marketplace to the tested tag.** Today
   `taste-skill` is pinned to `#v2.5.1` and `ui-ux-pro-max-skill` to
   `#v2.15.0`, so a marketplace update can never reach a newer tested tag; and
   upstream main is past the tested release for 4 of 5 companions, so an
   unpinned update lands on untested code. Upgrade therefore removes the
   marketplace, adds it again at `repo#<tested tag>`, checks the checkout is at
   the tested commit (as Install does for optional plugins), then installs the
   plugin. The user accepted that this rewrites the marketplace entry and that
   the plugin is briefly uninstalled between remove and install.
2. **Approach 3′: the existing commands, as fixed argument lists.** Plugins and
   skills get a button. Its steps are stored in
   `companions.json` as argument arrays and run without building a shell
   string from data (security skill, child processes row).
4. **A button on every companion that is not current.** The user asked for
   this after seeing that the first draft left superpowers and
   design-motion-principles without one. States `behind` and `unknown` get
   **Upgrade**; `missing` gets **Install** (the same steps).

## Goals

- One Upgrade button per out-of-date companion, plugins and skills.
- After the run, say plainly whether the companion is now at the tested
  version, or still behind and why (for example, the marketplace offers an
  older version).
- `forge companions upgrade <name>` does the same from the CLI, as
  `forge optional install <name>` does for optional plugins.

## Non-goals

- Upgrading to a release newer than the tested one.
- Moving a `newer` companion back to the tested version (a downgrade). No
  button for `newer`.
- Automatic or background updates. The SessionStart companion check stays
  read-only.
- Changing which marketplace a plugin comes from. superpowers stays on
  `claude-plugins-official` (the user's choice), so it does **not** re-pin:
  its `upgrade` is `{ "update": true, "marketplace": "claude-plugins-official",
  "plugin": "superpowers@claude-plugins-official" }`, which runs
  `claude plugin marketplace update claude-plugins-official` then
  `claude plugin update superpowers@claude-plugins-official`. While that
  marketplace offers an older version, the result says so ("still behind").

## Anti-goals (a failure even if it works)

- Any text from the request reaching a command line.
- A button that reports success while the installed version is not the tested
  one.
- Running `/plugin …` slash-command text or the human-readable `update` hint.

## Data: `references/companions.json`

Each companion gains an `upgrade` field. The human-readable `update` hint
stays as it is (the CLI and the SessionStart hook print it).

```json
{ "name": "taste-skill", "kind": "plugin", ...,
  "upgrade": { "marketplace": "taste-skill", "plugin": "taste-skill@taste-skill" } }

{ "name": "archify", "kind": "skill", "skill": "archify", ...,
  "upgrade": { "skills": "1.9.0" } }
```

- Plugin: `upgrade.marketplace` and `upgrade.plugin` name what to re-pin and
  install. The steps are built from the entry's own fields, not from the
  request: `checkPin` (`git ls-remote`: the tag still names `commit`, no
  branch of that name) → `claude plugin marketplace remove <marketplace>`
  (a "not found" failure is skipped) → `claude plugin marketplace add
  <repo>#<tag>` → the checkout HEAD must equal `commit` (`gitCheckoutHead`)
  → `claude plugin install <plugin>`. All through the existing `RunCli` (no
  shell). Reuse `installOptional`'s pin and checkout checks rather than copy
  them.
- Skill: `upgrade.skills` is the pinned version of the `skills` package.
  Steps, all from the entry's own fields: `checkPin` (as for plugins), then
  `git clone --no-checkout --filter=blob:none https://github.com/<repo>.git
  <npxDir>/checkout/<skill>`, `git checkout --detach <commit>`, and
  `git rev-parse HEAD`, which must equal the tested commit (else stop, install
  nothing). Then, from `npxDir`, `npx skills@<version> add ./checkout/<skill>
  --skill <skill> -g -a claude-code -y` installs that checkout to
  `~/.claude/skills`. The checkout is removed afterwards, also on failure. This
  installs the tested commit, not whatever the tag names by then.
- A unit test checks every entry: a plugin's `upgrade.plugin` ends in
  `@<upgrade.marketplace>`; a skill's
  `upgrade.skills` is a plain version number.

## Running the steps

- **Plugins:** `deps.runCli` (the `claude` runner already used by Install).
- **Skills:** `git` through `gitRunner` (no shell, 5 minutes a call) and
  `npxRunner`: `spawn('npx', args)` with `cwd` = `~/.claude/forge/npx` (a
  user-only folder with its own `package.json`), `withNoCwdExe()` env,
  `windowsHide`, 2 minutes. On Windows npm's `npx-cli.js` runs through node when
  it is found; otherwise `npx.cmd` runs with `shell: true`. The arguments are
  fixed text from the reference file, with no request data. Both are injected
  like `runCli`, so tests pass fakes.
- One upgrade or install at a time: the server's existing `installing` lock is
  shared (409 while another runs).
- Stop at the first failing step and return its output.

## After the run

Read the companion's status again (`companionRows`). Answer:

- `current` → "Now at <tag>. Start a new Claude Code session to load it."
- `newer` → a warning, never success: "Now at <installed>, newer than the
  tested <tag>."
- still `behind` → "Ran the upgrade, but <name> is at <installed>, not the
  tested <tag>." plus the step output (for superpowers, the marketplace still
  offers the older version). Not an error: the steps ran; the result is
  reported honestly.
- `unknown` (a skill whose SKILL.md has no version) → "Installed <repo>@<tag>.
  The installed version cannot be read, so the dashboard cannot confirm it."
  Never "now at <tag>".

## Server and CLI

- `POST /api/companions/upgrade` with `{ name }`. The name selects an entry;
  404 for an unknown name or one without `upgrade`; 503 when the needed runner
  is missing (no `claude` CLI, or no `npx`); 409 while another install runs;
  502 when a step fails. Token, Host and 127.0.0.1 rules as for every `/api`
  route (D3).
- `forge companions upgrade <name>` runs the same function and prints the
  same result.

## Dashboard

The Update column becomes the action column:

- state `behind` or `unknown` → **Upgrade**; state `missing` → **Install**
  (`Upgrading...` / `Installing...` while it runs). Shown when the entry has
  `upgrade`, the runner is available, and (for an installed companion) the
  installed copy is the one the steps replace (plugin: installed key equals
  `upgrade.plugin`; skill: `where` is under `~/.claude/skills`).
- state `newer` or `current` → nothing.
- no runner available → the copy command, as today.
- After a run, a result row under the companion (as the Optional plugins card
  does), then the overview is fetched again so the State and Installed columns
  update.

The button does not wait for the latest-release lookup: the target is the
tested tag, not the newest release.

## Tests

- Unit: the `companions.json` check above; the upgrade function with fake
  runners (plugin steps in order, skill args unchanged, stop on failure,
  "still behind" result); the server route (404, 409, 503, 502, 200) with
  fakes; the CLI command.
- e2e (`e2e/ux/companions-upgrade.spec.ts` or an addition to
  `optional.spec.ts`): the Upgrade button by keyboard; the row after an
  upgrade (now current, and still behind) in both themes at 1280/900/390 with
  axe. The upgrade answer is faked, **and so is the overview fetched after it**
  (library lesson `fake-followup-fetch-after-action`).
- By hand, once, against a temp HOME: a real plugin upgrade and a real skill
  upgrade.

## Constraints

- `references/` is digested: a full eval run before merge.
- Version: minor bump, all three files (D6).
- Explainer text: if `references/explainer.json` describes companion updates,
  keep it in step (D7).

## Calls made by the designer (not asked of the user)

- `missing` gets an Install button with the same steps; `newer` gets none
  (going back would be a downgrade).
- A skill gets a button only when its copy is in `~/.claude/skills`, where
  `-g -a claude-code` writes; a project or `.agents` copy would shadow it.
- Marketplace names are fixed in the data; the button hides when the
  installed plugin comes from another marketplace.
- A `newer` result is a warning, not success.
- superpowers updates through its marketplace instead of re-pinning, to keep
  the user's choice of the official marketplace.

## Left to the builder

- File layout of the new runner (`src/companions.ts` or a small
  `src/npx.ts`), and exact wording of result messages (Simplified Technical
  English).
- Whether the e2e checks live in a new spec or extend `optional.spec.ts`.
