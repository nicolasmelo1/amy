---
base: bc14655c37dc81568b26bdd14d4026ddb23bc0d6
sources:
  - { id: "S1", kind: "reference", ref: "plans/an-edge-is-named-for-an-outcome.md", said: "A step runs an action and follows an outcome edge." }
  - { id: "S2", kind: "code", ref: "packages/core/src/operation.ts", said: "Operations already declare input, output or events, errors, examples, writes and handlers." }
  - { id: "S3", kind: "code", ref: "packages/core/src/action-ports.ts", said: "Actions can invoke mounted operations by id." }
  - { id: "S4", kind: "decision", said: "Proposed 2026-11-29: an operation value step is a binding to the existing contract, not a node class or a second handler. The editable subset is serializable data." }
  - { id: "S5", kind: "reference", ref: "docs/design/a-view-is-data.md", said: "A view describes data and the renderer draws it." }
touches:
  - packages/core/src/operation.ts
  - packages/core/src/action-ports.ts
  - packages/core/src/define-workflow.ts
  - packages/core/src/steps.ts
  - packages/core/src/operation-steps.ts
  - packages/core/src/step-bindings.ts
  - packages/core/src/index.ts
  - packages/core/tests/operation-steps.test.ts
  - packages/workflow-testkit/tests/operation-steps.test.ts
  - examples/workflow-errand/src/index.ts
  - docs/guides/write-a-workflow.md
criteria:
  - { id: "A1", statement: "A value operation step binds a mounted operation id and its compatible contract fingerprint, maps input literals or JSON pointers from the scoped record/config/observation and persists validated output in the step namespace. No duplicate destinations in the binding.", proof: "deferred:test:packages/core/tests/operation-steps.test.ts", sources: [S1, S2, S3, S4] }
  - { id: "A2", statement: "The success edge is OK; each declared business error has its own edge labelled by exact code; malformed input/output, unexpected exceptions and unknown errors fail without selecting a business edge. Streaming operations are refused in v1.", proof: "deferred:test:packages/core/tests/operation-steps.test.ts", sources: [S1, S2, S4] }
  - { id: "A3", statement: "Mount rejects missing operations, wrong versions/contracts, impossible required fields, unsupported schema constructs or undeclared write claims; runtime validates dynamic values and reports the exact state and pointer without executing on input refusal.", proof: "deferred:test:packages/core/tests/operation-steps.test.ts", sources: [S2, S3, S4] }
  - { id: "A4", statement: "The existing operation invocation path accounts for agent usage, budgets and write grants; a composed operation cannot bypass them, even from a called workflow.", proof: "deferred:test:packages/core/tests/operation-steps.test.ts", sources: [S2, S3] }
  - { id: "A5", statement: "A workflow may explicitly import a JSON bindings file into its single defineWorkflow declaration; a code-defined step or decide can live beside it, but the same state cannot be owned twice. No executable expression evaluator is introduced.", proof: "deferred:test:packages/core/tests/operation-steps.test.ts", sources: [S1, S4, S5] }
  - { id: "A6", statement: "The testkit uses declared examples or explicit fixtures to drive each outcome, including refusal; no real external write or model call occurs.", proof: "deferred:test:packages/workflow-testkit/tests/operation-steps.test.ts", sources: [S1, S2, S4] }
crosses:
  - { mechanism: "calls", answer: "works", proof: "deferred:test:packages/core/tests/operation-steps.test.ts" }
  - { mechanism: "hooks", answer: "works", proof: "deferred:test:packages/core/tests/operation-steps.test.ts" }
  - { mechanism: "mount-and-capabilities", answer: "works", proof: "deferred:test:packages/core/tests/operation-steps.test.ts" }
  - { mechanism: "budget-and-evidence", answer: "works", proof: "deferred:test:packages/core/tests/operation-steps.test.ts" }
  - { mechanism: "workflow-tooling", answer: "works", proof: "deferred:test:packages/workflow-testkit/tests/operation-steps.test.ts" }
  - { mechanism: "attempts-and-waits", answer: "works", proof: "deferred:test:packages/core/tests/operation-steps.test.ts" }
guarantee:
  - { holds: "An accepted operation binding runs the same handler and schema as every other door, and outcome edges remain exhaustive.", not_against: "Business correctness or the truth of examples; BEP proves those separately." }
  - { holds: "Editable data contains no executable expressions or hidden code generation.", not_against: "A custom TypeScript decision is intentionally outside the editable subset." }
failures:
  - { step: "mount", when: "unmounted operation, unsafe binding, incompatible contract or undeclared writes", goes_to: "refused with state, operation and reason" }
  - { step: "invoke", when: "invalid dynamic input or output", goes_to: "failed tick, no successful outcome persisted" }
cut:
  - "New proprietary node SDK"
  - "Parsing TypeScript for visual round-trip"
  - "General expression language, streaming operations, implicit plugin installs"
  - "Making every port method an operation automatically"
exit: "An example composes an existing value operation from data, checks every declared outcome with zero model calls and runs beside a handwritten MAD state."
---
# An operation is a step

The JSON binding is optional and explicitly imported, not a second graph. Mermaid owns state IDs and topology; bindings own operation IDs and argument mapping; the operation owns its input and output schema. Use stable JSON Pointer references, not eval or templating. Results live in a per-state visit namespace; custom code may read them. A configured output projection is optional, checked, and cannot overwrite runtime fields. Validate dynamic input at invocation even when static compatibility was proven. The binding records a contract fingerprint generated from the installed operation; no hand-maintained duplicate schemas. Unknown schema compatibility is a refusal for the managed subset, not a claim of safety. Calls already model nested workflows, including a human approval, backoff or agent task; do not duplicate them as engine special cases.
