---
base: d4dfd2c44f1618844c53b165eaac83dc0c1b1adf
sources:
  - { id: S1, kind: friction, said: "installing @amykit/cli on Windows runs node-gyp for fs-ext@2.1.1 and stops asking for Visual Studio's Desktop development with C++ workload (issue #305)" }
  - { id: S2, kind: code, ref: "plugins/file-brief-store/src/FileBriefStore.ts", symbol: "flock", said: "the brief store serialises its writers through fs-ext's flock, wrapped in a promise so a contested lock stays off the event loop" }
  - { id: S3, kind: code, ref: "plugins/file-brief-store/package.json", said: "the plugin declares fs-ext ^2.1.1 as a dependency and @types/fs-ext as a devDependency" }
  - { id: S4, kind: code, ref: "plugins/file-store/package.json", said: "@amykit/plugin-file-store depends on @amykit/plugin-file-brief-store, and @amykit/cli depends on plugin-file-store, so installing the command installs the native module" }
  - { id: S5, kind: code, ref: "packages/core/src/process-lock.ts", symbol: "takeLock", said: "core already locks a file by writing a lock file that names its holder, its stamp and its lease, exported from @amykit/core and taken by the daemon and the desk" }
  - { id: S6, kind: decision, said: "Decided 2026-12-25: the brief store locks through core's takeLock, the plugin declares no native dependency, and one writer at a time still holds a brief" }
touches:
  - plugins/file-brief-store/src/FileBriefStore.ts
  - plugins/file-brief-store/package.json
  - plugins/file-brief-store/tests/FileBriefStore.test.ts
  - plugins/file-brief-store/README.md
  - scripts/tests/no-native-compiler.test.ts
  - package-lock.json
  - registry/core.json
  - registry/plugin-file-brief-store.json
  - registry/file-store.json
  - docs/changelog/index.md
  - docs/manifest.json
  - docs/start/installation.md
  - packages/core/src/process-lock.ts
  - packages/core/tests/process-lock.test.ts
  - .github/workflows/software-factory.yml
criteria:
  - { id: A1, statement: "the brief store locks a brief's file with core's takeLock and keeps no lock of its own, and two writers in one process and in two processes still take turns", proof: "test:plugins/file-brief-store/tests/FileBriefStore.test.ts", sources: [S2, S5, S6] }
  - { id: A2, statement: "plugins/file-brief-store declares no fs-ext, package-lock.json carries no entry for it, and a brief written is still replaced whole with its questions carried", proof: "test:plugins/file-brief-store/tests/FileBriefStore.test.ts", sources: [S3, S6] }
  - { id: A3, statement: "a manifest, lockfile entry or import under packages/ or plugins/ naming fs-ext fails a check naming the package, and the shipped command depends on nothing that compiles on install", proof: "test:scripts/tests/no-native-compiler.test.ts", sources: [S1, S4] }
crosses:
  - { mechanism: briefs, answer: works, proof: "A1; the brief store still writes only when its text moved, through the same read-modify-write under the lock" }
  - { mechanism: process-locks, answer: works, proof: "A1; process-lock fails fast on EPERM when the lock path does not exist, tested in packages/core/tests/process-lock.test.ts", obligations: { mutual-exclusion: A1, lock-lifetime: A1, interruption: A1, release: A1 } }
guarantee:
  - { holds: "what a brief write does is unchanged: one record per id, its sections and questions carried, the file replaced whole", not_against: "the shape of the brief or the fields it carries, which this row does not touch" }
  - { holds: "no package amy publishes needs a native toolchain to install", not_against: "the harness plugins, which shell out to a harness the user installs themselves" }
cut:
  - "fs-ext as an optionalDependency with a JavaScript fallback: refused, core's lock is already there and two ways to lock one file is one too many (S5, S6)"
exit: "`npm install -g @amykit/cli` on Windows finishes with no node-gyp and no Visual Studio, no shipped package depends on fs-ext, and two writers of one brief still take turns through core's lock"
---
# An install brings no compiler

Installing the command on Windows asks for Visual Studio's C++ workload because one
plugin locks a file with `fs-ext`. Core already keeps a lock that names its holder
and outlives a crash.
