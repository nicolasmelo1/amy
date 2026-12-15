---
base: fee222daf308f22116485c06c0ffeb9029c1dc22
sources:
  - { id: S1, kind: code, ref: "packages/cli/src/daemon.ts", symbol: runLoop, said: "a deadline escaping a turn is reported, treated as idle and retried; other errors escape unchanged" }
  - { id: S2, kind: code, ref: "packages/cli/src/pass.ts", symbol: onePass, said: "one pass always discovers then ticks; a discovery deadline is returned as missed and the queue still advances, while other errors propagate" }
  - { id: S3, kind: code, ref: "packages/cli/src/index.ts", said: "the daemon, tick and run use onePass; the daemon reports missed discovery and sleeps only when the tick is idle or stopped" }
  - { id: S4, kind: reference, ref: "docs/design/nothing-is-lost-and-nothing-waits-forever.md", said: "PR #233 established bounded HTTP and the common pass; the current daemon tests already exercise the two original error-boundary cases" }
  - { id: S5, kind: code, ref: "packages/cli/src/config.ts", said: "DEFAULT_CONFIG, machineSchema, EXAMPLE_CONFIG and the layered loader describe host settings; writeBlock creates an empty file plus the first block when no config exists" }
  - { id: S6, kind: code, ref: "packages/cli/src/setup.ts", said: "setup writes the actual machine config through the shared config writers, not by copying EXAMPLE_CONFIG" }
  - { id: S7, kind: decision, said: "2026-12-14: discoverySkipLoops defaults to 3, healthy or failing. Discover first, skip exactly N work passes, then discover again. Zero discovers every pass. Keep ticking without another clock, cron or persisted counter." }
  - { id: S8, kind: decision, said: "2026-12-14: the new setting is a host setting with a documented default and a clear comment in the actual newly created config.yaml; existing files are not rewritten. Explicit tick and run retain their current discovery behavior." }
  - { id: S9, kind: reference, ref: "docs/start/running.md", said: "the running guide promises discovery on every daemon pass and defines --every as the idle wait; change the former, not the latter" }
touches:
  - packages/cli/src/daemon.ts
  - packages/cli/src/pass.ts
  - packages/cli/src/index.ts
  - packages/cli/src/config.ts
  - packages/cli/tests/daemon.test.ts
  - packages/cli/tests/discovery.test.ts
  - packages/cli/tests/config.test.ts
  - packages/cli/tests/a-pass-discovers.property.test.ts
  - registry/cli.json
  - docs/start/running.md
  - docs/start/configuration.md
  - docs/reference/configuration.md
  - docs/start/installation.md
  - docs/start/security.md
  - docs/manifest.json
  - docs/changelog/index.md
  - .changeset/discovery-skip-loops.md
