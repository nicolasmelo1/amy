# The shared runtime a headless consumer still needs

`docs/design/amy-speaks-in-domains.md` says the command line, the server and
the SDK are doors over one contract. The operations already live in
`@amykit/services` and take typed capabilities through `ServicesRuntime`
(`packages/services/src/runtime.ts`). What is not yet shared is the
*production* implementation of those capabilities: today only
`cliServicesRuntime` in `packages/cli/src/index.ts` fills them with real file
stores, mounters, an npm runner and a process supervisor. Anything outside the
command line that wants the same behaviour (a server, an SDK client, a test
harness) would have to import `packages/cli`, which also loads Commander and
the executable entry point, the one thing a headless consumer must not do.

This note lists the concrete extraction still owed. It is a boundary map, not
a plan: nothing here changes the contract, the operations or the gates. The
work is to move the production implementations behind package exports a
headless consumer can import, keeping the CLI as a thin host.

## What already moved

- Every built-in command is an operation in `@amykit/services`, with output
  schemas, declared errors, declared exits and declarative `presentation`.
- `ServicesRuntime` in `packages/services/src/runtime.ts` is the typed surface
  a door fills: `status`, `work`, `queue`, `brief`, `workflows`, `plugins`,
  `install`, `machine`, `skills`, `config`, `contract`, `discovery`.
- The services' own logic that is not infrastructure (budget and window
  arithmetic, status projection, move selection, output validation) lives in
  the domains and is covered by headless tests in
  `packages/services/tests/`.
- `installContract` (fingerprint + `x-amy-usable` projection, built-in and
  pre-mount usability, profile scoping) lives in
  `packages/services/src/domains/contract/model.ts`. `ContractService.read`
  applies it for every door; the CLI host only gathers installed contributions
  and the selected profile through `ContractRuntime.install()`.

## What is still CLI-only and must be extracted

Each entry names the CLI code that holds a production rule or adapter and the
capability it fills. A headless runtime needs the same code behind an exported
factory in `@amykit/services` (or, where it is process-wide infrastructure,
`@amykit/core`).

| Capability | Production code today | Needed extraction |
| --- | --- | --- |
| `status.read`, `budget.read` | `readStatusSnapshot`, `usageThenNow`, `subscriptionUsage`, `phasesOf`, `standingThroughCalls`, `countIn` in `packages/cli/src/index.ts` | file-backed status repository (queue, store, notes, needs-input, event log) plus phase/usage readers; `buildStatusFromSnapshot` already lives in the status service |
| `work.tick`, `work.run`, `work.look` | `engineOrExit`, `aroundWorkflow`, `onePass`, `workMoveOf`, child-cancellation via `runner.killAll` | an engine session factory: mount the profile's workflow, load store/queue plugins, expose `onePass({discover})` and `cancelRunning()`; the service already consumes `WorkExecutionSession` |
| `discovery.discover` | same engine as `work` (`engineOrExit().discover`) | share the engine session factory above |
| `queue.*` | `FileQueue` wiring, retention policy, brief retirement (`pruneQueue`/`recoverQueue` runtimes) | queue repository over the file queue plugin with the retention rules the CLI passes today |
| `brief.*` | `briefsFor`, brief storage paths and section/check projections | brief repository and the workflow's brief schema reader |
| `workflows.*` | `workflow.ts` helpers (create, add, check, patch, list), `loadMountable`, `assemble` | workflow store/loader: read and write workflow directories, compose against mounted plugins, walk the diagram |
| `plugins.*` | `whatPackageIs`, `installIntoPluginsRoot`, `addInstalled`, `addFork`, `writeAddedEntry`, `pickedIsInstalled`, `localWorkflow`, `rollback` | npm-backed plugin installer behind a `CommandRunner` capability, plus the profile/config write path |
| `install.doctor` | `doctorReport`, `diagnose`, `findSupervisor`, `supervisorCheck`, `pluginChecks`, `briefsFor`, `envFileList` | diagnostics collector: config/profile resolution, plugin checks, supervisor probe, schema/environment discovery |
| `install.update` | `updateCommand`, `executeUpdateUnderBoundary`, `beginUpdate`, `updateBoundary`, `refuseIncompleteStart`, `repairIncompleteInstallation`, `assembleProfiles`, `postUpdateContributions`, `migrateRootFiles`, `refreshPricesWhenStale`, `rewriteSkillsInto` | the update transaction as a service-level unit: lock boundary, install/mutate/rollback, boot check, repair path, post-update hooks; keep exit classification 1/2/3 in the operation |
| `machine.start`, `machine.stop` | daemon spawn/reap, supervisor install/uninstall, pid record, `claimDaemonBoundary`, `runningProfileDaemon`, `runningSharedDaemon`, `stopSwitch` | process/supervisor adapter and lock ports; `packages/cli/src/supervisor/*` and `auto-update.ts` are the implementations to move behind them |
| `skills.install` | `writeSkills`, `skillTargets`, `linkHarnessSkills`, `keepSkills`, `locateSkill`, `ownSkillRoot`, `recordWrite` | skills installer with a harness locator capability |
| `config.explain` | `explainConfig` runtime (config/profile resolution, defaults, sources) | config repository/explainer over existing config helpers |

Cross-cutting: `packages/cli/src/index.ts` also owns the `AmyConfig`
loading/resolution path, profile selection (`selected`, `configFor`),
`profilePaths`, the `.env` loading, `commandEnvironment`, and the
`contribution.host(json)` hand-off. These are the seams a headless runtime
factory needs to accept as parameters instead of reading `process.argv`,
`process.env` and the CLI's `program` options.

## What the extraction must keep

- Operations stay untouched: the extraction fills `ServicesRuntime`
  capabilities, it does not move rules back into the CLI or into doors.
- The command line remains one caller of the same runtime factory; its
  observable output, exit codes and evidence scenarios stay as they are.
- `installContract`'s scope policy (built-in services and `mount: false`
  operations usable in a profile scope; another profile's mounted operations
  described but unusable; fingerprints and local-only marks preserved) stays
  exactly as its gate proves. It is now shared by the real contract operation
  and the CLI host rather than implemented twice.
- No new package unless the dependency graph forces it: `@amykit/core` for
  ports/adapters, `@amykit/services` for the production repositories and
  runtime factory.

## Acceptance for the follow-up

- A test imports a production runtime factory from `@amykit/services` (or
  `@amykit/core`) without importing `@amykit/cli` or Commander, constructs it
  from a home directory and environment, and invokes operations with real
  file-backed stores (status, tick, run, queue prune/recover, contract) headlessly.
- The same fixture driven through the CLI and through that headless runtime
  produces equivalent structured results and the same effects, not a mocked
  `ServicesRuntime`.
- The CLI's host commands (`remove`, `workflow export`, daemon helpers) remain
  in `packages/cli`; the runtime factory covers everything the operations
  themselves call.
