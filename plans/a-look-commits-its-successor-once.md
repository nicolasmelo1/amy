---
base: bc14655c37dc81568b26bdd14d4026ddb23bc0d6
sources:
  - { id: "S1", kind: "reference", ref: "plans/the-queue-and-records-can-live-elsewhere.md", said: "Remote queue and record consumers are asynchronous." }
  - { id: "S2", kind: "code", ref: "plugins/serial-engine/src/Worker.ts", said: "A tick saves its record, enqueues a successor and completes the item separately." }
  - { id: "S3", kind: "code", ref: "packages/core/src/ports/Store.ts", said: "Store's update only addresses one record; it does not include the queue." }
  - { id: "S4", kind: "decision", said: "Proposed 2026-11-29: a durable profile mounts one transaction owner for claims, record revision, successor and invocation journal. Queue and store are logical views of that owner." }
  - { id: "S5", kind: "decision", said: "Use PostgreSQL as the first shared durable adapter; keep local file mode for existing installs. At-least-once delivery, fenced commits and explicit ambiguous external effects, not exactly-once external writes." }
touches:
  - packages/core/src/ports/ExecutionState.ts
  - packages/core/src/ports/Queue.ts
  - packages/core/src/ports/Store.ts
  - packages/core/src/queue-item.ts
  - packages/core/src/runtime.ts
  - packages/core/src/operation.ts
  - packages/core/src/action-ports.ts
  - packages/core/src/index.ts
  - packages/core/src/mount.ts
  - packages/core/tests/durable-execution.test.ts
  - plugins/serial-engine/src/Worker.ts
  - plugins/serial-engine/src/plugin.ts
  - plugins/serial-engine/tests/Worker.test.ts
  - plugins/postgres-runtime/package.json
  - plugins/postgres-runtime/tsconfig.json
  - plugins/postgres-runtime/src/index.ts
  - plugins/postgres-runtime/src/plugin.ts
  - plugins/postgres-runtime/src/state.ts
  - plugins/postgres-runtime/src/schema.sql
  - plugins/postgres-runtime/tests/checkpoint.test.ts
  - package.json
  - package-lock.json
  - tsconfig.json
  - docs/concepts/the-engine.md
  - docs/concepts/ports.md
criteria:
  - { id: "A1", statement: "An opt-in durable profile uses one ExecutionState owner with async queue/store projections, profile-scoped identities, lease token plus fencing epoch, renewal, record CAS and commitLook; a mixed or independently backed queue/store is refused.", proof: "deferred:test:packages/core/tests/durable-execution.test.ts", sources: [S1, S2, S3, S4, S5] }
  - { id: "A2", statement: "A transaction commits the record revision, consumed item, zero or one successor and invocation journal together. Two workers, expired claims, duplicate enqueue, crashes at every transaction boundary and redelivery yield at most one committed move and successor per claim revision.", proof: "deferred:property:plugins/postgres-runtime/tests/checkpoint.test.ts#a_crash_forks_or_loses_the_successor", sources: [S2, S3, S4, S5] }
  - { id: "A3", statement: "Each external invocation has a stable ID (profile, work, state visit, logical attempt, effect index), durable intent and validated outcome. A committed result is reused without calling the handler again; an unresolved intent replays only for explicitly safe/idempotent effects or a successful reconciliation; otherwise park for operator review.", proof: "deferred:test:packages/core/tests/durable-execution.test.ts", sources: [S2, S4, S5] }
  - { id: "A4", statement: "A fenced-out worker cannot commit or renew; losing a lease cancels the local attempt when possible. A lease is not an external-effect fence, and non-idempotent uncertainty is surfaced rather than retried blindly.", proof: "deferred:test:plugins/postgres-runtime/tests/checkpoint.test.ts", sources: [S4, S5] }
  - { id: "A5", statement: "Two processes on independent checkouts use the same PostgreSQL backend; after process termination another process resumes a waiting/revising record with the same attempts, child records, budget ledger references and artifact identities. No tracker is required.", proof: "deferred:test:plugins/postgres-runtime/tests/checkpoint.test.ts", sources: [S1, S4, S5] }
  - { id: "A6", statement: "A durable checkpoint exposes persistent invocation and accounting references; a profile with process-local dependencies is refused. Full portable event, budget, stop and artifact providers are delivered in the following plan. Existing local file profiles retain current behavior.", proof: "deferred:test:packages/core/tests/durable-execution.test.ts", sources: [S4, S5] }
