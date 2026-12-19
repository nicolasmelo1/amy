# Composition

A synthetic resume is classified against a vacancy's bar, rewritten until it
clears it, drafted and approved by a person.

Three of its states run operations this workflow brings, so their bindings are the generated
[`bindings.generated.ts`](bindings.generated.ts); the review is a decision
written by hand, which a patch never rewrites.

This is the example behind [Compose workflows](../../docs/guides/compose-workflows.md):
draw the process, bind the states that are an operation, and check the outcomes
before the workflow drives real work.

```sh
amy workflow export composition --json     # the diagram, the bindings, the revision
amy workflow patch composition --help      # preview an edit, then publish it
amy workflow check composition --json      # every outcome, and what proves it
```

`tests/walkthrough.test.ts` walks the whole lifecycle against a fake world and
then patches the retry edge, asserting that `index.ts` is byte-identical
afterwards.

<!-- amy:generated reference -->

## Install

```sh
amy add @amykit/workflow-composition
```

Then name it in `~/.amy/config.yaml`:

```yaml
workflows:
  composition:
    workflow: "@amykit/workflow-composition"
```

## The lifecycle

| State | Kind |
| :-- | :-- |
| `TRIAGE` | initial |
| `DRAFTED` | working |
| `REVISED` | working |
| `STOPPED` | terminal |
| `REVIEWED` | working |
| `DONE` | terminal |

It emits `step:DRAFTED`, `step:REVISED` and `step:TRIAGE`.

## Configuration

This package declares no settings. A config that gives it some is refused at boot,
because a setting nobody reads is one somebody believes is working.

## What it brings

## Where the reasoning is

- [Writing a workflow](https://github.com/nicolasmelo1/amy/tree/main/docs/guides/write-a-workflow.md)
- [Reference: workflows](https://github.com/nicolasmelo1/amy/tree/main/docs/reference/workflows.md)
- [Ports and the registry](https://github.com/nicolasmelo1/amy/tree/main/docs/concepts/ports.md)

## Licence

MIT

<!-- amy:end reference -->
