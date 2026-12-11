---
base: 220b93cbd299af41ef13e034014129e145595f4e
sources:
  - { id: S1, kind: code, ref: packages/core/src/steps.ts, symbol: foldStep, said: "foldStep requires every step act to report a declared outcome and throws when no outcome is recorded." }
  - { id: S2, kind: code, ref: packages/core/src/work.ts, symbol: notATryIn, said: "notATryIn detects deferred runs (such as rate limits) that did not spend an attempt." }
  - { id: S3, kind: code, ref: packages/core/src/steps.ts, symbol: stepPlan, said: "stepPlan emits { type: resolved.action } without static input fields." }
  - { id: S4, kind: code, ref: packages/core/src/steps.ts, symbol: destinationsOf, said: "destinationsOf requires every outgoing edge of a step state to match a declared step outcome." }
  - { id: S5, kind: code, ref: packages/core/src/diagram.ts, symbol: DIAGRAM_CLASSES, said: "Mermaid diagrams support the anywhere class for workflow-level interrupt transitions." }
touches:
  - packages/core/src/steps.ts
  - packages/core/tests/steps.test.ts
  - registry/core.json
criteria:
  - { id: A1, statement: "When a step action defers with NotATry (e.g. rate-limited), foldStep leaves the record unchanged without throwing so the next look retries the step.", proof: "test:packages/core/tests/steps.test.ts", sources: [S1, S2], done: true }
  - { id: A2, statement: "ActionStepDefinition accepts optional static input fields that stepPlan spreads onto the emitted effect, and mount refuses input containing the reserved type key.", proof: "test:packages/core/tests/steps.test.ts", sources: [S3], done: true }
  - { id: A3, statement: "destinationsOf allows explicit outgoing edges from a step state to an anywhere state without requiring those workflow-level interrupts to be declared as step outcomes.", proof: "test:packages/core/tests/steps.test.ts", sources: [S4, S5], done: true }
crosses:
  - { mechanism: hooks, answer: works, proof: "test:packages/core/tests/steps.test.ts" }
  - { mechanism: mount-and-capabilities, answer: works, proof: "test:packages/core/tests/steps.test.ts" }
guarantee:
  - { holds: "Action steps preserve NotATry deferral semantics, support parametrized actions via static input, and keep strict outcome validation while respecting anywhere interrupt edges.", not_against: "Actions that neither report an outcome nor NotATry." }
failures:
  - { step: "mount", when: "step input contains a type key", goes_to: "refuse at mount naming the reserved type key" }
cut:
  - "Dynamic input bindings on ActionStepDefinition (already covered by operationStep)"
exit: "All three step ergonomics criteria pass in packages/core/tests/steps.test.ts and registry/core.json is regenerated."
---

# A step carries its input and defers

Fixes three step ergonomics gaps surfaced by the Career Engineering POC: `NotATry` deferral in `foldStep`, static `input` on `step()`, and `anywhere` interrupt edges in `destinationsOf`.
