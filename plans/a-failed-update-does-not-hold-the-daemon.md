---
base: a08d664b212840c49af0c0cbf3da2d09fbb7f74f
sources:
  - { id: S1, kind: code, ref: "packages/cli/src/index.ts", symbol: "scheduledUpdate", said: "the scheduled updater inherits its parent's environment; the boot check must isolate profile credentials across subprocesses" }
  - { id: S2, kind: code, ref: "packages/cli/src/auto-update.ts", symbol: "settleDaemonUpdate", said: "a failed scheduled update is made due again, so a healthy daemon can be held down by repeated retries" }
  - { id: S3, kind: code, ref: "packages/cli/src/index.ts", symbol: "updateBoundary", said: "the CLI already has a shared installation mutation boundary; reuse it rather than introducing a parallel locking mechanism" }
  - { id: S4, kind: code, ref: "packages/cli/src/index.ts", symbol: "moveEverything", said: "the updater already moves packages, checks boot and rolls back failures; distinguish a clean rollback from a failed one" }
  - { id: S5, kind: ticket, said: "2026-11-17 and 2026-11-29: a sibling's failed boot check rolled back the update, but the pending update kept the healthy daemon down until the marker was removed" }
  - { id: S6, kind: code, ref: "packages/cli/src/index.ts", symbol: "stopEverything", said: "the existing machine-wide stop discovers profiles and unregisters supervisors; an ordinary stop used to select only one profile" }
  - { id: S7, kind: decision, said: "2026-12-12: one update owner per shared AMY_HOME installation, one coalescing pending request, no work while another owner holds the boundary; a busy refusal leaves the request pending and is not an installation failure" }
  - { id: S8, kind: decision, said: "2026-12-12: a recoverable failure consumes that attempt and lets the healthy daemon start; only actual or unverified installation damage blocks startup. Use the existing rollback, direct process status and at most one durable incomplete-mutation marker, not journals, transaction IDs or persisted outcome files" }
  - { id: S9, kind: decision, said: "2026-12-12: prove the public CLI and real supervisor boundaries, with RED before production, concrete proof selectors, production falsifiers and linked mechanism obligations; retain the original stop and restart contracts" }
touches:
  - packages/cli/src/index.ts
  - packages/cli/src/auto-update.ts
  - packages/cli/src/env.ts
  - packages/cli/tests/auto-update.test.ts
  - packages/cli/tests/update.test.ts
  - packages/cli/tests/env.test.ts
  - packages/cli/tests/daemon-update-claim.property.test.ts
  - packages/cli/tests/daemon.test.ts
  - packages/cli/tests/supervisor.test.ts
  - docs/reference/cli.md
  - docs/guides/compose-workflows.md
  - docs/manifest.json
  - docs/changelog/index.md
  - registry/cli.json
  - scripts/duplication-baseline.json
  - CONTRIBUTING.md