crosses:
  - { mechanism: "queue-and-store", answer: "works", proof: "deferred:test:plugins/postgres-runtime/tests/checkpoint.test.ts" }
  - { mechanism: "engines", answer: "works", proof: "deferred:test:plugins/serial-engine/tests/Worker.test.ts" }
  - { mechanism: "attempts-and-waits", answer: "works", proof: "deferred:test:packages/core/tests/durable-execution.test.ts" }
  - { mechanism: "budget-and-evidence", answer: "works", proof: "deferred:test:packages/core/tests/durable-execution.test.ts" }
  - { mechanism: "checkouts-and-leases", answer: "works", proof: "deferred:test:packages/core/tests/durable-execution.test.ts" }
  - { mechanism: "mount-and-capabilities", answer: "works", proof: "deferred:test:packages/core/tests/durable-execution.test.ts" }
  - { mechanism: "tracker-and-host-writes", answer: "works", proof: "deferred:test:packages/core/tests/durable-execution.test.ts" }
  - { mechanism: "calls", answer: "works", proof: "deferred:test:packages/core/tests/durable-execution.test.ts" }
  - { mechanism: "hooks", answer: "works", proof: "deferred:test:packages/core/tests/durable-execution.test.ts" }
guarantee:
  - { holds: "A durable look cannot commit two successors or lose the successor after committing the record.", not_against: "An arbitrary remote API side effect without idempotency or a reconciliation mechanism; ambiguity parks the work." }
  - { holds: "File mode remains available without migration.", not_against: "Automatic import or synchronization of existing local work into PostgreSQL." }
failures:
  - { step: "claim", when: "expired or stale fence", goes_to: "refuse mutation; recover according to lease policy" }
  - { step: "effect", when: "external result unknown after worker loss", goes_to: "reuse known result, safely reconcile/retry, or park" }
  - { step: "commit", when: "database interruption", goes_to: "atomic rollback or recover the committed checkpoint by revision" }
cut:
  - "Exactly-once claims for arbitrary external services"
  - "Using Actions cache, artifacts or Git branches as a transactional queue"
  - "Rewriting the tracker or introducing a second workflow interpreter"
  - "Auto-migration of local homes"
exit: "A two-process crash-injection scenario proves a persisted record has no lost or duplicate next look; an ambiguous non-idempotent effect parks and ordinary local profiles still run."
---
# A look commits its successor once

The engine remains the owner of decisions. Introduce a durable storage capability, not a second engine. The serial worker chooses the checkpoint implementation at mount and uses one authoritative state. The durable adapter can implement both queue and store projections, but clients may not commit a move through those projections individually. A transaction includes record, successor, consumed item, effect results and outbox entries; a committed terminal or parked result has the appropriate zero successor or due successor. Use database time for leases and a monotonic fence; do not hold a database transaction open during a model or HTTP call. Persist logical attempts and stable effect IDs before dispatch. Expose the atomic reservation boundary for the following durable-provider plan; until that provider lands, refuse hosted agent execution. Durable workspace/artifact and log providers are required for the selected workflow, not assumed merely because the record is durable. They are delivered separately in a-runner-carries-no-private-state.md. Publish the supported durability capability for every relevant plugin; reject unsupported profiles. Start with deterministic and fake-harness scenarios. PostgreSQL is a proposed backend choice, not a core dependency; the contract is backend-neutral.
