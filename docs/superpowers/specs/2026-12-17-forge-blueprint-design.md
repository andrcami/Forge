# Forge blueprint — design

Date: 2026-12-17. Status: implemented in 0.17.0.

## Why

Forge's phase rules lived in two places that could drift: prose in each phase
skill ("refuse to run if …", "Next: …") and `assertPhaseAllowed` in
`src/state.ts`, which no skill called. A project could not add a step of its own
(a threat model, a schema sign-off) without editing Forge.

The [Open Factory Spec](https://github.com/warpdotdev/open-factory-spec) solves
the same problem for agent factories with *blueprints*: stages, transitions,
and human gates, declared as data. This brings that idea into Forge, scaled to
one project in one session.

## What

- `references/blueprint.json` — Forge's stages (scope, architecture, design,
  build) with their commands, outputs, requirements, skip conditions, and
  gates. Conditions test `sizeClass` and `hasUI` only.
- `docs/forge/blueprint.json` in a project — optional; extends Forge's.
  New stages need a prompt and run through `/forge:stage <name>`. Forge's own
  stages accept only *added* requirements and gates: a project can make Forge
  stricter, never looser.
- `src/blueprint.ts` — parse, extend, validate (unknown keys, unknown stages,
  cycles, requirements on a stage without an approval, prompt files outside the
  project), evaluate against `state.json`, approve, draw as Mermaid.
- CLI: `forge flow [next|check] [--json|--mermaid]`, `forge gate <stage>`,
  `forge approve <stage> [--gate <name>] [--note <text>]`. None needs the lesson
  library.
- The phase skills call `forge gate` before they start, `forge approve` on the
  person's yes, and name the next stage from what it prints.

## Decisions

- **Conditions, not prose transitions.** OFS lets an agent judge transitions
  written in natural language. Forge's transitions depend on two recorded
  facts, so they are evaluated by code and tested. Judgment stays where it was:
  in the phases, which escalate.
- **An escalation lets its owner run.** Before, an open escalation blocked every
  phase, while the scope skill said scope should run to resolve one. Now only the
  owner may run, and `forge approve <owner>` closes the escalation.
- **Gates are answered one by one**, recorded in `state.json` under `gates`,
  and a stage with an unanswered gate cannot be approved.
- **Build ends without an approval.** Nothing may require it; a project stage
  that should follow build belongs in the plan, not the blueprint.
- **JSON, not YAML**, like `state.json` and `.forge.json`: no new dependency.

## Not in this change

OFS scorers (LLM-judge rubrics on phase output, feeding harvest) and benchmarks
(samples pinned to commits, compared across models). Candidates for later.

## Evals

New sample `partner-keys`: a seed blueprint adds a `threat-model` stage before
build, a gate on it, and a gate on architecture. It checks the gates are asked
and recorded, the stage follows the project's prompt, and build still runs.
The checker accepts `stage:<name>` phases.
