---
title: Write a workflow
description: Draw a workflow, bind operations and steps, write custom decisions where needed, and test its outcomes.
group: Guides
order: 4
---

# Write a workflow

A [workflow](../concepts/glossary.md#workflow) is your process in a directory of
yours; it is a package only if you share it
([a workflow is yours, not a package](../design/a-workflow-is-yours-not-a-package.md)).
Create and check it; the shortcut also writes the
[profile](../concepts/glossary.md#profile) in `~/.amy/config.yaml`:

```sh
amy workflow new oncall      # writes ~/.amy/workflows/oncall and the profile naming it
amy workflow check oncall    # walks it against a stub world before real work
```

Start with a [diagram](../concepts/glossary.md#diagram) and bind what each
[state](../concepts/glossary.md#state) does in one `defineWorkflow` call. Prefer
`operationStep`, then `step` with a custom [action](../concepts/glossary.md#action),
and a handwritten decision only when neither expresses the move; reuse a
lifecycle with `call`. Why: [a workflow is one declaration](../design/a-workflow-is-one-declaration.md).

## Start with an operation

`amy contract` prints the mounted [plugin](../concepts/glossary.md#plugin)
operations. [Look-check](../../examples/workflow-look-check) binds
`browser.diff-screenshot` directly:

```ts
import { operationStep } from "@amykit/core";

export const measured = operationStep({
  operation: "browser.diff-screenshot",
  contract: "op1:32d6cb0dadd0bd2e",
  input: { baseline: { from: "record", pointer: "/baseline" }, threshold: { from: "record", pointer: "/threshold" } },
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

Pass `steps: { MEASURED: measured }` in `defineWorkflow`. The binding reads the
[record](../concepts/glossary.md#record) with JSON Pointers and classifies the
output: the first matching rule wins, `otherwise` covers the rest, no classifier
leaves `OK`, and a declared business error leaves its code; unexpected failures
never take an error edge. Update the fingerprint after a schema change ([its
test](../../examples/workflow-look-check/tests/bindings.test.ts)); see the
[README](../../examples/workflow-look-check/README.md) for input.

## The diagram: where work can go

Draw the states in `workflow.mmd`: `[*] -->` marks the start, an arrow into `[*]` an end, and `class … waiting` a wait.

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

Giving up ends at `escalated`, not success; `anywhere` lets any nonterminal state move to `done`.

## steps: one action, one outcome

`received` pages through the pager [port](../concepts/glossary.md#port) and leaves on `paged`:

<!-- amy:file steps.ts -->
```ts
import { step } from "@amykit/core";

export const steps = {
  received: step({ action: "page", outcomes: ["paged"] }),
};
```

The handler writes the outcome after sending; a thrown error fails the look. The
next look follows the labelled edge without sending again. Each outcome needs a
drawn edge; steps make the workflow managed, so undrawn moves are refused. See
[MAD and BEP](../concepts/mad-and-bep.md).

## Compose what is mounted

Prefer an operation step over a new action. `amy contract` prints the
fingerprint; draw `class NAME step` and let the tool write the binding:
`amy workflow export --json <name>` prints the composition and revision,
`amy workflow patch <name> --file request.json` previews an edit, and
`--apply --revision` publishes `workflow.mmd` and `bindings.generated.ts`.
`defineWorkflow` imports `managedBindings`; nothing else in `index.ts` is
rewritten. `amy workflow check --json <name>` checks the composition; without
`--json` it walks the stub world. The recipe and the build step for a compiled
package are in [Compose workflows](compose-workflows.md#compose-what-is-mounted).

## actions: what happens in the world

Name each handler in `actions`; it receives the scoped ports, the work and the
effect, or `{ port, method }` for a mounted method. See [Actions](../concepts/actions.md).

<!-- amy:file actions.ts -->
```ts
import type { Action, ActionContext, WorkRecord } from "@amykit/core";

export interface Pager {
  open(): Promise<string[]>;
  page(id: string, who: "primary" | "secondary"): Promise<void>;
  acknowledged(id: string): Promise<boolean>; resolved(id: string): Promise<boolean>;
}
interface Scope { readonly ports: { readonly pager: Pager }; announce(text: string): Promise<void> }

export const actions = {
  page: async ({ ports }: Scope, work: ActionContext) => {
    await ports.pager.page(work.record.id, "primary");
    work.outcomes.page = { outcome: "paged" };
  },
  escalate: async ({ ports }: Scope, { record }: ActionContext) => ports.pager.page(record.id, "secondary"),
  announce: async ({ announce }: Scope, _work: ActionContext, effect: Action) => announce(String(effect.text)),
};

export function remember(record: WorkRecord): WorkRecord { return record; }
```

`remember` folds custom outcomes; the [engine](../concepts/glossary.md#engine)
already moved the record and counted attempts, so read `moved.from` for its
previous state. Steps need no custom fold.

## decide: where it goes next

Write a decision only for behavior a step cannot express: here `paged` waits
for acknowledgement or a deadline. A decision receives the record, what
`observe` saw and the policy, and returns `advance`, `act`, `wait` or `settled`;
keep it pure and expose policy settings in `configSchema`.

<!-- amy:file decide.ts -->
```ts
import { advance, wait, type Plan, type WorkRecord } from "@amykit/core";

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

export function before(record: WorkRecord, seen: Seen): Plan | undefined {
  return seen.resolved && record.state !== "done" ? advance("done", "the incident resolved itself") : undefined;
}
```

`before` may replace a decision; write each `why` for the person reading the
log. `index.ts` declares the policy and joins the pieces:

<!-- amy:file index.ts -->
```ts
import { defineWorkflow, port, type ConfigSchema } from "@amykit/core";
import { actions, remember, type Pager } from "./actions.ts";
import { before, decide, policy, type Seen } from "./decide.ts";
import { steps } from "./steps.ts";

export const plugin = defineWorkflow({
  name: "oncall",
  configSchema: {} satisfies ConfigSchema,
  policy,
  needs: { pager: port<Pager>() },
  record: () => ({}),
  before, steps, decide,
  discover: async ({ ports }) => ports.pager.open(),
  observe: async ({ ports, ctx }, record): Promise<Seen> => ({
    acknowledged: await ports.pager.acknowledged(record.id), resolved: await ports.pager.resolved(record.id), now: ctx.now(),
  }),
  actions,
  remember: (_scope, record) => remember(record),
});
```

Something must mount the `pager` port: a plugin of yours
([Write a plugin](write-a-plugin.md)) or one you install under the profile's `plugins`.

## The walkthrough test

Run `amy workflow check oncall` while editing and `npm test` in its directory.
The scaffold's `index.test.ts` hands the mounted runtime to `conforms`:

```ts
import { describe, it } from "node:test";
import { withDiagramBeside, type WorkflowRuntime } from "@amykit/core";
import { conforms } from "@amykit/workflow-testkit";
import { plugin } from "./index.ts";

declare const runtime: WorkflowRuntime;
const drawn = withDiagramBeside(plugin, import.meta.url);
let acknowledged = false;
conforms(drawn.workflow, {
  runner: { describe, it },
  runtime: () => runtime,
  worlds: [{ name: "acknowledged", meanwhile: [() => { acknowledged = true; }] }, { name: "no answer" }],
});
```

Mount a stand-in pager beside `drawn`; `meanwhile` runs while work waits. Add
`everyEdge: true` once every outcome has a world; for a loop test a fresh visit
too. See [a testkit proves the machine](../design/a-testkit-proves-the-machine.md),
[Testing](../build/testing.md#the-conformance-suite), and
[the guardrails](../design/the-guardrails-ship-with-the-workflow.md) for `sf check`'s rules.

## Mistakes the host cannot catch

Avoid I/O or clock reads in decide, folding attempts in `remember`, a workflow
with no refusal end, and a ceiling checked after an agent call. Split shared
types, bindings and handlers into files as they grow; keep `index.ts` the
declaration and `workflow.mmd` the topology.

## What the shortcut writes

Replace these placeholders with the step-first design above.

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

The scaffold runs from `received` to `done`; `npm run build` compiles it for publishing.

## Next

- [Compose workflows](compose-workflows.md): call another workflow from a state.
- [Workflows](../concepts/workflows.md): the contract in detail.
- [Publishing](../build/publishing.md): share it as a package.