criteria:
  - { id: A1, statement: "when a daemon turn rejects with a recoverable deadline, report the host and deadline, await exactly one configured idle interval before the next turn, then continue; the sequence is observable and finite", proof: "test:packages/cli/tests/daemon.test.ts#recoverable_turn_deadline_keeps_loop", boundary: unit, falsifiers: [exit_on_turn_deadline, skip_turn_deadline_wait, omit_turn_deadline_report], sources: [S1, S4] , done: true }
  - { id: A2, statement: "a daemon turn rejecting with an unrelated error rejects with that same error, rather than reporting it as recoverable, sleeping or executing another turn", proof: "test:packages/cli/tests/daemon.test.ts#unrelated_turn_failure_propagates", boundary: unit, falsifiers: [swallow_unrelated_turn_failure], sources: [S1, S4] , done: true }
  - { id: A3, statement: "a due discovery that reaches its deadline, including the existing wrapped error form, still calls tick exactly once and returns its real result, empty found and the missed host and deadline; queued work does not wait for discovery to recover", proof: "test:packages/cli/tests/discovery.test.ts#discovery_deadline_still_ticks", boundary: unit, falsifiers: [abandon_tick_after_discovery_deadline, drop_discovery_missed], sources: [S2, S4, S7] , done: true }
  - { id: A4, statement: "a discovery error outside the existing deadline class propagates unchanged before any tick; a tick rejection is not swallowed by onePass, including when discovery was missed", proof: "test:packages/cli/tests/discovery.test.ts#pass_errors_propagate", boundary: unit, falsifiers: [swallow_discovery_defect, swallow_tick_failure], sources: [S1, S2, S4] , done: true }
  - { id: A5, statement: "the built daemon discovers on passes 1, 5, 9 by default, every pass for zero, and after exactly N skips otherwise; cadence survives deadline failures and each busy or idle work pass ticks exactly once", proof: "test:packages/cli/tests/discovery.test.ts#daemon_discovery_cadence", boundary: built-cli, falsifiers: [discover_on_every_daemon_pass, discover_one_pass_early, retry_discovery_immediately_after_miss, ignore_daemon_discovery_setting], sources: [S2, S3, S7, S9] , done: true }
  - { id: A6, statement: "with discoverySkipLoops nonzero, the built explicit tick discovers once before its tick and run discovers before every tick until its existing stop condition; their shared onePass behavior and error semantics do not change", proof: "test:packages/cli/tests/discovery.test.ts#manual_commands_still_discover", boundary: built-cli, falsifiers: [skip_manual_tick_discovery, skip_manual_run_discovery], sources: [S2, S3, S4, S8] , done: true }
  - { id: A7, statement: "the real YAML loader resolves discoverySkipLoops to 3 for absent keys and absent files, accepts 0 and positive safe integers, and preserves machine default plus profile override precedence without changing a sibling or rewriting any file", proof: "test:packages/cli/tests/config.test.ts#discovery_skip_loops_config", boundary: unit, falsifiers: [wrong_discovery_skip_default, ignore_profile_discovery_skip], sources: [S5, S7, S8] , done: true }
  - { id: A8, statement: "the real loader rejects null, booleans, quoted numbers, negatives, fractions, nonfinite or unsafe integers, arrays and mappings, naming discoverySkipLoops without defaulting, coercing or changing config or workflow state", proof: "test:packages/cli/tests/config.test.ts#invalid_discovery_skip_loops", boundary: unit, falsifiers: [accept_invalid_discovery_skip], sources: [S5, S7, S8] , done: true }
  - { id: A9, statement: "the actual setup first-write path emits one discoverySkipLoops: 3 with comments explaining first pass, skips, continued ticks, zero and restart; subsequent writes preserve values and comments; existing files lacking the key remain untouched", proof: "test:packages/cli/tests/config.test.ts#discovery_setting_is_explained_and_written", boundary: unit, falsifiers: [omit_discovery_setting_from_new_config], sources: [S5, S6, S7, S8] , done: true }
  - { id: A10, statement: "each built daemon discovers on its first work pass after start or restart, independently of sibling daemons; paused, stopping, chat-only and unmounted iterations do not spend skips", proof: "test:packages/cli/tests/discovery.test.ts#daemon_discovery_counter_is_local", boundary: built-cli, falsifiers: [delay_first_daemon_discovery, count_nonwork_iterations], sources: [S1, S3, S7] , done: true }
  - { id: A11, statement: "the built daemon reports each due discovery deadline, reports no miss for skipped passes, and preserves the configured idle wait after idle or stopped ticks", proof: "test:packages/cli/tests/discovery.test.ts#daemon_discovery_reporting_and_wait", boundary: built-cli, falsifiers: [omit_daemon_missed_report, report_skipped_discovery_as_missed, skip_idle_wait_after_skipped_discovery], sources: [S1, S2, S3, S7, S9] , done: true }
  - { id: A12, statement: "EXAMPLE_CONFIG, machineSchema and the real schema-driven config explanation agree on discoverySkipLoops, its numeric default and semantics; the annotated example explains first pass, skips, continued ticks, zero and restart", proof: "test:packages/cli/tests/config.test.ts#discovery_setting_schema_and_example", boundary: unit, falsifiers: [omit_discovery_setting_from_schema, omit_discovery_setting_from_example], sources: [S5, S6, S7, S8] , done: true }
