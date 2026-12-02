---
base: 82a0e7f5e5ec54b47b6cde96ce117b8be41cacc3
sources:
  - { id: "S1", kind: "reference", ref: "docs/concepts/mad-and-bep.md", said: "Mermaid owns topology, decide is pure, act reaches the world." }
  - { id: "S2", kind: "code", ref: "packages/core/src/define-workflow.ts", said: "Calls already route by terminal outcomes; ordinary states require a decision." }
  - { id: "S3", kind: "code", ref: "plugins/serial-engine/src/Worker.ts", said: "The worker plans before running actions, then folds and saves their outcomes." }
  - { id: "S4", kind: "decision", said: "Proposed 2026-11-29: a declared step acts, remembers a typed outcome in its own record, then decides from that durable outcome on the next look; graph labels are the only destination mapping." }
  - { id: "S5", kind: "decision", said: "Keep existing custom decisions, actions, hooks, calls and lanes. A terminal without a custom decision settles. No second engine." }
  - { id: "S6", kind: "reference", ref: "docs/concepts/mad-and-bep.md", said: "The current walkthrough refuses an undrawn advance, but runtime logs workflow.undrawn_transition after allowing it. A managed workflow must not do that." }
  - { id: "S7", kind: "decision", said: "Decided 2026-12-01: Mermaid remains the sole authority for automatic destinations. Managed workflows reject an undrawn final plan, including a hook replacement, before its effects; legacy handwritten workflows retain their existing behavior until an explicit migration." }
  - { id: "S8", kind: "reference", ref: "https://github.com/PrimeIntellect-ai/prime-agent/blob/main/prime-agent-runtime/src/rlm/factory.py", said: "Factory specs validate before execution; adopt pre-effect validation without adopting the spec or executor." }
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
  - plugins/serial-engine/src/Worker.ts
  - plugins/serial-engine/tests/Worker.test.ts
  - plugins/concurrent-engine/tests/lanes.test.ts
  - packages/core/src/calls.ts
  - packages/core/tests/calls.test.ts
  - registry/core.json
  - docs/reference/configuration.md
  - docs/start/installation.md
criteria:
  - { id: "A1", statement: "A state marked step binds one action and declares finite outcomes; the first look acts and persists a validated outcome, the following pure decision advances on its named edge without invoking the action again.", proof: "test:packages/core/tests/steps.test.ts", sources: [S1, S2, S3, S4], done: true }
  - { id: "A2", statement: "Mount rejects a missing or duplicate outcome edge, an unknown action, a conflicting call or custom decision, and a step outcome without an edge; an undeclared runtime outcome fails without advancing.", proof: "test:packages/core/tests/steps.test.ts", sources: [S2, S4, S5], done: true }
  - { id: "A3", statement: "A step that is revisited after leaving it acts again; a persisted result from an earlier visit cannot choose its edge. A retry or restart after the completed fold does not rerun the action.", proof: "property:packages/core/tests/steps.test.ts#stale_outcome_moves_a_new_visit", sources: [S3, S4], done: true }
  - { id: "A4", statement: "A terminal state without a decision settles; an explicit terminal decision wins. Existing records lacking step metadata read as before.", proof: "test:packages/core/tests/define-workflow.test.ts", sources: [S1, S5], done: true }
  - { id: "A5", statement: "The testkit walks each declared outcome with a fixture and proves calls, forks, before and after hooks, wait and attempt accounting; the errand walkthrough remains unchanged.", proof: "test:packages/workflow-testkit/tests/steps.test.ts", sources: [S1, S2, S5], done: true }
  - { id: "A6", statement: "A managed workflow (one declaring a step, including custom decisions in it) refuses an automatic advance its diagram does not authorize, after all decision hooks and before dispatching any associated effect; handwritten workflows keep their logged behavior.", proof: "test:plugins/serial-engine/tests/Worker.test.ts", sources: ["S6","S7","S8"], done: true }
  - { id: "A7", statement: "The refusal reports workflow, work id, from and to, the record does not move, and the operator can repair and requeue it; anywhere and returns keep their formal semantics, and a human-directed move is not an automatic decision.", proof: "test:plugins/serial-engine/tests/Worker.test.ts", sources: ["S6","S7","S8"], done: true }
  - { id: "A8", statement: "The same pre-effect check covers called children and concurrent lanes, including a hook proposing an invalid edge while a valid sibling is left alone; a step result belongs to its visit, so a stale one decides no later visit.", proof: "test:packages/core/tests/calls.test.ts; test:plugins/concurrent-engine/tests/lanes.test.ts; test:packages/core/tests/steps.test.ts", sources: ["S4","S5","S7"], done: true }
crosses:
  - { mechanism: "diagram", answer: "works", proof: "test:packages/core/tests/steps.test.ts" }
  - { mechanism: "calls", answer: "works", proof: "test:packages/core/tests/steps.test.ts" }
  - { mechanism: "hooks", answer: "works", proof: "test:packages/core/tests/steps.test.ts" }
  - { mechanism: "record-migration", answer: "works", proof: "test:packages/core/tests/define-workflow.test.ts" }
  - { mechanism: "attempts-and-waits", answer: "works", proof: "test:packages/core/tests/steps.test.ts" }
  - { mechanism: "workflow-tooling", answer: "works", proof: "test:packages/workflow-testkit/tests/steps.test.ts" }
  - { mechanism: "engines", answer: "works", proof: "test:plugins/serial-engine/tests/Worker.test.ts; test:plugins/concurrent-engine/tests/lanes.test.ts" }
  - { mechanism: "budget-and-evidence", answer: "works", proof: "test:plugins/serial-engine/tests/Worker.test.ts" }
guarantee:
  - { holds: "A settled step outcome selects only a drawn edge and is not executed again after its fold is saved.", not_against: "A crash after an external effect but before the fold; a later durability plan addresses that boundary." }
failures:
  - { step: "mount", when: "ambiguous outcome, role or action", goes_to: "refused naming state and binding" }
  - { step: "action", when: "throws or returns undeclared outcome", goes_to: "ordinary failed tick; no movement" }
cut:
  - "Deriving topology from TypeScript or YAML"
  - "Arbitrary conditions interpreted from edge prose"
  - "Generic human or retry primitives in the engine; compose called workflows or custom decisions instead"
exit: "A workflow draws a step with two outcomes and no decide key, walks both paths, resumes after its saved action without repeating it, refuses an undrawn automatic move before effects, and existing MAD workflows still mount."
---

# An edge is named for an outcome

A state marked `step` runs one action and leaves on the edge its outcome labels. The action is
asked once per visit: its answer is saved with that visit and read by the following look.

A workflow declaring a step is managed, and an automatic move its diagram does not draw is
refused before any effect runs. A terminal state with no decision settles.
