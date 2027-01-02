---
base: b8e46229e3f74f143ba1fdf2dc03efc7f4377172
sources:
  - { id: S1, kind: friction, ref: "packages/cli/src/assemble.ts", said: "assembling a machine reads config.yaml and resolves plugins from disk, so a third-party host embedding amy cannot mount a workflow with in-memory ports" }
  - { id: S2, kind: reference, ref: "docs/design/the-command-line-holds-no-rule.md", said: "every built-in operation lives in @amykit/services and runs through invoke once the host hands it the mounted ports" }
  - { id: S3, kind: decision, said: "a programmatic mount entry in @amykit/services accepts an explicit workflow and pre-instantiated ports (store, queue, engine, notifier, agent, stopSwitch, budget) without reading config.yaml, amyHome or process.env. Decided 2026-12-26" }
  - { id: S4, kind: decision, said: "the CLI becomes a caller of the same programmatic mount entry: it reads config.yaml, resolves local plugins and passes them in, rather than owning a separate assembly path. Decided 2026-12-26" }
  - { id: S5, kind: decision, said: "missing a required port declared by the workflow is refused at programmatic mount with the same unmet-needs diagnostic the CLI produces. Decided 2026-12-26" }
touches:
  - packages/services/src/mount.ts
  - packages/services/src/index.ts
  - packages/services/tests/programmatic-mount.test.ts
  - packages/cli/src/assemble.ts
  - packages/cli/tests/assemble.test.ts
  - docs/design/a-machine-mounts-from-code.md
  - docs/index.md
  - plans/next-steps.md
  - registry/services.json
  - registry/cli.json
  - docs/manifest.json
  - docs/changelog/index.md
criteria:
  - { id: A1, done: true, statement: "a caller mounts a workflow and invokes @amykit/services operations (status, look, tick, budget) with in-memory ports and no config.yaml on disk", proof: "test:packages/services/tests/programmatic-mount.test.ts#mounts and invokes operations with no config file", sources: [S1, S2, S3] }
  - { id: A2, done: true, statement: "mounting programmatically with a missing required port fails before any operation runs, naming the unmet port", proof: "test:packages/services/tests/programmatic-mount.test.ts#refuses a mount with an unmet port", sources: [S3, S5] }
  - { id: A3, done: true, statement: "the CLI's assembleProfile delegates to the same programmatic mount entry after loading config.yaml and local plugins, with existing CLI assembly tests unchanged", proof: "test:packages/cli/tests/assemble.test.ts#delegates assembly to the programmatic mount entry", sources: [S4] }
crosses:
  - { mechanism: mount-and-capabilities, answer: works, proof: "A2" }
  - { mechanism: config, answer: n/a, why: "config.yaml format and loading stay unchanged for CLI users; programmatic callers bypass config.yaml altogether" }
  - { mechanism: queue-and-store, answer: works, proof: "A1" }
guarantee:
  - { holds: "any third-party host can embed amy and run @amykit/services operations by injecting ports in code, with no config.yaml or CLI involved", not_against: "local-only operations (setup, update, start, stop) that explicitly manage a local CLI installation" }
cut:
  - "SaaS concepts (tenants, billing, auth): amy stays a generic workflow framework; hosts inject scoped ports"
exit: "@amykit/services exports a programmatic mount entry that runs operations with injected in-memory ports and no config.yaml, and the CLI delegates to it"
---

# A machine mounts from code

Embedding amy inside another application should not require `config.yaml`, `amyHome` or the CLI. `@amykit/services` exposes a pure dependency-injection entry that takes a workflow and instantiated ports directly, and the CLI becomes one caller of it.
