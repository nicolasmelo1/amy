---
base: 5dee2915fb49b63260fc72deb80c2e307a0e5daa
sources:
  - { id: S1, kind: code, ref: "packages/cli/src/index.ts", symbol: "scheduledUpdate", said: "the scheduled update spawns `amy update` with no --workflow and the parent's process.env, so the child reads the project's, the default profile's and the machine's .env only" }
  - { id: S2, kind: code, ref: "packages/cli/src/index.ts", symbol: "assembleProfiles", said: "the update's boot check assembles every configured profile inside that one process, so a profile whose key lives only in its own profiles/<name>/.env mounts without it" }
  - { id: S3, kind: code, ref: "plugins/telegram/src/plugin.ts", said: "the Telegram plugin refuses its mount when TELEGRAM_BOT_TOKEN is not in process.env" }
  - { id: S4, kind: code, ref: "packages/cli/src/auto-update.ts", symbol: "settleDaemonUpdate", said: "a non-zero update makes the claim due again (retryDaemonUpdate) and returns false" }
  - { id: S5, kind: code, ref: "packages/cli/src/index.ts", symbol: "settlePendingDaemonUpdate", said: "start and daemon settle the due marker of every profile and throw when one does not settle, so one profile's failed update refuses every profile's start, every time" }
  - { id: S6, kind: code, ref: "packages/cli/src/index.ts", symbol: "mount-check", said: "a hidden command already assembles one profile (forks prepared, schedule and chat problems refused) and exits 1 naming the profile's problems" }
  - { id: S7, kind: code, ref: "packages/cli/src/env.ts", symbol: "environmentFor", said: "builds one profile's environment: drops keys another profile's file set, then reads project, profile and machine .env" }
  - { id: S8, kind: code, ref: "packages/cli/src/index.ts", symbol: "moveEverything", said: "a refused boot check rolls every move back and returns 1; a rollback that fails is only printed, and also returns 1" }
  - { id: S9, kind: ticket, said: "2026-11-17: personal failed the boot check without its Telegram token; the daemon stayed down until the marker was deleted by hand. Reproduced at 923afadb: three starts, settled=false, marker kept" }
  - { id: S10, kind: decision, said: "the boot check mounts each profile in a child of the new binary, `amy --workflow <name> mount-check`, given environmentFor(home, name): keys isolated and the version that mounts is the one just installed. Decided 2026-11-17" }
  - { id: S11, kind: decision, said: "a scheduled update that fails at a daemon's start is reported, its marker dropped, and the daemon starts on the version the rollback left; the next due update tries again. Decided 2026-11-17" }
  - { id: S12, kind: ticket, said: "2026-11-29: after a config edit, broken sibling profiles failed the shared boot check. The update rolled back. The supervisor retried the pending marker and kept the healthy profile down." }
  - { id: S13, kind: code, ref: "packages/cli/src/index.ts", symbol: "startedUnderSupervisor", said: "start waits for the supervisor to publish a new daemon PID and fails when the startup wait expires" }
  - { id: S14, kind: decision, said: "An ordinary restart must load the edited profile and return success with the current working installation after a recoverable update failure. Keep the next scheduled attempt and the guard against starting during a live update or after an incomplete rollback." }
  - { id: S15, kind: ticket, said: "A supervised career daemon started successfully, then an unqualified stop printed nothing running while career remained active because the default profile was different." }
  - { id: S16, kind: code, ref: "packages/cli/src/index.ts", symbol: "stopEverything", said: "the existing machine-wide stop enumerates profiles and removes their supervisor registrations, while the ordinary stop resolves a single profile" }
  - { id: S17, kind: decision, said: "An unqualified stop stops every background daemon. A workflow-qualified stop targets that profile. The explicit all flag retains its machine-wide handbrake for foreground runs and future starts." }
touches:
  - packages/cli/src/index.ts
  - packages/cli/src/auto-update.ts
  - packages/cli/tests/auto-update.test.ts
  - packages/cli/tests/update.test.ts
  - packages/cli/tests/daemon.test.ts
  - docs/reference/cli.md
  - docs/guides/compose-workflows.md
  - docs/manifest.json
  - docs/changelog/index.md
  - registry/cli.json
  - CONTRIBUTING.md
