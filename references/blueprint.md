# The blueprint

Forge's phases and the rules between them are data: `references/blueprint.json`.
The `forge` CLI reads it, so every phase checks the same rules:

| Command | What it does |
|---|---|
| `forge flow` | each stage, in run order, with its status: approved, skipped, ready, waiting, or parked |
| `forge flow next` | the stage to run next |
| `forge flow --mermaid` | the graph as a Mermaid flowchart, marked with this project's progress |
| `forge flow check` | validates the project's `docs/forge/blueprint.json` |
| `forge gate <stage>` | exit 0 when the stage may run now; otherwise, why not |
| `forge approve <stage>` | stamps the approval in `docs/forge/state.json`, after the person says yes |
| `forge approve <stage> --gate <name> [--note "<text>"]` | records the answer to one gate |

The idea comes from the [Open Factory Spec](https://github.com/warpdotdev/open-factory-spec)'s
blueprints (stages, transitions, human gates). It is not that format: Forge's
transitions are conditions on the project's size class and UI, not prose.

## Forge's stages

```mermaid
flowchart TD
  start((start)) --> scope
  scope --> architecture
  scope --> design
  architecture --> design
  scope --> build
  architecture --> build
  design -. UI in scope .-> build
  build --> finish((end))
```

- `architecture` is skipped for a `throwaway`.
- `design` is skipped for a `throwaway`, and when the scope has no UI.
- A requirement on a skipped stage is met.
- `build` ends without an approval: the plan is its handoff.
- An open escalation parks the project. Only its `owner` may run, and approving
  the owner closes it.

## A project's own blueprint

A project can extend Forge's blueprint with `docs/forge/blueprint.json`. Commit
it: it is part of how the project is built.

```json
{
  "version": 1,
  "stages": {
    "threat-model": {
      "prompt": { "file": "docs/forge/stages/threat-model.md" },
      "outputs": ["docs/forge/threat-model.md"],
      "requires": ["architecture"],
      "skip": [{ "when": { "sizeClass": ["throwaway", "tool"] }, "reason": "only a product gets a threat model" }],
      "gates": { "security-signoff": { "prompt": "Does the security owner accept the residual risks?" } }
    },
    "architecture": {
      "gates": { "schema-signoff": { "prompt": "Does the data owner approve the schema?", "when": { "sizeClass": ["product"] } } }
    },
    "build": { "requires": ["threat-model"] }
  }
}
```

In this example, the threat-model prompt runs STRIDE over each trust boundary
in the project's `security` skill, per `references/security/frameworks.md`.

**New stages** need a `prompt`: inline text, or `{ "file": "<path in the
project>" }`. They run with `/forge:stage <name>` unless `command` says
otherwise. Optional: `outputs`, `requires`, `skip`, `gates`, and
`"approval": false` for a stage nothing waits for.

**Forge's stages** take only additions: `requires` (appended) and `gates`
(new names). A project cannot remove a requirement, skip, or gate that Forge
declares, or change a Forge stage's command. What Forge guarantees holds in
every project.

**Conditions** (`when`) test the project's state: `sizeClass` (a list of
`throwaway`, `tool`, `product`) and `hasUI` (`true`, `false`, or `null`). All
the fields given must hold. A gate or requirement without `when` always applies.

**Rules** that `forge flow check` enforces: names are lower-case letters, digits
and dashes, and not `start` or `end`; every requirement names a stage that ends
in an approval; the requirements form no cycle; a prompt file exists inside the
project; unknown keys are errors.

**Gates** are human sign-offs inside a stage. `forge gate <stage>` lists the
ones that apply. Each must be answered with `forge approve <stage> --gate
<name>` before `forge approve <stage>` succeeds. Answers are kept in
`state.json` under `gates`.
