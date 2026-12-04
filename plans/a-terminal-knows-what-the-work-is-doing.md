---
base: 8d51be24bc5766fd5b8268e4578a1e3a7ca8a080
sources:
  - { id: S1, kind: reference, ref: "https://www.superlogical.com/rex/docs/build/program-status", said: "Rex Program Status Protocol uses terminal OSC 7501 to let a program report its own status." }
  - { id: S2, kind: reference, ref: "plans/the-window-is-served.md", said: "The server owns work projections and clients draw them." }
  - { id: S3, kind: decision, said: "Decided 2026-12-04: after Amy's own UI is delivered, optionally project existing work status into a compatible terminal using the documented protocol. No Rex dependency, no separate state, and no control of work through terminal escape sequences." }
touches:
  - plugins/ui-ink/src/program-status.ts
  - plugins/ui-ink/tests/program-status.test.ts
  - plugins/ui-ink/README.md
criteria:
  - { id: A1, statement: "A pure adapter maps supported standings from the existing work projection to documented protocol messages; fixtures assert the exact wire format and transitions, including clearing stale status.", proof: "deferred:test:plugins/ui-ink/tests/program-status.test.ts", sources: [S1, S2, S3] }
  - { id: A2, statement: "Disabled or unsupported terminals emit nothing; untrusted work text cannot inject escape sequences, and emitting a status neither invokes an operation nor changes a record.", proof: "deferred:test:plugins/ui-ink/tests/program-status.test.ts", sources: [S3] }
crosses:
  - { mechanism: rendering, answer: works, proof: "deferred:test:plugins/ui-ink/tests/program-status.test.ts" }
  - { mechanism: events-and-notifications, answer: n/a, why: "the adapter consumes the existing projection and emits terminal status only" }
guarantee:
  - { holds: "Amy's work projection stays the source of truth and the adapter is optional and output-only", not_against: "terminals that do not implement the protocol" }
failures:
  - { step: emit, when: "terminal support is absent or a status cannot be represented safely", goes_to: "emit nothing; work continues" }
cut:
  - "Rex installation or dependency"
  - "Program Resume Protocol or remote terminal control"
  - "A new status store, daemon, or renderer"
  - "Work before Amy's own UI is delivered"
exit: "An opt-in compatible terminal displays running, waiting for attention and completed work from the existing projection; ordinary terminals and Amy's work are unaffected."
---
# A terminal knows what the work is doing

Very low priority: only after the native UI, server and terminal renderer are delivered. Integrate Rex's [Program Status Protocol](https://www.superlogical.com/rex/docs/build/program-status) as a small output adapter in the planned Ink terminal renderer (confirm the exact supported protocol fields when grooming for execution). It is not a runtime capability and does not belong in the engine. Use the selected work's existing standing; never write terminal control characters from untrusted text. No model is needed.