criteria:
  - { id: A1, statement: "the built CLI runs each profile's mount check in a separate child of the installed binary; across start, detached loop, reaper, updater and mount check, distinct sibling keys never leak, a shared file key takes the receiving profile's value, genuine shell exports win even over the same file key, and project/profile/machine precedence is preserved", proof: "deferred:test:packages/cli/tests/update.test.ts#update_profile_environment", boundary: built-cli, falsifiers: [drop_update_env_provenance], sources: [S1, S5, S9] }
  - { id: A2, statement: "a real child mount failure or spawn failure names its profile; the updater restores every package and any fork or skills state it changed, and returns a distinct recoverable failure only after rollback succeeds. Assert the restored files and versions, not merely a mocked restore call", proof: "deferred:test:packages/cli/tests/update.test.ts#update_restores_after_mount_failure", boundary: built-cli, falsifiers: [skip_update_rollback], sources: [S4, S5, S8] }
  - { id: A3, statement: "a scheduled update that succeeds, fails before mutation for a reason other than contention, or rolls back cleanly consumes that attempt once; its failure is printed, the healthy daemon mounts and ticks on the working installation, ordinary restarts do not retry the consumed attempt, and the next newly scheduled request still runs. A lock-busy deferral is not a consumed attempt", proof: "deferred:test:packages/cli/tests/auto-update.test.ts#recoverable_update_does_not_hold_daemon", boundary: built-cli, falsifiers: [retry_clean_rollback_forever], sources: [S2, S5, S7, S8] }
  - { id: A4, statement: "a failed rollback or interruption after mutation began leaves one durable incomplete-mutation marker; fresh starts of every profile refuse with actionable repair instructions even after the updater dies. A no-op, unrelated update or successful mount alone cannot clear it. Document and exercise an explicit operator repair of the known-good installation, verification and deliberate release of that marker; no automatic crash rollback is promised", proof: "deferred:test:packages/cli/tests/update.test.ts#incomplete_update_requires_repair", boundary: durability, falsifiers: [clear_incomplete_update_on_noop], sources: [S4, S8, S9] }
  - { id: A5, statement: "after a sibling's real recoverable update failure, public supervised stop/start returns a new live PID, successfully mounts a valid workflow and produces an observable tick using the edited setting; ordinary restart skips the failed attempt and the next scheduled attempt runs. A waiting loop with a missing workflow or a log of a failed mount is not a proof", proof: "deferred:test:packages/cli/tests/supervisor.test.ts#supervised_restart_after_update_failure", boundary: supervisor, falsifiers: [hold_supervised_restart_on_clean_rollback], sources: [S5, S8, S9] }
  - { id: A6, statement: "startup and every manual or scheduled package update contend on the existing installation boundary; hold it across inspection, mutation, child boot checks, rollback, marker settlement and release. No daemon publishes its live PID against an in-flight or incomplete mutation; after a clean release a healthy start succeeds. Exercise actual processes and barriers during mutation and rollback", proof: "deferred:test:packages/cli/tests/update.test.ts#installation_boundary_covers_update", boundary: concurrency, falsifiers: [release_update_lock_before_rollback], sources: [S3, S4, S7, S8] }
  - { id: A7, statement: "public unqualified stop ends a real supervised non-default workflow and a real detached workflow on the same home, reports both, removes the supervisor registration and neither comes back after the respawn window; both must have been live before stop", proof: "deferred:test:packages/cli/tests/supervisor.test.ts#stop_mixed_background_workflows", boundary: supervisor, falsifiers: [stop_only_default_workflow], sources: [S6, S9] }
  - { id: A8, statement: "public workflow-qualified stop ends only that profile and leaves its sibling live; explicit all additionally interrupts active foreground work and persists the handbrake until an explicit start. CLI help and the composition guide explain the three forms", proof: "deferred:test:packages/cli/tests/supervisor.test.ts#stop_qualified_and_foreground_handbrake", boundary: supervisor, falsifiers: [skip_foreground_handbrake], sources: [S6, S9] }
  - { id: A9, statement: "for any tested interleaving of real manual and scheduled contenders from multiple profiles, at most one update mutates the installation and one pending request is consumed at most once. A busy contender never mutates, marks unsafe, or consumes the request; an independent later schedule is retained. Recover a dead pre-mutation owner once without inventing another attempt. Use deterministic barriers and an independent effect count", proof: "deferred:property:packages/cli/tests/daemon-update-claim.property.test.ts#recover_acts_on_a_stale_read", boundary: property, falsifiers: [recover_acts_on_a_stale_read], sources: [S2, S3, S7, S9] }
  - { id: A10, statement: "an update interrupted before mutation does not poison the installation: with the old files still intact and no incomplete-mutation marker, a fresh start works without manual state edits. After mutation begins, killing the real updater cannot allow startup until explicit verified repair; a still-running mutating child retains the boundary or is stopped before it is released", proof: "deferred:test:packages/cli/tests/update.test.ts#update_interruption_respects_mutation_boundary", boundary: restart, falsifiers: [mark_unsafe_before_mutation], sources: [S3, S8, S9] }
  - { id: A11, statement: "existing per-profile scheduled counts remain compatible; old pending and abandoned claim markers are coalesced into the single pending request without stealing a live legacy claim or dropping an owed update. A completed migration is idempotent and does not alter profile configuration or state", proof: "deferred:test:packages/cli/tests/auto-update.test.ts#coalesce_legacy_update_due", boundary: durability, falsifiers: [drop_legacy_update_due], sources: [S2, S7, S9] }
crosses:
  - { mechanism: install-and-update, answer: works, proof: "deferred:A2", obligations: { partial-failure: "A2,A3,A4,A10", rollback: "A2,A4", installation-consistency: "A4,A6,A9,A10", recovery: "A3,A4,A9,A10,A11" } }
  - { mechanism: profiles-and-state, answer: works, proof: "deferred:A7", obligations: { configuration-isolation: "A1,A5,A11", credentials-isolation: "A1", state-isolation: "A7,A8,A11" } }
  - { mechanism: config, answer: works, proof: "deferred:A1", obligations: { precedence: "A1", rejection: "A2", absence-of-side-effects: "A1,A11" } }
  - { mechanism: mount-and-capabilities, answer: works, proof: "deferred:A2" }
  - { mechanism: process-locks, answer: works, proof: "deferred:A6", obligations: { mutual-exclusion: "A6,A9", lock-lifetime: "A6,A10", interruption: "A9,A10", release: "A3,A6,A9" } }
  - { mechanism: events-and-notifications, answer: n/a, why: "the updater prints its existing diagnostics; no event or notification contract changes" }
