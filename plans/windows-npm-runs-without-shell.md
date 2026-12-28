---
base: 8649f79a193375da0539e8d3dba8246184310a8c
sources:
  - { id: S1, kind: friction, said: "2026-12-28: on Windows 10 with Node 22+, amy add <plugin> and amy tick auto-update fail with spawn EINVAL because amy spawns npm.cmd without a shell" }
  - { id: S2, kind: code, ref: "packages/cli/src/install.ts", symbol: "packageManager", said: "packageManager returns npm.cmd on win32 and callers pass it directly to runner.run without a shell" }
  - { id: S3, kind: decision, said: "centralize all npm invocations through a single runNpm helper that executes npm-cli.js via process.execPath without a shell on Windows, leaving macOS and Linux unchanged. Decided 2026-12-28" }
touches:
  - packages/cli/src/install.ts
  - packages/cli/src/add.ts
  - packages/cli/src/update.ts
  - packages/cli/src/fork.ts
  - packages/cli/src/workflow-add.ts
  - packages/cli/tests/install.test.ts
  - .github/workflows/windows-npm.yml
  - .changeset/fix-windows-npm-spawn-einval.md
criteria:
  - { id: AC1, statement: "on Windows, amy add @amykit/plugin-telegram installs the plugin via process.execPath + npm-cli.js without spawning npm.cmd directly", proof: "deferred:test:packages/cli/tests/install.test.ts", sources: [S1, S2, S3] }
  - { id: AC2, statement: "installs work when AMY_HOME contains spaces and accented characters", proof: "deferred:test:packages/cli/tests/install.test.ts", sources: [S1, S3] }
  - { id: AC4, statement: "package names containing &, | or quotes are passed as literal argv without shell command injection", proof: "deferred:test:packages/cli/tests/install.test.ts", sources: [S3] }
  - { id: AC5, statement: "missing npm or npm failures exit non-zero and surface an actionable error message", proof: "deferred:test:packages/cli/tests/install.test.ts", sources: [S1, S3] }
  - { id: AC6, statement: "macOS and Linux keep invoking npm directly with identical arguments", proof: "deferred:test:packages/cli/tests/install.test.ts", sources: [S2, S3] }
crosses:
  - mechanism: install-and-update
    answer: works
    proof: "deferred:test:packages/cli/tests/install.test.ts"
    obligations:
      partial-failure: "n/a: changes only how npm is spawned on Windows; existing partial-failure handling is unchanged"
      rollback: "n/a: changes only how npm is spawned on Windows; existing rollback logic is unchanged"
      installation-consistency: "n/a: changes only how npm is spawned on Windows; existing consistency checks are unchanged"
      recovery: "n/a: changes only how npm is spawned on Windows; existing recovery flow is unchanged"
guarantee:
  - { holds: "every npm invocation in @amykit/cli runs through runNpm using process.execPath + npm-cli.js without a shell on Windows, preventing spawn EINVAL and cmd.exe argument injection", not_against: "a broken or missing Node.js/npm installation on the host machine" }
exit: "on Windows with Node 22+, amy add @amykit/plugin-telegram installs the plugin and amy tick auto-update runs without spawn EINVAL"
---

# Windows npm runs without shell

On Windows, Node.js >=22 refuses `spawn("npm.cmd", ...)` without a shell (`EINVAL`), breaking `amy add`, `amy update`, `amy tick` auto-update, plugin forks, and `amy workflow add`.

Route every npm call in `@amykit/cli` through a single `runNpm` helper in `packages/cli/src/install.ts` that resolves `npm-cli.js` and invokes it via `process.execPath` without a shell on Windows, while keeping macOS and Linux identical.
