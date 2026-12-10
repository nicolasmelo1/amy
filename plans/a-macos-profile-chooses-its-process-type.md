---
base: 1213de25142b13bcbf6716789b55619bba2cf8c7
sources:
  - { id: S1, kind: code, ref: packages/cli/src/supervisor/launchd.ts, symbol: plistOf, said: "The generated LaunchAgent always writes Background as ProcessType." }
  - { id: S2, kind: code, ref: packages/cli/src/index.ts, symbol: startedUnderSupervisor, said: "Amy start loads the selected profile and installs a LoopSpec through the host supervisor." }
  - { id: S3, kind: code, ref: packages/cli/src/config.ts, symbol: loadConfig, said: "A selected profile's config overlays the machine config." }
  - { id: S4, kind: reference, ref: docs/design/amy-answers-in-the-chat.md, said: "The supervisor contract covers start, crash restart and stop through the real macOS, Linux and Windows supervisors in CI." }
  - { id: S5, kind: friction, said: "On 2026-12-09, with the same worktree, Node 24 and two Vitest workers, launchd Standard took 7 seconds for typecheck and 21 seconds for 36 tests. Background took 48 and 84 seconds. Both short runs passed." }
  - { id: S6, kind: friction, said: "The complete Standard fast check passed in 171 seconds with 4,150 tests passing and three skipped. Two complete Amy daemon runs in Background reported 51 and 33 failures after about 16 and 15 minutes of Vitest respectively. Tests and hooks hit timeouts." }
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
  - { id: A1, statement: "The selected profile resolves macos.processType from the existing config layers. An omitted setting resolves to Background, Standard can be inherited from machine config or set in one profile, and an explicit Background profile override wins over a Standard machine setting. A sibling still sees its own effective value.", proof: "deferred:test:packages/cli/tests/config.test.ts", sources: [S3, S7] }
  - { id: A2, statement: "A supervised macOS start refuses a non-mapping macos block, null or unsupported processType, and non-string processType with a diagnostic naming the bad key. It does so before writing the plist, invoking bootout or bootstrap, or touching another profile.", proof: "deferred:test:packages/cli/tests/config.test.ts; deferred:test:packages/cli/tests/supervisor.test.ts", sources: [S1, S2, S7, S8] }
  - { id: A3, statement: "A real macOS supervisor CI test writes Standard in an isolated profile config, starts the built Amy CLI and verifies the generated plist, the loaded launchd service and Amy's live PID. The same test checks that a config with no processType generates Background and that stopping the probe removes its service.", proof: "deferred:test:packages/cli/tests/supervisor.test.ts", sources: [S1, S2, S4, S7] }
  - { id: A4, statement: "On macOS, a config change followed by amy stop and amy start loads the new ProcessType for the same profile without duplicating its daemon or modifying a sibling. A failed bootstrap exits nonzero with the profile and launchctl error, and a later start can recover.", proof: "deferred:test:packages/cli/tests/supervisor.test.ts", sources: [S2, S4, S7, S8] }
  - { id: A5, statement: "Linux systemd and Windows Task Scheduler keep their existing service specs and detached starts keep their existing behavior when macos.processType is present. The existing real-supervisor jobs remain green on all three platforms, including crash restart and clean stop.", proof: "deferred:test:packages/cli/tests/supervisor.test.ts", sources: [S2, S4, S7] }
  - { id: A6, statement: "The config schema, annotated template and generated docs show the default, allowed values, macOS scope, per-profile location and stop/start procedure. The packaged CLI registry and all activated factory evidence rebuild and validate from the implementation head.", proof: "deferred:test:packages/cli/tests/config-template.test.ts; deferred:test:packages/cli/tests/registry-item.test.ts", sources: [S3, S7] }
crosses:
  - { mechanism: config, answer: works, proof: "deferred:A1; deferred:A2; deferred:A6" }
  - { mechanism: profiles-and-state, answer: works, proof: "deferred:A3; deferred:A4; deferred:A5" }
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
---

# A macOS profile chooses its process type

Implement after the diagram writer in PR #263. The config belongs to the host because Amy owns the LaunchAgent. Load it through the existing machine and profile layers and apply it when the macOS supervisor installs a job. Keep `Background` for existing profiles. An operator can apply `Standard` to one profile through `$AMY_HOME/profiles/<profile>/config.yaml`.

```yaml
macos:
  processType: Standard
```

## Implementation surface

- `packages/cli/src/config.ts` owns the config shape, allowed values, defaults and annotated template. Use the existing profile overlay. Register the setting so `amy config explain` can describe it.
- `packages/cli/src/index.ts` passes the selected profile's effective value through the supervised macOS start path. Validate before supervisor side effects. `packages/cli/src/supervisor/index.ts` types the launch setting, and `packages/cli/src/supervisor/launchd.ts` writes it into the plist.
- Extend `config.test.ts`, `config-template.test.ts` and `supervisor.test.ts`. Run the real supervisor tests with `AMY_SUPERVISOR_TEST=1` in the existing macOS, Linux and Windows matrix. The Standard integration assertion must fail if the plist writer is reverted to a literal Background.
- Regenerate configuration docs and the CLI package registry. Add the CLI patch changeset and regenerate the changelog and manifest. Rerun and seal the factory gates activated by the source changes, including `amy-answers-in-the-chat` and `every-claim-and-path-agrees`. Use `sf check` to discover any additional gate evidence the implementation activates, and declare the exact paths when grooming before execution.

## Operational proof

Use a disposable profile for the real supervisor tests. For the installation that exhibited the failure, capture the recorded Background result and run the same fast check through Amy after applying Standard with a profile stop/start. Inspect the loaded service with `launchctl`, measure the typecheck and Vitest stages, and save the full output and state transition. Keep the timeout and worker settings fixed. Record the tested head, runtime and command exit status. The full check must pass and the item must leave CHECKING by its green path before delivery. Treat runtimes as observations.
