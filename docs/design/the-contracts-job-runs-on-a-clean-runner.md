---
base: d4d75654f969be91c29fe89b67ec98f5a1fa9cc0
sources:
  - { id: S1, kind: friction, said: "2026-12-21: the scheduled contracts job has ended in spawnSync codex ENOENT on every run since 2026-11-23; on 2026-12-18 the 30-day window ran out and check:contracts was red on main" }
  - { id: S2, kind: code, ref: "scripts/contracts.ts", symbol: "codexContract", said: "contracts:update runs codex and hermes to write their contracts, at the versions HARNESSES pins; the workflow installs neither" }
  - { id: S3, kind: friction, said: "2026-12-21: pull request #296 bumped codex to 0.179 and its e2e answered no agent port was mounted: the refresh rewrote the codex stand-ins under .software-factory/evidence and the job's git add left them out" }
touches:
  - .github/workflows/contracts.yml
  - docs/development/the-gate.md
  - scripts/contracts.ts
  - scripts/install-harnesses.sh
  - scripts/tests/contracts-workflow.test.ts
  - packages/test-fixtures/src/contracts/hermes.ts
  - packages/test-fixtures/contracts/manifest.json
  - plugins/telegram/tests/stand-in.ts
criteria:
  - { id: A1, statement: "the refresh job installs the pinned codex and hermes before it downloads the contracts", proof: "test:scripts/tests/contracts-workflow.test.ts", sources: [S1, S2], done: true }
  - { id: A2, statement: "the harness refresh pull request carries every file the refresh rewrites, the evidence stand-ins included", proof: "test:scripts/tests/contracts-workflow.test.ts", sources: [S3], done: true }
crosses:
  - { mechanism: mount-and-capabilities, answer: n/a, why: "a scheduled workflow and the script it calls; nothing amy mounts or dispatches changes" }
guarantee:
  - { holds: "a clean runner can run contracts:update to the end, at the versions scripts/contracts.ts pins", not_against: "a publisher that moved its contract in a way the suite refuses: the job stays red and somebody looks" }
failures:
  - { step: installing, when: "a pinned release can no longer be installed", goes_to: "the job is red at the install step, naming it, before anything is downloaded", criteria: [A1] }
cut:
  - "bumping the codex and hermes pins: a decision of its own, since the plugins follow them"
exit: "the scheduled contracts job reaches its test suite on a clean runner"
deviations:
  - "packages/cli/tests/supervisor.test.ts and packages/cli/tests/update.test.ts: main also went red with ENOTEMPTY on Node 26 (run 49661780006), because a test removed its directory while a loop still wrote there; the repair is test-only and travels in this pull request"
---
# The contracts job runs on a clean runner

The weekly job that keeps the vendored contracts current runs two programs its runner does not have, so it never finished, and the contracts went stale until `main` was red. It installs them first, and the harness refresh commits all it rewrites.