crosses:
  - { mechanism: profiles-and-state, answer: works, proof: "A5", obligations: { configuration-isolation: "A7", credentials-isolation: "n/a: the counter carries no credentials and the environment and mounting are unchanged", state-isolation: "A5,A7,A9,A10" } }
  - { mechanism: config, answer: works, proof: "A7", obligations: { precedence: "A7", rejection: "A8", absence-of-side-effects: "A7,A8,A9" } }
  - { mechanism: engines, answer: works, proof: "A5", obligations: { safety: "A2,A4,A5", liveness: "A1,A3,A5,A10,A11", retries: "A1,A5,A11", duplicate-effects: "A3,A5" } }
  - { mechanism: queue-and-store, answer: n/a, why: "the existing engine tick is called once per work pass; queue claims, persistence and record movement are unchanged" }
  - { mechanism: tracker-and-host-writes, answer: n/a, why: "only the cadence of discovery reads changes; tracker and host write contracts remain with the engine" }
  - { mechanism: events-and-notifications, answer: n/a, why: "existing console diagnostics remain observable; no event or notification delivery changes" }
guarantee:
  - { holds: "recoverable deadlines do not end the daemon; a discovery deadline does not prevent the queued tick, and unrelated errors stay visible", not_against: "an error outside the existing recoverable deadline class" }
  - { holds: "a daemon discovers on the first work pass and every N+1 work passes, independent of success or failure; each work pass still ticks once and an idle pass still waits as before", not_against: "a wall-clock discovery deadline, a slow tick or a paused or unmounted workflow; no promise of elapsed time between discoveries" }
  - { holds: "the configured cadence is local to the selected daemon and its loaded config; new config files explain the default and existing files keep their contents", not_against: "changing a running daemon's configuration without its existing restart mechanism" }
failures:
  - { step: discover, when: "a due discovery reaches its deadline", goes_to: "retain the missed host and deadline, run the queued tick, report the miss and resume the ordinary pass cadence", criteria: [A3, A5, A11] }
  - { step: turn, when: "a recoverable deadline escapes the turn", goes_to: "report the error, await the existing idle interval and continue", criteria: [A1] }
  - { step: turn, when: "a nonrecoverable error escapes discovery or a tick", goes_to: "propagate the same error at the applicable boundary; do not disguise a defect as an idle pass", criteria: [A2, A4] }
  - { step: config, when: "an explicit discoverySkipLoops is not a nonnegative safe integer", goes_to: "refuse it by name without coercion, fallback or file mutation", criteria: [A8] }
cut:
  - "cron, another timer, wall-clock discovery schedules, adaptive backoff, tracker health state, persisted counters or new scheduler infrastructure"
  - "changes to engine or plugin interfaces, core deadline classification, queue or store semantics, chat cadence, pause or supervisor contracts"
  - "applying the setting to amy tick or amy run, a new CLI flag, live config reload or automatic edits to existing config files"
  - "changes to lifecycle checks, weakening the common-pass property, synthetic RED failures or manually edited evidence digests"
  - "bypassing onePass in CLI commands, rewriting already-satisfied normal paths, copying the entire example into setup, or changing unrelated documentation"
  - "unbounded test loops, real network, timing guesses as cadence oracles, tests importing unavailable base symbols, or infrastructure failures as falsifier evidence"
exit: "All criteria pass on HEAD, each production falsifier fails its targeted proof by assertion, RED is independently reproduced, affected delivered proofs remain valid, documentation is regenerated and lifecycle gates pass."
---

# A discovery timeout keeps the loop going

A daemon counts work passes, not seconds: discovery on 1, 5, 9 by default; idle waits and queued ticks remain unchanged.
The shared pass keeps discovery by default for manual commands. The counter is local and nonpersistent.
Use finite ordered traces from real pass calls and isolated built CLI fixtures, not implementation-derived expectations.
Use the official alreadySatisfied RED path for existing behavior; commit RED before production mutations.
