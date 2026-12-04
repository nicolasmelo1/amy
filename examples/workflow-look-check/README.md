# look-check

This workflow compares a page's pixels with the design it was meant to match, and decides what a difference means before the look ships.

A screenshot diff on its own tells you a number. Somebody still has to decide
whether 1.4% is a rounding artefact or a regression, and that decision is
usually buried in a script that nobody reads. Here the number is classified by
a declaration you can read: no difference ships, anything under the tolerance
goes to a person, and the rest is a regression.

## How it moves

```text
MEASURED ──> SHIPPED        the pixels are where the design put them
    │
    ├──────> REVIEW ──> SHIPPED    a person accepted a difference within the tolerance
    ├──────> FIXES ──> MEASURED    the page was fixed, so it is measured again
    │           └────> UNSUPPORTED fixing changed nothing
    └──────> UNSUPPORTED           the browser could not read the page

SHIPPED ──> done
UNSUPPORTED ──> handed back
```

- **MEASURED** is the only state that acts, and it is a binding, not code:
  `browser.diff-screenshot` from
  [`@amykit/plugin-agent-browser`](../../plugins/agent-browser) compares the
  pixels, and its own schema validates what comes back.
- **REVIEW** and **FIXES** are decided by hand: accepting a difference is a
  judgement, and giving up when fixing has changed nothing is a policy.
- The classifier reads the percentage `browser.diff-screenshot` returns:
  `0` is `identical`, up to `2` is `tolerated`, and anything else, a design of
  another size included, is `regression`.

## Try it

```sh
amy add @amykit/plugin-agent-browser
amy add @amykit/workflow-look-check
amy doctor
```

A look starts from a record that carries the baseline it is compared against.
The workflow measures `designs/<work id>.png` relative to the checkout, so the
work id names the design. `threshold` is optional; left out, the operation's
own default applies.

The bindings are TypeScript, in `src/steps.ts`, beside the workflow that runs
them. `bindings` exports the same bindings as data through `bindingsDocument`,
which is what a UI would read: the operation, the mapped input, the predicates
and the outcomes, with no destination, because `workflow.mmd` is the only place
a destination is written.

<!-- amy:generated reference -->

## Install

```sh
amy add @amykit/workflow-look-check
```

Then name it in `~/.amy/config.yaml`:

```yaml
workflows:
  look-check:
    workflow: "@amykit/workflow-look-check"
```

## The lifecycle

| State | Kind |
| :-- | :-- |
| `MEASURED` | initial |
| `SHIPPED` | terminal |
| `REVIEW` | working |
| `FIXES` | working |
| `UNSUPPORTED` | terminal |

It emits `step:MEASURED`.

## Configuration

```yaml
plugins:
  "@amykit/workflow-look-check":
    policy: {}
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `policy` | `record` | no | `{}` | workflow policy |

Every field is checked at boot against the schema this package declares. A key that is
not one of the above is a refusal naming the plugin and the key, not a setting that
silently never applied.

## Where the reasoning is

- [Writing a workflow](https://github.com/nicolasmelo1/amy/tree/main/docs/guides/write-a-workflow.md)
- [Reference: workflows](https://github.com/nicolasmelo1/amy/tree/main/docs/reference/workflows.md)
- [Ports and the registry](https://github.com/nicolasmelo1/amy/tree/main/docs/concepts/ports.md)

## Licence

MIT

<!-- amy:end reference -->

## Regenerating the contract

The binding names the fingerprint of the operation it was written for
(`op1:32d6cb0dadd0bd2e` in `src/steps.ts`). It is a literal, so a plugin whose
schema changes is refused at mount instead of followed by a binding that never
saw the change. When the operation changes on purpose, read the new schema and
then run the bindings test: it fails naming the fingerprint to paste in.

```sh
npx vitest run examples/workflow-look-check/tests/bindings.test.ts
```

## How it is proven

The decision this workflow is built on, and the contract each criterion holds to: [an operation is a step](../../docs/design/an-operation-is-a-step.md).

`tests/conformance.test.ts` walks the workflow once per outcome with
`@amykit/workflow-testkit`. The plugin's own operation runs over a scripted
runner, so every outcome is reached with no browser and no model. The
fingerprint test in `tests/bindings.test.ts` refuses a binding written against
another version of the operation.
