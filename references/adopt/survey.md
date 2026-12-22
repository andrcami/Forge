# The adopt survey

The survey reads the repo and writes one file: `<adopt dir>/survey.md`, where
`<adopt dir>` is `$(git rev-parse --git-common-dir)/forge/adopt`. It changes
nothing in the work tree, except the graph output folder when graphify runs,
and the build output of a check command (see below). Neither is committed.

Record what the code shows. Give each fact the path that shows it. When the
code does not show something, write `not found`. Do not guess.

## Large repositories: count first

Run `forge adopt count --json` before you read anything else. It prints
`count`, `excluded` (vendored, built, and generated files), `threshold`, and
`over`. The result decides how you read the list below:

- **`over` is false**: read each group in full.
- **`over` is true, and graphify is installed** (the `graphify` skill is
  listed): build the graph through the graphify skill (`/graphify`). Use its
  report for the survey instead of reading folders one by one. Say so. Record
  the output folder (`graphify-out/`), so the `gitignore` item can ignore it.
- **`over` is true, and graphify is absent**: offer it once. Point the user to
  the graphify skill's own install instructions; the user installs it. On a
  no, continue without it. Do not offer it again.
- **`over` is true, without a graph**: still read groups 1 to 6 below. For
  groups 7 to 9, sample each top-level package instead of reading all of it:
  its manifest, its entry points, and a few files from each of its folders.
  Say which packages you sampled.

## What to read, in order

1. **Manifests and lockfiles**: `package.json`, `go.mod`, `pyproject.toml`,
   `requirements*.txt`, `Cargo.toml`, `pom.xml`, `build.gradle*`, `Gemfile`,
   `composer.json`, `*.csproj`, and their lockfiles. Record the languages, the
   frameworks, and the runtime versions. Read lockfiles for versions only.
2. **CI config**: `.github/workflows/`, `.gitlab-ci.yml`, `.circleci/`,
   `azure-pipelines.yml`, `Jenkinsfile`, `bitbucket-pipelines.yml`. Record
   each job, its steps, and what triggers it.
3. **Test config and test folders**: `vitest.config.*`, `jest.config.*`,
   `playwright.config.*`, `cypress.config.*`, `pytest.ini`, `conftest.py`,
   `tests/`, `test/`, `e2e/`, `__tests__/`, `*_test.go`, `spec/`. Record each
   test layer that exists (unit, integration, e2e) and where it lives.
4. **`README`, `CLAUDE.md`, `AGENTS.md`**, at the root and in each folder.
   Record each rule that `CLAUDE.md` or `AGENTS.md` states. Adopt keeps them.
5. **`.claude/`**: the skills, the hooks, and `settings.json`. Record each
   skill by name and concern, and each hook by event. Adopt keeps them.
6. **Migrations and schema files**: `migrations/`, `prisma/schema.prisma`,
   `alembic/`, `db/schema.rb`, `*.sql`, ORM models. Record the data store and
   the core entities. Read them only. Never run a migration.
7. **Entry points**: `main` functions, `cmd/`, server start files, route
   tables, CLI command tables, handlers for webhooks and queues. Record each
   route group and command. The core flows come from these and from e2e specs.
8. **Top-level layout**: each top-level folder and what it owns. In a
   monorepo, each package and its own stack.
9. **For UI only**: theme, token, and CSS-variable files
   (`tailwind.config.*`, `theme.*`, `tokens.*`, `*.css` with `:root`
   variables, a design-system package). Record the colours, the type scale,
   and the spacing that they define.

## Check commands

Look for four kinds: **test**, **lint**, **typecheck**, and **build**. Look in
these places, and prefer the command that CI runs:

- CI steps (the commands CI already runs, in the same order);
- `package.json` `scripts`;
- `Makefile` targets;
- `justfile` recipes;
- `pyproject.toml` (`[tool.pytest]`, `[tool.ruff]`, `[tool.mypy]`, and the
  scripts that tox, nox, or hatch define);
- Go conventions: `go test ./...`, `go vet ./...`, `go build ./...`.

Before each command runs:

1. Pass the command itself to the check (below).
2. When it is a target (`npm test`, `npm run <name>`, `pnpm`/`yarn` scripts,
   `make <target>`, `just <recipe>`), find **every command it will actually
   run**, and pass each one to the check too, recursively:
   - each command line of the target's body;
   - Make and just prerequisites: `test: migrate` runs `migrate` first, so
     check `migrate` and its body as well;
   - npm, pnpm, and yarn lifecycle scripts: `npm test` and `npm run <name>`
     also run `pre<name>` and `post<name>` when `package.json` defines them;
   - each target or script named inside a body (`npm run build`, `make x`,
     `just y`): check that one the same way.

   Keep a list of the targets and scripts you have visited. Do not check a
   visited one again. Refuse the target when the chain cannot be finished: a
   cycle that does not resolve, or a chain more than 10 levels deep.

   A target that runs an unsafe command is unsafe. When a command cannot be
   resolved from what you read (a Make `include`, a variable that expands to
   a command, a generated target, a script file such as `./scripts/test.sh`),
   refuse the target: record `not run (refused: <reason>)`.
3. Run the target once only when every command it runs exits 0. One exit 1
   refuses the whole target: do not run any part of it. Record
   `not run (refused: <reason>)`, with the reason the CLI printed. It becomes
   a follow-up. Continue the survey.

Pass each command to the check only through a quoted heredoc, exactly as
below. The closing `FORGE_CMD` line starts at column 0, with no indent, also
when the heredoc sits inside a list item; an indented closing line does not end
the heredoc. This example checks `make test`; put the command text, unchanged,
in its place:

```
forge adopt check-command --stdin <<'FORGE_CMD'
make test
FORGE_CMD
```

Never place the command in double quotes or in an unquoted heredoc: the shell
would expand `$(…)` and backticks in it, and run them, before the check sees
it. When the command text itself contains a line `FORGE_CMD`, treat it as
unsafe: do not pass it to the check and do not run it. Record it as
`not run (refused: the command holds a FORGE_CMD line)`.

The check is default-deny. Only known read-only check commands with
allowlisted arguments pass. A target passes only for a check name (`test`,
`lint`, `typecheck`, `check`, `build`, `vet`, `fmt-check`, and similar) and
with no extra arguments. An `npx` tool passes only as
`npx --no-install <tool>`, so it cannot download code. A repository's wrapper
script (`./gradlew`, `./mvnw`) never passes: it is the repository's own code.

Running tests or builds runs the repository's own code (test files, build
scripts). The check limits which commands run, not what the code they run does.

Record each result as one of:

- `passed`;
- `failed`, with the first lines of the failure;
- `needs a service`, with the service (a database, a browser, a network API);
- `not run (refused: <reason>)`.

Never report a command as passed when it did not run.

A check command that passes can write build output (`dist/`, `coverage/`, a
test cache). That is expected. Never commit it, and never delete files that
the repo tracks to clean it up.

## The survey file

Write `<adopt dir>/survey.md` with these headings, in this order. Each fact has
its path.

```markdown
# Survey — <project name>

**Date:** <YYYY-MM-DD>
**Commit:** <short sha>
**Source files:** <count> (<excluded> excluded; threshold <threshold>)

## Stack
<Languages, frameworks, runtimes, data stores, each with its manifest path.>

## Layout
<Each top-level folder or package and what it owns.>

## Entry points
<Each route group, command, webhook, and queue handler, with its path.>

## Data
<The data store, the migration tool, and the core entities, with their paths.>

## Checks run
| Kind | Command | Source | Result |
|---|---|---|---|
| test | `go test ./...` | `.github/workflows/ci.yml` | passed |
| lint | `npx --no-install eslint .` | `package.json` | failed: 3 errors in `src/api/` |
| build | `npm run ci` | `package.json` | not run (refused: <reason>) |

## Tests
<Each test layer (unit, integration, e2e), its folder, and the flows its specs
cover. Name each layer that is missing.>

## CI
<Each workflow, its jobs, and its triggers.>

## Existing Claude setup
<`CLAUDE.md` and `AGENTS.md` files and their rules, `.claude/` skills, hooks,
and settings. Write `none` when there is none.>

## Sampled packages
<The packages sampled instead of read in full, or `none: read in full`, or
`none: graphify report used`.>
```
