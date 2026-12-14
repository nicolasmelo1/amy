---
base: fee222daf308f22116485c06c0ffeb9029c1dc22
sources:
  - { id: S1, kind: code, ref: "packages/cli/src/daemon.ts", symbol: runLoop, said: "a deadline escaping a turn is reported, treated as idle and retried; other errors escape unchanged" }
  - { id: S2, kind: code, ref: "packages/cli/src/pass.ts", symbol: onePass, said: "one pass always discovers then ticks; a discovery deadline is returned as missed and the queue still advances, while other errors propagate" }
  - { id: S3, kind: code, ref: "packages/cli/src/index.ts", said: "the daemon, tick and run use onePass; the daemon reports missed discovery and sleeps only when the tick is idle or stopped" }
  - { id: S4, kind: reference, ref: "docs/design/nothing-is-lost-and-nothing-waits-forever.md", said: "PR #233 established bounded HTTP and the common pass; the current daemon tests already exercise the two original error-boundary cases" }
  - { id: S5, kind: code, ref: "packages/cli/src/config.ts", said: "DEFAULT_CONFIG, machineSchema, EXAMPLE_CONFIG and the layered loader describe host settings; writeBlock creates an empty file plus the first block when no config exists" }
  - { id: S6, kind: code, ref: "packages/cli/src/setup.ts", said: "setup writes the actual machine config through the shared config writers, not by copying EXAMPLE_CONFIG" }
  - { id: S7, kind: decision, said: "2026-12-14: discoverySkipLoops defaults to 3 and applies always, healthy or failing. Discover on the first daemon work pass, skip exactly N following work passes, then discover again. Zero preserves discovery every pass. Keep ticking; no extra clock, cron or persisted counter." }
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
  - { id: A1, statement: "when a daemon turn rejects with a recoverable deadline, report the host and deadline, await exactly one configured idle interval before the next turn, then continue; the sequence is observable and finite", proof: "deferred:test:packages/cli/tests/daemon.test.ts#recoverable_turn_deadline_keeps_loop", boundary: unit, falsifiers: [exit_on_turn_deadline, skip_turn_deadline_wait, omit_turn_deadline_report], sources: [S1, S4] }
  - { id: A2, statement: "a daemon turn rejecting with an unrelated error rejects with that same error, rather than reporting it as recoverable, sleeping or executing another turn", proof: "deferred:test:packages/cli/tests/daemon.test.ts#unrelated_turn_failure_propagates", boundary: unit, falsifiers: [swallow_unrelated_turn_failure], sources: [S1, S4] }
  - { id: A3, statement: "a due discovery that reaches its deadline, including the existing wrapped error form, still calls tick exactly once and returns its real result, empty found and the missed host and deadline; queued work does not wait for discovery to recover", proof: "deferred:test:packages/cli/tests/discovery.test.ts#discovery_deadline_still_ticks", boundary: unit, falsifiers: [abandon_tick_after_discovery_deadline, drop_discovery_missed], sources: [S2, S4, S7] }
  - { id: A4, statement: "a discovery error outside the existing deadline class propagates unchanged before any tick; a tick rejection is not swallowed by onePass, including when discovery was missed", proof: "deferred:test:packages/cli/tests/discovery.test.ts#pass_errors_propagate", boundary: unit, falsifiers: [swallow_discovery_defect, swallow_tick_failure], sources: [S1, S2, S4] }
  - { id: A5, statement: "the built daemon uses the effective discoverySkipLoops value: missing means 3 (discover on passes 1, 5, 9), 0 means every pass, and another explicit value gives exactly N skipped passes; first pass after start or restart always discovers, sibling daemons have independent counters, success and deadline failure use the same cadence, and every work pass calls tick exactly once including skipped discovery and idle passes. A missed discovery is reported, no miss is invented for a skipped pass, and normal idle waiting is unchanged", proof: "deferred:test:packages/cli/tests/discovery.test.ts#daemon_discovery_cadence", boundary: built-cli, falsifiers: [discover_on_every_daemon_pass, delay_first_daemon_discovery, discover_one_pass_early, retry_discovery_immediately_after_miss, ignore_daemon_discovery_setting, omit_daemon_missed_report], sources: [S2, S3, S7, S9] }
  - { id: A6, statement: "with discoverySkipLoops nonzero, the built explicit tick discovers once before its tick and run discovers before every tick until its existing stop condition; their shared onePass behavior and error semantics do not change", proof: "deferred:test:packages/cli/tests/discovery.test.ts#manual_commands_still_discover", boundary: built-cli, falsifiers: [skip_manual_tick_discovery, skip_manual_run_discovery], sources: [S2, S3, S4, S8] }
  - { id: A7, statement: "the real YAML loader resolves discoverySkipLoops to 3 for absent keys and absent files, accepts 0 and positive safe integers, and preserves machine default plus profile override precedence without changing a sibling or rewriting any file", proof: "deferred:test:packages/cli/tests/config.test.ts#discovery_skip_loops_config", boundary: unit, falsifiers: [wrong_discovery_skip_default, ignore_profile_discovery_skip], sources: [S5, S7, S8] }
  - { id: A8, statement: "explicit null, booleans, quoted numbers, negative values, fractions, nonfinite or unsafe integers, arrays and mappings are refused by the real config reader with discoverySkipLoops named; the default applies only to absence, not invalid input, and refusal changes no config or workflow state", proof: "deferred:test:packages/cli/tests/config.test.ts#invalid_discovery_skip_loops", boundary: unit, falsifiers: [accept_invalid_discovery_skip], sources: [S5, S7, S8] }
  - { id: A9, statement: "the actual shared first-write path used by setup emits one discoverySkipLoops: 3 setting with comments explaining first-pass discovery, skipped passes, continued queue processing, and 0; EXAMPLE_CONFIG agrees; the machine schema and its config explanation expose the numeric default and semantics. Subsequent writes preserve the user's value and comments; existing files missing the key are not retrofitted", proof: "deferred:test:packages/cli/tests/config.test.ts#discovery_setting_is_explained_and_written", boundary: unit, falsifiers: [omit_discovery_setting_from_new_config, omit_discovery_setting_from_schema], sources: [S5, S6, S7, S8] }
