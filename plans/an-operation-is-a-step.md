---
base: 11f18a80d6ee6531c80bfa927393d9b721a8db0a
sources:
  - { id: "S1", kind: "reference", ref: "docs/design/an-edge-is-named-for-an-outcome.md", said: "A step runs an action and follows an outcome edge." }
  - { id: "S2", kind: "code", ref: "packages/core/src/operation.ts", said: "Operations already declare input, output or events, errors, examples, writes and handlers." }
  - { id: "S3", kind: "code", ref: "packages/core/src/action-ports.ts", said: "Actions can invoke mounted operations by id." }
  - { id: "S4", kind: "decision", said: "Proposed 2026-11-29: an operation value step is a binding to the existing contract, not a node class or a second handler. The binding is serializable for transport, not authored as a file." }
  - { id: "S5", kind: "reference", ref: "docs/design/a-view-is-data.md", said: "A view describes data and the renderer draws it." }
  - { id: "S6", kind: "reference", ref: "https://github.com/PrimeIntellect-ai/prime-agent/blob/main/prime-agent-runtime/src/rlm/machines/pr-manager/MACHINE.md", said: "A guard on a structured verdict selects a branch. Reuse the capability, not its topology format." }
  - { id: "S7", kind: "decision", said: "Decided 2026-12-01: optional finite typed outcome classification from validated operation output is Decide, not Act; only Mermaid maps the outcome to a destination. No executable expression language." }
  - { id: "S8", kind: "decision", said: "Decided 2026-12-03: bindings are authored in TypeScript inside the single defineWorkflow, beside actions and decisions; a JSON bindings document exists only as transport and introspection for a future UI, so no binding file is imported and no TypeScript is parsed." }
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
  - examples/workflow-look-check/package.json
  - examples/workflow-look-check/tsconfig.json
  - examples/workflow-look-check/workflow.mmd
  - examples/workflow-look-check/README.md
  - examples/workflow-look-check/src/index.ts
  - examples/workflow-look-check/src/plugin.ts
  - examples/workflow-look-check/src/steps.ts
  - examples/workflow-look-check/src/decide.ts
  - examples/workflow-look-check/src/record.ts
  - examples/workflow-look-check/src/observation.ts
  - examples/workflow-look-check/tests/drawn.ts
  - examples/workflow-look-check/tests/mounted.ts
  - examples/workflow-look-check/tests/conformance.test.ts
  - examples/workflow-look-check/tests/bindings.test.ts
  - examples/README.md
  - package-lock.json
  - registry/core.json
  - registry/workflow-look-check.json
  - scripts/docs/sources/packages.ts
  - scripts/plans/held.ts
  - scripts/plans/history.ts
  - scripts/plans/tests/held.test.ts
  - tsconfig.json
  - docs/guides/write-a-workflow.md
criteria:
  - { id: "A1", statement: "A value operation step binds a mounted operation id and a required contract fingerprint, maps input literals or JSON pointers from the scoped record/config/observation and persists validated output in the step namespace. No duplicate destinations in the binding.", proof: "deferred:test:packages/core/tests/operation-steps.test.ts", sources: [S1, S2, S3, S4] }
  - { id: "A2", statement: "The default success edge is OK unless a classifier is declared; each declared business error has its own edge labelled by exact code; malformed input or output, unexpected exceptions and unknown errors fail without selecting a business edge.", proof: "deferred:test:packages/core/tests/operation-steps.test.ts", sources: [S1, S2, S4] }
  - { id: "A3", statement: "Mount rejects missing operations, wrong versions/contracts, impossible required fields, unsupported schema constructs or undeclared write claims; runtime validates dynamic values and reports the exact state and pointer without executing on input refusal.", proof: "deferred:test:packages/core/tests/operation-steps.test.ts", sources: [S2, S3, S4] }
  - { id: "A4", statement: "The existing operation invocation path accounts for agent usage, budgets and write grants; a composed operation cannot bypass them, even from a called workflow.", proof: "deferred:test:packages/core/tests/operation-steps.test.ts", sources: [S2, S3] }
  - { id: "A5", statement: "A workflow declares its bindings in TypeScript beside its actions and decisions, the compiler refusing a property a binding does not carry; Mermaid stays the only topology source, and a destination-free bindings document is transport for a future UI.", proof: "deferred:test:packages/core/tests/operation-steps.test.ts", sources: [S1, S4, S5, S8] }
  - { id: "A6", statement: "The testkit uses declared examples or explicit fixtures to drive each outcome, including refusal; no real external write or model call occurs.", proof: "deferred:test:packages/workflow-testkit/tests/operation-steps.test.ts", sources: [S1, S2, S4] }
  - { id: "A7", statement: "An optional declarative classifier on successful value output uses JSON Pointer and a closed set of typed predicates (equality, numeric comparisons, presence); without one, OK remains the success outcome and declared business error codes bypass classification.", proof: "deferred:test:packages/core/tests/operation-steps.test.ts", sources: ["S1","S2","S6","S7"] }
  - { id: "A8", statement: "A classifier names finite outcomes, uses ordered first-match rules and one final default, declares no destination, and evaluates purely on the validated output at the next look; reserved names cannot collide with success ones, and every outcome has one edge.", proof: "deferred:test:packages/core/tests/operation-steps.test.ts", sources: ["S1","S2","S6","S7"] }
  - { id: "A9", statement: "Mount refuses unsupported predicates, invalid pointers, duplicate outcomes, an absent default, destinations in bindings, names shared by an error and a classifier outcome, and an outcome nothing can produce; the declared set equals what success and the errors produce.", proof: "deferred:test:packages/workflow-testkit/tests/operation-steps.test.ts; test:packages/core/tests/operation-steps.test.ts", sources: ["S4","S6","S7","S8"] }
  - { id: "A10", statement: "Runtime refuses malformed dynamic output, fixtures cover boundaries and missing values, and a handwritten Decide stays the escape hatch.", proof: "deferred:test:packages/core/tests/operation-steps.test.ts", sources: ["S4","S6"] }
