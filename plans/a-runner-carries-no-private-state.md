---
base: bc14655c37dc81568b26bdd14d4026ddb23bc0d6
sources:
  - { id: S1, kind: reference, ref: "plans/a-look-commits-its-successor-once.md", said: "A durable checkpoint owns claims, records and invocation outcomes, but a durable record alone does not make a workflow portable." }
  - { id: S2, kind: code, ref: "packages/cli/src/assemble.ts", said: "Assembly supplies a host-local event log; the profile paths are handed to the mount." }
  - { id: S3, kind: code, ref: "packages/core/src/budget.ts", said: "LogBudget reads agent spend from the event log." }
  - { id: S4, kind: code, ref: "packages/core/src/ports/Workspace.ts", said: "Workspace is a separate port, so durable execution can require a compatible provider." }
  - { id: S5, kind: decision, said: "Proposed 2026-11-29: a durable profile declares its required persistent capabilities; hosted execution is limited to providers whose restart behavior is proven." }
  - { id: S6, kind: reference, ref: "plans/a-runner-can-leave-between-looks.md", said: "Each hosted invocation starts with an independent checkout and home." }
touches:
  - packages/core/src/ports/EventLog.ts
  - packages/core/src/ports/Budget.ts
  - packages/core/src/ports/StopSwitch.ts
  - packages/core/src/ports/ExecutionState.ts
  - packages/core/src/ports/Workspace.ts
  - packages/core/src/ports/ArtifactStore.ts
  - packages/core/src/budget.ts
  - packages/core/src/mount.ts
  - packages/core/src/plugin.ts
  - packages/core/src/index.ts
  - packages/core/tests/durable-profile.test.ts
  - packages/cli/src/assemble.ts
  - packages/cli/src/budget.ts
  - packages/cli/src/index.ts
  - plugins/serial-engine/src/Worker.ts
  - plugins/agent-relay/src/plugin.ts
  - plugins/postgres-runtime/src/plugin.ts
  - plugins/postgres-runtime/src/state.ts
  - plugins/postgres-runtime/src/schema.sql
  - plugins/postgres-runtime/src/artifacts.ts
  - plugins/postgres-runtime/tests/durable-profile.test.ts
  - docs/concepts/ports.md
  - docs/concepts/the-engine.md
criteria:
  - { id: A1, statement: "A durable mount selects shared event log, stop switch, budget, and immutable artifact providers; host-local defaults cannot silently replace them. Unsupported plugin capabilities are refused before claiming work.", proof: "deferred:test:packages/core/tests/durable-profile.test.ts", sources: [S1, S2, S3, S5] }
  - { id: A2, statement: "Agent invocations in two processes reserve spend against one durable budget before dispatch, reconcile usage by invocation id and preserve unknown charges for operator review; concurrent claims cannot independently spend the same reservation. LogBudget and status use the same durable ledger and local mode remains unchanged.", proof: "deferred:test:plugins/postgres-runtime/tests/durable-profile.test.ts", sources: [S1, S3, S5] }
  - { id: A3, statement: "Committed events and notification outbox entries use stable ids; replay does not duplicate committed events. A stop requested in one process blocks a new claim in another. External notifications retain the explicit uncertain-effect semantics.", proof: "deferred:test:plugins/postgres-runtime/tests/durable-profile.test.ts", sources: [S1, S2, S5] }
  - { id: A4, statement: "The initial adapter stores bounded evidence blobs by digest behind ArtifactStore and reads them from a different checkout; a mismatching digest or missing blob refuses proof. Workspaces are immutable pinned revisions plus declared persisted outputs; local-only worktrees, arbitrary mutable paths or unproven plugin state are refused in v1.", proof: "deferred:test:plugins/postgres-runtime/tests/durable-profile.test.ts", sources: [S1, S4, S5, S6] }
  - { id: A5, statement: "Two independent homes run a fake harness against one shared profile, resume after a process exit and retain the same evidence digests, budget accounting, stop state and event history. A local file profile still passes its existing tests.", proof: "deferred:test:plugins/postgres-runtime/tests/durable-profile.test.ts", sources: [S1, S2, S3, S4, S5, S6] }
crosses:
  - { mechanism: mount-and-capabilities, answer: works, proof: "deferred:test:packages/core/tests/durable-profile.test.ts" }
  - { mechanism: budget-and-evidence, answer: works, proof: "deferred:test:plugins/postgres-runtime/tests/durable-profile.test.ts" }
  - { mechanism: events-and-notifications, answer: works, proof: "deferred:test:plugins/postgres-runtime/tests/durable-profile.test.ts" }
  - { mechanism: checkouts-and-leases, answer: refused, proof: "deferred:test:packages/core/tests/durable-profile.test.ts; local-only mutable worktree providers are refused in durable v1" }
  - { mechanism: tracker-and-host-writes, answer: works, proof: "deferred:test:packages/core/tests/durable-profile.test.ts" }
  - { mechanism: engines, answer: works, proof: "deferred:test:plugins/postgres-runtime/tests/durable-profile.test.ts" }
guarantee:
  - { holds: "A durable profile never silently resets its budget, stop state, event history or proof artifacts when the runner disappears.", not_against: "Unreported external model charges, arbitrary mutable workspaces, unsupported plugins or loss of the configured durable backend." }
failures:
  - { step: "mount", when: "required provider is absent or local-only", goes_to: "refuse before claim" }
  - { step: "proof", when: "artifact is missing or has the wrong digest", goes_to: "fail proof, never approve" }
  - { step: "agent", when: "usage was not reported after an uncertain invocation", goes_to: "retain conservative reservation and require reconciliation" }
cut:
  - "A generic distributed filesystem"
  - "Migrating every shipped plugin at once"
  - "Treating a credential available on a laptop as an authenticated hosted harness"
  - "A second budget ledger independent of the event history"
exit: "Two independent homes can resume a supported agent-and-proof workflow using shared state, evidence and accounting; an unsupported local-only dependency fails before a claim."
---
# A runner carries no private state

A worker can be stateless only if its dependencies are not hiding private state.
Persist the operational ledger and stop switch alongside the execution state;
derive spend from one authoritative history, with explicit in-flight
reservations for concurrent workers. A reservation is not a fabricated actual
charge. Reconcile by invocation ID, and retain uncertainty after a crash.

Use bounded content-addressed blobs in the initial PostgreSQL provider, behind
an artifact port that can later use object storage. Secrets and transient
credentials never become evidence. Require an immutable checkout and declared
persisted outputs for the first hosted profile. A workflow needing a mutable
cross-runner worktree, a local conversation file or arbitrary plugin state is
not portable until its provider is separately proven. The first hosted example
uses a supported stateless harness or deterministic operations, not an automatic
migration of every existing workflow.
