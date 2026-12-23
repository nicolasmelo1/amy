---
name: amy-workflow
description: >-
  Design a new amy workflow, or change one that exists, by being interrogated
  one question at a time until the shape is settled, then write it as its own
  package. Use when somebody describes a routine they want amy to drive (an
  on-call week, a review rotation, a private process at work), asks to add or
  edit a workflow, or when an existing workflow keeps doing the wrong thing at
  one step. Covers the interrogation, MAD (Mermaid, Act, Decide), step-first
  authoring, what a workflow declares, and its walkthrough test.
version: 3.0.0
platforms: [macos, linux]
metadata:
  hermes:
    tags: [amy, workflow, plugin, design, state-machine]
    related_skills: [amy, amy-show-me, amy-status]
---

# Designing a workflow

A workflow is **yours**. Start with a directory under `~/.amy/workflows`, where
it runs before you edit it and stays private as long as the process does.
Publishing it as a package is a later choice, not the price of using amy.

```sh
amy workflow new oncall
amy workflow check oncall
```

The new command writes `~/.amy/workflows/oncall`: a complete TypeScript npm
package with `workflow.mmd`, `decide.ts`, `actions.ts` and an `index.ts` that
joins them in one `defineWorkflow` call. This is a starting scaffold, not a
requirement to write a decision and an action for every state. Prefer `steps`
when editing it into the person's workflow. Node runs `index.ts` from there
unbuilt (22.18 or later), and
`npm run build` compiles `dist/` for anything that installs it into
`node_modules`, where Node will not run TypeScript.
`check` drives that lifecycle against its stub world before it touches real
work.

**The shape is a diagram the person owns.** `workflow.mmd` beside the
workflow is an ordinary Mermaid `stateDiagram-v2`: it renders on GitHub and
in Obsidian with nothing installed, and amy reads the states, where work
starts, waits and ends from it when the workflow mounts. It is not optional:
a workflow with no `workflow.mmd` beside it is refused at mount, and no
workflow declares its states in code. One drawn somewhere else becomes a
workflow that mounts:

```sh
amy workflow new oncall --from oncall.mmd
amy workflow check oncall   # lists each decision not written yet, and each arrow not walked
```

amy reads `[*] --> S` (the start, once), `S --> [*]` (an end), `A --> B` and
`A --> B: label` (prose on ordinary edges, outcome names on step and call
edges), and classes including `step`, `call`, `waiting`, `attention` (waits on
the person whose work it is), `anywhere` (any nonterminal state may move
there), `returns` (leaves to the state the record came from), `verified` and
`sendsBack`.
Draw parallel calls as lanes between `state NAME <<fork>>` and
`state NAME <<join>>`; composite states, `<<choice>>` and Mermaid concurrent
regions are refused. When the process becomes useful to more than one
machine, give it a scoped name, drop the `private` flag the scaffold wrote, and `npm publish` in
that directory; nothing needs to move.

## How this skill runs

**One question at a time.** Not a list, not a form. Each question carries the
answer I would give and why, so the cheap move is agreeing and the expensive
move is the one you think about.

**Each round ends by editing the diagram.** After every answer, change
`workflow.mmd` (or the draft diagram before any file is written)
and show it as a diff against the round before, so the cost of an answer is
visible at the moment it is given, not at the end. Then choose how each
state runs, starting with steps and calls before writing custom decisions. Draw every automatic move in the diagram. A move it does
not authorize fails the check, naming both ends.

**Stop when nothing is left assumed**, not after N questions. If a question
cannot be answered without seeing the thing run, say so and stop asking it:
that one needs a prototype, not a decision.

Write no files until the shape is settled and the person says go.

### The shape of a round

> **Q3: the ceiling.** When the check comes back red, does the agent get
> another go, or does it come to you?
>
> Two other workflows here bound this with `attempts` and give up after a
> handful, because an agent that could not fix it in three tries usually
> cannot fix it in ten and the tries cost money.
>
> ➡️ **I'd say: three tries, then announce and wait.** You are on call when
> this runs, so the failure mode to avoid is a machine burning quota at 3am
> on something it will not solve.

