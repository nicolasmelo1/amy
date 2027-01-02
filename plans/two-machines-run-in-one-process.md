---
sources:
  - { id: S1, kind: friction, ref: "packages/core/src/leases.ts", said: "FileLeases, process-lock and HostPaths assume a single local filesystem directory per process, blocking a host from running multiple isolated machines in one Node process" }
  - { id: S2, kind: reference, ref: "plans/a-machine-mounts-from-code.md", said: "a host mounts a machine by injecting its ports in code without reading config.yaml" }
  - { id: S6, kind: reference, ref: "plans/the-runtime-lives-in-services.md", said: "the shared production runtime factory in @amykit/services must hold no module-level singletons, global config caches or process.env mutations so multiple mounted machines stay isolated" }
  - { id: S3, kind: decision, said: "core and services hold no module-level mutable state tied to a single machine or filesystem path; locks, leases and stop switches are optional ports with in-memory implementations alongside the file ones. Decided 2026-12-26" }
  - { id: S4, kind: decision, said: "two machines mounted in the same Node process with separate in-memory ports run concurrently without leaking records, queue items, budgets, stop switches or events between them. Decided 2026-12-26" }
  - { id: S5, kind: decision, said: "a machine mounted with only in-memory ports performs zero filesystem reads or writes during discover, look, tick and status. Decided 2026-12-26" }
touches:
  - packages/core/src/leases.ts
  - packages/core/src/plugin.ts
  - packages/core/src/index.ts
  - packages/core/tests/isolation.test.ts
  - packages/services/src/mount.ts
  - packages/services/tests/isolation.test.ts
criteria:
  - { id: A1, statement: "two machines mounted in one Node process with distinct in-memory stores, queues, budgets and stop switches execute ticks concurrently with zero cross-contamination of state, logs or stop-switch status", proof: "deferred:test:packages/services/tests/isolation.test.ts#isolates two machines in one process", sources: [S2, S3, S4, S6] }
  - { id: A2, statement: "pausing one machine's StopSwitch stops only that machine and leaves sibling machines in the same process running", proof: "deferred:test:packages/services/tests/isolation.test.ts#pauses one machine without affecting another", sources: [S3, S4] }
  - { id: A3, statement: "running discover, look, tick and status on an in-memory machine executes with zero filesystem reads or writes", proof: "deferred:test:packages/core/tests/isolation.test.ts#runs an in-memory machine with zero disk access", sources: [S1, S3, S5] }
crosses:
  - { mechanism: mount-and-capabilities, answer: works, proof: "deferred:A1" }
  - { mechanism: process-locks, answer: works, proof: "deferred:A3" }
  - { mechanism: checkouts-and-leases, answer: works, proof: "deferred:A3" }
  - { mechanism: budget-and-evidence, answer: works, proof: "deferred:A1" }
  - { mechanism: queue-and-store, answer: works, proof: "deferred:A1" }
guarantee:
  - { holds: "multiple amy machines run side by side in a single process with complete state isolation and no mandatory disk access", not_against: "a host that intentionally passes the same store or queue instance to two machines" }
cut:
  - "multi-tenant routing, user accounts or tenant IDs inside @amykit/core: isolation is achieved by mounting separate port instances"
exit: "two in-memory machines run concurrently in one Node process with verified isolation and zero filesystem access"
---

# Two machines run in one process

A host embedding amy (for example, a multi-tenant service or test harness) needs to run multiple machines in one Node process without global singletons or mandatory filesystem paths. Removing module-level state and making disk-backed locks/leases optional ports gives full isolation while keeping amy agnostic of tenants.