crosses:
  - { mechanism: profiles-and-state, answer: works, proof: "A5", obligations: { configuration-isolation: "A7", credentials-isolation: "n/a: the counter carries no credentials and the environment and mounting are unchanged", state-isolation: "A5,A7,A9" } }
  - { mechanism: config, answer: works, proof: "A7", obligations: { precedence: "A7", rejection: "A8", absence-of-side-effects: "A7,A8,A9" } }
  - { mechanism: engines, answer: works, proof: "A5", obligations: { safety: "A2,A4,A5", liveness: "A1,A3,A5", retries: "A1,A5", duplicate-effects: "A3,A5" } }
  - { mechanism: queue-and-store, answer: n/a, why: "the existing engine tick is called once per work pass; queue claims, persistence and record movement are unchanged" }
  - { mechanism: tracker-and-host-writes, answer: n/a, why: "only the cadence of discovery reads changes; tracker and host write contracts remain with the engine" }
  - { mechanism: events-and-notifications, answer: n/a, why: "existing console diagnostics remain observable; no event or notification delivery changes" }
guarantee:
  - { holds: "recoverable deadlines do not end the daemon; a discovery deadline does not prevent the queued tick, and unrelated errors stay visible", not_against: "an error outside the existing recoverable deadline class" }
  - { holds: "a daemon discovers on the first work pass and every N+1 work passes, independent of success or failure; each work pass still ticks once and an idle pass still waits as before", not_against: "a wall-clock discovery deadline, a slow tick or a paused or unmounted workflow; no promise of elapsed time between discoveries" }
  - { holds: "the configured cadence is local to the selected daemon and its loaded config; new config files explain the default and existing files keep their contents", not_against: "changing a running daemon's configuration without its existing restart mechanism" }
failures:
  - { step: discover, when: "a due discovery reaches its deadline", goes_to: "retain the missed host and deadline, run the queued tick, report the miss and resume the ordinary pass cadence", criteria: [A3, A5] }
  - { step: turn, when: "a recoverable deadline escapes the turn", goes_to: "report the error, await the existing idle interval and continue", criteria: [A1] }
  - { step: turn, when: "a nonrecoverable error escapes discovery or a tick", goes_to: "propagate the same error at the applicable boundary; do not disguise a defect as an idle pass", criteria: [A2, A4] }
  - { step: config, when: "an explicit discoverySkipLoops is not a nonnegative safe integer", goes_to: "refuse it by name without coercion, fallback or file mutation", criteria: [A8] }