```diff
 stateDiagram-v2
     [*] --> paged
     paged --> triaged
     triaged --> acting
     acting --> resolved
+    acting --> stuck: three failed tries
     resolved --> [*]
+    class stuck attention
```

Then the next question, which is now *"what does `stuck` do: comment on the
incident, or page a human?"*, because the answer created it.

## What to ask about, in this order

Later questions only make sense once the earlier ones are settled, so this is
the frontier, not a checklist.

1. **What starts a piece of work?** Something in a tracker, a file dropped in
   a directory, a schedule, a webhook already writing to disk. This is
   `discover`, and it decides whether the workflow needs a tracker at all.
2. **What is the last state, and how do you know it happened?** Working
   backwards from *done* stops a machine that never finishes.
3. **What are the steps between?** Name them as states. Five is usually
   plenty; a workflow with twelve is two workflows.
4. **Which steps wait on somebody else?** A wait is not a failure: it is a
   state that makes no move until the world moves. These get `class S waiting`
   in the diagram (`attention` when it is the owner being waited on), and they
   are why the loop can be cheap.
5. **What does each state actually do, and what outcomes can it report?**
   Look for a mounted operation first (`amy contract`), then a step with a
   custom action, or a call to a workflow that already owns the lifecycle.
   Write a custom decision only when these do not express the behavior.
6. **What happens when a step fails, and how many times?** The ceiling.
7. **Who gets told, and when?** Silence is a real answer for a workflow that
   only runs on your own machine.

## Editing one that exists

Same interrogation, different first move: **read the workflow first and show
it back**, then ask what is wrong with it. The questions are about the delta.

```sh
amy workflow list                          # what is configured, and what it holds
amy --workflow oncall status               # where its work stands right now
```

Then find its directory (`workflows.<name>.workflow` in `~/.amy/config.yaml`)
and read its `workflow.mmd` (`amy workflow export <name>` prints it), `steps`,
`calls`, `decide` and `actions` before asking anything. Two rules for an edit:

- **A state that has records in it cannot simply disappear.** Ask what happens
  to the work sitting in it: migrate it to the nearest state, or drain it
  first. A record whose `state` no longer exists is a record the machine will
  refuse to load.
- **Renaming a state is deleting one and adding another.** Same question.

Re-run the walkthrough test and `amy workflow check` after every edit. They
catch the state you forgot to connect, and the move the diagram does not draw.

## The three pieces: MAD

amy holds every workflow to one anatomy, **Mermaid, Act, Decide**
(`docs/concepts/mad-and-bep.md`):

| Piece | File | What it says |
| --- | --- | --- |
| Mermaid | `workflow.mmd` | where work can go |
| Decide | `decide.ts` or generated from `steps` | where this piece of work goes next, pure |
| Act | `actions.ts` or a bound operation | what happens in the world, through mounted capabilities |

### Prefer steps

For each state, choose the least custom code that expresses the agreed behavior:

1. **`operationStep` first.** If a mounted value operation does the work,
   bind it by id. Inspect its input, output, errors and writes. Pin its
   contract fingerprint, map inputs with literals or JSON Pointers and
   declare the outcome labels. Use an optional classifier for a finite
   decision over validated output; without one, success is `OK`.
   Business errors use their exact codes. Do not invent an operation,
   fingerprint or unsupported predicate.
2. **`step` with a custom action.** If no operation fits, write one action
   and let it report a finite outcome. Declare `step({ action, outcomes })`
   and put the routing in Mermaid, not in the handler. Use scoped ports.
3. **`decide` and `actions` by hand.** Use them when the next move depends
   on external observations, waits, policy, joins or logic a finite
   outcome or classifier cannot express. Explain why a step is insufficient.

Reuse an existing lifecycle through `call` rather than recreating it as
either a step or a manual decision. Do not wrap a whole workflow in one
operation merely to avoid writing Decide. Mixed workflows are valid.

