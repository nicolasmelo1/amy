---
base: bc14655c37dc81568b26bdd14d4026ddb23bc0d6
sources:
  - { id: "S1", kind: "reference", ref: "plans/an-operation-is-a-step.md", said: "Operation bindings are machine-readable and use the installed contract." }
  - { id: "S2", kind: "reference", ref: "docs/guides/compose-workflows.md", said: "Calls have declared inputs, outputs, terminal states and port bindings." }
  - { id: "S3", kind: "reference", ref: "plans/a-diagram-is-written-as-it-is-read.md", said: "Mermaid remains the only graph and its writer round-trips." }
  - { id: "S4", kind: "decision", said: "Proposed 2026-11-29: the agent and a later canvas read and edit one managed composition surface, with machine-readable validation and no rewriting of custom code." }
  - { id: "S5", kind: "reference", ref: "plans/setup-builds-a-project-with-an-agent.md", said: "Setup already aims to build a BEP project with an agent." }
touches:
  - packages/core/src/composition.ts
  - packages/core/src/index.ts
  - packages/core/tests/composition.test.ts
  - packages/cli/src/workflow.ts
  - packages/cli/src/index.ts
  - packages/services/src/domains/index.ts
  - packages/services/src/domains/workflow-composition/index.ts
  - packages/cli/tests/workflow-composition.test.ts
  - packages/cli/skills/amy-workflow/SKILL.md
  - packages/workflow-testkit/tests/composition.test.ts
  - docs/guides/compose-workflows.md
  - docs/guides/write-a-workflow.md
criteria:
  - { id: "A1", statement: "amy workflow capabilities --json lists installed or mounted value operations and callable workflows, versions, schemas, outcomes, examples, writes, required ports and contract fingerprints; unmounted candidates are marked not usable.", proof: "deferred:test:packages/cli/tests/workflow-composition.test.ts", sources: [S1, S2, S4] }
  - { id: "A2", statement: "amy workflow composition --json describes the diagram and editable bindings, with custom states opaque; identifiers and contracts derive from existing declarations.", proof: "deferred:test:packages/cli/tests/workflow-composition.test.ts", sources: [S1, S2, S3, S4] }
  - { id: "A3", statement: "amy workflow patch accepts a revision-bound structured edit, produces a diff and validates the complete staged diagram and binding pair before atomically publishing or refuses without changing either; stale revisions and edits to custom code are refused.", proof: "deferred:test:packages/cli/tests/workflow-composition.test.ts", sources: [S3, S4] }
  - { id: "A4", statement: "amy workflow check --json reports stable diagnostic codes, state, operation, pointer and repair context, and fixture-driven outcome coverage; a missing fixture is not a passing proof.", proof: "deferred:test:packages/workflow-testkit/tests/composition.test.ts", sources: [S1, S2, S4] }
  - { id: "A5", statement: "A seeded authoring experiment compares a handwritten MAD workflow against managed composition for availability, deterministic evaluation, agent drafting, approval and revision, with identical fixtures, failures and BEP criteria. Report changed lines, authoring attempts, measured token usage when available, and maintenance diff; do not invent a savings target.", proof: "deferred:test:packages/core/tests/composition.test.ts", sources: [S1, S2, S4, S5] }
crosses:
  - { mechanism: "workflow-tooling", answer: "works", proof: "deferred:test:packages/cli/tests/workflow-composition.test.ts" }
  - { mechanism: "mount-and-capabilities", answer: "works", proof: "deferred:test:packages/cli/tests/workflow-composition.test.ts" }
  - { mechanism: "diagram", answer: "works", proof: "deferred:test:packages/cli/tests/workflow-composition.test.ts" }
  - { mechanism: "calls", answer: "works", proof: "deferred:test:packages/core/tests/composition.test.ts" }
guarantee:
  - { holds: "The same operations, diagrams and bindings can be inspected and edited by an agent or a later renderer without source duplication.", not_against: "Arbitrary TypeScript round-trip or validating credentials solely from static schemas." }
failures:
  - { step: "patch", when: "stale revision or invalid graph/binding", goes_to: "no change to working files; return diagnostics" }
  - { step: "check", when: "unproved edge or missing fixture", goes_to: "report unproved, not success" }
cut:
  - "Visual editor in this slice"
  - "Installing arbitrary plugins without approval"
  - "Claiming token savings before measurement"
  - "Storing layout as a second graph"
exit: "An agent discovers existing capabilities, patches a mixed MAD workflow, checks all managed outcomes with fixtures, and changes a retry path without rewriting a custom state."
---
# A workflow is composed from what is mounted

Land the Mermaid writer first. Use a dry-run/diff by default and an explicit apply with compare-and-swap revision; a two-file publish needs a lock and recoverable journal or equivalent atomic directory swap. If a project has arbitrary code, expose its graph and contracts but refuse edits that cannot safely preserve it. Reuse the existing contract and operations invocation, and expose the commands as services operations from the start. Reuse the existing operation-to-CLI generator rather than introducing a second handwritten CLI path; the later command-line migration can leave these new operations untouched. The authoring experiment belongs in a synthetic public fixture and may be repeated privately on real workflows; do not put personal inputs in this repository. The guided setup plan should consume this surface rather than teaching the model to regenerate the framework. The canvas later reads exactly the same surface.
