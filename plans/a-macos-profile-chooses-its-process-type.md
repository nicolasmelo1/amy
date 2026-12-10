---
base: ba8b725a38f29ff1058cb25bad790206d15d757b
sources:
  - { id: S1, kind: code, ref: packages/cli/src/supervisor/launchd.ts, symbol: plistOf, said: "The generated LaunchAgent always writes Background as ProcessType." }
  - { id: S2, kind: code, ref: packages/cli/src/index.ts, symbol: startedUnderSupervisor, said: "Amy start loads the selected profile and installs a LoopSpec through the host supervisor." }
  - { id: S3, kind: code, ref: packages/cli/src/config.ts, symbol: loadConfig, said: "A selected profile's config overlays the machine config." }
  - { id: S4, kind: reference, ref: docs/design/amy-answers-in-the-chat.md, said: "The supervisor contract covers start, crash restart and stop through the real macOS, Linux and Windows supervisors in CI." }
  - { id: S5, kind: friction, said: "On 2026-12-09, with the same worktree, Node 24 and two Vitest workers, launchd Standard took 7 seconds for typecheck and 21 seconds for 36 tests. Background took 48 and 84 seconds. Both short runs passed." }
  - { id: S6, kind: friction, said: "Standard passed the complete fast check in 171 seconds. In Background, two Amy daemon runs hit timeouts and reported 51 and 33 failures after 16 and 15 minutes of Vitest." }
  - { id: S7, kind: decision, said: "Expose a macOS-only config option through Amy after the diagram writer. Preserve Background by default and let an operator select Standard for one profile." }
  - { id: S8, kind: friction, said: "A manual bootout followed by an immediate bootstrap returned launchctl error 5. A later bootstrap restored the original service. A restart report must distinguish a loaded service from a plist written to disk." }
touches:
  - packages/cli/src/config.ts
  - packages/cli/src/index.ts
  - packages/cli/src/supervisor/index.ts
  - packages/cli/src/supervisor/launchd.ts
  - packages/cli/tests/config.test.ts
  - packages/cli/tests/config-template.test.ts
  - packages/cli/tests/supervisor.test.ts
  - docs/reference/configuration.md
  - docs/start/configuration.md
  - docs/changelog/index.md
  - docs/manifest.json
  - registry/cli.json
  - .changeset/macos-launch-agent-process-type.md
  - .software-factory/evidence/a-brief-is-groomed-through-amy.json
  - .software-factory/evidence/a-workspace-is-a-capability.json
  - .software-factory/evidence/amy-add-remove.json
  - .software-factory/evidence/amy-answers-in-the-chat.json
  - .software-factory/evidence/amy-update.json
  - .software-factory/evidence/bare-install.json
  - .software-factory/evidence/errand.json
  - .software-factory/evidence/every-claim-and-path-agrees.json
  - .software-factory/evidence/harness-usage.json
  - .software-factory/evidence/note-to-plan.json
  - .software-factory/evidence/nothing-is-lost.json
  - .software-factory/evidence/project-phases.json
  - .software-factory/evidence/ticket-to-qa.json
  - .software-factory/evidence/workflow-new.json