For example, an action that builds a branch reports `passed` or `failed`:

```mermaid
stateDiagram-v2
    [*] --> BUILD
    BUILD --> DONE: passed
    BUILD --> REFUSED: failed
    DONE --> [*]
    REFUSED --> [*]
    class BUILD step
```

```ts
import { defineWorkflow, step } from "@amykit/core";

export const plugin = defineWorkflow({
  name: "build",
  configSchema: {},
  policy: {},
  needs: {},
  record: () => ({}),
  observe: async () => ({}),
  steps: {
    BUILD: step({ action: "build", outcomes: ["passed", "failed"] }),
  },
  decide: {},
  actions: {
    build: async (_scope, work) => {
      // Replace this fixture with the scoped build action.
      work.outcomes.build = { outcome: "passed" };
    },
  },
});
```

The first look runs the action and saves its outcome for the visit. The
next look takes the labelled edge without running the action again.
Returning to the state starts a new visit. The guarantee starts when the
fold has been saved; a crash between the effect and the fold can repeat it.
Each declared outcome needs exactly one drawn edge, and every outcome edge
must be declared. A step has no manual decision for its state. Terminal
states without explicit decisions settle. A workflow with steps is managed:
an undrawn automatic move is refused before its effects.

For a real operation binding, copy the shape in
`examples/workflow-look-check/src/steps.ts` and its tests. Keep the authored
fingerprint literal and review the contract when it changes. The operation's
validation, write grants and agent budget still apply.

**Handwritten Decide is pure.** Each decision takes the record, a snapshot
of the world and the policy, and returns what should happen. No I/O, clock
or randomness. Supply a key for every drawn state that needs a handwritten
decision; steps, calls, forks and implicit terminal states do not need one.
A key for an undrawn state is refused. `notWritten()` is a scaffold
placeholder, not an implementation.

A decision returns one of four: `act` (do these, stay here, look again
straight away), `advance` (move to that state, doing these on the way; the
diagram must draw the arrow), `wait` (nothing until the world moves),
`settled` (terminal, queue nothing). `before` and `after` are the rules for
every state, wrapped around the state's own decision.

**Everything impure takes the `scope`.** `discover` (what work exists),
`observe` (the world, before deciding), each entry of `actions`, and
`remember` (folding what the actions produced into the record) all receive the
scope: `scope.ports` (exactly what `needs` asked for, typed), `scope.config`,
`scope.policy`, `scope.checkouts`, `scope.ctx`, and `scope.announce(text)` for
a word to the operator that must not fail the action. Write them against the
scope directly. Do not build a runtime object from the ports and route the
pieces through it: the framework already hands every piece what it needs.

`remember(scope, record, outcomes, observation, moved, decision, now)` is
handed a record that has **already moved**: `record.state` is where the work
is going. Where it came from is `moved.from`, and `moved` is `null` when the
decision did not advance. Anything remembered about a transition is folded
from `moved`, never from `record.state`.

## What a workflow declares

```ts
// index.ts
import { defineWorkflow, port, optional, type Harness, type Notifier, type Worktree } from "@amykit/core";
import { decide } from "./decide.js";
import { actions } from "./actions.js";
import type { Pager } from "./ports/Pager.js";

export const plugin = defineWorkflow({
  name: "oncall",
  configSchema: {
    // Every policy number is a setting too, with the same default: the mount
    // refuses a policy key the schema does not declare.
    "policy.maxAttempts": { type: "number", default: 3, description: "how many tries before it comes to you" },
  },
  policy: { maxAttempts: 3 },
  needs: { pager: port<Pager>(), agent: port<Harness>(), notifier: port<Notifier>(), worktree: optional<Worktree>() },
  record: () => ({}),
  discover: ({ ports }) => ports.pager.open(),
  observe: ({ ports }, work) => ports.pager.read(work.id),
  decide,       // only states that need a handwritten decision
  actions,      // { page: ({ ports }, work, effect) => ports.pager.page(effect.text) }
});
```