crosses:
  - { mechanism: "calls", answer: "works", proof: "deferred:test:packages/core/tests/operation-steps.test.ts" }
  - { mechanism: "hooks", answer: "works", proof: "deferred:test:packages/core/tests/operation-steps.test.ts" }
  - { mechanism: "mount-and-capabilities", answer: "works", proof: "deferred:test:packages/core/tests/operation-steps.test.ts" }
  - { mechanism: "budget-and-evidence", answer: "works", proof: "deferred:test:packages/core/tests/operation-steps.test.ts" }
  - { mechanism: "workflow-tooling", answer: "works", proof: "deferred:test:packages/workflow-testkit/tests/operation-steps.test.ts" }
  - { mechanism: "attempts-and-waits", answer: "works", proof: "deferred:test:packages/core/tests/operation-steps.test.ts" }
  - { mechanism: "diagram", answer: "works", proof: "deferred:test:examples/workflow-look-check/tests/conformance.test.ts" }
  - { mechanism: "record-migration", answer: "works", proof: "deferred:test:examples/workflow-look-check/tests/conformance.test.ts" }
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
deviations:
  - "docs/catalog/index.md: generated from the workspace, and the new example package moves the table it renders"
  - "docs/concepts/architecture.md: generated from the workspace, and the new example package moves the table it renders"
  - "docs/concepts/plugins.md: generated from the workspace, and the new example package moves the table it renders"
  - "docs/concepts/workflows.md: generated from the workspace, and the new example package moves the table it renders"
  - "docs/reference/plugins.md: generated from the workspace, and the new example package moves the table it renders"
  - "docs/reference/workflows.md: generated from the workspace, and the new example package moves the table it renders"
  - "docs/start/workflows-and-profiles.md: generated from the workspace, and the new example package moves the table it renders"
exit: "An example composes an existing value operation from data, classifies a numeric output into named outcomes, checks every outcome with zero model calls and runs beside a handwritten MAD state."
---
# An operation is a step

Bindings are authored in TypeScript, in the same declaration as the workflow's actions and decisions, and the compiler is the first check a binding meets. Mermaid owns state IDs and topology; bindings own operation IDs and argument mapping; the operation owns its input and output schema. The same binding, written as a JSON document by `bindingsDocument`, is transport and introspection for a future UI, never an authoring path: no file is imported and no TypeScript is parsed. Use stable JSON Pointer references, not eval or templating. Results live in a per-state visit namespace; custom code may read them. A configured output projection is optional, checked, and cannot overwrite runtime fields. Validate dynamic input at invocation even when static compatibility was proven. The binding records a contract fingerprint generated from the installed operation; no hand-maintained duplicate schemas. Unknown schema compatibility is a refusal for the managed subset, not a claim of safety. Calls already model nested workflows, including a human approval, backoff or agent task; do not duplicate them as engine special cases.

## A guard is a decision

The classifier is optional binding data consumed by a pure Decide over the saved output, not a post-effect transition evaluated inside Act. For example a score at least 90 yields PASSED, otherwise FAILED; only the two labelled arrows in workflow.mmd say where those outcomes lead. Ordered first-match semantics resolve overlapping predicates explicitly; reject duplicate definitions, invalid operand types and an absent default rather than guessing. Missing values match only an explicit presence predicate or the default; they are never coerced to numbers. Keep prompts as ordinary Markdown resources referenced by existing agent operations when supported. Do not add a second prompt engine, a second graph, arbitrary boolean expression strings, or implicit operation installation. Dynamic foreach and resident agents are outside this slice; use existing calls and discovery until a demonstrated workflow needs more.
