---
title: Write a workflow
description: Draw a workflow, bind operations and steps, write custom decisions where needed, and test its outcomes.
group: Guides
order: 4
---

# Write a workflow

A [workflow](../concepts/glossary.md#workflow) is your process, kept in a
directory of yours. It is a package only if you decide to share it
([a workflow is yours, not a package](../design/a-workflow-is-yours-not-a-package.md)).
Create a working directory before editing it:

```sh
amy workflow new oncall      # writes ~/.amy/workflows/oncall and a profile naming it
amy workflow check oncall    # drives it against a stub world before it drives real work
```

The shortcut also writes the [profile](../concepts/glossary.md#profile)
in `~/.amy/config.yaml`:

```yaml
workflows:
  oncall:
    workflow: oncall      # the directory under ~/.amy/workflows; a package name once published
```

Start with a [diagram](../concepts/glossary.md#diagram) and bind what each
[state](../concepts/glossary.md#state) does in one `defineWorkflow` call.
For a new workflow, prefer `operationStep`, then `step` with a custom
[action](../concepts/glossary.md#action). Use a handwritten decision when
neither can express the next move. Reuse an existing lifecycle with `call`.
The scaffold's manual decision is a placeholder.
Why: [a workflow is one declaration](../design/a-workflow-is-one-declaration.md).

## Start with an operation

Inspect the mounted [plugin](../concepts/glossary.md#plugin) operations with
`amy contract`. [Look-check](../../examples/workflow-look-check) binds
`browser.diff-screenshot` directly:

```mermaid
stateDiagram-v2
    [*] --> MEASURED
    MEASURED --> SHIPPED: identical
    MEASURED --> REVIEW: tolerated
    MEASURED --> FIXES: regression
    MEASURED --> UNSUPPORTED: browser.failed
    REVIEW --> SHIPPED
    FIXES --> MEASURED
    FIXES --> UNSUPPORTED
    SHIPPED --> [*]
    UNSUPPORTED --> [*]
    class MEASURED step
```

```ts
import { operationStep } from "@amykit/core";

export const measured = operationStep({
  operation: "browser.diff-screenshot",
  contract: "op1:32d6cb0dadd0bd2e",
  input: {
    baseline: { from: "record", pointer: "/baseline" },
    threshold: { from: "record", pointer: "/threshold" },
  },
  outcomes: ["identical", "tolerated", "regression", "browser.failed"],
  classify: {
    rules: [
      { when: [{ pointer: "/mismatchPercent", equals: 0 }], outcome: "identical" },
      { when: [{ pointer: "/mismatchPercent", atMost: 2 }], outcome: "tolerated" },
    ],
    otherwise: "regression",
  },
});
```

In `defineWorkflow`, pass `steps: { MEASURED: measured }`. The binding reads
the baseline and optional threshold from the [record](../concepts/glossary.md#record)
using JSON Pointers, runs the operation and classifies its validated output.
Rules are tried in order. The first match wins; `otherwise` covers the rest.
With no classifier, success is `OK`. A declared business error uses its
code as the outcome. Unexpected execution failures do not select an error
edge. The diagram owns the destinations.

Review a changed schema before updating the pinned fingerprint and
[its test](../../examples/workflow-look-check/tests/bindings.test.ts).
The [example README](../../examples/workflow-look-check/README.md) covers
installation and input. If no operation fits, write an action step.

## The diagram: where work can go

For an on-call workflow, draw the states in `workflow.mmd`. `[*] -->` marks
the start, an arrow into `[*]` an end, and `class … waiting` a wait.

<!-- amy:file workflow.mmd -->
```mermaid
stateDiagram-v2
    [*] --> received
    received --> paged: paged
    paged --> done: they acknowledged it
    paged --> escalated: nobody acknowledged it in time
    done --> [*]
    escalated --> [*]
    class received step
    class paged waiting
    class done anywhere
```

Giving up ends at `escalated`, distinct from success. `anywhere` allows
any nonterminal state to move to `done`.

## steps: one action, one outcome

The pager has no operation yet. `received` sends the page through the
pager [port](../concepts/glossary.md#port) and leaves on `paged`:

<!-- amy:file steps.ts -->
```ts
import { step } from "@amykit/core";

export const steps = {
  received: step({ action: "page", outcomes: ["paged"] }),
};
```

The handler writes the outcome after sending the page; a thrown error
fails the look. The next look takes the labelled edge without sending again.
A new visit acts again. A crash before saving the fold can repeat an effect.

Each outcome needs its own drawn edge. `received` needs no manual decision.
Steps make the workflow managed: undrawn automatic moves are refused before
effects, including moves from hooks. See [MAD and BEP](../concepts/mad-and-bep.md).

## Compose what is mounted

Prefer a step bound to an operation that already exists over an action you write.
`amy contract` prints what this install can reach, with the fingerprint the
binding must name. Draw the step in `workflow.mmd` with `class NAME step`, then
let the tool write the binding: `amy workflow export --json <name>` shows the
composition, and `amy workflow patch <name> --file <request.json>` previews the
edit and publishes it with `--apply` and the revision it was read at. The
generated `bindings.generated.ts` holds the typed `operationStep` declarations
your one `defineWorkflow` imports; nothing else in `index.ts` is rewritten, and
a binding written against a contract that has since moved is refused at mount
and at patch. `amy workflow check --json <name>` names every outcome no example
or fixture exercises, and a check with an unproved outcome fails.

## actions: what happens in the world

Name the handler in `actions`. It receives the scoped ports, the work and
the effect. A compatible mounted method can be named with `{ port, method }`;
see [Actions](../concepts/actions.md).

<!-- amy:file actions.ts -->
```ts
import type { Action, ActionContext, WorkRecord } from "@amykit/core";

/** The port this workflow pages through, mounted by a plugin. */
export interface Pager {
  open(): Promise<string[]>;
  page(id: string, who: "primary" | "secondary"): Promise<void>;
  acknowledged(id: string): Promise<boolean>;
  resolved(id: string): Promise<boolean>;
}

interface Scope { readonly ports: { readonly pager: Pager }; announce(text: string): Promise<void> }

export const actions = {
  page: async ({ ports }: Scope, work: ActionContext) => {
    await ports.pager.page(work.record.id, "primary");
    work.outcomes.page = { outcome: "paged" };
  },
  escalate: async ({ ports }: Scope, { record }: ActionContext) => ports.pager.page(record.id, "secondary"),
  // A failed channel becomes a `notify.failed` line; it never costs the work a move.
  announce: async ({ announce }: Scope, _work: ActionContext, effect: Action) => announce(String(effect.text)),
};

export function remember(record: WorkRecord): WorkRecord { return record; }
```

`remember` folds custom outcomes. The [engine](../concepts/glossary.md#engine)
already moved the record and counted attempts; use `moved.from` for its
previous state. Steps save their outcomes without a custom fold.

## decide: where it goes next

Write a decision only for behavior a step cannot express. Here `paged`
waits for acknowledgement or a timeout; that depends on the world and
policy, rather than the finite result of sending a page. Each handwritten
decision receives the record, what `observe` saw and the policy. It returns
`advance` to a drawn state, `act` to run actions and stay, `wait` to look
again later, or `settled`. Terminal states may settle without a decision.
Keep decisions pure. Expose policy settings in `configSchema` so a profile
can change them.

<!-- amy:file decide.ts -->
```ts
import { advance, wait, type Plan, type WorkRecord } from "@amykit/core";

/** Everything from outside, gathered by `observe` before any decision. */
export interface Seen { acknowledged: boolean; resolved: boolean; now: Date }

export const policy = { ackWithinMs: 15 * 60_000, lookEveryMs: 60_000 };
type Decision = (record: WorkRecord, seen: Seen, chosen: typeof policy) => Plan;

export const decide = {
  paged: (record, seen, chosen) => {
    if (seen.acknowledged) return advance("done", "they acknowledged it");
    const pagedAt = Date.parse(record.history.at(-1)?.at ?? record.updatedAt);
    return seen.now.getTime() - pagedAt > chosen.ackWithinMs
      ? advance("escalated", "nobody acknowledged it in time", { type: "escalate" })
      : wait(chosen.lookEveryMs, "the page is not acknowledged yet");
  },
} satisfies Record<string, Decision>;

/** Asked before any decision: an incident that resolved itself closes wherever it is. */
export function before(record: WorkRecord, seen: Seen): Plan | undefined {
  return seen.resolved && record.state !== "done" ? advance("done", "the incident resolved itself") : undefined;
}

/** Handed every decision: each move is said in the channel. */
export function after(decision: Plan): Plan {
  return decision.kind === "advance"
    ? { ...decision, effects: [...decision.effects, { type: "announce", text: decision.why }] }
    : decision;
}
```

`before` may replace a decision; `after` may change the resulting plan.
Write each `why` for the person reading the log.

Then `index.ts` declares the policy, asks for the port and passes the new pieces:

<!-- amy:file index.ts -->
```ts
import { defineWorkflow, port, type ConfigSchema } from "@amykit/core";
import { actions, remember, type Pager } from "./actions.ts";
import { after, before, decide, policy, type Seen } from "./decide.ts";
import { steps } from "./steps.ts";

export const plugin = defineWorkflow({
  name: "oncall",
  // Each policy number, so a profile's `settings.policy` can change it.
  configSchema: {
    "policy.ackWithinMs": { type: "number", default: 900_000, description: "how long a page waits before it escalates" },
    "policy.lookEveryMs": { type: "number", default: 60_000, description: "how often a waiting page is looked at" },
  } satisfies ConfigSchema,
  policy,
  needs: { pager: port<Pager>() },
  record: () => ({}),
  before,
  steps,
  decide,
  after,
  discover: async ({ ports }) => ports.pager.open(),
  observe: async ({ ports, ctx }, record): Promise<Seen> => ({
    acknowledged: await ports.pager.acknowledged(record.id),
    resolved: await ports.pager.resolved(record.id),
    now: ctx.now(),
  }),
  actions,
  remember: (_scope, record) => remember(record),
});
```

Something must mount the `pager` port: a plugin of yours
([Write a plugin](write-a-plugin.md)) or one you install, listed under
the profile's `plugins`.

## The walkthrough test

Run `amy workflow check oncall` while editing and `npm test` in its directory.
The scaffold's `index.test.ts` mounts the workflow and hands its runtime to
`conforms`:

```ts
import { describe, it } from "node:test";
import { withDiagramBeside, type WorkflowRuntime } from "@amykit/core";
import { conforms } from "@amykit/workflow-testkit";
import { plugin } from "./index.ts";

declare const runtime: WorkflowRuntime; // what index.test.ts mounted
const drawn = withDiagramBeside(plugin, import.meta.url);
let acknowledged = false; // what the stand-in pager answers

conforms(drawn.workflow, {
  runner: { describe, it },
  runtime: () => runtime,
  worlds: [
    { name: "somebody acknowledges", meanwhile: [() => { acknowledged = true; }] },
    { name: "nobody acknowledges" },
  ],
});
```

Mount a stand-in pager beside `drawn`. `meanwhile` runs while work waits.
Add `everyEdge: true` once every outcome has a world: it refuses a drawn
arrow no world walks. Cover each outcome with a world and assert the action
is not repeated on advance. For a loop, test a fresh visit too. See
[a testkit proves the machine](../design/a-testkit-proves-the-machine.md)
and [Testing](../build/testing.md#the-conformance-suite).

Run `sf check` for the scaffold's static rules:
[the guardrails ship with the workflow](../design/the-guardrails-ship-with-the-workflow.md).

## Mistakes the host cannot catch

Boot checks declarations and `amy workflow check` checks the walk. Avoid:

| Mistake | What it costs |
| :-- | :-- |
| I/O or clock reads in Decide | The walk cannot replay it |
| Folding attempts in `remember` | Retries count twice |
| No refusal end | Giving up looks like success |
| A ceiling checked after an agent call | It cannot stop that call |

## When to split it into more files

Split shared types, bindings and handlers into files as they grow.
Keep `index.ts` as the declaration and `workflow.mmd` as the topology.

## What the shortcut writes

These are the unchanged files the shortcut writes. Replace the placeholder
with the step-first design above.

<!-- amy:scaffold workflow.mmd -->
```mermaid
stateDiagram-v2
    [*] --> received
    received --> done: the work was received
    done --> [*]
```

<!-- amy:scaffold decide.ts -->
```ts
// One decision per state workflow.mmd draws: where this piece of work goes
// next, given what the world says. Pure: nothing here awaits anything.
import { act, advance, settled, type Plan, type WorkRecord } from "@amykit/core";

export const decide: Record<string, (record: WorkRecord) => Plan> = {
  received: () => advance("done", "the work was received"),
  done: () => settled("the workflow is complete"),
};
```

<!-- amy:scaffold actions.ts -->
```ts
// What happens in the world. Every action a decision may emit, keyed by
// name: a handler given (scope, work, effect), whose `scope.ports` are the
// ports index.ts `needs`, bound to this piece of work, and whose
// `scope.announce` says a word to the operator; or { port, method } for a
// mounted port the host calls.
import type { WorkRecord } from "@amykit/core";

export const actions = {};

// What the actions produced, folded into the record. `record` has already
// moved: read where it came from in `moved.from`, never in `record.state`.
export function remember(record: WorkRecord): WorkRecord { return record; }
```

<!-- amy:scaffold index.ts -->
```ts
// This workflow belongs to this machine. Edit workflow.mmd, decide.ts and
// actions.ts; this file only joins them. `amy workflow check oncall` drives
// it before it drives real work, and `npm test` runs the machine's own suite
// over it. Node runs it as it is; `npm run build` compiles it for publishing.
import { defineWorkflow, type ConfigSchema } from "@amykit/core";
import { actions, remember } from "./actions.ts";
import { decide } from "./decide.ts";

export const plugin = defineWorkflow({
  name: "oncall",
  configSchema: {} satisfies ConfigSchema,
  policy: {},
  // The ports the actions use, each `port<T>()` or `optional<T>()`.
  needs: {},
  record: () => ({}),
  decide,
  discover: async () => ["example"],
  observe: async () => ({}),
  actions,
  remember: (_scope, record) => remember(record),
});
```

The scaffold runs from `received` to `done`. `npm run build` compiles it
for publishing.

## Next

- [Compose workflows](compose-workflows.md): call another workflow from a state.
- [Workflows](../concepts/workflows.md): the contract in detail.
- [Publishing](../build/publishing.md): share it as a package.