criteria:
  - { id: A1, statement: "macos.processType resolves to Background when omitted. Standard can be inherited from machine config or set by one profile. An explicit profile override wins over the machine value and leaves sibling profile values intact.", proof: "deferred:test:packages/cli/tests/config.test.ts", sources: [S3, S7] }
  - { id: A2, statement: "A supervised macOS start refuses a non-mapping macos block, null or unsupported processType, and non-string processType with a diagnostic naming the bad key. It does so before writing the plist, invoking bootout or bootstrap, or touching another profile.", proof: "deferred:test:packages/cli/tests/config.test.ts; deferred:test:packages/cli/tests/supervisor.test.ts", sources: [S1, S2, S7, S8] }
  - { id: A3, statement: "A real macOS CI test starts built Amy with an isolated profile set to Standard and verifies the generated plist, loaded launchd service and live PID. Omitting the setting generates Background.", proof: "deferred:test:packages/cli/tests/supervisor.test.ts", sources: [S1, S2, S4, S5, S6, S7] }
  - { id: A4, statement: "After a config change, amy stop removes the service and amy start loads the new ProcessType for that profile. The test proves there is one live daemon and the sibling service is untouched.", proof: "deferred:test:packages/cli/tests/supervisor.test.ts", sources: [S2, S4, S7, S8] }
  - { id: A5, statement: "Linux systemd and Windows Task Scheduler keep their existing service specs and detached starts keep their existing behavior when macos.processType is present. The existing real-supervisor jobs remain green on all three platforms, including crash restart and clean stop.", proof: "deferred:test:packages/cli/tests/supervisor.test.ts", sources: [S2, S4, S7] }
  - { id: A6, statement: "The config schema, annotated template and generated docs show the default, allowed values, macOS scope, per-profile location and stop/start procedure. The packaged CLI registry and all activated factory evidence rebuild and validate from the implementation head.", proof: "deferred:test:packages/cli/tests/config-template.test.ts; deferred:test:packages/cli/tests/registry-item.test.ts", sources: [S3, S7] }
  - { id: A7, statement: "A failed bootstrap exits nonzero with the profile and launchctl error. A later start for that profile recovers.", proof: "deferred:test:packages/cli/tests/supervisor.test.ts", sources: [S2, S8] }
crosses:
  - { mechanism: config, answer: works, proof: "deferred:A1; deferred:A2; deferred:A6" }
  - { mechanism: profiles-and-state, answer: works, proof: "deferred:A3; deferred:A4; deferred:A5; deferred:A7" }
guarantee:
  - { holds: "Amy installs the selected profile's explicit launchd process type and preserves the existing default on macOS.", not_against: "A host under arbitrary load or a new unrelated test failure." }
failures:
  - { step: "amy start", when: "the macOS configuration has an invalid shape or value", goes_to: "refuse with the config key before manipulating the LaunchAgent" }
  - { step: "amy start", when: "launchctl bootstrap fails", goes_to: "report the supervisor error and exit nonzero; a later start of that profile can recover" }
  - { step: "verification", when: "the Standard run has test failures or remains in CHECKING", goes_to: "save the log and diagnose the failure before marking the plan delivered" }
cut:
  - "Priority controls for systemd, Task Scheduler or detached runs"
  - "Automatic live reconfiguration of a running profile"
  - "A global change of default, per-command priorities, or changing timeouts, workers and retry limits to get a green check"
  - "A wall-clock threshold in CI or a guarantee that Standard prevents every timeout"
exit: "The macOS CI job proves config-to-launchd behavior and rejects a reintroduced hardcoded Background value, non-macOS supervisor jobs pass, factory evidence is fresh, and the real Amy Standard check follows its green state transition with logs attached."
deviations:
  - "README.md: the loop's priority is described where the loop is, so the note is linked from there; this plan declared no docs page for it"
---

# A macOS profile chooses its process type

Schedule this after the diagram writer in #263. Put `macos: { processType: Standard }` in `$AMY_HOME/profiles/<profile>/config.yaml` to opt in.

Keep the setting and schema in `config.ts`. Pass the selected profile's value through `index.ts` and the supervisor contract to the plist writer in `launchd.ts`.

Run the real supervisor test in the existing CI matrix with `AMY_SUPERVISOR_TEST=1`. Reverting the plist writer to a literal Background must fail the macOS assertion.

Regenerate the docs and CLI registry. Use `sf check` to discover activated factory gates, then rerun and seal them.

For operational proof, compare the recorded Background run with Amy running the same full check in Standard. Keep workers and timeouts fixed. Record the head, loaded launchd mode, runtimes, exit status and green transition out of CHECKING.