guarantee:
  - { holds: "one shared AMY_HOME installation has one update owner; due requests coalesce and a busy refusal neither consumes a pending request nor changes installation health", not_against: "independently configured homes sharing a package root outside this installation boundary; do not claim cross-home serialization" }
  - { holds: "every recoverable update failure leaves the healthy daemon restartable on the working version, without editing state or retrying the failed attempt on every start", not_against: "a live installation mutation, an independently invalid healthy-profile config or genuinely incomplete installation damage" }
  - { holds: "an interrupted pre-mutation attempt does not block startup; a failed rollback or interrupted mutation does until deliberate verified repair", not_against: "automatic recovery of arbitrary disk or npm corruption, or recovery of old versions after a crash without a known-good installation" }
  - { holds: "profile mount children receive their own credentials, and stop semantics preserve isolation", not_against: "a genuine shell export intentionally overriding every profile file" }
failures:
  - { step: claim, when: "another updater owns the boundary or a daemon prevents mutation", goes_to: "leave the single request pending and defer without marking the installation unsafe or stopping a healthy loop", criteria: [A6, A9] }
  - { step: boot-check, when: "a profile's mount-check fails or cannot spawn", goes_to: "name the profile and roll back using the existing updater; only a verified clean rollback consumes the failed attempt", criteria: [A1, A2, A3] }
  - { step: settle, when: "a scheduled attempt succeeds or fails safely before mutation or after a clean rollback", goes_to: "consume that attempt, release the boundary and let a healthy daemon start; the next schedule remains independent", criteria: [A3, A5, A6] }
  - { step: interrupt, when: "the updater dies before any installation mutation", goes_to: "recover the stale lock without poisoning a working installation; the consumed attempt is not retried indefinitely", criteria: [A9, A10] }
  - { step: interrupt, when: "rollback fails or the updater dies after the mutation marker was written", goes_to: "retain the marker, refuse start with a documented repair procedure, and never clear it from an unrelated update or no-op", criteria: [A4, A10] }
  - { step: migrate, when: "an older profile has a pending or abandoned update claim", goes_to: "coalesce the owed request without racing a live owner", criteria: [A9, A11] }
  - { step: stop, when: "the default is idle or a non-default workflow is supervised", goes_to: "stop all background workflows for an unqualified stop, preserve siblings for a qualified stop, and interrupt foreground work only with the explicit all flag", criteria: [A7, A8] }
cut:
  - "a write-ahead log, package-version journal, persisted outcome/result files, transaction IDs or per-transaction settlement protocol"
  - "a second lock implementation, a second updater or a per-profile installation queue"
  - "automatic crash rollback or arbitrary disk repair; use explicit operator repair only when an installation may actually be incomplete"
  - "generic NodeCommandRunner changes; keep the separately groomed follow-up"
  - "changes to the plan runner or weakening existing gates, proofs, assertions or falsifiers"
exit: "One installation, one update owner, one pending request. A failed but safely rolled-back update never holds a healthy daemon down. Real subprocess, supervisor and concurrency proofs reject the declared production falsifiers."
---

# A failed update does not hold the daemon

A recoverable update failure must not take a healthy daemon offline indefinitely.
This regrooming supersedes An update is one transaction and replaces its
journal/outcome protocol, not the original restart, environment or stop guarantees.

The updater itself owns the existing installation lock from claiming the shared
pending request through mutation, rollback and settlement. Callers do not settle
shared installation state after a child exits. Coalesce schedules; consume a due
request only after the owner may attempt the update, and never erase a new request
published independently during that attempt. Busy is a deferral, not a failure.
Use direct named return statuses to distinguish success, recoverable failure,
busy and incomplete mutation. Do not infer rollback from a generic nonzero exit.

Write at most one durable incomplete-mutation marker immediately before the first
installation-changing operation, including fork/skills changes where applicable.
Remove it under the same lock only after success or verified rollback. A kill
before that point cannot poison startup; a kill after it requires explicit
repair. Repair documentation must identify the marker and known-good reinstall
and verification steps; removal is a deliberate operator action after repair,
not a routine restart or a successful unrelated update. No per-update history.

Before implementation, run the declared proofs against main, commit RED and
record the actual failure (or reject a production falsifier for an already
satisfied criterion). After GREEN, run the exact selectors and falsifiers
against the built product, including real supervisor tests with a valid mounted
workflow. Falsifiers must change production behavior and fail the intended
assertion, not replace the product with a fake, throw artificially or skip tests.
Use check:red and check:proofs once the strengthened plan runner is available;
do not fabricate evidence or relax a gate to deliver. Keep the declaration
unchanged during execution and run the full gate before delivery.