cut:
  - "cron, another timer, wall-clock discovery schedules, adaptive backoff, tracker health state, persisted counters or new scheduler infrastructure"
  - "changes to engine or plugin interfaces, core deadline classification, queue or store semantics, chat cadence, pause or supervisor contracts"
  - "applying the setting to amy tick or amy run, a new CLI flag, live config reload or automatic edits to existing config files"
  - "changes to lifecycle checks, weakening the common-pass property, synthetic RED failures or manually edited evidence digests"
exit: "The original daemon error guarantees and the queued-work deadline guarantee have deterministic proofs; the built CLI proves the configured cadence and unchanged manual commands; real config creation, explanation and validation are proven; every declared production falsifier is rejected by its own proof and the lifecycle gates pass."
---

# A discovery timeout keeps the loop going

The daemon looks for new work on its first work pass, skips exactly
`discoverySkipLoops` following work passes, then looks again. The default is
3, so discovery runs on passes 1, 5, 9 and so on; 0 restores the previous
every-pass behavior. The same rule applies after a successful discovery and
after a deadline. A skipped discovery is not a failure. Every work pass
still advances the existing queue through the same pass function.

The counter belongs to one running daemon, starts at zero, and is not
persisted. Count only actual engine work passes, including idle passes and
passes whose discovery misses; do not count chat-only, paused, stopping or
unmounted iterations. Reset naturally on a new daemon process. Do not change
the existing idle interval, chat polling or stop behavior. An idle queue can
therefore wait several existing idle intervals before new discovery; this is
a pass count, not a promise about seconds.

Keep `onePass(engine)` discovering by default for manual callers. Give the
shared pass a small explicit way to skip discovery without bypassing its
tick. Keep cadence ownership at the daemon call site or in a small local
helper, not in an engine, a plugin or the shared config. Preserve the
existing test that all three commands use one pass; update its source check
for an explicit discovery argument if needed, without permitting any
command to call the engine's tick or discovery directly.

## The setting

```yaml
# Discover on the first daemon work pass, then skip this many passes.
# Queued work still advances on every pass, even when discovery fails.
# 0 discovers on every pass; 3 discovers on passes 1, 5, 9, and so on.
# This is a pass count, not a duration. Restart the daemon to apply a change.
discoverySkipLoops: 3
```

Use the existing host defaults, machine schema and profile layering.
Validate the resolved value without coercion and name the invalid key.
Add the commented setting to the annotated example and to the actual
shared config writer when the file does not yet exist, preserving the
existing minimal setup behavior; do not copy the entire example into new
installs or append a setting to an existing config. Reuse the existing
schema-driven config explanation and docs generators. Update the running
guide rather than the harness documentation.

## Proof design

A1 and A2 strengthen the existing tests with an ordered trace and finite
stop conditions. A3 and A4 drive the real shared pass using a scripted
Engine, with real DeadlineExceeded instances and the existing wrapped
message form. The normal path is not rewritten for these already-satisfied
criteria. For A1's early exit mutation, return from the loop rather than
manufacturing a rejection; for A2's swallow mutation the finite loop
must resolve and fail the rejection assertion rather than hang.

A5 and A6 run the built CLI with isolated homes and a local deterministic
engine fixture following the pattern in supervisor.test.ts. Record actual
discover and tick calls, including their order, with an independent expected
trace; do not compute expected cadence from production helpers. Cover
healthy and deadline discoveries, busy and idle ticks, two configurations
or profiles, a fresh process, explicit zero and omitted config. Disable
auto-update in the fixture, bound the run and clean up child processes.
Use finite traces and assertion failures for mutations; never use an
infinite loop, real network, arbitrary sleep as the cadence oracle, or
infrastructure failure as proof. Keep manual command checks independent
of daemon cadence. Build the current source before built-CLI proof runs and
after wiring falsifiers; the RED reproducer builds the isolated base.

A7 through A9 exercise real config files and the shared writer used by
setup, not a hand-created copy of the desired YAML. A9 also reads the
existing schema-driven explanation, not a separately authored description.
Use stable selector tokens and complete all test and fixture changes in RED.
Tests must compile against the base; where a new field is not yet typed,
read it through a narrow optional structural type, not any.

All falsifiers are separate production mutations selected by SF_FALSIFIER.
For the already-satisfied criteria use the existing alreadySatisfied RED
path, commit RED before wiring production mutations, and let independent
reproduction verify baseline success and HEAD rejection. New cadence and
configuration criteria must fail by assertion on base. Never replace
historical evidence or relax checks to deliver this plan. Renew only
affected delivered proof evidence using the official commands; check the
delivered update and runner plans when their referenced generated docs
change, and preserve the common-pass property's existing mutation.