No `states`, `waiting`, `terminal`, `plan` or `runtime`: the first three are
the diagram's, and a single `plan()` with a runtime beside it is no longer
accepted. Nor is a raw plugin calling `registry.workflow` by hand: amy mounts
a workflow only through `defineWorkflow` with its diagram beside it.

`needs` is the workflow's own: it names exactly the ports it uses, so a mount
missing one is refused at boot by name and `amy doctor` can say what is
absent. An action may also be `{ port, method }` when a mounted port already
does it; its answer lands in `outcomes` under the action's name. The mount
refuses a key with nothing behind it, a port nothing mounted, a method the
port lacks, or one its port did not mark with `acceptsAction`: at boot, by
name. A decision that emits a name `actions` lacks is refused before any of
its actions run.

`extend` registers other capabilities in the same call: a queue, a port of
its own, or a harness switched on by config.

## Compose what is mounted

A state can run an operation a plugin already offers instead of an action you
write. The binding is data: the operation's id, the contract fingerprint it was
written against, where each input comes from, and the outcomes the diagram
routes. `amy contract` prints every operation this install can reach, with
`x-amy-fingerprint` and an `x-amy-usable` mark per operation, and
`amy --workflow <name> contract` scopes that to the profile you are editing.

Start from the diagram. `amy workflow export --json` prints what the composition
is right now: the states with their classes, each managed `binding` as data, the
states whose decision is handwritten (`opaque`), the source paths and a
`revision` digest. It writes nothing; `workflow.mmd` stays the only topology.

```sh
amy workflow export oncall --json > composition.json
cp "$(jq -r .about.sources.diagram composition.json)" drawn.mmd
# edit drawn.mmd; add or change the bindings of states it marks `class NAME step`
jq -n --arg revision "$(jq -r .about.revision composition.json)" \
      --rawfile diagram drawn.mmd \
      --argjson bindings "$(jq .bindings composition.json)" \
      '{revision: $revision, diagram: $diagram, bindings: $bindings}' > request.json
```

The request carries `revision`, `diagram` and `bindings`; patch validates both
files in memory against the mounted contracts, shows a unified diff, and
writes nothing until `--apply` with the revision it was read at:

```sh
amy workflow patch oncall --file request.json                  # the diff
amy workflow patch oncall --file request.json --apply --revision "$(jq -r .about.revision composition.json)"
```

It refuses a stale revision, an operation the profile does not mount, a
contract that moved, a write the binding does not claim, a `bindings.generated.ts`
somebody edited by hand, and any edit to a state whose decision is handwritten.
A refusal changes no file. The managed module is generated: one typed
`operationStep` per bound state, consumed by the same single `defineWorkflow`
as `steps: managedBindings`, and nothing else in `index.ts` is rewritten.

`amy workflow check --json` checks the composition: contracts, writes and
outcome coverage, with a status, stable codes, the state, the operation, a JSON
pointer, the repair and the outcomes it proved. Without `--json`, `amy workflow
check` runs the walkthrough against the stub world; a passed composition check
does not prove states whose decisions are handwritten, and it is declarative:
it reads examples and `errors[code].example` without running a handler or
validating the example input. Test the behaviour separately.

An outcome is proved by an example whose output classifies to it, or for a
declared business error by `errors[code].example = { summary, input }` on the
operation, printed by `amy contract` under `x-amy-errors`. An error with no
example fails the check with `outcome_unproved`; a check that cannot prove an
outcome never passes quietly.

The recipe edits editable source (`~/.amy/workflows/<name>/index.ts` or a
package checkout). A published or installed package runs compiled `dist/index.js`
and ships no `index.ts` or `tsconfig.json`, so patch and run `npm run build`
(as `prepack` does) in its checkout, then reinstall it (remove and add the
path again) or publish and update; until then the old binding runs.

## Making it drivable

This is the whole of what `amy workflow new oncall` wrote:

```yaml
# ~/.amy/config.yaml
workflows:
  oncall:
    workflow: oncall               # a bare name is ~/.amy/workflows/oncall
```

Omitting `plugins:` selects the recommended set: the workflow itself first,
then a queue, a store, an engine and the rest.
Naming the key replaces that set rather than adding to it, so an explicit list
has to carry the workflow too:

```yaml
workflows:
  oncall:
    workflow: oncall
    plugins:                       # this list replaces the recommended set
      - oncall                     # the workflow mounts like any other plugin
      - "@amykit/plugin-file-queue"
      - "@amykit/plugin-file-store"
      - "@amykit/plugin-serial-engine"
```

```sh
amy --workflow oncall plugin list      # installed, and what this profile mounts
amy --workflow oncall tick             # one move, watched
amy --workflow oncall start            # the loop, in the background
```

Nothing is installed for a workflow of your own: the loader resolves the bare
name to the directory before it looks in a registry. Once it is published, the
profile names `@acme/workflow-oncall` instead and that package is installed on
the next machine; nothing else in the block changes.

A plugin named and not installed is refused at boot with the list of what is
installed, so a typo is one line to find.

A workflow ships the ports it needs and never a plugin: its `package.json`
depends on `@amykit/core` and on no `@amykit/plugin-*`. Which plugin answers a
port is the installation's choice: `amy add <plugin>` for the published
package, `amy add <plugin> --fork` for its source under `forks/` in the
workflow's project, which the workflow does not publish. A fork keeps the
package's name, so the workflow's code never names a path.

## The test that is the point

One walkthrough test driving the whole lifecycle against a fake world,
asserting the states in order. Every workflow in this repository has one, and
it is the test that finds the bugs:

- the lifecycle walks in the order it claims
- one look makes at most one move
- it settles instead of spinning: drive it past the end, assert nothing moves
- a waiting state makes no move until the world does

The scaffold's `index.test.ts` already calls `conforms` from
`@amykit/workflow-testkit`, and `npm test` in the workflow's directory runs it.
It is the machine-shaped half nobody writes by hand: a state nothing leaves, an
action with no working handler, a wait counted as a try, a decision made by
`[].every(...)`, a giving-up state with no way out. Every state the interrogation
adds needs a world that reaches it and, for waiting states, a `meanwhile`
that gets it out. For steps, use `everyEdge: true` and a world for every
outcome, including declared errors and classifier boundaries. Assert that
the acting look saves the result, the following look takes its edge without
another invocation, and a later visit acts again. Use fixtures or operation
examples rather than a live service or model. Test a stale fingerprint and
invalid input or output as refusals, not business outcomes.

The scaffold also wrote `.software-factory/`: three rules `sf check` in that
directory enforces, each a defect that reached a real board from a workflow:
`checkout -B` losing a commit that was never pushed, a fold reading `.state` off
a record the engine already moved, and a `.every(` that never said what empty
means. They are ordinary repo-local rules, and `sf verify` proves each fires.

Unit-test each decision directly for the branches: it is pure, so a table of
`(record, observation) -> Plan` is the cheapest test you will write.

## What not to do

- **Do not write a manual decision for a step.** Use a bound operation or a
  custom action with finite outcomes when either expresses the state.
- **Do not put I/O in `decide`.** The moment it awaits anything, the lifecycle
  stops being testable in milliseconds.
- **Do not wrap the ports in a runtime of your own.** Every piece is handed
  the scope; a factory that rebuilds it per scope is a copy of the framework.
- **Do not add a state for a failure that is a retry.** `attempts` is on the
  record and bounds every loop already.
- **Do not reach for a tracker, a code host or a shell from a handler.** Ask
  the port. A workflow that shells out is one that runs on one machine.
- **Do not fork an existing workflow to change two states.** Write the one you
  mean. They cost a file each, and a fork is a second thing to keep green.
- **Do not ask twenty questions when the cost of being wrong is one edit.**
  A workflow is cheap to change; a database schema is not. Grill in
  proportion.