criteria:
  - { id: A1, statement: "the update's boot check mounts each configured profile in its own child, `--workflow <name> mount-check`, whose environment is environmentFor(home, name); a key only in profiles/<name>/.env reaches that profile's mount and no other's", proof: "test:packages/cli/tests/update.test.ts", sources: [S1, S2, S3, S6, S7, S9, S10], done: true }
  - { id: A2, statement: "a profile's child that exits non-zero fails the boot check with that profile's own lines, prefixed by its name, and the update rolls back as it does today", proof: "test:packages/cli/tests/update.test.ts", sources: [S6, S8, S10], done: true }
  - { id: A3, statement: "when the scheduled update fails at start or daemon, the failure is printed, the due marker and its claim are removed, and the daemon starts with the edited configuration; settleDaemonUpdate no longer leaves the update due for the next start", proof: "test:packages/cli/tests/auto-update.test.ts", sources: [S4, S5, S9, S11, S12, S14], done: true }
  - { id: A4, statement: "an update whose rollback failed exits with a distinct, named status, and a start that sees it keeps refusing, naming the rollback, because the machine is half-moved rather than on the version that booted", proof: "test:packages/cli/tests/auto-update.test.ts", sources: [S8, S11], done: true }
  - { id: A5, statement: "after a sibling triggers a recoverable update failure, supervised stop/start returns success with a new PID and loads the edited setting. An ordinary restart skips the failed update. The next scheduled attempt still runs", proof: "test:packages/cli/tests/auto-update.test.ts", sources: [S5, S12, S13, S14], done: true }
  - { id: A6, statement: "startup respects the installation mutation lock while an updater is still live; after the lock is released, a healthy profile can start following a clean rollback", proof: "test:packages/cli/tests/auto-update.test.ts", sources: [S4, S8, S14], done: true }
  - { id: A7, statement: "unqualified stop reports and ends every background workflow regardless of the default. The regression fixture runs a supervised non-default workflow and a detached workflow, then checks both exit and the supervised job cannot respawn", proof: "test:packages/cli/tests/daemon.test.ts", sources: [S15, S16, S17], done: true }
  - { id: A8, statement: "a workflow-qualified stop ends only the explicit profile, and the explicit all flag continues to apply the machine-wide handbrake to foreground work; CLI help and the composition guide describe all three forms", proof: "test:packages/cli/tests/daemon.test.ts", sources: [S16, S17], done: true }
crosses:
  - { mechanism: install-and-update, answer: works, proof: "deferred:A1" }
  - { mechanism: profiles-and-state, answer: works, proof: "deferred:A7" }
  - { mechanism: config, answer: works, proof: "deferred:A1" }
  - { mechanism: mount-and-capabilities, answer: works, proof: "deferred:A2" }
  - { mechanism: process-locks, answer: works, proof: "deferred:A6" }
  - { mechanism: events-and-notifications, answer: n/a, why: "how a failure is printed does not change; nothing new is sent to a channel" }
guarantee:
  - { holds: "a profile's boot check sees that profile's own .env and no sibling's", not_against: "a key exported in the shell, which still beats every file for every profile" }
  - { holds: "a recoverable scheduled update failure leaves the healthy profile restartable under its supervisor without manual state edits", not_against: "an updater still holding the mutation lock or a failed rollback that leaves the installation inconsistent" }
  - { holds: "an unqualified stop leaves no configured background workflow running or registered to respawn", not_against: "foreground work, which the explicit all flag covers" }
failures:
  - { step: boot-check, when: "a profile's mount-check child cannot be spawned", goes_to: "that profile fails the check by name, and the update rolls back" }
  - { step: settle, when: "the scheduled update exits non-zero after a clean rollback", goes_to: "the failure is printed, the marker dropped, and the daemon starts on the rolled-back version" }
  - { step: settle, when: "the scheduled update reports a failed rollback", goes_to: "the start refuses, naming the rollback to restore by hand" }
  - { step: stop, when: "the default workflow is idle and a different workflow is supervised", goes_to: "the unqualified command removes the active supervisor registration, waits for the daemon to exit and reports that workflow as stopped" }
exit: "The update checks isolated profile environments. After a clean rollback, supervised restart loads edited config and leaves the next scheduled retry intact. Unqualified stop shuts down every background workflow."
---

# A failed update does not hold the daemon

A broken sibling can roll back the shared update and keep a healthy profile
down. A clean rollback should let that profile restart with its edited
config. An unqualified stop should end every background workflow, including
supervised workflows outside the configured default.
