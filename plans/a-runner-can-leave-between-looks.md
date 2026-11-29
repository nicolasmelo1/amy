---
base: bc14655c37dc81568b26bdd14d4026ddb23bc0d6
sources:
  - { id: "S1", kind: "reference", ref: "plans/a-look-commits-its-successor-once.md", said: "A durable checkpoint makes a look resumable across workers." }
  - { id: "S2", kind: "reference", ref: "docs/concepts/the-engine.md", said: "A tick moves at most one work item, and the queue is its schedule." }
  - { id: "S3", kind: "reference", ref: "plans/a-workflow-starts-on-an-event.md", said: "An event may start work without polling the tracker." }
  - { id: "S4", kind: "reference", ref: "https://docs.github.com/en/actions/concepts/security/github_token", said: "workflow_dispatch and repository_dispatch can start new runs; ordinary token-originated events need not." }
  - { id: "S5", kind: "reference", ref: "https://docs.github.com/en/actions/concepts/workflows-and-actions/dependency-caching", said: "Caches speed regeneration and artifacts pass output; neither is transactional state." }
  - { id: "S6", kind: "decision", said: "Proposed 2026-11-29: one GitHub Actions job is an ephemeral worker, not a node interpreter or the owner of state. Repeated invocations are hints; the durable queue remains authoritative." }
touches:
  - packages/cli/src/index.ts
  - packages/cli/src/runner-once.ts
  - packages/cli/tests/runner-once.test.ts
  - packages/services/src/domains/index.ts
  - packages/core/src/ports/ExecutionState.ts
  - plugins/serial-engine/src/Worker.ts
  - .github/workflows/amy-runner-example.yml
  - examples/README.md
  - docs/guides/run-on-github-actions.md
criteria:
  - { id: "A1", statement: "amy runner once --json accepts an explicit profile and bounded deadline or max looks, mounts the durable state, processes due work through the existing engine, never starts a daemon, and reports idle, waiting with nextDueAt, parked, failed or moreReady.", proof: "deferred:test:packages/cli/tests/runner-once.test.ts", sources: [S1, S2, S6] }
  - { id: "A2", statement: "An authenticated ingress can enqueue an explicit work id or normalized allowed event with a deduplication key, no tracker required. Repeated event deliveries and repeated workflow_dispatch invocations do not duplicate the logical work.", proof: "deferred:test:packages/cli/tests/runner-once.test.ts", sources: [S1, S3, S4, S6] }
  - { id: "A3", statement: "The example uses a reusable or manually dispatched workflow, repository schedule as a coarse recovery net, dispatch only when moreReady, bounded fan-out, and no sleeping job for a delayed item or human answer. No cache or workflow artifact is the state authority.", proof: "deferred:test:packages/cli/tests/runner-once.test.ts", sources: [S1, S2, S4, S5, S6] }
  - { id: "A4", statement: "An ephemeral runner resumes with immutable workflow/plugin versions, a fresh checkout, durable artifact references and permitted headless credentials. Unsupported local subscriptions, local mutable workspace, or missing providers are refused before execution.", proof: "deferred:test:packages/cli/tests/runner-once.test.ts", sources: [S1, S5, S6] }
  - { id: "A5", statement: "A scenario uses two separate runner processes and independent homes; first enqueues and advances, second resumes, human answer wakes the record, a simulated duplicate dispatch is harmless, and BEP evidence survives. GitHub-hosted live proof is separately recorded only with real scoped credentials.", proof: "deferred:test:packages/cli/tests/runner-once.test.ts", sources: [S1, S2, S3, S6] }
crosses:
  - { mechanism: "queue-and-store", answer: "works", proof: "deferred:test:packages/cli/tests/runner-once.test.ts" }
  - { mechanism: "engines", answer: "works", proof: "deferred:test:packages/cli/tests/runner-once.test.ts" }
  - { mechanism: "mount-and-capabilities", answer: "works", proof: "deferred:test:packages/cli/tests/runner-once.test.ts" }
  - { mechanism: "budget-and-evidence", answer: "works", proof: "deferred:test:packages/cli/tests/runner-once.test.ts" }
  - { mechanism: "checkouts-and-leases", answer: "works", proof: "deferred:test:packages/cli/tests/runner-once.test.ts" }
  - { mechanism: "profiles-and-state", answer: "works", proof: "deferred:test:packages/cli/tests/runner-once.test.ts" }
  - { mechanism: "events-and-notifications", answer: "works", proof: "deferred:test:packages/cli/tests/runner-once.test.ts" }
guarantee:
  - { holds: "A disposable runner can exit and another can resume the same durable logical work.", not_against: "Exact GitHub cron timing, an unavailable external database, or unsupported plugins and credentials." }
failures:
  - { step: "startup", when: "missing durable provider or incompatible version", goes_to: "fail closed before claiming" }
  - { step: "dispatch", when: "duplicate, delayed or lost", goes_to: "queue deduplicates; recovery schedule or external event wakes it" }
  - { step: "runner", when: "deadline before next claim", goes_to: "exit cleanly; never launch another action past deadline" }
cut:
  - "One GitHub workflow file per state"
  - "GitHub concurrency as the only lock"
  - "Executing untrusted pull request code with write credentials"
  - "Assuming local CLI subscription is available on hosted runners"
  - "Keeping a daemon alive inside an Actions job"
exit: "A documented GitHub Actions example processes a durable trackerless workflow across runner invocations; duplicate dispatch does not repeat a committed step, and no job remains alive while waiting."
---
# A runner can leave between looks

Require a-runner-carries-no-private-state.md before running a hosted agent or proof. Use a bounded worker (one look is a valid limit; draining a few ready looks avoids unnecessary runner starts). A job may dispatch another job when ready work exists; it may use workflow_dispatch or repository_dispatch with narrowly scoped permissions. A delayed item is not a reason to spawn another immediate job; external events or a periodic schedule wake it. GitHub schedule is best effort. Keep configuration, secrets, and trusted checkout separate; use least-privilege credentials, pin actions and plugin versions, never trust an issue/PR payload as instructions. Persist branch/commit references and immutable artifact digests; upload evidence as an optional copy, not the checkpoint. No public inbound Amy server is required for the first runner mode. The existing events plans can later wire the same ingress to webhooks and the local daemon.
