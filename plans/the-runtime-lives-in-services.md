---
sources:
  - { id: S1, kind: friction, ref: "docs/development/shared-runtime-extraction.md", said: "operations live in @amykit/services, but the production ServicesRuntime implementation (cliServicesRuntime) and ~20 non-terminal modules still live inside packages/cli/src, so a headless host, server or SDK cannot run them without importing the CLI and Commander" }
  - { id: S2, kind: reference, ref: "docs/design/amy-speaks-in-domains.md", said: "the command line, the server and the SDK are doors over one contract; every operation is implemented once and no door owns a parallel runtime" }
  - { id: S3, kind: reference, ref: "plans/a-machine-mounts-from-code.md", said: "a programmatic mount entry in @amykit/services mounts a workflow and ports without reading config.yaml, and the CLI delegates assembly to it" }
  - { id: S4, kind: decision, said: "a shared production runtime factory in @amykit/services (using ports/adapters in @amykit/core where process-wide) fills every ServicesRuntime capability (status, work, discovery, queue, brief, workflows, plugins, install, machine, skills, config, contract) without importing @amykit/cli or Commander. Decided 2027-01-02" }
  - { id: S5, kind: decision, said: "config.yaml is optional: pre-instantiated ports work directly, config.yaml loads plugins when present, explicit inputs work without config.yaml, and explicit inputs override config and defaults. Decided 2027-01-02" }
  - { id: S6, kind: decision, said: "zero regression of existing functionality: discovery-timeout-still-ticks (pass.ts), child cancellation, queue retention/prune/recover, update lock/rollback/repair and exit codes 1/2/3, doctor diagnostics, skills installation, installContract scoping, and all existing CLI commands, flags, outputs and evidence scenarios are preserved intact. Decided 2027-01-02" }
  - { id: S7, kind: decision, said: "packages/cli shrinks to a thin terminal door: cliServicesRuntime and extracted runtime modules are removed from packages/cli/src, and command-rule.ts shrinks HOST_MODULES to block direct port access. Decided 2027-01-02" }
touches:
  - packages/core/src/plugin.ts
  - packages/core/src/index.ts
  - packages/services/src/runtime.ts
  - packages/services/src/mount.ts
  - packages/services/src/local-runtime.ts
  - packages/services/src/index.ts
  - packages/services/tests/shared-runtime.test.ts
  - packages/services/tests/runtime-equivalence.test.ts
  - packages/cli/src/index.ts
  - packages/cli/src/assemble.ts
  - packages/cli/src/pass.ts
  - packages/cli/src/command-rule.ts
  - packages/cli/tests/assemble.test.ts
  - packages/cli/tests/command-rule.test.ts
criteria:
  - { id: A1, statement: "a headless caller imports the runtime factory from @amykit/services without @amykit/cli or commander and invokes real file-backed operations across every ServicesRuntime domain", proof: "deferred:test:packages/services/tests/shared-runtime.test.ts#runs all production service domains headlessly without cli", sources: [S1, S2, S4] }
  - { id: A2, statement: "the shared runtime preserves discovery-timeout-still-ticks, child cancellation, queue retention, install.update lock/rollback/repair with exit codes 1/2/3, and installContract scoping and fingerprints", proof: "deferred:test:packages/services/tests/shared-runtime.test.ts#preserves pass timeout cancellation update rollback and contract scoping", sources: [S6] }
  - { id: A3, statement: "the shared factory accepts injected ports, loads config.yaml when present, runs with explicit inputs without config.yaml, applies explicit overrides over config and defaults, and refuses unmet ports", proof: "deferred:test:packages/services/tests/shared-runtime.test.ts#resolves optional config explicit precedence and unmet ports", sources: [S3, S5] }
  - { id: A4, statement: "driving the same fixtures through the CLI and through the headless runtime factory produces equivalent structured results, declared errors, exit codes and filesystem side effects, with no mocked ServicesRuntime", proof: "deferred:test:packages/services/tests/runtime-equivalence.test.ts#matches cli and headless results errors and side effects", sources: [S2, S6, S7] }
  - { id: A5, statement: "every existing CLI test suite and evidence scenario passes with zero lost functionality, preserving all existing commands, flags, exit codes and observable outputs", proof: "deferred:test:packages/cli/tests/assemble.test.ts#existing cli behaviour stays intact through shared runtime", sources: [S6] }
  - { id: A6, statement: "cliServicesRuntime and all extracted non-terminal production modules (pass, config/slices/loader/drawn/project, workflow/workflow-add, add/fork/update/auto-update/doctor, skills/skills-record/harnesses, supervisor/*) are removed from packages/cli/src (not left behind as duplicate copies), reducing packages/cli/src to a thin terminal door (entry point, operations/* argv/presentation/answer, interactive prompts, and host-only commands)", proof: "deferred:test:packages/cli/tests/command-rule.test.ts#cli holds no extracted runtime modules or cliServicesRuntime", sources: [S1, S7] }
  - { id: A7, statement: "packages/cli/src/command-rule.ts shrinks HOST_MODULES to remove index.ts and all extracted runtime modules so no CLI file reaches state ports directly, and a static boundary check fails if @amykit/services or @amykit/core imports @amykit/cli or commander", proof: "deferred:test:packages/cli/tests/command-rule.test.ts#enforces shrunken host port allowlist and cli independence", sources: [S1, S4, S7] }
