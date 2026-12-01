---
base: 0cb4f8fb049e91d24d62320656a61f387a9b48ba
sources:
  - { id: "S1", kind: "reference", ref: "plans/an-operation-is-a-step.md", said: "Operation bindings are machine-readable and use the installed contract." }
  - { id: "S2", kind: "reference", ref: "docs/guides/compose-workflows.md", said: "Calls have declared inputs, outputs, terminal states and port bindings." }
  - { id: "S3", kind: "reference", ref: "plans/a-diagram-is-written-as-it-is-read.md", said: "Mermaid remains the only graph and its writer round-trips." }
  - { id: "S4", kind: "decision", said: "Proposed 2026-11-29: the agent and a later canvas read and edit one managed composition surface, with machine-readable validation and no rewriting of custom code." }
  - { id: "S5", kind: "reference", ref: "plans/setup-builds-a-project-with-an-agent.md", said: "Setup already aims to build a BEP project with an agent." }
  - { id: "S6", kind: "reference", ref: "https://github.com/PrimeIntellect-ai/prime-agent/blob/main/skills/factory/SKILL.md", said: "The agent has a small discover, author, validate and operate surface; prefer ergonomics rather than its machine-spec format." }
  - { id: "S7", kind: "decision", said: "Decided 2026-12-01: Mermaid stays the sole authored topology; agent and later canvas use the same revision-bound edit surface. Prove that composing real operations reduces custom code without losing MAD or BEP." }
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
  - packages/cli/tests/workflow-composition.authoring.test.ts
  - examples/workflow-composition/workflow.mmd
  - examples/workflow-composition/bindings.json
  - examples/workflow-composition/index.ts
  - examples/workflow-composition/prompts/draft.md
  - examples/workflow-composition/tests/walkthrough.test.ts
criteria:
  - { id: "A1", statement: "amy workflow capabilities --json lists installed or mounted value operations and callable workflows, versions, schemas, outcomes, examples, writes, required ports and contract fingerprints; unmounted candidates are marked not usable.", proof: "deferred:test:packages/cli/tests/workflow-composition.test.ts", sources: [S1, S2, S4] }
  - { id: "A2", statement: "amy workflow composition --json describes the diagram and editable bindings, with custom states opaque; identifiers and contracts derive from existing declarations. The projection is read-only and names source paths and revision; never a second persisted graph.", proof: "deferred:test:packages/cli/tests/workflow-composition.test.ts", sources: [S1, S2, S3, S4] }
  - { id: "A3", statement: "amy workflow patch accepts a revision-bound edit, shows a diff and validates the Mermaid and bindings pair before apply publishes atomically or refuses unchanged; stale revisions, unapproved writes and custom-code edits are refused, and topology reaches only workflow.mmd.", proof: "deferred:test:packages/cli/tests/workflow-composition.test.ts", sources: [S3, S4] }
  - { id: "A4", statement: "amy workflow check --json reports stable diagnostic codes, state, operation, pointer and repair context, and fixture-driven outcome coverage; a missing fixture is not a passing proof.", proof: "deferred:test:packages/workflow-testkit/tests/composition.test.ts", sources: [S1, S2, S4] }
  - { id: "A5", statement: "A seeded authoring experiment compares a handwritten MAD workflow against managed composition for availability, deterministic evaluation, agent drafting, approval and revision, with identical fixtures and BEP criteria, reporting changed lines, attempts, token use and maintenance diff.", proof: "deferred:test:packages/core/tests/composition.test.ts", sources: [S1, S2, S4, S5] }
  - { id: "A6", statement: "One public Career Engineering-shaped example uses deterministic evaluation, agent drafting through a mounted capability, ATS-like threshold classification, a revision loop and a human approval call, on synthetic vacancy and resume data proven with fixtures and the same BEP criteria.", proof: "deferred:test:examples/workflow-composition/tests/walkthrough.test.ts; test:packages/cli/tests/workflow-composition.authoring.test.ts", sources: ["S1","S5","S6","S7"] }
  - { id: "A7", statement: "Compare the handwritten and composed variants, report custom code and the edit diff, and show a revision that rewrites no custom state; a private real workflow may repeat the experiment, and synthetic proof is not claimed as a production migration.", proof: "deferred:test:examples/workflow-composition/tests/walkthrough.test.ts; test:packages/cli/tests/workflow-composition.authoring.test.ts", sources: ["S1","S5","S6","S7"] }
  - { id: "A8", statement: "Given only workflow.mmd, a stock Mermaid renderer shows the process including approval and retry paths, and the authoring skill starts from a diagram, discovers installed operations, binds, validates, proves and applies a reviewed diff.", proof: "deferred:test:packages/cli/tests/workflow-composition.authoring.test.ts; test:packages/cli/tests/workflow-composition.test.ts", sources: ["S3","S4","S6","S7"] }
  - { id: "A9", statement: "A missing capability, an invalid guard or fixture, an interrupted publish or a stale revision leaves the previous composition usable or recoverable before the next read, with no runtime infrastructure generated to add a managed step.", proof: "deferred:test:packages/cli/tests/workflow-composition.authoring.test.ts; test:packages/cli/tests/workflow-composition.test.ts", sources: ["S3","S4","S6","S7"] }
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

Land the Mermaid writer first. Use a dry-run/diff by default and an explicit apply with compare-and-swap revision; a two-file publish needs a lock and recoverable journal or equivalent atomic directory swap. If a project has arbitrary code, expose its graph and contracts but refuse edits that cannot safely preserve it. Reuse the existing contract and operations invocation, and expose the commands as services operations from the start. Declare new service operations once and use a thin CLI adapter to invoke those declarations while the general operation-to-CLI generator is still pending; the later command-line migration removes the adapter rather than duplicating behavior. The authoring experiment belongs in a public runnable example with synthetic inputs, and must report actual measured outcomes rather than promise savings; a real private workflow may repeat it. Do not put personal inputs in this repository. The guided setup plan should consume this surface rather than teaching the model to regenerate the framework. The canvas later reads exactly the same surface.

## Agent authoring is the product test

Keep the surface small: inspect mounted capabilities, draw or patch Mermaid, bind, check with fixtures, review the diff and apply. An agent may edit the files directly; the managed patch path provides the checked atomic publication boundary, not a mandatory proprietary storage format. An opaque custom state is preserved and named in diagnostics. The later canvas and guided setup consume this same contract. Measure understanding and maintenance as well as authoring attempts: have the author explain the process from Mermaid alone and modify a retry edge while preserving the bindings. Report token usage only if measured. A synthetic proof is reproducible; a real deployment is a separate exercise. Defer dynamic fan-out, resident agents and self-refinement until a real use case establishes need. Do not build another scheduler.
