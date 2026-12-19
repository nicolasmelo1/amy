---
"@amykit/core": minor
"@amykit/cli": minor
"@amykit/workflow-testkit": minor
---

A workflow can be composed from the operations a mount offers, and a patch publishes the pair.

`amy contract` now names each operation's contract fingerprint and marks the ones a profile does
not mount as unusable, `amy workflow export --json` projects the diagram, the managed bindings,
the handwritten states and a revision digest, `amy workflow patch` previews a revision-bound edit
and writes `workflow.mmd` with a generated `bindings.generated.ts` as one recoverable step under a
composition lock that rechecks the revision and reports any restore failure, and
`amy workflow check --json` reports the outcomes nothing proves. Composition lived in three
commands that each knew a different shape of the same workflow; a binding written against a moved
contract was only refused at mount, after the edit had already landed.
