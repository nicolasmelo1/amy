---
base: bc14655c37dc81568b26bdd14d4026ddb23bc0d6
sources:
  - { id: "S1", kind: "code", ref: "packages/core/src/ports/Queue.ts", said: "Queue already has its own port, but every method returns synchronously." }
  - { id: "S2", kind: "code", ref: "packages/core/src/ports/Store.ts", said: "Store is separate from tracker, but synchronous and optionally offers callback update." }
  - { id: "S3", kind: "code", ref: "plugins/serial-engine/src/Worker.ts", said: "Worker uses queue and store, not a tracker, and saves and schedules in separate operations." }
  - { id: "S4", kind: "code", ref: "plugins/file-queue/src/FileQueue.ts", said: "File claims depend on rename on one filesystem." }
  - { id: "S5", kind: "decision", said: "Proposed 2026-11-29: widen Queue and Store to Awaitable results, migrate every consumer to await them, and preserve synchronous file implementations. No remote adapter may block the event loop to satisfy a synchronous contract." }
touches:
  - packages/core/src/ports/Queue.ts
  - packages/core/src/ports/Store.ts
  - packages/core/src/runtime.ts
  - packages/core/src/queue-item.ts
  - packages/core/src/index.ts
  - packages/core/tests/async-execution-ports.test.ts
  - packages/core/src/*.ts
  - packages/cli/src/*.ts
  - packages/services/src/domains/index.ts
  - plugins/serial-engine/src/Worker.ts
  - plugins/file-queue/src/FileQueue.ts
  - plugins/file-store/src/FileStore.ts
  - plugins/file-tasks/src/*.ts
  - examples/workflow-errand/src/*.ts
  - packages/workflow-setup/src/*.ts
  - packages/workflow-testkit/src/*.ts
  - docs/concepts/the-engine.md
  - docs/concepts/ports.md
criteria:
  - { id: "A1", statement: "Queue and Store methods accept sync or Promise results; all consumers await them, including discovery, status, poke, recovery, testkit and direct plugin uses. An asynchronous fake whose promises resolve later behaves like the file ports.", proof: "deferred:test:packages/core/tests/async-execution-ports.test.ts", sources: [S1, S2, S3, S5] }
  - { id: "A2", statement: "Tracker remains a separate domain port; a workflow with no tracker discovers or receives an explicit work id and runs with only queue, store and runtime dependencies.", proof: "deferred:test:packages/core/tests/async-execution-ports.test.ts", sources: [S1, S2, S3] }
  - { id: "A3", statement: "The synchronous file queue and store remain usable without state migration, and their existing local walkthroughs, priority, recovery and lock tests pass. Published type contract notes identify consumer-side breaking changes.", proof: "deferred:test:plugins/serial-engine/tests/Worker.test.ts", sources: [S1, S2, S4, S5] }
  - { id: "A4", statement: "Callback Store.update is explicitly local or replaced by versioned compare-and-swap in the remote contract; no closure crosses the network. An unsupported atomic operation is refused rather than emulated with an unsafe load/save.", proof: "deferred:test:packages/core/tests/async-execution-ports.test.ts", sources: [S2, S5] }
crosses:
  - { mechanism: "tracker-and-host-writes", answer: "works", proof: "deferred:test:packages/core/tests/async-execution-ports.test.ts" }
  - { mechanism: "queue-and-store", answer: "works", proof: "deferred:test:packages/core/tests/async-execution-ports.test.ts" }
  - { mechanism: "engines", answer: "works", proof: "deferred:test:plugins/serial-engine/tests/Worker.test.ts" }
  - { mechanism: "attempts-and-waits", answer: "works", proof: "deferred:test:packages/core/tests/async-execution-ports.test.ts" }
  - { mechanism: "mount-and-capabilities", answer: "works", proof: "deferred:test:packages/core/tests/async-execution-ports.test.ts" }
  - { mechanism: "workflow-tooling", answer: "works", proof: "deferred:test:packages/core/tests/async-execution-ports.test.ts" }
  - { mechanism: "calls", answer: "works", proof: "deferred:test:packages/core/tests/async-execution-ports.test.ts" }
  - { mechanism: "hooks", answer: "works", proof: "deferred:test:packages/core/tests/async-execution-ports.test.ts" }
  - { mechanism: "budget-and-evidence", answer: "works", proof: "deferred:test:packages/core/tests/async-execution-ports.test.ts" }
guarantee:
  - { holds: "A remote-capable consumer can await storage, and the file implementation stays compatible at runtime.", not_against: "Atomic record plus queue transition, cross-runner exclusion, and exactly-once external writes; those need the next slice." }
failures:
  - { step: "mount", when: "adapter missing required capability", goes_to: "refused naming profile and capability" }
  - { step: "I/O", when: "storage rejects", goes_to: "failed operation; never treat rejection as an empty queue" }
cut:
  - "Moving tracker responsibilities into the queue"
  - "Remote network I/O hidden inside synchronous calls"
  - "New database backend or durable engine guarantees in this slice"
exit: "A trackerless workflow runs against delayed asynchronous queue and store fakes and against the existing files, with the same record and no synchronous assumptions in production consumers."
---
# The queue and records can live elsewhere

This is the deliberate public type break: plugin implementations returning plain values continue to conform, but callers relying on a synchronous Queue or Store must await. Concrete FileQueue/FileStore types may remain synchronous. Inventory all usages with TypeScript and the dependency graph before executing; the listed path families are the migration scope, and any missed consumer outside them requires re-grooming before implementation. The next slice makes queue and record checkpoints atomic. Do not add a distributed claim adapter with only the current save/enqueue/complete protocol.
