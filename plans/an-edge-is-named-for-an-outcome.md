---
base: bc14655c37dc81568b26bdd14d4026ddb23bc0d6
sources:
  - { id: "S1", kind: "reference", ref: "docs/concepts/mad-and-bep.md", said: "Mermaid owns topology, decide is pure, act reaches the world." }
  - { id: "S2", kind: "code", ref: "packages/core/src/define-workflow.ts", said: "Calls already route by terminal outcomes; ordinary states require a decision." }
  - { id: "S3", kind: "code", ref: "plugins/serial-engine/src/Worker.ts", said: "The worker plans before running actions, then folds and saves their outcomes." }
  - { id: "S4", kind: "decision", said: "Proposed 2026-11-29: a declared step acts, remembers a typed outcome in its own record, then decides from that durable outcome on the next look; graph labels are the only destination mapping." }
  - { id: "S5", kind: "decision", said: "Keep existing custom decisions, actions, hooks, calls and lanes. A terminal without a custom decision settles. No second engine." }
touches:
  - packages/core/src/diagram.ts
  - packages/core/src/define-workflow.ts
  - packages/core/src/steps.ts
  - packages/core/src/work.ts
  - packages/core/src/index.ts
  - packages/core/tests/steps.test.ts
  - packages/core/tests/define-workflow.test.ts
  - packages/workflow-testkit/src/conformance.ts
  - packages/workflow-testkit/src/walk.ts
  - packages/workflow-testkit/tests/steps.test.ts
  - examples/workflow-errand/src/decide.ts
  - examples/workflow-errand/tests/walkthrough.test.ts
  - docs/concepts/mad-and-bep.md
  - docs/guides/write-a-workflow.md
criteria:
  - { id: "A1", statement: "A state marked step binds one action and declares finite outcomes; the first look acts and persists a validated outcome, the following pure decision advances on its named edge without invoking the action again.", proof: "deferred:test:packages/core/tests/steps.test.ts", sources: [S1, S2, S3, S4] }
  - { id: "A2", statement: "Mount rejects a missing or duplicate outcome edge, an unknown action, a conflicting call or custom decision, and a step outcome without an edge; an undeclared runtime outcome fails without advancing.", proof: "deferred:test:packages/core/tests/steps.test.ts", sources: [S2, S4, S5] }
  - { id: "A3", statement: "A step that is revisited after leaving it acts again; a persisted result from an earlier visit cannot choose its edge. A retry or restart after the completed fold does not rerun the action.", proof: "deferred:property:packages/core/tests/steps.test.ts#stale_outcome_moves_a_new_visit", sources: [S3, S4] }
  - { id: "A4", statement: "A terminal state without a decision settles; an explicit terminal decision wins. Existing records lacking step metadata read as before.", proof: "deferred:test:packages/core/tests/define-workflow.test.ts", sources: [S1, S5] }
  - { id: "A5", statement: "The testkit walks each declared outcome with a fixture and proves calls, forks, before and after hooks, wait and attempt accounting; the errand walkthrough remains unchanged.", proof: "deferred:test:packages/workflow-testkit/tests/steps.test.ts", sources: [S1, S2, S5] }
crosses:
  - { mechanism: "diagram", answer: "works", proof: "deferred:test:packages/core/tests/steps.test.ts" }
  - { mechanism: "calls", answer: "works", proof: "deferred:test:packages/core/tests/steps.test.ts" }
  - { mechanism: "hooks", answer: "works", proof: "deferred:test:packages/core/tests/steps.test.ts" }
  - { mechanism: "record-migration", answer: "works", proof: "deferred:test:packages/core/tests/define-workflow.test.ts" }
  - { mechanism: "attempts-and-waits", answer: "works", proof: "deferred:test:packages/core/tests/steps.test.ts" }
  - { mechanism: "workflow-tooling", answer: "works", proof: "deferred:test:packages/workflow-testkit/tests/steps.test.ts" }
  - { mechanism: "engines", answer: "n/a", why: "The engine still sees an ordinary act followed by advance; no engine-specific step path." }
guarantee:
  - { holds: "A settled step outcome selects only a drawn edge and is not executed again after its fold is saved.", not_against: "A crash after an external effect but before the fold; a later durability plan addresses that boundary." }
failures:
  - { step: "mount", when: "ambiguous outcome, role or action", goes_to: "refused naming state and binding" }
  - { step: "action", when: "throws or returns undeclared outcome", goes_to: "ordinary failed tick; no movement" }
cut:
  - "Deriving topology from TypeScript or YAML"
  - "Arbitrary conditions interpreted from edge prose"
  - "Generic human or retry primitives in the engine; compose called workflows or custom decisions instead"
exit: "A workflow draws a step with two outcomes and no decide key, walks both paths, resumes after its action without repeating it, and existing MAD workflows still mount."
---
# An edge is named for an outcome

This replaces the earlier proposal's same-look fold assumption: an action's result is not available when the worker makes its decision. Persist it first, keyed to the state visit, and consume it on a subsequent look. The runtime wrapper owns the step metadata, not the workflow's domain remember function. Clear it on leaving the state; explicit hooks still run as today. A local action step returns a finite outcome through the normal action context. A failure is not a business outcome unless explicitly declared. The same pattern works inside a child record. This is additive apart from the reserved step class and the optional, versioned record field. The public Plan union does not change.