crosses:
  - { mechanism: mount-and-capabilities, answer: works, proof: "deferred:A3" }
  - { mechanism: config, answer: works, proof: "deferred:A3" }
  - { mechanism: queue-and-store, answer: works, proof: "deferred:A1" }
  - { mechanism: process-locks, answer: works, proof: "deferred:A2" }
  - { mechanism: checkouts-and-leases, answer: works, proof: "deferred:A4" }
  - { mechanism: budget-and-evidence, answer: works, proof: "deferred:A1" }
guarantee:
  - { holds: "every @amykit/services operation runs in production from a single shared runtime factory with optional config.yaml and zero dependency on @amykit/cli, while packages/cli is reduced to a thin terminal door with no lost functionality", not_against: "terminal-only presentation, argv parsing, or interactive prompts that belong to the CLI door" }
cut:
  - "generating the HTTP server (packages/server) and typed SDK (packages/sdk): those follow once the shared runtime is in place"
  - "in-process multi-machine isolation and external tick driving: covered by Two machines run in one process and A tick is driven from outside"
exit: "@amykit/services exports the shared production runtime factory without @amykit/cli, proven equivalent to the CLI with zero regressions, while cliServicesRuntime and extracted runtime modules are removed from packages/cli"
---

# The runtime lives in services

`docs/design/amy-speaks-in-domains.md` establishes that the command line, the server and the SDK are doors over one contract. While operations already live in `@amykit/services`, their production runtime (`cliServicesRuntime` and ~20 non-terminal modules in `packages/cli/src`) is still trapped inside the CLI executable.

This plan formalises the extraction mapped in `docs/development/shared-runtime-extraction.md` with strict non-regression and code-reduction gates:

1. **Complete shared production runtime**: extract every `ServicesRuntime` capability (`status`, `work`, `discovery`, `queue`, `brief`, `workflows`, `plugins`, `install`, `machine`, `skills`, `config`, `contract`) behind an exported factory in `@amykit/services` (and process-wide ports in `@amykit/core`), with zero dependency on `@amykit/cli` or Commander.
2. **Unified optional-config assembly**: converge `config.yaml` loading, explicit arguments/overrides and pre-instantiated ports onto the same shared assembly/runtime entry point, with deterministic precedence (`injected ports > explicit inputs > config.yaml > defaults`).
3. **Zero regression, drastic CLI reduction**: prove behavioural equivalence between CLI and headless execution on real file-backed fixtures, keep every existing CLI test and evidence scenario green, physically remove `cliServicesRuntime` and the extracted runtime modules from `packages/cli/src`, and tighten `HOST_MODULES` in `packages/cli/src/command-rule.ts` so the CLI stays a thin terminal door permanently.
