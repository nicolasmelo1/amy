---
base: e190f4c25cb513508d2e47213079d66529a2c9a5
sources:
  - { id: "S1", kind: "decision", said: "A step owes an outcome only from the look that ran the action it binds; a hook's own action in that state owes none." }
  - { id: "S2", kind: "decision", said: "Concurrent lanes fold independently: a lane whose outcome cannot be folded leaves the lanes already folded saved, so a retry spends no second run on them." }
touches:
  - packages/core/src/steps.ts
  - packages/core/tests/steps.test.ts
  - plugins/serial-engine/src/Worker.ts
  - plugins/concurrent-engine/tests/lanes.test.ts
  - registry/core.json
  - registry/plugin-serial-engine.json
criteria:
  - { id: "C1", statement: "A hook that acts in a step state runs without reporting the step's outcome, and the saved result survives it; only the look that ran the bound action records an outcome.", proof: "test:packages/core/tests/steps.test.ts", sources: [S1], done: true }
  - { id: "C2", statement: "A concurrent lane whose outcome cannot be folded fails the look after the other lanes' folds are saved, so a retry does not run those lanes' actions again.", proof: "test:plugins/concurrent-engine/tests/lanes.test.ts", sources: [S2], done: true }
crosses:
  - { mechanism: "engines", answer: "works", proof: "test:plugins/concurrent-engine/tests/lanes.test.ts" }
  - { mechanism: "budget-and-evidence", answer: "n/a", why: "the change folds lane results; the budget and evidence counters are untouched" }
guarantee:
  - { holds: "A fold that fails costs only its own lane's move, never a sibling's, and the step's outcome is read only from the action it binds.", not_against: "An action that ran and then failed to fold; that lane is retried, as the serial engine does." }
failures:
  - { step: "fold", when: "a lane's action reports an outcome its step does not declare", goes_to: "the look fails, the folded lanes are saved, the item is requeued" }
cut:
  - "Retrying a lane whose outcome could not be folded inside the same look"
exit: "A hook's action in a step state runs without the step's outcome, and a lane whose outcome cannot be folded leaves its siblings' folds saved."
deviations:
  - "CONTRIBUTING.md: the note is linked from the workflow paragraph, where how a step behaves is described; this plan declared no docs page for it"
---

# A step folds only its own action

A step may see a hook act in its state: one preparing before the bound action,
one auditing after its result is saved. Neither look owes the step's outcome,
because the fold follows the action, and a saved result is left as it is.
Concurrent lanes fold one at a time, so a lane whose outcome nobody declared
fails the look with its siblings' folds saved and only its own action asked
again. The proofs are the criteria above; the runs are in the pull request.