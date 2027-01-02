---
sources:
  - { id: S1, kind: friction, ref: "packages/cli/src/daemon.ts", said: "running a workflow continuously assumes a long-lived local daemon loop (amy start), whereas cloud and durable-execution hosts (Temporal, Cloudflare Workflows, queues) wake a worker on demand for a single tick or event and hibernate while waiting" }
  - { id: S2, kind: reference, ref: "plans/an-event-is-a-reason-to-look.md", said: "an event promotes or enqueues a single look for the work it concerns without duplicating chains" }
  - { id: S6, kind: decision, said: "deliverEvent defines its minimal event envelope directly in @amykit/core and @amykit/services so external driving does not block on the webhook receivers in an-event-is-a-reason-to-look. Decided 2027-01-02" }
  - { id: S3, kind: reference, ref: "plans/a-machine-mounts-from-code.md", said: "a host mounts a machine in code without a CLI or config.yaml" }
  - { id: S4, kind: decision, said: "a mounted machine exposes tickOne and deliverEvent, executing at most one move and returning a structured wakeup outcome (immediate, wait with retryAfterMs, idle, or settled) so an external scheduler sleeps without polling. Decided 2026-12-26" }
  - { id: S5, kind: decision, said: "re-delivering the same event or re-running a tick after a worker crash is idempotent against the store and queue, never double-charging an attempt or forking the queue chain. Decided 2026-12-26" }
touches:
  - packages/core/src/plugin.ts
  - packages/services/src/drive.ts
  - packages/services/src/index.ts
  - packages/services/tests/external-drive.test.ts
criteria:
  - { id: A1, statement: "calling tickOne on a mounted machine executes at most one move and returns the structured wakeup outcome (immediate, wait with retryAfterMs, idle, or settled) without starting a daemon loop", proof: "deferred:test:packages/services/tests/external-drive.test.ts#returns structured wakeup outcome for one tick", sources: [S1, S3, S4] }
  - { id: A2, statement: "calling deliverEvent wakes a waiting work item and returns immediate wakeup without duplicating its queue entry", proof: "deferred:test:packages/services/tests/external-drive.test.ts#wakes a waiting item on external event delivery", sources: [S2, S4, S5, S6] }
  - { id: A3, statement: "delivering a duplicate event or re-invoking after a mid-tick crash recovers the claim without double-charging an attempt or forking the queue", proof: "deferred:test:packages/services/tests/external-drive.test.ts#is idempotent under duplicate events and worker crash", sources: [S5] }
crosses:
  - { mechanism: mount-and-capabilities, answer: n/a, why: "plugin mounting and capability checks stay unchanged; only the Engine/drive surface adds a single-step wakeup return type" }
  - { mechanism: queue-and-store, answer: works, proof: "deferred:A3" }
  - { mechanism: attempts-and-waits, answer: works, proof: "deferred:A1" }
  - { mechanism: events-and-notifications, answer: works, proof: "deferred:A2" }
guarantee:
  - { holds: "an external durable orchestrator can drive any amy workflow one tick or event at a time, sleeping between moves with zero compute and full crash recovery", not_against: "a non-idempotent side effect inside a third-party action plugin" }
cut:
  - "shipping a Temporal, Inngest or Cloudflare Workflows SDK dependency inside @amykit/core: adapters live in separate plugins or host repos"
exit: "a mounted machine can be driven one tick or event at a time by an external orchestrator, returning structured wakeup outcomes with verified crash and duplicate-event idempotency"
---

# A tick is driven from outside

External durable-execution engines (Temporal, Cloudflare Workflows, queues) should be able to drive an amy machine without running `amy start` as a 24/7 daemon. Exposing a single-step `tickOne` / `deliverEvent` contract with structured wakeup outcomes lets any host hibernate between moves and resume cleanly on events or timers.
